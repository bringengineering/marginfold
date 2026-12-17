import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../engine.cjs'), T = require('../tabular.cjs');
const S = new URL('../samples/', import.meta.url);
const truth = JSON.parse(readFileSync(new URL('견본_정답.json', S), 'utf8'));

function load(orderFile, settleFile) {
  const o = T.parseCsvText(T.decodeCsvBytes(readFileSync(new URL(orderFile, S))));
  const s = T.parseCsvText(T.decodeCsvBytes(readFileSync(new URL(settleFile, S))));
  const oh = T.detectHeaderRow(o, [E.HINTS.orderId, E.HINTS.orderAmount]);
  const sh = T.detectHeaderRow(s, [E.HINTS.settleId, E.HINTS.settleAmount]);
  const om = T.guessMap(o[oh], T.ORDER_KEYS), sm = T.guessMap(s[sh], T.SETTLE_KEYS);
  return { o, om, sm, orders: T.toOrderRows(o, oh, om), settlements: T.toSettleRows(s, sh, sm) };
}

for (const f of ['견본_정산_utf8.csv', '견본_정산_euckr.csv']) {
  test(`견본(${f}): 심어 둔 이상 건 수를 정확히 찾는다`, () => {
    const d = load('견본_주문.csv', f);
    assert.deepEqual(d.om, { orderId: 0, orderAmount: 3, cost: 4, status: 2 }); // 열 이름 자동 추측
    assert.deepEqual(d.sm, { settleId: 0, settleAmount: 1, currency: -1, presentCurrency: -1 });
    // 연결하지 않은 열(상품명·수취인)은 엔진 입력에 없다
    assert.ok(d.orders.every(r => r.length === 4 && !r.join('|').includes('가상수취인')));
    const r = E.reconcile({ orders: d.orders, settlements: d.settlements, config: { feeRatePct: truth.feeRatePct, tolerance: truth.tolerance, decimals: '0', adSpend: '0' } });
    assert.equal(r.ok, true); assert.equal(r.issues.length, 0);
    assert.deepEqual(r.summary.count, { held: 0, ...truth['심은_건수'] }); // 기본 지급비율 100%라 유보(held)는 0
    assert.equal(r.summary.issueCount, 9 + 7 + 6 + 2 + 3);
  });
}
test('EUC-KR 파일을 UTF-8로 잘못 읽지 않는다(머리글이 한글로 보인다)', () => {
  const s = T.parseCsvText(T.decodeCsvBytes(readFileSync(new URL('견본_정산_euckr.csv', S))));
  assert.equal(s[0][0], '주문번호');
});
