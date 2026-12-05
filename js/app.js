/* 가림(Garim) 화면 로직. 모든 처리는 브라우저 안에서만 이루어지며 어떤 데이터도 외부로 보내지 않는다. */
(function () {
  'use strict';
  var D = GarimDetector, P = GarimPdf, I18N = GarimI18n;
  var $ = function (id) { return document.getElementById(id); };
  var TYPE_COLORS = { phone: '#2563eb', email: '#0d9488', rrn: '#7c3aed', card: '#d97706' };
  var SAMPLE_TEXT = [
    '안녕하세요, 조별과제 회의록 공유드립니다. (샘플 · 가상 데이터)',
    '연락처: 김민지 010-1234-5678 / 박서준 010 9876 5432',
    '이메일: minji.kim@example.com, team-lead@sample.co.kr',
    '신청자 주민등록번호: 900101-1234567',
    '결제 카드: 4111 1111 1111 1111',
    '※ 학과 사무실 02-123-4567 은 가릴 대상이 아닙니다.'
  ].join('\n');

  var reduceMotion = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  var state = {
    lang: 'ko', mode: 'text', text: '', enabled: D.defaultEnabled(),
    matches: [], masked: null,
    pdf: null, pdfName: '', pdfMatches: [], pdfMasked: false, page: 0,
    exported: false, counts: { phone: 0, email: 0, rrn: 0, card: 0, total: 0 }
  };
  var bitmapCache = {}, renderToken = 0;

  /* ---------- 문구 ---------- */
  function t(key, params) {
    var dict = I18N[state.lang] || I18N.ko;
    var s = Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : (I18N.ko[key] || key);
    if (params) Object.keys(params).forEach(function (k) { s = s.replace('{' + k + '}', params[k]); });
    return s;
  }
  function applyLang(lang) {
    state.lang = I18N[lang] ? lang : 'ko';
    document.documentElement.lang = state.lang;
    document.title = state.lang === 'ko' ? '가림 · Garim — 개인정보 마스킹 도구' : (state.lang === 'en' ? 'Garim — Personal info masking tool' : '隐私遮盖 Garim — 个人信息遮盖工具');
    document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    document.querySelectorAll('[data-i18n-ph]').forEach(function (el) { el.placeholder = t(el.getAttribute('data-i18n-ph')); });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    document.querySelectorAll('[data-lang]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.lang === state.lang)); });
    document.querySelectorAll('[data-toggle]').forEach(function (inp) { inp.setAttribute('aria-label', t('toggleType', { type: t(inp.dataset.toggle) })); });
    try { localStorage.setItem('garim.lang', state.lang); } catch (e) { /* 저장 불가여도 동작 */ }
    renderAll();
  }

  /* ---------- 공통 보조 ---------- */
  function esc(s) { return s.replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  var toastTimer;
  function toast(msg) {
    var el = $('toast'); el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(function () { el.classList.remove('show'); }, 2200);
  }
  function showError(code) { var e = $('error'); if (!code) { e.hidden = true; e.textContent = ''; e.dataset.code = ''; return; } e.hidden = false; e.dataset.code = code; e.textContent = t(code); }
  function tween(el, to) {
    el.dataset.value = String(to);
    var from = parseInt(el.textContent, 10) || 0;
    if (reduceMotion || from === to) { el.textContent = to; return; }
    var t0 = performance.now(), dur = 380;
    (function step(now) {
      var p = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Math.round(from + (to - from) * e);
      if (p < 1) requestAnimationFrame(step); else el.textContent = to;
    })(t0);
    el.classList.remove('bump'); void el.offsetWidth; el.classList.add('bump');
  }
  function hasInput() { return state.mode === 'text' ? state.text.trim().length > 0 : !!state.pdf; }

  /* ---------- 탐지 ---------- */
  function resetResult() { state.masked = null; state.pdfMasked = false; state.exported = false; }
  function recompute() {
    if (state.mode === 'text') {
      state.matches = D.detect(state.text, state.enabled);
      state.counts = D.summarize(state.matches);
    } else if (state.pdf) {
      state.pdfMatches = state.pdf.pages.map(function (p) { return D.detect(p.text, state.enabled); });
      var c = { phone: 0, email: 0, rrn: 0, card: 0, total: 0 };
      state.pdfMatches.forEach(function (ms) { var s = D.summarize(ms); Object.keys(c).forEach(function (k) { c[k] += s[k]; }); });
      state.counts = c;
    } else { state.counts = { phone: 0, email: 0, rrn: 0, card: 0, total: 0 }; }
  }

  /* ---------- 화면 갱신 ---------- */
  function renderAll() {
    var pdfMode = state.mode === 'pdf';
    $('cards').dataset.mode = state.mode;
    document.querySelectorAll('[data-mode]').forEach(function (b) { if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', String(b.dataset.mode === state.mode)); });
    $('input').hidden = pdfMode; $('btn-sample').hidden = pdfMode; $('btn-sample-pdf').hidden = !pdfMode;
    $('drop').hidden = !pdfMode || !!state.pdf; $('fileinfo').hidden = !(pdfMode && state.pdf);
    if (state.pdf) $('fileinfo').textContent = t('fileInfo', { name: state.pdfName, n: state.pdf.pages.length });
    $('btn-copy').hidden = pdfMode; $('btn-download').hidden = !pdfMode;
    $('pager').hidden = !(pdfMode && state.pdf);
    renderTiles(); renderDetect(); renderResult(); renderSteps();
  }
  function renderTiles() {
    ['total', 'phone', 'email', 'rrn', 'card'].forEach(function (k) { tween($('count-' + k), state.counts[k]); });
    document.querySelectorAll('.tile[data-type]').forEach(function (tile) { tile.classList.toggle('off', !state.enabled[tile.dataset.type]); });
  }
  function renderDetect() {
    var pdfMode = state.mode === 'pdf', pv = $('preview'), cv = $('detect-canvas'), em = $('detect-empty');
    var banner = $('detect-banner');
    if (!banner) { banner = document.createElement('div'); banner.id = 'detect-banner'; banner.className = 'banner'; $('card-detect').querySelector('.card-body').appendChild(banner); }
    var show = hasInput();
    banner.hidden = !(show && state.counts.total === 0); banner.textContent = t('zeroFound');
    if (!pdfMode) {
      cv.hidden = true; pv.hidden = !show; em.hidden = show; em.textContent = t('emptyDetectText');
      if (show) {
        var html = '', pos = 0;
        state.matches.forEach(function (m) {
          html += esc(state.text.slice(pos, m.start)) + '<mark class="mk mk-' + m.type + '" data-type="' + m.type + '" title="' + esc(t(m.type)) + '">' + esc(m.text) + '</mark>';
          pos = m.end;
        });
        pv.innerHTML = html + esc(state.text.slice(pos));
      }
    } else {
      pv.hidden = true; em.hidden = show; em.textContent = t('emptyDetectPdf');
      cv.hidden = !show;
      if (show) { $('page-label').textContent = t('pageOf', { n: state.page + 1, total: state.pdf.pages.length }); drawPdfCards(); }
    }
  }
  function renderResult() {
    var pdfMode = state.mode === 'pdf', pre = $('result'), cv = $('result-canvas'), em = $('result-empty');
    $('btn-mask').disabled = !hasInput();
    em.textContent = t(pdfMode ? 'resultPlaceholderPdf' : 'resultPlaceholderText');
    if (!pdfMode) {
      var done = state.masked !== null;
      pre.hidden = !done; cv.hidden = true; em.hidden = done;
      if (done) pre.textContent = state.masked;
      $('btn-copy').disabled = !done;
    } else {
      pre.hidden = true; var d2 = state.pdfMasked && !!state.pdf;
      cv.hidden = !d2; em.hidden = d2; $('btn-download').disabled = !d2;
    }
  }
  function renderSteps() {
    var done = [hasInput(), hasInput(), state.masked !== null || state.pdfMasked, state.exported], active = done.indexOf(false);
    document.querySelectorAll('#steps li').forEach(function (li, i) {
      li.classList.toggle('done', done[i]); li.classList.toggle('active', i === active);
    });
  }

  /* ---------- PDF 페이지 그리기 ---------- */
  async function getBitmap(idx, scale) {
    var key = idx + '@' + scale.toFixed(2);
    if (!bitmapCache[key]) bitmapCache[key] = await P.renderBitmap(state.pdf.pages[idx], scale);
    return bitmapCache[key];
  }
  async function drawPage(canvas, idx, scale, kind) {
    var pd = state.pdf.pages[idx], bmp = await getBitmap(idx, scale);
    canvas.width = bmp.width; canvas.height = bmp.height;
    var ctx = canvas.getContext('2d'); ctx.drawImage(bmp, 0, 0);
    var ms = state.pdfMatches[idx] || [];
    if (kind === 'detect') {
      ms.forEach(function (m) {
        P.boxesFor(pd, [[m.start, m.end]], scale).forEach(function (b) {
          ctx.fillStyle = TYPE_COLORS[m.type] + '40'; ctx.fillRect(b.x, b.y, b.w, b.h);
          ctx.strokeStyle = TYPE_COLORS[m.type]; ctx.lineWidth = Math.max(1.5, scale); ctx.strokeRect(b.x, b.y, b.w, b.h);
        });
      });
    } else {
      var spans = []; ms.forEach(function (m) { m.maskSpans.forEach(function (s) { spans.push(s); }); });
      P.drawMaskBoxes(ctx, P.boxesFor(pd, spans, scale));
    }
  }
  async function drawPdfCards() {
    if (!state.pdf) return;
    var token = ++renderToken, idx = state.page, pd = state.pdf.pages[idx];
    var dpr = window.devicePixelRatio || 1;
    function fit(card) {
      var body = card.querySelector('.card-body');
      var w = Math.max(80, body.clientWidth - 8), h = Math.max(80, body.clientHeight - 8);
      return Math.min(3, Math.min(w / pd.width, h / pd.height) * dpr);
    }
    var sD = fit($('card-detect'));
    var cvD = $('detect-canvas'); await drawPage(cvD, idx, sD, 'detect');
    if (token !== renderToken) return;
    cvD.style.width = (cvD.width / dpr) + 'px'; cvD.style.height = (cvD.height / dpr) + 'px';
    if (state.pdfMasked) {
      var cvR = $('result-canvas'); await drawPage(cvR, idx, sD, 'result');
      if (token !== renderToken) return;
      cvR.style.width = (cvR.width / dpr) + 'px'; cvR.style.height = (cvR.height / dpr) + 'px';
    }
    document.body.dataset.pdfRendered = String(idx) + ':' + (state.pdfMasked ? 'm' : 'd');
  }

  /* ---------- 동작 ---------- */
  function onTextChange() { state.text = $('input').value; resetResult(); recompute(); renderAll(); }
  function setMode(m) { state.mode = m; showError(null); recompute(); renderAll(); }

  async function loadBuffer(buffer, name) {
    showError(null);
    try {
      var pdf = await P.load(buffer);
      state.pdf = pdf; state.pdfName = name; state.page = 0; bitmapCache = {};
      resetResult(); recompute(); renderAll();
    } catch (e) {
      state.pdf = null; resetResult(); recompute(); renderAll();
      showError(e && e.code ? e.code : 'errCorrupt');
    }
  }
  async function handleFile(file) {
    if (!file) return;
    if (!(/\.pdf$/i.test(file.name) || file.type === 'application/pdf')) { showError('errNotPdf'); return; }
    if (file.size > P.MAX_BYTES) { showError('errTooBig'); return; }
    await loadBuffer(await file.arrayBuffer(), file.name);
  }
  function doMask() {
    if (!hasInput()) return;
    if (state.mode === 'text') state.masked = D.maskText(state.text, state.matches);
    else { state.pdfMasked = true; }
    state.exported = false; renderResult(); renderSteps();
    if (state.mode === 'pdf') drawPdfCards();
  }
  async function doCopy() {
    if (state.masked === null) return;
    try { await navigator.clipboard.writeText(state.masked); }
    catch (e) { var ta = document.createElement('textarea'); ta.value = state.masked; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); }
    state.exported = true; renderSteps(); toast(t('copied'));
  }
  async function doDownload() {
    if (!state.pdfMasked || !state.pdf) return;
    var btn = $('btn-download'); btn.disabled = true; toast(t('saving'));
    try {
      await P.exportMasked(state.pdf, state.pdfMatches, state.pdfName.replace(/\.pdf$/i, '') + '_masked.pdf');
      state.exported = true; renderSteps(); toast(t('downloaded'));
    } catch (e) { showError('errExport'); }
    btn.disabled = false;
  }
  function doClear() {
    showError(null);
    if (state.mode === 'text') { $('input').value = ''; state.text = ''; }
    else { state.pdf = null; state.pdfName = ''; bitmapCache = {}; }
    resetResult(); recompute(); renderAll();
  }
  async function openLightbox(kind) {
    if (!state.pdf) return;
    var cv = $('lightbox-canvas'); $('lightbox').hidden = false;
    await drawPage(cv, state.page, 2.2, kind);
  }

  /* ---------- 이벤트 연결 ---------- */
  document.querySelectorAll('[data-lang]').forEach(function (b) { b.addEventListener('click', function () { applyLang(b.dataset.lang); }); });
  document.querySelectorAll('button[data-mode]').forEach(function (b) { b.addEventListener('click', function () { setMode(b.dataset.mode); }); });
  document.querySelectorAll('[data-toggle]').forEach(function (inp) {
    inp.addEventListener('change', function () { state.enabled[inp.dataset.toggle] = inp.checked; resetResult(); recompute(); renderAll(); });
  });
  $('input').addEventListener('input', onTextChange);
  $('btn-sample').addEventListener('click', function () { $('input').value = SAMPLE_TEXT; onTextChange(); });
  $('btn-sample-pdf').addEventListener('click', function () { loadBuffer(P.b64ToBuffer(window.GARIM_SAMPLE_PDF_B64), 'sample.pdf'); });
  $('btn-clear').addEventListener('click', doClear);
  $('btn-mask').addEventListener('click', doMask);
  $('btn-copy').addEventListener('click', doCopy);
  $('btn-download').addEventListener('click', doDownload);
  $('btn-prev').addEventListener('click', function () { if (state.page > 0) { state.page--; renderDetect(); } });
  $('btn-next').addEventListener('click', function () { if (state.pdf && state.page < state.pdf.pages.length - 1) { state.page++; renderDetect(); } });
  var drop = $('drop');
  drop.addEventListener('click', function () { $('file').click(); });
  drop.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { handleFile(e.dataTransfer.files[0]); });
  $('file').addEventListener('change', function (e) { handleFile(e.target.files[0]); e.target.value = ''; });
  $('detect-canvas').addEventListener('click', function () { openLightbox('detect'); });
  $('result-canvas').addEventListener('click', function () { openLightbox('result'); });
  $('lightbox-close').addEventListener('click', function () { $('lightbox').hidden = true; });
  $('lightbox').addEventListener('click', function (e) { if (e.target.id === 'lightbox') $('lightbox').hidden = true; });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') $('lightbox').hidden = true; });
  var rz; window.addEventListener('resize', function () { clearTimeout(rz); rz = setTimeout(function () { if (state.mode === 'pdf' && state.pdf) drawPdfCards(); }, 150); });

  /* ---------- 시작 ---------- */
  var saved = 'ko'; try { saved = localStorage.getItem('garim.lang') || 'ko'; } catch (e) { /* 무시 */ }
  recompute(); applyLang(saved);
  window.__garim = { state: state };
})();
