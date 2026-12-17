/**
 * 표 읽기 도우미 — CSV 바이트 해석(UTF-8/BOM/EUC-KR) · 따옴표 CSV 파서 · 머리글 줄 찾기 · 열 연결 → 엔진 입력.
 * 브라우저와 Node가 같이 씁니다. 파일을 어디로도 보내지 않습니다.
 * (xlsx 읽기는 브라우저 앱(app.html)에서 fflate로 처리)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./engine.cjs'));
  else root.MarginfoldTabular = factory(root.MarginfoldEngine);
})(typeof self !== 'undefined' ? self : this, function (E) {
  'use strict';

  function decodeCsvBytes(buf) {
    const bytes = new Uint8Array(buf);
    if (bytes.length >= 3 && bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return new TextDecoder('utf-8').decode(bytes.subarray(3));
    try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); }
    catch { return new TextDecoder('euc-kr').decode(bytes); }
  }

  function parseCsvText(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\r') { if (text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(r => r.some(c => String(c ?? '').trim() !== ''));
  }

  /** 앞 10줄 중 힌트에 가장 많이 맞는 줄을 머리글로 본다(맨 위 제목·안내 줄 건너뛰기). */
  function detectHeaderRow(rows, hintLists) {
    let best = 0, bestHits = -1;
    for (let i = 0; i < Math.min(rows.length, 10); i++) {
      const hits = hintLists.filter(h => E.guessColumn(rows[i] || [], h) >= 0).length;
      if (hits > bestHits) { best = i; bestHits = hits; }
    }
    return best;
  }

  const ORDER_KEYS = ['orderId', 'orderAmount', 'cost', 'status'];
  const SETTLE_KEYS = ['settleId', 'settleAmount', 'currency', 'presentCurrency'];

  function guessMap(headers, keys) {
    const m = {}; for (const k of keys) m[k] = E.guessColumn(headers, E.HINTS[k]); return m;
  }

  /**
   * 표 + 열 연결 → 엔진 입력 줄. 연결한 열만 꺼내므로 이름·주소·연락처 칸은 엔진까지 가지 않습니다.
   * map 값은 열 번호(없으면 -1). 필수 열이 -1이면 throw.
   */
  function toOrderRows(rows, headerRow, map) {
    if (map.orderId < 0 || map.orderAmount < 0) throw Error('주문 파일: 주문번호·결제금액 열을 연결하세요.');
    return rows.slice(headerRow + 1).map(r => [r[map.orderId] ?? '', r[map.orderAmount] ?? '', map.cost >= 0 ? (r[map.cost] ?? '') : '', map.status >= 0 ? (r[map.status] ?? '') : ''])
      .filter(r => r.some(c => String(c).trim() !== ''));
  }
  /** 통화 열이 연결돼 있고 값이 둘 이상이거나(정산 파일 안에서 섞임), 주문 통화≠정산 통화인 줄이 있으면 대조를 멈춘다. */
  function assertSingleCurrency(body, map) {
    const norm = v => String(v ?? '').trim().toUpperCase();
    if (map.currency >= 0) {
      const set = new Set(body.map(r => norm(r[map.currency])).filter(Boolean));
      if (set.size > 1) throw Error(`단일 통화만 지원합니다. 정산 파일에 통화가 섞여 있어(${[...set].sort().join(', ')}) 대조를 멈췄습니다. 통화별로 파일을 나눠 따로 대조하세요.`);
    }
    if (map.currency >= 0 && map.presentCurrency >= 0) {
      const diff = body.find(r => norm(r[map.presentCurrency]) && norm(r[map.currency]) && norm(r[map.presentCurrency]) !== norm(r[map.currency]));
      if (diff) throw Error(`단일 통화만 지원합니다. 고객 결제 통화(${norm(diff[map.presentCurrency])})와 정산 통화(${norm(diff[map.currency])})가 다른 줄이 있어 대조를 멈췄습니다.`);
    }
  }
  function toSettleRows(rows, headerRow, map) {
    if (map.settleId < 0 || map.settleAmount < 0) throw Error('정산 파일: 주문번호·정산금액 열을 연결하세요.');
    const body = rows.slice(headerRow + 1).filter(r => r.some(c => String(c ?? '').trim() !== ''));
    assertSingleCurrency(body, map);
    return body.map(r => [r[map.settleId] ?? '', r[map.settleAmount] ?? '']).filter(r => r.some(c => String(c).trim() !== ''));
  }

  return { decodeCsvBytes, parseCsvText, detectHeaderRow, guessMap, toOrderRows, toSettleRows, ORDER_KEYS, SETTLE_KEYS };
});
