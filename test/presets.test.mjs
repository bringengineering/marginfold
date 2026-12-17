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
