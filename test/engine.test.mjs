import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const E = createRequire(import.meta.url)('../engine.cjs');

const cfg = (o = {}) => ({ feeRatePct: '5.8', tolerance: '1', decimals: '0', adSpend: '0', ...o });
const run = (orders, settlements, c) => E.reconcile({ orders, settlements, config: cfg(c) });
const line = (r, id) => r.lines.find(l => l.id === id);

// ───────── 금액 해석 ─────────
test('parseMoney: 쉼표·원·괄호·마이너스', () => {
  assert.equal(E.parseMoney('1,234', 0), 1234);
  assert.equal(E.parseMoney('₩1,234원', 0), 1234);
  assert.equal(E.parseMoney('(1,234)', 0), -1234);
  assert.equal(E.parseMoney('-1,234', 0), -1234);
  assert.equal(E.parseMoney('−1,234', 0), -1234); // 유니코드 마이너스
  assert.equal(E.parseMoney('84780.0', 0), 84780); // 0만 있는 소수는 허용
  assert.equal(E.parseMoney('12.34', 2), 1234);
  assert.equal(E.parseMoney('12.3', 2), 1230);
  assert.equal(E.parseMoney('12', 2), 1200);
});
test('parseMoney: 자릿수 밖 소수·글자·빈칸은 null (조용히 자르지 않음)', () => {
  assert.equal(E.parseMoney('12.5', 0), null);
  assert.equal(E.parseMoney('12.345', 2), null);
  assert.equal(E.parseMoney('abc', 0), null);
  assert.equal(E.parseMoney('', 0), null);
  assert.equal(E.parseMoney('1e5', 0), null);
  assert.equal(E.parseMoney('123456789', 0), null); // 9자리(1억 이상)는 거부
});
test('parseBp / roundDiv / expectedSettle', () => {
  assert.equal(E.parseBp('5.8'), 580);
  assert.equal(E.parseBp('5.85'), 585);
  assert.equal(E.parseBp('100'), 10000);
  assert.equal(E.parseBp('100.01'), null);
  assert.equal(E.parseBp('-1'), null);
  assert.equal(E.parseBp(''), null);
  assert.equal(E.roundDiv(5, 10), 1); // 0.5 → 올림
  assert.equal(E.roundDiv(-5, 10), -1); // 부호 대칭
  assert.equal(E.roundDiv(4, 10), 0);
  assert.equal(E.expectedSettle(90000, 580), 84780); // 시장조사 문서의 예시와 동일
});

// ───────── 분류 ─────────
test('조사 문서 예시: 90,000원 · 5.8% → 예상 84,780, 실제 82,176 → 차이 -2,604', () => {
  const r = run([['A', '90000', '', '']], [['A', '82176']]);
  const l = line(r, 'A');
  assert.equal(l.status, 'diff');
  assert.equal(l.expected, 84780);
  assert.equal(l.diff, -2604);
});
test('ok / missing / orphan', () => {
  const r = run([['A', '90000', '', ''], ['B', '10000', '', '']], [['A', '84780'], ['Z', '5000']]);
  assert.equal(line(r, 'A').status, 'ok');
  assert.equal(line(r, 'B').status, 'missing');
  assert.equal(line(r, 'B').diff, -9420);
  assert.equal(line(r, 'Z').status, 'orphan');
  assert.equal(r.summary.issueCount, 2);
});
test('허용 오차 경계: 1원 차이는 ok, 2원 차이는 diff', () => {
  assert.equal(line(run([['A', '90000', '', '']], [['A', '84781']]), 'A').status, 'ok');
  assert.equal(line(run([['A', '90000', '', '']], [['A', '84782']]), 'A').status, 'diff');
  assert.equal(line(run([['A', '90000', '', '']], [['A', '84782']], { tolerance: '2' }), 'A').status, 'ok');
});
test('분할 정산(합계 일치)은 split, 중복 정산은 duplicate', () => {
  const split = run([['A', '90000', '', '']], [['A', '40000'], ['A', '44780']]);
  assert.equal(line(split, 'A').status, 'split');
  const dup = run([['A', '90000', '', '']], [['A', '84780'], ['A', '84780']]);
  assert.equal(line(dup, 'A').status, 'duplicate');
  assert.equal(line(dup, 'A').diff, 84780);
  // 반으로 나뉜 두 줄이 우연히 같은 금액이어도 합계가 맞으면 중복이 아니라 split
  const halves = run([['A', '90000', '', '']], [['A', '42390'], ['A', '42390']]);
  assert.equal(line(halves, 'A').status, 'split');
});
test('같은 주문번호 여러 줄은 합산, 취소 줄은 제외', () => {
  const r = run([['A', '60000', '', ''], ['A', '30000', '', '취소'], ['B', '1000', '', '']], [['A', '56520'], ['B', '942']]);
  const a = line(r, 'A');
  assert.equal(a.orderAmount, 60000);
  assert.equal(a.expected, 56520);
  assert.equal(a.status, 'ok');
});
test('전부 취소: 정산 없음/상쇄는 canceled, 정산이 남아 있으면 canceled_paid', () => {
  const r = run([['A', '1000', '', '반품완료'], ['B', '1000', '', '취소'], ['C', '1000', '', '환불'], ['D', '1000', '', 'refund']],
    [['B', '942'], ['C', '942'], ['C', '-942']]);
  assert.equal(line(r, 'A').status, 'canceled');
  assert.equal(line(r, 'B').status, 'canceled_paid');
  assert.equal(line(r, 'C').status, 'canceled'); // 정산 후 환수로 0
  assert.equal(line(r, 'D').status, 'canceled');
  assert.equal(r.summary.canceledPaidSettled, 942);
});
test('환불 줄이 있는데 주문은 정상 상태: diff + hasNegativeRow', () => {
  const r = run([['A', '90000', '', '']], [['A', '84780'], ['A', '-84780']]);
  assert.equal(line(r, 'A').status, 'diff');
  assert.equal(line(r, 'A').hasNegativeRow, true);
});

// ───────── 요약·마진 ─────────
test('요약: 실제 평균 차감률과 순마진', () => {
  const r = run(
    [['A', '100000', '60000', ''], ['B', '50000', '30000', ''], ['C', '20000', '', '']],
    [['A', '94200'], ['B', '46000'], ['C', '18840']],
    { adSpend: '3000' });
  const s = r.summary;
  assert.equal(s.count.ok, 2); assert.equal(s.count.diff, 1);
  // 정상 매칭(ok+split+diff) 매출 170,000 / 정산 159,040 → 실제 차감률 6.447…% → 645bp
  assert.equal(s.effectiveFeeBp, 645);
  // 원가 있는 주문 A,B: 정산 140,200 − 원가 90,000 = 50,200 − 광고 3,000 = 47,200, 매출 150,000 → 31.47%
  assert.equal(s.margin.ordersWithCost, 2);
  assert.equal(s.margin.ordersWithoutCost, 1);
  assert.equal(s.margin.netProfit, 47200);
  assert.equal(s.margin.marginBp, 3147);
});
test('소수 2자리(센트) 계산', () => {
  const r = run([['A', '100.00', '', '']], [['A', '94.20']], { decimals: '2' });
  assert.equal(line(r, 'A').expected, 9420);
  assert.equal(line(r, 'A').status, 'ok');
  assert.equal(E.fmtMoney(9420, 2), '94.20');
  assert.equal(E.fmtMoney(-5, 2), '-0.05');
});

// ───────── 입력 검증 ─────────
test('설정 오류는 ok:false', () => {
  assert.equal(E.reconcile({ orders: [], settlements: [], config: cfg({ feeRatePct: '' }) }).ok, false);
  assert.equal(E.reconcile({ orders: [], settlements: [], config: cfg({ feeRatePct: '120' }) }).ok, false);
  assert.equal(E.reconcile({ orders: [], settlements: [], config: cfg({ decimals: '1' }) }).ok, false);
  assert.equal(E.reconcile({ orders: [], settlements: [], config: cfg({ tolerance: '-1' }) }).ok, false);
});
test('나쁜 줄은 건너뛰고 issues에 남김(조용히 합계에 넣지 않음)', () => {
  const r = run([['A', 'abc', '', ''], ['B', '1000', '', ''], ['', '1000', '', ''], ['E', '-5', '', ''], ['F', '1', 'x', '']], [['B', 'zz'], ['B', '942']]);
  assert.equal(r.ok, true);
  assert.equal(r.issues.length, 5);
  assert.equal(r.lines.length, 1);
  assert.equal(line(r, 'B').status, 'ok');
});
test('개인정보 모양(전화·이메일)이 든 번호 칸은 건너뜀, 긴 숫자 주문번호는 통과', () => {
  const r = run([['010-1234-5678', '1000', '', ''], ['a@b.co', '1000', '', ''], ['2026011234567890', '1000', '', ''], ['X', '1000', '', '010-9999-8888']], []);
  assert.equal(r.issues.length, 3);
  assert.deepEqual(r.lines.map(l => l.id), ['2026011234567890']);
});
test('칸 개수가 틀리면 거부', () => {
  const r = E.reconcile({ orders: [['A', '1000']], settlements: [['A']], config: cfg() });
  assert.equal(r.issues.length, 2);
});

// ───────── 내보내기 ─────────
test('CSV 수식 주입 방지 + 이슈만 내보내기', () => {
  const r = run([['=CMD()', '1000', '', ''], ['B', '1000', '', '']], [['B', '942']]);
  const csv = E.toCsv(r);
  assert.match(csv, /"'=CMD\(\)"/);
  assert.equal(E.toCsv(r, { onlyIssues: true }).split('\r\n').length, 2); // 머리글 + missing 1줄
});
test('문의문: 단정하지 않는 말투, 상한 적용', () => {
  const orders = [], sets = [];
  for (let i = 0; i < 40; i++) orders.push([`O${i}`, '1000', '', '']);
  const t = E.inquiryText(run(orders, sets), { max: 30 });
  assert.match(t, /확인을 요청/);
  assert.match(t, /외 10건/);
  assert.match(t, /5\.80%/);
  assert.equal(E.inquiryText(run([['A', '1000', '', '']], [['A', '942']])), '확인이 필요한 건이 없습니다.');
});
test('guessColumn', () => {
  const h = ['번호', '상품주문번호', '결제금액', '정산예정금액', '주문상태'];
  assert.equal(E.guessColumn(h, E.HINTS.orderId), 1);
  assert.equal(E.guessColumn(h, E.HINTS.orderAmount), 2);
  assert.equal(E.guessColumn(h, E.HINTS.settleAmount), 3);
  assert.equal(E.guessColumn(h, E.HINTS.status), 4);
  assert.equal(E.guessColumn(h, E.HINTS.cost), -1);
});

// ───────── 독립 참조 구현과 무작위 교차 검산 ─────────
// 엔진과 다른 방식: BigInt, Map 없이 filter 반복, 분류 규칙을 처음부터 다시 구현.
function reference(orders, settlements, feePct100, tol) {
  const ids = [];
  for (const r of orders) if (!ids.includes(r[0])) ids.push(r[0]);
  const out = [];
  for (const id of ids) {
    const mine = orders.filter(r => r[0] === id).filter(r => !/취소|반품|환불|철회|cancel|refund|return/i.test(r[3]));
    const setl = settlements.filter(r => r[0] === id).map(r => BigInt(r[1]));
    const net = setl.reduce((a, b) => a + b, 0n);
    if (mine.length === 0) {
      const bad = setl.length > 0 && (net < 0n ? -net : net) > BigInt(tol);
      out.push({ id, status: bad ? 'canceled_paid' : 'canceled', settled: net });
      continue;
    }
    const amt = mine.reduce((a, r) => a + BigInt(r[1]), 0n);
    const exp = (amt * BigInt(10000 - feePct100) * 2n + 10000n) / 20000n; // amt ≥ 0 이므로 floor == 반올림
    const abs = x => (x < 0n ? -x : x);
    let status;
    if (setl.length === 0) status = 'missing';
    else if (abs(net - exp) <= BigInt(tol)) status = setl.length > 1 ? 'split' : 'ok';
    else {
      const distinct = setl.filter((x, i) => setl.indexOf(x) === i).reduce((a, b) => a + b, 0n);
      status = setl.length > 1 && abs(distinct - exp) <= BigInt(tol) ? 'duplicate' : 'diff';
    }
    out.push({ id, status, expected: exp, settled: net, diff: net - exp });
  }
  const sids = [];
  for (const r of settlements) if (!sids.includes(r[0]) && !ids.includes(r[0])) sids.push(r[0]);
  for (const id of sids) {
    out.push({ id, status: 'orphan', settled: settlements.filter(r => r[0] === id).reduce((a, r) => a + BigInt(r[1]), 0n) });
  }
  return out;
}

function mulberry32(a) {
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

test('무작위 400판: 엔진 == 독립 참조 구현, 그리고 불변식', () => {
  const rnd = mulberry32(20261216);
  const pick = (n) => Math.floor(rnd() * n);
  const statuses = ['', '', '', '배송중', '취소', '반품완료'];
  const seenStatus = new Set();
  for (let trial = 0; trial < 400; trial++) {
    const fee = pick(2500); // 0~24.99% (1/100 % 단위)
    const tol = pick(4);
    const nIds = 1 + pick(14);
    const orders = [], settlements = [];
    for (let i = 0; i < pick(25); i++) orders.push([`O${pick(nIds)}`, String(pick(300000)), '', statuses[pick(statuses.length)]]);
    for (let i = 0; i < pick(25); i++) {
      const id = pick(5) === 0 ? `Z${pick(4)}` : `O${pick(nIds)}`;
      let amt = pick(300000);
      if (pick(4) === 0 && orders.length) { // 정답에 가까운 값(경계·중복 유도)
        const o = orders[pick(orders.length)]; amt = Number(E.expectedSettle(Number(o[1]), fee)) + pick(5) - 2;
        if (pick(3) === 0) { settlements.push([o[0], String(amt)]); } // 같은 금액 한 줄 더 → 중복 유도
      }
      if (pick(6) === 0) amt = -amt;
      settlements.push([id, String(amt)]);
      if (pick(5) === 0 && orders.length) { // 중복 정산: 예상 정산액과 같은 줄이 두 번
        const o = orders[pick(orders.length)], e = String(E.expectedSettle(Number(o[1]), fee));
        settlements.push([o[0], e], [o[0], e]);
      }
      if (pick(5) === 0 && orders.length) { // 분할 정산: 두 줄 합계가 예상 정산액(오차 ±tol 이내)
        const o = orders[pick(orders.length)];
        const total = Number(E.expectedSettle(Number(o[1]), fee)) + pick(2 * tol + 1) - tol, a = pick(Math.abs(total) + 1);
        settlements.push([o[0], String(a)], [o[0], String(total - a)]);
      }
    }
    const feeStr = `${Math.floor(fee / 100)}.${String(fee % 100).padStart(2, '0')}`;
    const r = E.reconcile({ orders, settlements, config: cfg({ feeRatePct: feeStr, tolerance: String(tol) }) });
    assert.equal(r.ok, true, `trial ${trial}`);
    assert.equal(r.issues.length, 0, `trial ${trial}: ${JSON.stringify(r.issues)}`);
    r.lines.forEach(l => seenStatus.add(l.status));
    const ref = reference(orders, settlements, fee, tol);
    assert.equal(r.lines.length, ref.length, `trial ${trial}: line count`);
    ref.forEach((x, i) => {
      const l = r.lines[i];
      assert.equal(l.id, x.id, `trial ${trial} line ${i} id`);
      assert.equal(l.status, x.status, `trial ${trial} ${x.id}: status ${l.status} vs ${x.status}`);
      assert.equal(BigInt(l.settled), x.settled, `trial ${trial} ${x.id}: settled`);
      if (x.expected !== undefined) {
        assert.equal(BigInt(l.expected), x.expected, `trial ${trial} ${x.id}: expected`);
        assert.equal(BigInt(l.diff), x.diff, `trial ${trial} ${x.id}: diff`);
      }
    });
    // 불변식 1: 주문번호·정산번호는 정확히 한 줄에만 나온다(분할 누락·이중 집계 없음)
    const seen = new Set(r.lines.map(l => l.id));
    assert.equal(seen.size, r.lines.length);
    const allIds = new Set([...orders.map(o => o[0]), ...settlements.map(s => s[0])]);
    assert.deepEqual([...seen].sort(), [...allIds].sort());
    // 불변식 2: 모든 정산 줄의 합 == 줄별 settled 의 합 (돈이 사라지거나 생기지 않는다)
    const totalSettle = settlements.reduce((a, s) => a + Number(s[1]), 0);
    assert.equal(r.lines.reduce((a, l) => a + l.settled, 0), totalSettle, `trial ${trial}: 정산 합계 보존`);
    // 불변식 3: 요약의 건수 합 == 줄 수, gapMatched == 매칭 줄 diff 합
    assert.equal(Object.values(r.summary.count).reduce((a, b) => a + b, 0), r.lines.length);
    const m = r.lines.filter(l => ['ok', 'split', 'diff', 'duplicate'].includes(l.status));
    assert.equal(r.summary.gapMatched, m.reduce((a, l) => a + l.diff, 0));
    assert.equal(r.summary.settledMatched - r.summary.expectedMatched, r.summary.gapMatched);
    // 불변식 4: 상태별 차이 합계를 모두 더하면 (정산 합계 − 예상 합계)와 같다
    const expAll = r.lines.reduce((a, l) => a + l.expected, 0);
    assert.equal(Object.values(r.summary.diffBy).reduce((a, b) => a + b, 0), totalSettle - expAll, `trial ${trial}: diffBy 합`);
  }
  // 무작위 데이터가 모든 상태를 실제로 만들어 냈는지(시험이 빈 껍데기가 아님)
  for (const st of ['ok', 'split', 'diff', 'duplicate', 'missing', 'orphan', 'canceled', 'canceled_paid']) {
    assert.ok(seenStatus.has(st), `무작위 시험이 ${st} 를 한 번도 만들지 못함`);
  }
});
