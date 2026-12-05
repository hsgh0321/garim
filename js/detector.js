/* 가림(Garim) 탐지 엔진 — 화면과 분리된 순수 JS. 브라우저와 Node 모두에서 동작. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GarimDetector = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var TYPES = ['phone', 'email', 'rrn', 'card'];
  var PRIORITY = { rrn: 0, card: 1, phone: 2, email: 3 };

  function luhn(digits) {
    var sum = 0, alt = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var n = digits.charCodeAt(i) - 48;
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n; alt = !alt;
    }
    return sum % 10 === 0;
  }

  function validDate(yy, mm, dd, g) {
    var century = (g === 1 || g === 2 || g === 5 || g === 6) ? 1900 : 2000;
    var y = century + yy;
    var d = new Date(Date.UTC(y, mm - 1, dd));
    return d.getUTCFullYear() === y && d.getUTCMonth() === mm - 1 && d.getUTCDate() === dd;
  }

  // 각 규칙: 정규식, 추가 검증(check), 가릴 구간(spans, 매치 문자열 기준 상대 위치)
  var RULES = {
    rrn: {
      re: function () { return /(?<!\d)(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])([- ]?)([1-8])(\d{6})(?!\d)/g; },
      check: function (m) { return validDate(+m[1], +m[2], +m[3], +m[5]); },
      spans: function (m) { return [[m[0].length - 7, m[0].length]]; }
    },
    card: {
      re: function () { return /(?<!\d)(\d{4})([- ]?)(\d{4})\2(\d{4})\2(\d{4})(?!\d)/g; },
      check: function (m) { return luhn(m[1] + m[3] + m[4] + m[5]); },
      spans: function (m) { return [[0, 12 + 2 * m[2].length]]; }
    },
    phone: {
      re: function () { return /(?<!\d)(01[016789])([- ]?)(\d{3,4})([- ]?)(\d{4})(?!\d)/g; },
      check: function () { return true; },
      spans: function (m) { var s = m[1].length + m[2].length; return [[s, s + m[3].length]]; }
    },
    email: {
      re: function () { return /[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,}/g; },
      check: function () { return true; },
      spans: function (m) { var L = m[0].indexOf('@'); return L <= 1 ? [[0, L]] : [[1, L]]; }
    }
  };

  function defaultEnabled() { return { phone: true, email: true, rrn: true, card: true }; }

  /** 텍스트에서 개인정보를 찾는다. 겹치면 우선순위(주민번호>카드>전화>이메일)로 하나만 남긴다. */
  function detect(text, enabled) {
    enabled = enabled || defaultEnabled();
    var found = [];
    TYPES.forEach(function (type) {
      if (enabled[type] === false) return;
      var rule = RULES[type], re = rule.re(), m;
      while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (!rule.check(m)) continue;
        var spans = rule.spans(m).map(function (s) { return [m.index + s[0], m.index + s[1]]; });
        found.push({ type: type, start: m.index, end: m.index + m[0].length, text: m[0], maskSpans: spans });
      }
    });
    found.sort(function (a, b) {
      return PRIORITY[a.type] - PRIORITY[b.type] || (b.end - b.start) - (a.end - a.start) || a.start - b.start;
    });
    var accepted = [];
    found.forEach(function (c) {
      var overlap = accepted.some(function (a) { return c.start < a.end && a.start < c.end; });
      if (!overlap) accepted.push(c);
    });
    accepted.sort(function (a, b) { return a.start - b.start; });
    return accepted;
  }

  /** 가림 구간의 글자를 *로 바꾼다. 숫자 유형은 구분 문자(-, 공백)를 유지한다. */
  function maskText(text, matches) {
    var chars = text.split('');
    matches.forEach(function (m) {
      m.maskSpans.forEach(function (s) {
        for (var i = s[0]; i < s[1]; i++) {
          if (m.type !== 'email' && (chars[i] === '-' || chars[i] === ' ')) continue;
          chars[i] = '*';
        }
      });
    });
    return chars.join('');
  }

  function summarize(matches) {
    var out = { phone: 0, email: 0, rrn: 0, card: 0, total: 0 };
    matches.forEach(function (m) { out[m.type]++; out.total++; });
    return out;
  }

  return { TYPES: TYPES, detect: detect, maskText: maskText, summarize: summarize, luhn: luhn, defaultEnabled: defaultEnabled };
});
