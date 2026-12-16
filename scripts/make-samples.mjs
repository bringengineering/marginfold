// 합성 견본 생성 (가상 데이터 · 실제 마켓 양식 아님). 이상 건을 일부러 심어 정답 건수를 시험에서 확인한다.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'samples');
const FEE = 580; // 5.80%
const exp = a => Math.floor((a * (10000 - FEE) * 2 + 10000) / 20000);
let seed = 7; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const names = ['가상 면 티셔츠', '가상 머그컵', '가상 에코백', '가상 텀블러', '가상 노트', '가상 케이블', '가상 파우치'];
const orders = [['주문번호', '상품명', '주문상태', '결제금액', '원가', '수취인']];
const sets = [['주문번호', '정산예정금액', '정산일']];
const N = 120; const plan = {};
for (let i = 1; i <= N; i++) {
  const id = `S${String(2026120000 + i)}`;
  const amt = (Math.floor(rnd() * 90) + 10) * 1000;
  const cost = Math.round(amt * (0.35 + rnd() * 0.25) / 100) * 100;
  let status = '배송완료', kind = 'ok';
  if (i % 17 === 0) { kind = 'missing'; }
  else if (i % 13 === 0) { kind = 'diff'; }          // 쿠폰 분담 등으로 정산이 적음
  else if (i % 19 === 0) { kind = 'duplicate'; }
  else if (i % 23 === 0) { kind = 'split'; }
  else if (i % 29 === 0) { kind = 'canceled'; status = '취소완료'; }
  else if (i % 31 === 0) { kind = 'canceled_paid'; status = '반품완료'; }
  plan[id] = kind;
  orders.push([id, names[i % names.length], status, amt, cost, '가상수취인']);
  const e = exp(amt), d = '2026-12-1' + (i % 9);
  if (kind === 'ok') sets.push([id, e, d]);
  if (kind === 'diff') sets.push([id, e - 2600 - (i % 5) * 100, d]);
  if (kind === 'duplicate') sets.push([id, e, d], [id, e, d]);
  if (kind === 'split') { const a = Math.floor(e / 2); sets.push([id, a, d], [id, e - a, d]); }
  if (kind === 'canceled_paid') sets.push([id, e, d]);
}
sets.push(['S2026129001', 15000, '2026-12-18'], ['S2026129002', 42300, '2026-12-18']); // 주문 파일에 없는 정산
const csv = rows => rows.map(r => r.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replaceAll('"', '""')}"` : c).join(',')).join('\r\n') + '\r\n';
writeFileSync(join(dir, '견본_주문.csv'), '﻿' + csv(orders));
writeFileSync(join(dir, '견본_정산_utf8.csv'), '﻿' + csv(sets));
writeFileSync(join(dir, '견본_정산_euckr_원본.csv'), csv(sets)); // 아래 iconv로 EUC-KR 변환본을 만든다
const tally = {}; for (const k of Object.values(plan)) tally[k] = (tally[k] || 0) + 1;
tally.orphan = 2;
writeFileSync(join(dir, '견본_정답.json'), JSON.stringify({ feeRatePct: '5.8', tolerance: '1', 심은_건수: tally }, null, 1));
console.log(tally);
