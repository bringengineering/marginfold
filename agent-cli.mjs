#!/usr/bin/env node
// Marginfold CLI — 주문 × 정산 대조. 서버 없음, 네트워크 안 씀.
//  1) JSON:  echo '{"orders":[["A","90000","",""]],"settlements":[["A","82176"]],"config":{"feeRatePct":"5.8"}}' | node agent-cli.mjs
//  2) CSV:   node agent-cli.mjs --orders 주문.csv --settlements 정산.csv --fee 5.8 [--tolerance 1] [--ad 0] [--decimals 0] [--payout 100] [--all] [--format json|csv|text]
import { E, shape, loadCsvPair } from './agent-core.mjs';

const argv = process.argv.slice(2);
const opt = n => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined; };
const flag = n => argv.includes('--' + n);
if (flag('help') || flag('h')) {
  console.log('사용법: node agent-cli.mjs --orders 주문.csv --settlements 정산.csv --fee 5.8 [--tolerance 1] [--ad 0] [--decimals 0|2] [--payout 70] [--all] [--format json|csv|text]\n   또는 stdin 으로 JSON {orders, settlements, config}');
  process.exit(0);
}
let input, mapping;
try {
  if (opt('orders') && opt('settlements')) {
    const d = loadCsvPair(opt('orders'), opt('settlements'));
    mapping = d.mapping;
    input = { orders: d.orders, settlements: d.settlements, config: { feeRatePct: opt('fee') ?? '', tolerance: opt('tolerance') ?? '1', decimals: opt('decimals') ?? '0', adSpend: opt('ad') ?? '0', payoutPct: opt('payout') ?? '100' } };
  } else {
    let raw = ''; for await (const c of process.stdin) raw += c;
    input = JSON.parse(raw || '{}');
  }
} catch (e) { console.error('입력 오류: ' + e.message); process.exit(2); }

const result = E.reconcile(input);
const fmt = opt('format') || 'json';
if (!result.ok) { console.error(JSON.stringify({ ok: false, issues: result.issues })); process.exit(1); }
if (fmt === 'csv') console.log(E.toCsv(result, { onlyIssues: !flag('all') }));
else if (fmt === 'text') console.log(E.inquiryText(result));
else console.log(JSON.stringify({ ...shape(result, { includeOk: flag('all'), limit: flag('all') ? 200000 : 200 }), ...(mapping ? { columnMapping: mapping } : {}) }, null, 2));
process.exit(result.summary.issueCount ? 3 : 0); // 0=차이 없음 3=확인할 건 있음 (스크립트에서 쓰기 쉽게)
