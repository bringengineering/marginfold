/**
 * Marginfold engine — 주문 파일 × 정산 파일 결정적 대조 (서버 없음, 의존성 없음)
* 브라우저(<script> 인라인), Node(require), CLI, MCP가 같은 파일을 씁니다.
 *
 * 입력
 *   orders:      [[주문번호, 결제금액, 원가(선택,''=없음), 상태(선택)], ...]   (같은 주문번호 여러 줄 = 상품 줄, 합산)
 *   settlements: [[주문번호, 정산금액], ...]                                  (같은 주문번호 여러 줄 = 분할·환불·중복 가능, 합산)
 *   config:      { feeRatePct:'5.8', tolerance:'1', decimals:'0'|'2', adSpend:'0', payoutPct:'100' }
 *                payoutPct  = 1차 지급 비율(%). 기본 100. 쿠팡 주정산처럼 70% 먼저 주고 30% 유보면 70.
 *                             전액이 들어와도(합산 일치) 정상, 지급 비율만큼만 들어와 있으면 'held'(유보 대기, 이슈 아님)
 *                feeRatePct = "예상 차감률(%)". 마켓 수수료율을 이 도구가 정해 주지 않습니다. 사용자가 정산서로 확인한 값.
 *                tolerance  = 허용 오차(최소 화폐 단위. 원이면 1 = 1원).
 *
 * 돈은 전부 정수(최소 화폐 단위)로 계산합니다. 부동소수점 없음.
 * 예상 정산액 = 반올림(결제금액 × (100% − 차감률)), 주문(취소 제외 줄 합계) 단위로 한 번만 반올림.
 *
 * 상태: ok · split(분할 정산, 합계 일치) · held(유보 대기) · diff · duplicate · missing · orphan · canceled · canceled_paid
 *       이슈 = diff, duplicate, missing, orphan, canceled_paid
 *
 * 결과는 "다시 확인할 건"이지 "미지급 확정"이 아닙니다(정산 주기·쿠폰 분담·반품 시점 때문에 차이가 날 수 있음).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MarginfoldEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const clean = t => String(t ?? '').trim();
  // 휴대폰·이메일 모양은 주문번호/상태 칸에 있으면 개인정보 의심으로 건너뜀. 긴 숫자 주문번호 속 우연한 일치는 앞뒤 숫자 검사로 피함.
  const PII = /[\p{Cc}\p{Cf}]|(?<!\d)01[016789][ -]?\d{3,4}[ -]?\d{4}(?!\d)|\S+@\S+\.\S+/u;
  const CANCEL = /취소|반품|환불|철회|cancel|refund|return/i;
  const MAX_ROWS = 200000;
  const ISSUE = new Set(['diff', 'duplicate', 'missing', 'orphan', 'canceled_paid']);

  /** "1,234" "₩1,234" "1234원" "(1,234)" "-1,234" → 최소 화폐 단위 정수. 해석 불가면 null */
  function parseMoney(text, dec) {
    let s = clean(text).normalize('NFKC').replace(/[−–—]/g, '-');
    if (!s) return null;
    let neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }
    s = s.replace(/KRW|USD|원|₩|\$|\s/gi, '').replace(/,/g, '');
    if (s.startsWith('-')) { neg = !neg; s = s.slice(1); } else if (s.startsWith('+')) s = s.slice(1);
    const m = /^(\d{1,8})(?:\.(\d+))?$/.exec(s);
    if (!m) return null;
    const frac = m[2] || '';
    if (frac.length > dec && !/^0*$/.test(frac.slice(dec))) return null; // 허용 자릿수 밖 소수는 거부(조용히 자르지 않음)
    const minor = Number(m[1]) * 10 ** dec + (dec ? Number((frac + '00').slice(0, dec)) : 0);
    return neg ? -minor : minor;
  }

  /** "5.8" → 580 (1/100 %). 0~100%, 소수 둘째 자리까지. 아니면 null */
  function parseBp(text) {
    const s = clean(text);
    const m = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(s);
    if (!m) return null;
    const bp = Number(m[1]) * 100 + Number(((m[2] || '') + '00').slice(0, 2));
    return bp > 10000 ? null : bp;
  }

  /** 반올림(0.5 올림, 부호 대칭) 정수 나눗셈. d > 0 */
  function roundDiv(n, d) {
    const a = Math.floor((Math.abs(n) * 2 + d) / (2 * d));
    return n < 0 ? -a : a;
  }

  function expectedSettle(amount, feeBp) {
    return roundDiv(amount * (10000 - feeBp), 10000);
  }

  function fmtMoney(minor, dec) {
    const neg = minor < 0, a = Math.abs(minor);
    const major = dec ? Math.floor(a / 10 ** dec) : a;
    let s = String(major).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    if (dec) s += '.' + String(a % 10 ** dec).padStart(dec, '0');
    return (neg ? '-' : '') + s;
  }

  function fmtBp(bp) {
    if (bp === null || bp === undefined) return '-';
    const neg = bp < 0, a = Math.abs(bp);
    return (neg ? '-' : '') + Math.floor(a / 100) + '.' + String(a % 100).padStart(2, '0') + '%';
  }

  function readConfig(c) {
    const cfg = Object.assign({ feeRatePct: '', tolerance: '1', decimals: '0', adSpend: '0', payoutPct: '100' }, c || {});
    const issues = [];
    const dec = String(cfg.decimals).trim() === '2' ? 2 : String(cfg.decimals).trim() === '0' ? 0 : null;
    if (dec === null) issues.push({ table: 'config', i: -1, msg: 'decimals must be 0 or 2' });
    const feeBp = parseBp(cfg.feeRatePct);
    if (feeBp === null) issues.push({ table: 'config', i: -1, msg: 'feeRatePct must be 0~100 with up to 2 decimals' });
    const tol = /^\d{1,9}$/.test(clean(cfg.tolerance)) ? Number(clean(cfg.tolerance)) : null;
    if (tol === null) issues.push({ table: 'config', i: -1, msg: 'tolerance must be a non-negative integer (minor units)' });
    const payoutBp = parseBp(cfg.payoutPct);
    if (payoutBp === null || payoutBp <= 0) issues.push({ table: 'config', i: -1, msg: 'payoutPct must be above 0 and at most 100 (e.g. 70 for Coupang weekly settlement)' });
    let ad = 0;
    if (dec !== null && clean(cfg.adSpend) !== '') {
      ad = parseMoney(cfg.adSpend, dec);
      if (ad === null || ad < 0) { issues.push({ table: 'config', i: -1, msg: 'adSpend must be a non-negative amount' }); ad = 0; }
    }
    return { dec, feeBp, tol, ad, payoutBp, issues };
  }

  function reconcile(input) {
    const s = input || {};
    const cfg = readConfig(s.config);
    const issues = cfg.issues.slice();
    if (issues.length) return { ok: false, issues, lines: [], summary: null };
    const { dec, feeBp, tol, payoutBp } = cfg;
    const fail = (table, i, msg) => issues.push({ table, i, msg });

    const orderRows = Array.isArray(s.orders) ? s.orders : [];
    const setRows = Array.isArray(s.settlements) ? s.settlements : [];
    if (orderRows.length > MAX_ROWS || setRows.length > MAX_ROWS) {
      return { ok: false, issues: [{ table: 'config', i: -1, msg: `row limit ${MAX_ROWS} exceeded` }], lines: [], summary: null };
    }

    // ── 주문 읽기 ──
    const orders = new Map();
    orderRows.forEach((row, i) => {
      if (!Array.isArray(row) || row.length !== 4) return fail('orders', i, 'row must have 4 cells: id, amount, cost, status');
      const [id, a, c, st] = row.map(clean);
      if (!id || PII.test(id) || PII.test(st)) return fail('orders', i, 'missing id or personal-data-like value');
      const amount = parseMoney(a, dec);
      if (amount === null || amount < 0) return fail('orders', i, 'amount must be a non-negative number');
      let cost = null;
      if (c !== '') {
        cost = parseMoney(c, dec);
        if (cost === null || cost < 0) return fail('orders', i, 'cost must be a non-negative number or empty');
      }
      if (!orders.has(id)) orders.set(id, { id, lines: [], first: i });
      orders.get(id).lines.push({ amount, cost, canceled: CANCEL.test(st) });
    });

    // ── 정산 읽기 ──
    const sets = new Map();
    setRows.forEach((row, i) => {
      if (!Array.isArray(row) || row.length !== 2) return fail('settlements', i, 'row must have 2 cells: id, amount');
      const [id, a] = row.map(clean);
      if (!id || PII.test(id)) return fail('settlements', i, 'missing id or personal-data-like value');
      const amount = parseMoney(a, dec);
      if (amount === null) return fail('settlements', i, 'amount must be a number');
      if (!sets.has(id)) sets.set(id, { id, amounts: [], first: i });
      sets.get(id).amounts.push(amount);
    });

    const lines = [];
    const sum = a => a.reduce((n, x) => n + x, 0);
    const uniq = a => [...new Set(a)];

    for (const o of orders.values()) {
      const rows = sets.has(o.id) ? sets.get(o.id).amounts : [];
      const net = sum(rows);
      const active = o.lines.filter(l => !l.canceled);
      const base = { id: o.id, rows: rows.length, hasNegativeRow: rows.some(x => x < 0), cost: null };
      if (!active.length) {
        const bad = rows.length > 0 && Math.abs(net) > tol;
        lines.push({ ...base, status: bad ? 'canceled_paid' : 'canceled', orderAmount: 0, expected: 0, settled: net, diff: net });
        continue;
      }
      const orderAmount = sum(active.map(l => l.amount));
      const expected = expectedSettle(orderAmount, feeBp);
      const cost = active.every(l => l.cost !== null) ? sum(active.map(l => l.cost)) : null;
      let status;
      if (!rows.length) status = 'missing';
      else if (Math.abs(net - expected) <= tol) status = rows.length > 1 ? 'split' : 'ok';
      else if (rows.length > 1 && Math.abs(sum(uniq(rows)) - expected) <= tol) status = 'duplicate';
      else if (payoutBp < 10000 && Math.abs(net - roundDiv(orderAmount * (10000 - feeBp) * payoutBp, 100000000)) <= tol) status = 'held';
      else status = 'diff';
      lines.push({ ...base, status, orderAmount, expected, settled: net, diff: net - expected, cost });
    }

    for (const st of sets.values()) {
      if (orders.has(st.id)) continue;
      const net = sum(st.amounts);
      lines.push({ id: st.id, rows: st.amounts.length, hasNegativeRow: st.amounts.some(x => x < 0), cost: null,
        status: 'orphan', orderAmount: 0, expected: 0, settled: net, diff: net });
    }

    // ── 요약 ──
    const count = {}; for (const l of lines) count[l.status] = (count[l.status] || 0) + 1;
    const by = (...st) => lines.filter(l => st.includes(l.status));
    const matched = by('ok', 'split', 'diff', 'duplicate');
    const normal = by('ok', 'split', 'diff');
    const salesNormal = sum(normal.map(l => l.orderAmount));
    const settledNormal = sum(normal.map(l => l.settled));
    const costed = matched.filter(l => l.cost !== null);
    const profitRows = sum(costed.map(l => l.settled - l.cost));
    const salesCosted = sum(costed.map(l => l.orderAmount));
    const netProfit = profitRows - cfg.ad;
    const summary = {
      decimals: dec, feeBp, tolerance: tol,
      orderIds: orders.size, settlementIds: sets.size,
      count: { ok: 0, split: 0, diff: 0, duplicate: 0, missing: 0, orphan: 0, canceled: 0, canceled_paid: 0, held: 0, ...count },
      issueCount: lines.filter(l => ISSUE.has(l.status)).length,
      salesActive: sum(by('ok', 'split', 'diff', 'duplicate', 'missing', 'held').map(l => l.orderAmount)),
      payoutBp,
      heldReserve: sum(by('held').map(l => l.expected - l.settled)), // 유보 대기 중인 금액(아직 안 들어온 몫)
      expectedMatched: sum(matched.map(l => l.expected)),
      settledMatched: sum(matched.map(l => l.settled)),
      gapMatched: sum(matched.map(l => l.diff)),
      // 상태별 차이 합계(실제−예상). 중복·정산 없음·주문에 없는 정산이 한 숫자에 섞여 오해되지 않게 따로 둔다.
      diffBy: Object.fromEntries(['ok', 'split', 'diff', 'duplicate', 'missing', 'orphan', 'canceled', 'canceled_paid', 'held'].map(st => [st, sum(by(st).map(l => l.diff))])),
      missingExpected: sum(by('missing').map(l => l.expected)),
      orphanSettled: sum(by('orphan').map(l => l.settled)),
      canceledPaidSettled: sum(by('canceled_paid').map(l => l.settled)),
      effectiveFeeBp: salesNormal > 0 ? roundDiv((salesNormal - settledNormal) * 10000, salesNormal) : null,
      margin: {
        ordersWithCost: costed.length,
        ordersWithoutCost: matched.length - costed.length,
        sales: salesCosted, settled: sum(costed.map(l => l.settled)), cost: sum(costed.map(l => l.cost)),
        adSpend: cfg.ad, netProfit,
        marginBp: salesCosted > 0 ? roundDiv(netProfit * 10000, salesCosted) : null,
      },
    };
    return { ok: true, issues, lines, summary };
  }

  const STATUS_KO = {
    ok: '정상', split: '분할 정산(합계 일치)', diff: '금액 차이', duplicate: '중복 정산 의심', missing: '정산 없음',
    orphan: '주문 파일에 없는 정산', canceled: '취소(정산 없음/상쇄)', canceled_paid: '취소인데 정산됨', held: '유보 대기(지급 비율대로 입금)',
  };

  /** CSV 수식 주입 방지(= + - @ 로 시작하면 앞에 '). */
  function csvCell(x) {
    let v = String(x);
    if (/^[=+@-]/u.test(v.normalize('NFKC').replace(/[\s\p{Cf}]/gu, ''))) v = "'" + v;
    return '"' + v.replaceAll('"', '""') + '"';
  }

  function toCsv(result, opts) {
    const o = Object.assign({ onlyIssues: false }, opts), dec = result.summary.decimals;
    const head = ['주문번호', '상태', '결제금액(취소 제외)', '예상 정산액', '실제 정산액(합계)', '차이(실제-예상)', '정산 줄 수', '원가'];
    const out = [head.map(csvCell).join(',')];
    for (const l of result.lines) {
      if (o.onlyIssues && !ISSUE.has(l.status)) continue;
      out.push([l.id, STATUS_KO[l.status], fmtMoney(l.orderAmount, dec), fmtMoney(l.expected, dec), fmtMoney(l.settled, dec),
        fmtMoney(l.diff, dec), l.rows, l.cost === null ? '' : fmtMoney(l.cost, dec)].map(csvCell).join(','));
    }
    return out.join('\r\n');
  }

  /** 마켓 문의에 붙여 넣을 글. 단정하지 않고 "확인 요청"으로 씁니다. */
  function inquiryText(result, opts) {
    const o = Object.assign({ max: 30 }, opts), dec = result.summary.decimals;
    const iss = result.lines.filter(l => ISSUE.has(l.status));
    if (!iss.length) return '확인이 필요한 건이 없습니다.';
    const t = ['정산 내역 확인을 요청드립니다. 아래 주문은 제 주문 내역과 정산 내역을 대조했을 때 차이가 있어 사유를 알고 싶습니다.', ''];
    for (const l of iss.slice(0, o.max)) {
      t.push(`- 주문번호 ${l.id}: ${STATUS_KO[l.status]} · 예상 ${fmtMoney(l.expected, dec)} / 실제 ${fmtMoney(l.settled, dec)} (차이 ${fmtMoney(l.diff, dec)})`);
    }
    if (iss.length > o.max) t.push(`… 외 ${iss.length - o.max}건`);
    t.push('', `※ 예상 정산액은 제가 가정한 차감률 ${fmtBp(result.summary.feeBp)} 기준이며, 쿠폰 분담·정산 주기·반품 시점에 따라 달라질 수 있습니다.`);
    return t.join('\n');
  }

  /** 열 이름 추측: headers 배열과 [정규식...] 힌트 → 열 번호 또는 -1 (가장 앞에 오는 일치) */
  function guessColumn(headers, hints) {
    for (const re of hints) {
      const i = headers.findIndex(h => re.test(clean(h)));
      if (i >= 0) return i;
    }
    return -1;
  }

  const HINTS = {
    orderId: [/^(상품)?주문\s*번호$/, /주문\s*번호/, /order.?(id|no|number)/i, /^order$/i, /^name$/i],
    orderAmount: [/^(총\s*)?결제\s*금액$/, /결제\s*금액/, /주문\s*금액/, /판매\s*금액/, /상품\s*주문\s*금액/, /(order )?(total|amount)/i],
    cost: [/원가/, /매입가/, /cost/i],
    status: [/주문\s*상태/, /클레임/, /^(?!.*정산).*상태/, /financial.?status/i, /status/i],
    settleId: [/^(상품)?주문\s*번호$/, /주문\s*번호/, /order.?(id|no|number)/i, /^order$/i],
    currency: [/^currency$/i, /^통화$/, /통화\s*(단위|코드)/],
    presentCurrency: [/presentment.?currency/i],
    settleAmount: [/^정산\s*금액$/, /^net$/i, /정산\s*(예정\s*)?금액/, /정산\s*액/, /입금\s*(예정\s*)?금액/, /payout|net|settle/i],
  };

  return { reconcile, parseMoney, parseBp, roundDiv, expectedSettle, fmtMoney, fmtBp, toCsv, inquiryText, guessColumn, HINTS, STATUS_KO, ISSUE, csvCell };
});
