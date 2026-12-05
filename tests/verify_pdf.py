"""마스킹된 PDF 검증: 원본의 글자 위치(문자 단위)를 기준으로, 가려야 할 글자의 잉크가 모두 가려졌는지(≥98%), 남겨야 할 글자와 비대상 값의 잉크는 보존됐는지(가림 ≤10%·≤2%) 확인한다.
사용: python3 tests/verify_pdf.py 원본.pdf 마스킹.pdf 결과.json"""
import sys, json, warnings
warnings.filterwarnings("ignore")
import pymupdf
from PIL import Image
orig, masked, out = sys.argv[1:4]
CASES = [('010-1234-5678', [(4, 8)]), ('010 9876 5432', [(4, 8)]), ('minji.kim@example.com', [(1, 9)]),
         ('team-lead@sample.co.kr', [(1, 9)]), ('900101-1234567', [(7, 14)]), ('4111 1111 1111 1111', [(0, 14)])]
DISTRACT = ['02-123-4567', '991301-1234567', '4111-1111-1111-1112']
NAVY = (11, 31, 77); Z = 2.0
od, md = pymupdf.open(orig), pymupdf.open(masked)
res = {'pages_original': len(od), 'pages_masked': len(md), 'cases': [], 'distractors': [], 'ok': True}

def lines(page):
    for b in page.get_text('rawdict')['blocks']:
        for l in b.get('lines', []):
            chars = [(c['c'], c['bbox']) for s in l['spans'] for c in s['chars']]
            if chars: yield chars

def ink_hidden_fraction(orig_img, masked_img, bbox):
    """원본에서 글자 잉크(어두운 픽셀)였던 위치 중, 마스킹 결과에서 가림색으로 덮인 비율"""
    x0, y0, x1, y1 = [int(round(v * Z)) for v in bbox]
    x0, y0 = max(x0, 0), max(y0, 0); x1, y1 = min(x1, orig_img.width), min(y1, orig_img.height)
    if x1 <= x0 or y1 <= y0: return None
    o = orig_img.crop((x0, y0, x1, y1)).convert('L').getdata()
    m = masked_img.crop((x0, y0, x1, y1)).getdata(); ink = hid = 0
    for lo, (r, g, b) in zip(o, m):
        if lo < 140:
            ink += 1
            if abs(r - NAVY[0]) < 12 and abs(g - NAVY[1]) < 12 and abs(b - NAVY[2]) < 12: hid += 1
    return None if ink == 0 else hid / ink

for pi in range(min(len(od), len(md))):
    pix = md[pi].get_pixmap(matrix=pymupdf.Matrix(Z, Z), alpha=False)
    img = Image.frombytes('RGB', (pix.width, pix.height), pix.samples)
    po = od[pi].get_pixmap(matrix=pymupdf.Matrix(Z, Z), alpha=False)
    oimg = Image.frombytes('RGB', (po.width, po.height), po.samples)
    for chars in lines(od[pi]):
        text = ''.join(c for c, _ in chars)
        for lit, rngs in CASES:
            at = text.find(lit)
            if at < 0: continue
            masked_idx = {i for a, b in rngs for i in range(a, b)}
            cover, keep = [], []
            for i, ch in enumerate(lit):
                if ch == ' ': continue
                f = ink_hidden_fraction(oimg, img, chars[at + i][1])
                if f is None: continue
                (cover if i in masked_idx else keep).append(f)
            ok = (min(cover) >= 0.98 if cover else True) and (max(keep) <= 0.1 if keep else True)
            res['cases'].append({'page': pi + 1, 'literal': lit, 'min_masked_coverage': round(min(cover), 3) if cover else None,
                                 'max_kept_coverage': round(max(keep), 3) if keep else None, 'ok': ok})
            res['ok'] &= ok
        for lit in DISTRACT:
            at = text.find(lit)
            if at < 0: continue
            fr = max(f for f in (ink_hidden_fraction(oimg, img, chars[at + i][1]) for i, ch in enumerate(lit) if ch != ' ') if f is not None)
            ok = fr < 0.02
            res['distractors'].append({'page': pi + 1, 'literal': lit, 'max_coverage': round(fr, 3), 'ok': ok}); res['ok'] &= ok
res['ok'] &= res['pages_original'] == res['pages_masked'] and len(res['cases']) == len(CASES)
json.dump(res, open(out, 'w'), ensure_ascii=False, indent=1)
print(json.dumps({'ok': res['ok'], 'cases': len(res['cases']), 'distractors': len(res['distractors'])}, ensure_ascii=False))
