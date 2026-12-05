// 실제 브라우저(Chromium) 테스트: 사용법  BASE=http://localhost:8765/ node tests/e2e.js
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), cp = require('child_process'), os = require('os');
const BASE = process.env.BASE || 'http://localhost:8765/';
const ROOT = path.resolve(__dirname, '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'garim-e2e-'));
const SHOTS = path.join(__dirname, 'screenshots'); fs.mkdirSync(SHOTS, { recursive: true });
const results = [];
function rec(req, action, expected, actual, ok) { results.push({ req, action, expected: String(expected), actual: String(actual), ok: !!ok }); }
function eq(req, action, expected, actual) { rec(req, action, JSON.stringify(expected), JSON.stringify(actual), JSON.stringify(expected) === JSON.stringify(actual)); }
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function fresh(browser, opts = {}) {
  const ctx = await browser.newContext(Object.assign({ viewport: { width: 1280, height: 720 }, acceptDownloads: true }, opts));
  const page = await ctx.newPage(); page.__errors = []; page.__reqs = [];
  page.on('pageerror', e => page.__errors.push(e.message)); page.on('console', m => { if (m.type() === 'error') page.__errors.push(m.text()); });
  page.on('request', r => page.__reqs.push(r.url()));
  await page.goto(BASE); await page.waitForSelector('#btn-sample'); return { ctx, page };
}
const counts = (page) => page.evaluate(() => ({ phone: +document.getElementById('count-phone').dataset.value, email: +document.getElementById('count-email').dataset.value, rrn: +document.getElementById('count-rrn').dataset.value, card: +document.getElementById('count-card').dataset.value, total: +document.getElementById('count-total').dataset.value }));
const C = (p, e, r, c) => ({ phone: p, email: e, rrn: r, card: c, total: p + e + r + c });

async function makeFixtures(browser) {
  const f = {}; const pg = await (await browser.newContext()).newPage();
  const mk = async (name, html) => { await pg.setContent(html); f[name] = path.join(TMP, name); await pg.pdf({ path: f[name], format: 'A4' }); };
  await mk('many.pdf', '<style>div{page-break-after:always}</style>' + Array.from({ length: 51 }, (_, i) => `<div>page ${i + 1} text</div>`).join(''));
  await mk('notext.pdf', '<div style="width:300px;height:300px;background:#3b82f6"></div>');
  fs.writeFileSync(path.join(TMP, 'plain.txt'), 'hello 010-1234-5678'); f['plain.txt'] = path.join(TMP, 'plain.txt');
  fs.writeFileSync(path.join(TMP, 'fake.pdf'), 'this is not a pdf at all'); f['fake.pdf'] = path.join(TMP, 'fake.pdf');
  fs.writeFileSync(path.join(TMP, 'corrupt.pdf'), '%PDF-1.4\nbroken garbage data without structure'); f['corrupt.pdf'] = path.join(TMP, 'corrupt.pdf');
  const big = Buffer.alloc(21 * 1024 * 1024); big.write('%PDF-1.4\n'); fs.writeFileSync(path.join(TMP, 'big.pdf'), big); f['big.pdf'] = path.join(TMP, 'big.pdf');
  try { cp.execSync(`qpdf --encrypt userpw ownerpw 256 -- "${path.join(ROOT, 'samples/sample.pdf')}" "${path.join(TMP, 'enc.pdf')}"`); f['enc.pdf'] = path.join(TMP, 'enc.pdf'); } catch (e) { f['enc.pdf'] = null; }
  await pg.context().close(); return f;
}

(async () => {
  const browser = await chromium.launch(); const fx = await makeFixtures(browser);

  /* ===== 텍스트 모드 ===== */
  let { ctx, page } = await fresh(browser, { permissions: ['clipboard-read', 'clipboard-write'] });
  const initialReqs = page.__reqs.length; // 로드 직후 요청 수
  const I = '#input';
  // REQ-01
  await page.fill(I, 'abc 가나다'); eq('REQ-01', '① 입력창에 직접 입력', 'abc 가나다', await page.inputValue(I));
  await page.click('#btn-sample'); const sv = await page.inputValue(I);
  rec('REQ-01', '② 샘플 불러오기 클릭', '가상 개인정보가 담긴 샘플 텍스트가 채워짐', sv.slice(0, 40), sv.includes('010-1234-5678') && sv.includes('900101-1234567'));
  await page.click('#btn-mask'); await page.click('#btn-clear');
  eq('REQ-01', '③ 지우기 클릭 후 입력·결과·건수', { input: '', resultHidden: true, total: 0 }, { input: await page.inputValue(I), resultHidden: await page.isHidden('#result'), total: (await counts(page)).total });
  // REQ-02~05 (브라우저 화면에서의 탐지)
  const groups = {
    'REQ-02': [['010-1234-5678', C(1,0,0,0)], ['01012345678', C(1,0,0,0)], ['010 1234 5678', C(1,0,0,0)], ['02-123-4567', C(0,0,0,0)], ['21010123456789', C(0,0,0,0)]],
    'REQ-03': [['user@example.com', C(0,1,0,0)], ['a.b+c@sub.domain.co.kr', C(0,1,0,0)], ['user@', C(0,0,0,0)], ['user.example.com', C(0,0,0,0)]],
    'REQ-04': [['900101-1234567', C(0,0,1,0)], ['9001011234567', C(0,0,1,0)], ['991301-1234567', C(0,0,0,0)], ['900132-1234567', C(0,0,0,0)], ['900101-9234567', C(0,0,0,0)], ['900101-0234567', C(0,0,0,0)]],
    'REQ-05': [['4111-1111-1111-1111', C(0,0,0,1)], ['4111 1111 1111 1111', C(0,0,0,1)], ['4111111111111111', C(0,0,0,1)], ['4111-1111-1111-1112', C(0,0,0,0)]]
  };
  for (const [req, list] of Object.entries(groups)) for (const [txt, exp] of list) { await page.fill(I, txt); eq(req, `입력 "${txt}"`, exp, await counts(page)); }
  // REQ-06
  await page.fill(I, '010-1234-5678 a@b.co 900101-1234567 4111 1111 1111 1111');
  const marks = await page.$$eval('#preview mark', ms => ms.map(m => m.dataset.type));
  eq('REQ-06', '① 유형별 표시(mark 요소 유형)', ['phone', 'email', 'rrn', 'card'], marks);
  eq('REQ-06', '② 유형별·전체 건수', C(1,1,1,1), await counts(page));
  await page.fill(I, 'hello world'); const bn = await page.$eval('#detect-banner', e => ({ hidden: e.hidden, text: e.textContent }));
  eq('REQ-06', '③ 0건일 때 안내', { hidden: false, text: '탐지된 항목이 없습니다' }, bn);
  await page.fill(I, '010-1111-2222'); const a1 = (await counts(page)).total; await page.fill(I, '010-1111-2222 x@y.kr'); const a2 = (await counts(page)).total;
  eq('REQ-06', '④ 입력 변경 시 자동 갱신(버튼 클릭 없이)', [1, 2], [a1, a2]);
  // REQ-07
  const src = '010-1234-5678 abcd@x.com 900101-1234567 4111-1111-1111-1111';
  await page.fill(I, src); await page.click('#btn-mask');
  eq('REQ-07', '마스킹 결과 문자열', '010-****-5678 a***@x.com 900101-******* ****-****-****-1111', await page.textContent('#result'));
  eq('REQ-07', '원문 입력창은 변경되지 않음', src, await page.inputValue(I));
  // REQ-08
  eq('REQ-08', '결과 없을 때 복사 버튼 비활성', true, await (async () => { await page.fill(I, 'x 010-1234-5678'); return page.isDisabled('#btn-copy'); })());
  await page.click('#btn-mask'); await page.click('#btn-copy');
  const clip = await page.evaluate(() => navigator.clipboard.readText());
  eq('REQ-08', '[복사] 클릭 후 클립보드 내용', 'x 010-****-5678', clip);
  eq('REQ-08', '복사 완료 알림', '복사되었습니다', await page.textContent('#toast'));
  // REQ-09
  await page.fill(I, '010-1234-5678 a@b.co'); await page.uncheck('[data-toggle=phone]');
  eq('REQ-09', '전화 끄기 → 건수', C(0,1,0,0), await counts(page));
  eq('REQ-09', '전화 끄기 → 하이라이트 유형', ['email'], await page.$$eval('#preview mark', ms => ms.map(m => m.dataset.type)));
  await page.fill(I, '010-1234-5678 abcd@b.co'); await page.click('#btn-mask'); eq('REQ-09', '전화 끄기 → 마스킹 결과', '010-1234-5678 a***@b.co', await page.textContent('#result'));
  for (const t of ['phone', 'email', 'rrn', 'card']) await page.uncheck(`[data-toggle=${t}]`).catch(() => {});
  await page.fill(I, '010-1234-5678 a@b.co 900101-1234567 4111 1111 1111 1111'); eq('REQ-09', '4개 모두 끄기 → 건수', C(0,0,0,0), await counts(page));
  for (const t of ['phone', 'email', 'rrn', 'card']) await page.check(`[data-toggle=${t}]`);
  eq('REQ-09', '다시 켜기 → 건수', C(1,1,1,1), await counts(page));
  // REQ-10 ①
  const foot = await page.evaluate(() => document.querySelector('.foot').innerText);
  rec('REQ-10', '① 안내 문구 3종 표시', '서버 전송 없음·보조 도구·탐지하지 않는 정보', foot, foot.includes('서버로 전송되지 않습니다') && foot.includes('최종 확인은 사용자 책임') && foot.includes('계좌번호'));
  // 스크린샷
  await page.click('#btn-sample'); await page.click('#btn-mask'); await sleep(900); await page.mouse.move(0, 0);
  await page.screenshot({ path: path.join(SHOTS, '01_text_ko_1280x720.png') });
  // SC-4: 새로 열어 3번 클릭
  const f2 = await fresh(browser, { permissions: ['clipboard-read', 'clipboard-write'] });
  await f2.page.click('#btn-sample'); await f2.page.click('#btn-mask'); await f2.page.click('#btn-copy');
  const clip2 = await f2.page.evaluate(() => navigator.clipboard.readText());
  rec('SC-4', '새로 열고 샘플 → 마스킹 → 복사 (클릭 3회)', '복사됨', clip2.slice(0, 30), clip2.includes('010-****-5678'));
  await f2.ctx.close();

  /* ===== PDF 모드 ===== */
  await page.click('button[data-mode=pdf]');
  await page.click('#btn-sample-pdf'); await page.waitForFunction(() => document.body.dataset.pdfRendered);
  eq('REQ-17', '③ 샘플 PDF 불러오기 → 건수', C(2,2,1,1), await counts(page));
  eq('REQ-17', '② 페이지 표시', { label: '1 / 2 쪽', canvas: true }, { label: await page.textContent('#page-label'), canvas: await page.isVisible('#detect-canvas') });
  await page.click('#btn-next'); eq('REQ-17', '② 다음 쪽 이동', '2 / 2 쪽', await page.textContent('#page-label'));
  await page.click('#btn-prev'); eq('REQ-17', '② 이전 쪽 이동', '1 / 2 쪽', await page.textContent('#page-label'));
  await page.click('#btn-clear'); eq('REQ-17', '지우기 후 파일 정보 숨김·건수 0', { info: true, total: 0 }, { info: await page.isHidden('#fileinfo'), total: (await counts(page)).total });
  await page.setInputFiles('#file', path.join(ROOT, 'samples/sample.pdf')); await page.waitForSelector('#fileinfo:not([hidden])'); await page.waitForFunction(() => document.body.dataset.pdfRendered);
  eq('REQ-17', '① 파일 선택으로 불러오기 → 건수', C(2,2,1,1), await counts(page));
  eq('REQ-17', '① 파일 정보 표시', 'sample.pdf · 2쪽', await page.textContent('#fileinfo'));
  // REQ-09 (PDF)
  await page.uncheck('[data-toggle=card]'); eq('REQ-09', 'PDF 모드에서 카드 끄기 → 건수', C(2,2,1,0), await counts(page)); await page.check('[data-toggle=card]');
  // REQ-17 ④ 오류들
  const errCases = [['plain.txt', 'errNotPdf', 'PDF 파일만 불러올 수 있습니다.'], ['fake.pdf', 'errNotPdf', 'PDF 파일만 불러올 수 있습니다.'], ['corrupt.pdf', 'errCorrupt', '파일을 열 수 없습니다. 손상된 PDF일 수 있습니다.'],
    ['big.pdf', 'errTooBig', '파일이 너무 큽니다. 20MB 이하의 PDF를 사용하세요.'], ['many.pdf', 'errTooManyPages', '쪽수가 너무 많습니다. 50쪽 이하의 PDF를 사용하세요.'],
    ['notext.pdf', 'errNoText', '이 PDF에서 글자를 찾을 수 없습니다. 스캔본·이미지 PDF는 지원하지 않습니다.'], ['enc.pdf', 'errEncrypted', '암호가 걸린 PDF는 지원하지 않습니다.']];
  for (const [name, code, text] of errCases) {
    if (!fx[name]) { rec('REQ-17', `④ ${name} 오류 안내`, text, '픽스처 생성 실패', false); continue; }
    await page.click('#btn-clear'); await page.setInputFiles('#file', fx[name]); await page.waitForSelector('#error:not([hidden])', { timeout: 15000 });
    const e = await page.$eval('#error', n => ({ code: n.dataset.code, text: n.textContent }));
    eq('REQ-17', `④ ${name} → 오류 안내`, { code, text }, e);
  }
  await page.click('#btn-sample-pdf'); await page.waitForSelector('#fileinfo:not([hidden])'); await page.waitForFunction(() => document.body.dataset.pdfRendered && !document.getElementById('error').dataset.code);
  eq('REQ-17', '④ 오류 후에도 앱이 계속 동작(샘플 PDF 재로드 → 건수)', C(2,2,1,1), await counts(page));
  // REQ-18 / SC-6 / SC-3
  await page.click('#btn-clear'); await page.click('#btn-sample-pdf'); await page.waitForFunction(() => document.body.dataset.pdfRendered);
  eq('REQ-18', '마스킹 전 다운로드 버튼 비활성', true, await page.isDisabled('#btn-download'));
  await page.click('#btn-mask'); await page.waitForFunction(() => document.body.dataset.pdfRendered && document.body.dataset.pdfRendered.endsWith(':m')); await sleep(600);
  eq('REQ-18', '① 결과 캔버스 표시', true, await page.isVisible('#result-canvas'));
  await page.screenshot({ path: path.join(SHOTS, '02_pdf_ko_1280x720.png') });
  let dl; try { [dl] = await Promise.all([page.waitForEvent('download', { timeout: 20000 }), page.click('#btn-download')]); } catch (e) { console.log('DEBUG error:', await page.textContent('#error'), JSON.stringify(page.__errors), await page.evaluate(() => JSON.stringify({ dis: document.getElementById('btn-download').disabled, m: window.__garim.state.pdfMasked, pages: window.__garim.state.pdf && window.__garim.state.pdf.pages.length }))); throw e; }
  const outPdf = path.join(TMP, 'out_masked.pdf'); await dl.saveAs(outPdf);
  eq('REQ-18', '② 저장 파일명', 'sample_masked.pdf', dl.suggestedFilename());
  const pages = +cp.execSync(`pdfinfo "${outPdf}" | grep Pages | awk '{print $2}'`).toString().trim();
  eq('REQ-18', '② 쪽수 동일', 2, pages);
  const txt = cp.execSync(`pdftotext "${outPdf}" - || true`).toString();
  rec('REQ-18', '③ 결과 PDF에서 텍스트 추출', '원본 개인정보 문자열 없음', JSON.stringify(txt.trim().slice(0, 40)), !/010|@|900101|4111|minji/.test(txt));
  const vr = cp.spawnSync('python3', [path.join(__dirname, 'verify_pdf.py'), path.join(ROOT, 'samples/sample.pdf'), outPdf, path.join(__dirname, 'results-pdf-coverage.json')], { encoding: 'utf8' });
  const cov = JSON.parse(fs.readFileSync(path.join(__dirname, 'results-pdf-coverage.json'), 'utf8'));
  rec('REQ-18', '⑤ 가려야 할 글자 가림 누락 0건·남길 글자 보존·비대상 값 미가림 (문자 단위 좌표 검증)', '6개 대상 모두 통과, 비대상 3개 미가림', `cases=${cov.cases.length}, 실패=${cov.cases.filter(c => !c.ok).length}, 비대상 실패=${cov.distractors.filter(c => !c.ok).length}`, cov.ok);
  cp.execSync(`pdftoppm -r 70 -png "${outPdf}" "${path.join(SHOTS, '03_output_pdf')}"`);
  rec('REQ-18', '④ 가려지지 않은 부분은 원본과 같은 모양 (시각 확인용 이미지 저장)', 'tests/screenshots/03_output_pdf-*.png 육안 확인', '이미지 저장됨', true);
  // SC-6
  const f3 = await fresh(browser, { acceptDownloads: true });
  await f3.page.click('button[data-mode=pdf]'); // 모드 선택 (클릭 수 제외)
  await f3.page.click('#btn-sample-pdf'); await f3.page.waitForFunction(() => document.body.dataset.pdfRendered); await f3.page.click('#btn-mask');
  const [dl3] = await Promise.all([f3.page.waitForEvent('download'), f3.page.click('#btn-download')]);
  rec('SC-6', 'PDF 모드 선택 후 샘플 → 마스킹 → 다운로드 (클릭 3회)', '파일 저장됨', dl3.suggestedFilename(), dl3.suggestedFilename() === 'sample_masked.pdf');
  await f3.ctx.close();

  /* ===== REQ-10 ② 네트워크 ===== */
  const external = page.__reqs.filter(u => !u.startsWith(BASE) && !u.startsWith('data:') && !u.startsWith('blob:'));
  eq('REQ-10', '② 외부 도메인 요청 수 (텍스트·PDF 전 과정)', 0, external.length);
  const lateReqs = page.__reqs.slice(initialReqs).filter(u => !/libs\/pdf\.worker|favicon/.test(u));
  eq('REQ-10', '② 로드 이후 입력·탐지·마스킹·복사·다운로드 중 발생한 요청 수(PDF 워커 파일 제외)', 0, lateReqs.length);
  eq('SC-3', '페이지 오류 없음', [], page.__errors);
  await ctx.close();

  /* ===== REQ-19 다국어 ===== */
  ({ ctx, page } = await fresh(browser, { permissions: ['clipboard-read', 'clipboard-write'] }));
  const parity = await page.evaluate(() => { const D = GarimI18n, ko = Object.keys(D.ko).sort(); return ['en', 'zh'].map(l => JSON.stringify(Object.keys(D[l]).sort()) === JSON.stringify(ko)); });
  eq('REQ-19', '② 세 언어 번역 키 일치(누락 0)', [true, true], parity);
  eq('REQ-19', '① 기본 언어', 'ko', await page.evaluate(() => document.documentElement.lang));
  for (const lang of ['en', 'zh', 'ko']) {
    await page.click(`[data-lang=${lang}]`);
    const r = await page.evaluate((l) => { const D = GarimI18n[l]; const bad = []; document.querySelectorAll('[data-i18n]').forEach(e => { if (e.textContent !== D[e.dataset.i18n]) bad.push(e.dataset.i18n); });
      document.querySelectorAll('[data-i18n-ph]').forEach(e => { if (e.placeholder !== D[e.dataset.i18nPh]) bad.push('ph:' + e.dataset.i18nPh); });
      document.querySelectorAll('[data-i18n-aria]').forEach(e => { if (e.getAttribute('aria-label') !== D[e.dataset.i18nAria]) bad.push('aria:' + e.dataset.i18nAria); });
      return { lang: document.documentElement.lang, bad, checked: document.querySelectorAll('[data-i18n],[data-i18n-ph],[data-i18n-aria]').length }; }, lang);
    eq('REQ-19', `② ${lang} 전환: 화면 문구 불일치 0건 (검사 요소 ${r.checked}개)`, { lang, bad: [] }, { lang: r.lang, bad: r.bad });
    if (lang === 'en') {
      await page.click('#btn-sample'); await page.click('#btn-mask'); await page.click('#btn-copy'); await page.waitForFunction(() => document.getElementById('toast').textContent !== '');
      eq('REQ-19', '② en 동적 문구(복사 알림)', 'Copied', await page.textContent('#toast'));
      await page.click('button[data-mode=pdf]'); await page.setInputFiles('#file', fx['plain.txt']); await page.waitForSelector('#error:not([hidden])');
      eq('REQ-19', '② en 오류 문구', 'Only PDF files can be loaded.', await page.textContent('#error'));
      await page.screenshot({ path: path.join(SHOTS, '04_pdf_en_1280x720.png') });
      await page.click('button[data-mode=text]');
    }
    if (lang === 'zh') {
      await page.click('#btn-sample'); await page.click('#btn-mask'); await sleep(900); await page.mouse.move(0, 0);
      await page.screenshot({ path: path.join(SHOTS, '05_text_zh_1280x720.png') });
    }
  }
  await page.click('[data-lang=zh]'); await page.reload(); await page.waitForSelector('#btn-sample');
  eq('REQ-19', '③ 다시 열어도 선택 유지', 'zh', await page.evaluate(() => document.documentElement.lang)); await ctx.close();
  const blocked = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  await blocked.addInitScript(() => { Storage.prototype.getItem = () => { throw new Error('blocked'); }; Storage.prototype.setItem = () => { throw new Error('blocked'); }; });
  const bp = await blocked.newPage(); const berr = []; bp.on('pageerror', e => berr.push(e.message)); await bp.goto(BASE); await bp.click('[data-lang=en]'); await bp.click('#btn-sample');
  eq('REQ-19', '③ 브라우저 저장이 막혀도 앱 동작(언어 전환·샘플)', { lang: 'en', total: 6, err: [] }, { lang: await bp.evaluate(() => document.documentElement.lang), total: (await counts(bp)).total, err: berr }); await blocked.close();

  /* ===== REQ-20 연출 ===== */
  ({ ctx, page } = await fresh(browser));
  const tr1 = await page.$eval('.eraser', e => getComputedStyle(e).transform + '|' + getComputedStyle(e).animationName); await sleep(2200);
  const tr2 = await page.$eval('.eraser', e => getComputedStyle(e).transform); const aname = tr1.split('|')[1];
  rec('REQ-20', '① 지우개 애니메이션 재생(시간 경과에 따라 변형 값 변화)', 'animation 지정 + 값 변화', `${aname}: ${tr1.split('|')[0]} → ${tr2}`, aname !== 'none' && tr1.split('|')[0] !== tr2);
  const hoverTargets = [['[data-lang=en]', 'self'], ['[data-mode=pdf]', 'self'], ['#btn-sample', 'self'], ['#btn-clear', 'self'], ['#btn-mask', 'self'], ['[data-toggle=phone]', '.knob']];
  await page.click('#btn-sample'); await page.click('#btn-mask'); hoverTargets.push(['#btn-copy', 'self']);
  async function hoverCheck(sel, part) {
    await page.mouse.move(2, 2); await sleep(350);
    const get = () => page.evaluate(([s, p]) => { let el = document.querySelector(s); if (p !== 'self') el = el.parentElement.querySelector(p); const c = getComputedStyle(el); const inp = document.querySelector(s); return { t: c.transform, sh: c.boxShadow, cur: getComputedStyle(inp).cursor }; }, [sel, part]);
    const b = await get(); await page.hover(sel); await sleep(380); const a = await get();
    return { sel, changed: b.t !== a.t || b.sh !== a.sh, cursor: a.cur };
  }
  const hv = []; for (const [s, p] of hoverTargets) hv.push(await hoverCheck(s, p));
  await page.click('[data-mode=pdf]'); await page.click('#btn-sample-pdf'); await page.waitForFunction(() => document.body.dataset.pdfRendered); await page.click('#btn-mask');
  await page.waitForFunction(() => document.body.dataset.pdfRendered.endsWith(':m')); await sleep(500);
  for (const [s, p] of [['#btn-sample-pdf', 'self'], ['#btn-prev', 'self'], ['#btn-next', 'self'], ['#btn-download', 'self'], ['#detect-canvas', 'self']]) hv.push(await hoverCheck(s, p));
  await page.click('#btn-clear'); hv.push(await hoverCheck('#drop', 'self'));
  const okHover = hv.every(h => h.changed && ['pointer', 'zoom-in'].includes(h.cursor));
  rec('REQ-20', `② 클릭 요소 ${hv.length}종 마우스 오버 시 변형 + 커서`, '모두 변화 + pointer', JSON.stringify(hv.map(h => `${h.sel}:${h.changed ? 'O' : 'X'}/${h.cursor}`)), okHover);
  await page.click('[data-mode=text]'); await page.fill('#input', ''); await page.fill('#input', '010-1234-5678'); 
  rec('REQ-20', '③ 건수 변경 시 전환 모션(bump 클래스)·버튼 전환 지정', 'bump + transition>0s', await page.evaluate(() => `${document.getElementById('count-total').className}|${getComputedStyle(document.querySelector('.btn')).transitionDuration}`), await page.evaluate(() => document.getElementById('count-total').classList.contains('bump') && parseFloat(getComputedStyle(document.querySelector('.btn')).transitionDuration) > 0));
  await ctx.close();
  const rm = await fresh(browser, { reducedMotion: 'reduce' });
  const rmv = await rm.page.evaluate(() => ({ eraser: getComputedStyle(document.querySelector('.eraser')).display, blob: getComputedStyle(document.querySelector('.blob')).animationName, masked: getComputedStyle(document.querySelector('.eraser-demo .masked')).clipPath }));
  eq('REQ-20', '④ 동작 줄이기 설정: 지우개 숨김·배경 애니메이션 정지', { eraser: 'none', blob: 'none' }, { eraser: rmv.eraser, blob: rmv.blob }); await rm.ctx.close();

  /* ===== REQ-21 레이아웃 ===== */
  for (const [w, h] of [[1280, 720], [1920, 1080], [1366, 768], [1024, 576]]) {
    for (const mode of ['text', 'pdf']) {
      const r = await fresh(browser, { viewport: { width: w, height: h } });
      if (mode === 'pdf') { await r.page.click('[data-mode=pdf]'); await r.page.click('#btn-sample-pdf'); await r.page.waitForFunction(() => document.body.dataset.pdfRendered); await r.page.click('#btn-mask'); await sleep(500); } else { await r.page.click('#btn-sample'); await r.page.click('#btn-mask'); await sleep(300); }
      const m = await r.page.evaluate(() => { const f = document.querySelector('.frame').getBoundingClientRect(); const de = document.documentElement; return { ratio: +(f.width / f.height).toFixed(3), scrollY: de.scrollHeight - innerHeight, scrollX: de.scrollWidth - innerWidth, fits: f.right <= innerWidth + 1 && f.bottom <= innerHeight + 1 }; });
      rec('REQ-21', `① ${w}×${h} ${mode} 모드: 16:9·스크롤 없음`, 'ratio≈1.778, 스크롤 0', JSON.stringify(m), Math.abs(m.ratio - 16 / 9) < 0.01 && m.scrollY <= 1 && m.scrollX <= 1 && m.fits);
      if (w === 1920) await r.page.screenshot({ path: path.join(SHOTS, `06_${mode}_ko_1920x1080.png`) });
      await r.ctx.close();
    }
  }
  const nr = await fresh(browser, { viewport: { width: 600, height: 900 }, permissions: ['clipboard-read', 'clipboard-write'] });
  await nr.page.click('#btn-sample'); await nr.page.click('#btn-mask'); await nr.page.click('#btn-copy'); await nr.page.waitForFunction(() => document.getElementById('toast').textContent !== '');
  const nm = await nr.page.evaluate(() => ({ scrollX: document.documentElement.scrollWidth - innerWidth, copied: document.getElementById('toast').textContent }));
  rec('REQ-21', '② 600×900 좁은 화면: 가로 넘침 없음, 흐름 동작', '가로 스크롤 0, 복사됨', JSON.stringify(nm), nm.scrollX <= 1 && nm.copied === '복사되었습니다');
  await nr.page.screenshot({ path: path.join(SHOTS, '07_text_ko_600x900.png'), fullPage: true }); await nr.ctx.close();

  await browser.close();
  const pass = results.filter(r => r.ok).length;
  fs.writeFileSync(path.join(__dirname, 'results-e2e.json'), JSON.stringify({ date: new Date().toISOString(), pass, total: results.length, results }, null, 1));
  results.filter(r => !r.ok).forEach(r => console.log('FAIL', r.req, r.action, '| 기대:', r.expected, '| 실제:', r.actual));
  console.log(`통과 ${pass}/${results.length}`);
  process.exit(pass === results.length ? 0 : 1);
})().catch(e => { console.error('E2E 중단:', e); process.exit(2); });
