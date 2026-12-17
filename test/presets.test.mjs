// 공식 도움말에서 직접 읽은 열 이름·규칙으로 만든 시험 (출처·확인일은 docs/열맞춤표.md)
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../engine.cjs');
const T = require('../tabular.cjs');

// Shopify 공식 도움말(확인 2026-12-17)의 거래 CSV 열 이름 순서 그대로
const SHOPIFY_SETTLE = ['Transaction Date','Type','Order','Card Brand','Card Source','Payout Status','Payout Date','Payout ID','Available On','Amount','Fee','Net','Checkout','Payment Method Name','Presentment Amount','Presentment Currency','Currency'];
// 아래 주문 파일 열은 공식 확인 아님(추정): Shopify 주문 내보내기
const SHOPIFY_ORDERS = ['Name','Email','Financial Status','Paid at','Fulfillment Status','Total'];

test('Shopify 정산 CSV: Net을 정산금액으로, Order를 주문번호로 (Payout Status/Date에 속지 않음)', () => {
  const m = T.guessMap(SHOPIFY_SETTLE, T.SETTLE_KEYS);
  assert.equal(SHOPIFY_SETTLE[m.settleAmount], 'Net');
  assert.equal(SHOPIFY_SETTLE[m.settleId], 'Order');
});
test('Shopify 주문 열(추정): Name/Total/Financial Status', () => {
  const m = T.guessMap(SHOPIFY_ORDERS, T.ORDER_KEYS);
  assert.equal(SHOPIFY_ORDERS[m.orderId], 'Name');
  assert.equal(SHOPIFY_ORDERS[m.orderAmount], 'Total');
  assert.equal(SHOPIFY_ORDERS[m.status], 'Financial Status');
});
test('네이버 도움말 용어: 정산기준금액이 아니라 정산금액을 고른다', () => {
  const h = ['상품주문번호','정산기준일','정산예정일','정산상태','정산기준금액','수수료','정산금액'];
  const m = T.guessMap(h, T.SETTLE_KEYS);
  assert.equal(h[m.settleId], '상품주문번호');
  assert.equal(h[m.settleAmount], '정산금액');
});
test('네이버 규칙: 구매확정 후 취소는 −정산금액 줄이 생김 → 합산 0이면 취소(문제 아님)', () => {
  // 도움말 예시: 정산기준금액 1,000 − 수수료 100 = 900, 취소 시 −900
  const r = E.reconcile({
    orders: [['N1','1000','','구매확정'], ['N2','1000','','취소완료'], ['N3','1000','','취소완료']],
    settlements: [['N1','900'], ['N2','900'], ['N2','-900']],
    config: { feeRatePct: '10' },
  });
  const by = Object.fromEntries(r.lines.map(l => [l.id, l.status]));
  assert.equal(by.N1, 'ok');
  assert.equal(by.N2, 'canceled');      // +900 −900 = 0
  assert.equal(by.N3, 'canceled');      // 정산 전 취소: 정산 줄 없음
  const bad = E.reconcile({ orders: [['N4','1000','','취소완료']], settlements: [['N4','900']], config: { feeRatePct: '10' } });
  assert.equal(bad.lines[0].status, 'canceled_paid');
});
test('Shopify 규칙: refund 줄(음수)이 charge와 같은 Order에 합산된다', () => {
  const r = E.reconcile({
    orders: [['#1001','10000','','refunded'], ['#1002','10000','','paid']],
    settlements: [['#1001','9700'], ['#1001','-9700'], ['#1002','9700']],
    config: { feeRatePct: '3' },
  });
  const by = Object.fromEntries(r.lines.map(l => [l.id, l.status]));
  assert.equal(by['#1001'], 'canceled');
  assert.equal(by['#1002'], 'ok');
});
test('쿠팡 주정산 70% 지급: 그대로 넣으면 금액 차이로 잡힘(알려진 한계, 문서화)', () => {
  // 쿠팡 개발자센터: 주정산 지급액=정산대상액의 70%, 나머지 30%는 유보
  const r = E.reconcile({ orders: [['C1','10000','','']], settlements: [['C1','6300']], config: { feeRatePct: '10' } });
  assert.equal(r.lines[0].status, 'diff');
  // 유보분이 나중에 들어와 합쳐지면 정상
  const r2 = E.reconcile({ orders: [['C1','10000','','']], settlements: [['C1','6300'], ['C1','2700']], config: { feeRatePct: '10' } });
  assert.equal(r2.lines[0].status, 'split'); // 여러 줄 합산이 맞음 = 문제 아님
});

// ───────── 쿠팡 주정산 유보(payoutPct) ─────────
const cfg70 = { feeRatePct: '10', payoutPct: '70' };
test('유보: 70%만 들어온 건은 held(이슈 아님), 요약에 유보 대기 몫이 나온다', () => {
  const r = E.reconcile({ orders: [['C1','10000','',''], ['C2','10000','','']], settlements: [['C1','6300'], ['C2','6300']], config: cfg70 });
  assert.deepEqual(r.lines.map(l => l.status), ['held', 'held']);
  assert.equal(r.summary.issueCount, 0);
  assert.equal(r.summary.count.held, 2);
  assert.equal(r.summary.heldReserve, 2 * (9000 - 6300));
});
test('유보: 전액(합산 일치)·유보분 추가 입금은 정상, 엉뚱한 금액은 여전히 diff', () => {
  const r = E.reconcile({ orders: [['A','10000','',''], ['B','10000','',''], ['D','10000','','']],
    settlements: [['A','9000'], ['B','6300'], ['B','2700'], ['D','6000']], config: cfg70 });
  const by = Object.fromEntries(r.lines.map(l => [l.id, l.status]));
  assert.equal(by.A, 'ok'); assert.equal(by.B, 'split'); assert.equal(by.D, 'diff');
});
test('유보: 기본(100%)에서는 70% 입금이 그대로 diff, 정산 없음은 유보여도 missing', () => {
  const a = E.reconcile({ orders: [['C1','10000','','']], settlements: [['C1','6300']], config: { feeRatePct: '10' } });
  assert.equal(a.lines[0].status, 'diff');
  const b = E.reconcile({ orders: [['C1','10000','','']], settlements: [], config: cfg70 });
  assert.equal(b.lines[0].status, 'missing');
});
test('유보: 반올림은 주문 단위로 한 번만 (정수 계산, 허용오차 0)', () => {
  // 3333 × 0.9 × 0.7 = 2099.79 → 2100
  const r = E.reconcile({ orders: [['R','3333','','']], settlements: [['R','2100']], config: { feeRatePct: '10', payoutPct: '70', tolerance: '0' } });
  assert.equal(r.lines[0].status, 'held');
  const r2 = E.reconcile({ orders: [['R','3333','','']], settlements: [['R','2099']], config: { feeRatePct: '10', payoutPct: '70', tolerance: '0' } });
  assert.equal(r2.lines[0].status, 'diff');
});
test('유보: payoutPct 값 검증(0·101·글자는 설정 오류)', () => {
  for (const bad of ['0', '101', 'abc', '']) {
    const r = E.reconcile({ orders: [], settlements: [], config: { feeRatePct: '10', payoutPct: bad } });
    assert.equal(r.ok, false, bad);
  }
});
test('유보: 취소·고아·분류 합계 불변식(held 포함 줄 수 = 주문+고아)', () => {
  const r = E.reconcile({ orders: [['H','10000','',''], ['X','500','','취소'], ['Y','1000','','']], settlements: [['H','6300'], ['Z','50']], config: cfg70 });
  const total = Object.values(r.summary.count).reduce((a, b) => a + b, 0);
  assert.equal(total, r.lines.length);
  assert.equal(r.lines.length, 4);
});

// ───────── 통화 섞임 ─────────
const SH = ['Transaction Date','Type','Order','Payout Status','Amount','Fee','Net','Presentment Amount','Presentment Currency','Currency'];
const row = (o, net, pc, c) => ['2026-12-01','charge',o,'paid','100','3',net,'100',pc,c];
test('통화: 한 파일에 USD·EUR가 섞이면 대조를 멈춘다(단일 통화만 지원 경고)', () => {
  const rows = [SH, row('#1','97','USD','USD'), row('#2','90','EUR','EUR')];
  const m = T.guessMap(SH, T.SETTLE_KEYS);
  assert.equal(SH[m.currency], 'Currency'); assert.equal(SH[m.presentCurrency], 'Presentment Currency');
  assert.throws(() => T.toSettleRows(rows, 0, m), /단일 통화만 지원.*EUR, USD/);
});
test('통화: 고객 결제 통화와 정산 통화가 다른 줄이 있으면 멈춘다', () => {
  const rows = [SH, row('#1','97','USD','USD'), row('#2','80','GBP','USD')];
  assert.throws(() => T.toSettleRows(rows, 0, T.guessMap(SH, T.SETTLE_KEYS)), /단일 통화만 지원.*GBP.*USD/);
});
test('통화: 모두 같은 통화면(대소문자·공백 차이 포함) 통과, 통화 열이 없으면 검사 안 함', () => {
  const ok = [SH, row('#1','97','USD','USD'), row('#2','97',' usd','usd ')];
  assert.equal(T.toSettleRows(ok, 0, T.guessMap(SH, T.SETTLE_KEYS)).length, 2);
  const H2 = ['Order','Net'];
  assert.equal(T.toSettleRows([H2, ['#1','97'], ['#2','90']], 0, T.guessMap(H2, T.SETTLE_KEYS)).length, 2);
});
test('통화: 통화 값이 빈 줄은 무시(환불·조정 줄에 비는 경우)', () => {
  const rows = [SH, row('#1','97','USD','USD'), row('#2','97','','')];
  assert.equal(T.toSettleRows(rows, 0, T.guessMap(SH, T.SETTLE_KEYS)).length, 2);
});

test('유보: 정확히 .5인 경계는 올림(나눗셈 기준이 1이라도 틀리면 잡힘)', () => {
  // 50 × 0.9 × 0.7 = 31.5 → 올림
  const exp = String(Math.round(50 * 63 / 100 + 1e-9));
  const r = E.reconcile({ orders: [['E','50','','']], settlements: [['E', exp]], config: { feeRatePct: '10', payoutPct: '70', tolerance: '0' } });
  assert.equal(r.lines[0].status, 'held');
});
