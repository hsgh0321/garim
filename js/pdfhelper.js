/* PDF 처리: 글자 위치 추출, 탐지 구간 → 화면 좌표 변환, 페이지 이미지화, 가려진 PDF 만들기 */
(function (root) {
  'use strict';
  var MAX_BYTES = 20 * 1024 * 1024, MAX_PAGES = 50;
  var WIDE = /[ᄀ-ᇿ㄰-㆏가-힯一-鿿　-〿＀-￯]/;
  var MASK_COLOR = '#0b1f4d';

  pdfjsLib.GlobalWorkerOptions.workerSrc = 'libs/pdf.worker.min.js';

  function GarimError(code) { this.code = code; this.message = code; }
  GarimError.prototype = Object.create(Error.prototype);

  // 글자 폭 추정(em 비율): PDF.js가 글자별 폭을 주지 않으므로 대표적인 비례 글꼴 기준으로 근사한다.
  function charWeight(ch) {
    if (WIDE.test(ch)) return 1;
    if (ch === ' ') return 0.27;
    if ('.,:;\'|!ilj'.indexOf(ch) >= 0) return 0.26;
    if ('frt'.indexOf(ch) >= 0) return 0.36;
    if (ch === '-') return 0.34;
    if (ch === 'm' || ch === 'w') return 0.85;
    if (ch === 'M' || ch === 'W' || ch === '@') return 0.92;
    if (ch >= '0' && ch <= '9') return 0.56;
    if (ch >= 'A' && ch <= 'Z') return 0.66;
    return 0.56;
  }
  function weightSum(str, upto) { var w = 0; for (var i = 0; i < upto; i++) w += charWeight(str[i]); return w; }

  function b64ToBuffer(b64) {
    var bin = atob(b64), len = bin.length, bytes = new Uint8Array(len);
    for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
    return bytes.buffer;
  }

  /** PDF를 열고 모든 쪽의 글자와 위치를 추출한다. 문제가 있으면 GarimError(code)를 던진다. */
  async function load(buffer) {
    var head = new Uint8Array(buffer.slice(0, 5));
    var magic = String.fromCharCode.apply(null, head);
    if (magic.indexOf('%PDF') !== 0) throw new GarimError('errNotPdf');
    if (buffer.byteLength > MAX_BYTES) throw new GarimError('errTooBig');
    var doc;
    try {
      doc = await pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)), isEvalSupported: false }).promise;
    } catch (e) {
      if (e && e.name === 'PasswordException') throw new GarimError('errEncrypted');
      throw new GarimError('errCorrupt');
    }
    if (doc.numPages > MAX_PAGES) throw new GarimError('errTooManyPages');
    var pages = [], nonSpace = 0;
    for (var p = 1; p <= doc.numPages; p++) {
      var page = await doc.getPage(p);
      var vp = page.getViewport({ scale: 1 });
      var tc = await page.getTextContent();
      var items = [], text = '', prev = null;
      tc.items.forEach(function (it) {
        if (typeof it.str !== 'string') return;
        var tx = pdfjsLib.Util.transform(vp.transform, it.transform);
        var fontH = Math.hypot(tx[2], tx[3]) || 10;
        if (it.str === '') { if (it.hasEOL && text && text[text.length - 1] !== '\n') text += '\n'; return; }
        if (prev) {
          var sameLine = Math.abs(tx[5] - prev.baseline) < fontH * 0.5;
          if (!sameLine) text += '\n';
          else if (tx[4] - prev.endX > fontH * 0.25) text += ' ';
        }
        var start = text.length;
        text += it.str;
        items.push({ str: it.str, start: start, end: text.length, x: tx[4], baseline: tx[5], w: it.width * vp.scale, fontH: fontH });
        prev = { baseline: tx[5], endX: tx[4] + it.width * vp.scale };
        if (it.hasEOL) { text += '\n'; prev = null; }
      });
      nonSpace += text.replace(/\s/g, '').length;
      pages.push({ num: p, page: page, width: vp.width, height: vp.height, items: items, text: text });
    }
    if (nonSpace === 0) throw new GarimError('errNoText');
    return { doc: doc, pages: pages };
  }

  /** 글자 구간 [a,b) 목록 → 화면 좌표 사각형 목록 (scale 배율 적용, 놓치지 않도록 여백 포함) */
  function boxesFor(pageData, spans, scale) {
    var boxes = [];
    spans.forEach(function (sp) {
      pageData.items.forEach(function (it) {
        var a = Math.max(sp[0], it.start), b = Math.min(sp[1], it.end);
        if (a >= b) return;
        var total = weightSum(it.str, it.str.length) || 1;
        var f0 = weightSum(it.str, a - it.start) / total;
        var f1 = weightSum(it.str, b - it.start) / total;
        var padX = it.fontH * 0.07, padY = it.fontH * 0.14;
        var x = it.x + it.w * f0 - padX, w = it.w * (f1 - f0) + padX * 2;
        var top = it.baseline - it.fontH * 0.9 - padY, h = it.fontH * 1.2 + padY * 2;
        boxes.push({ x: x * scale, y: top * scale, w: w * scale, h: h * scale });
      });
    });
    return boxes;
  }

  async function renderBitmap(pageData, scale) {
    var vp = pageData.page.getViewport({ scale: scale });
    var c = document.createElement('canvas');
    c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    await pageData.page.render({ canvasContext: ctx, viewport: vp }).promise;
    return c;
  }

  function drawMaskBoxes(ctx, boxes) {
    ctx.fillStyle = MASK_COLOR;
    boxes.forEach(function (b) { ctx.fillRect(b.x, b.y, b.w, b.h); });
  }

  /** 모든 쪽을 이미지로 만들고 가림 상자를 입혀 새 PDF(Blob 저장)로 내보낸다. 원문 글자는 파일에 남지 않는다. */
  async function exportMasked(pdf, matchesByPage, fileName) {
    var jsPDF = root.jspdf.jsPDF, out = null;
    for (var i = 0; i < pdf.pages.length; i++) {
      var pd = pdf.pages[i];
      var scale = Math.min(2.2, 2600 / pd.width);
      var canvas = await renderBitmap(pd, scale);
      var spans = [];
      (matchesByPage[i] || []).forEach(function (m) { m.maskSpans.forEach(function (s) { spans.push(s); }); });
      drawMaskBoxes(canvas.getContext('2d'), boxesFor(pd, spans, scale));
      var img = canvas.toDataURL('image/jpeg', 0.92);
      var orient = pd.width > pd.height ? 'l' : 'p';
      if (!out) out = new jsPDF({ unit: 'pt', format: [pd.width, pd.height], orientation: orient, compress: true });
      else out.addPage([pd.width, pd.height], orient);
      out.addImage(img, 'JPEG', 0, 0, pd.width, pd.height);
    }
    out.save(fileName);
  }

  root.GarimPdf = { load: load, boxesFor: boxesFor, renderBitmap: renderBitmap, drawMaskBoxes: drawMaskBoxes, exportMasked: exportMasked, b64ToBuffer: b64ToBuffer, GarimError: GarimError, MAX_BYTES: MAX_BYTES, MAX_PAGES: MAX_PAGES };
})(window);
