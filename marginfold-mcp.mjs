#!/usr/bin/env node
/**
 * Marginfold MCP 서버 (JSON-RPC 2.0 / stdio, 의존성 없음). 네트워크를 쓰지 않습니다.
 * 도구:
 *  - marginfold_reconcile        행 배열을 받아 주문×정산 대조 (계산은 결정적 엔진이 하고, 모델은 숫자를 계산하지 않습니다)
 *  - marginfold_reconcile_files  로컬 CSV 두 개의 경로를 받아 같은 일을 함 (.csv 만, 20MB 이하)
 *  - marginfold_validate         설정·행 형식만 점검
 */
import readline from 'node:readline';
import { E, shape, loadCsvPair } from './agent-core.mjs';

const CONFIG_SCHEMA = {
  type: 'object',
  description: 'feeRatePct: 예상 차감률(%) — 사용자가 정산서로 확인한 값을 쓰세요(추측 금지). tolerance: 허용 오차(최소 화폐 단위, 기본 1). decimals: "0"(원) 또는 "2"(센트). adSpend: 광고비 합계(선택). payoutPct: 1차 지급 비율(%), 기본 "100". 쿠팡 주정산처럼 70%만 먼저 지급되면 "70"(그 비율만큼만 입금된 건은 held=유보 대기로 분류, 문제 아님).',
  properties: { feeRatePct: { type: 'string' }, tolerance: { type: 'string' }, decimals: { type: 'string', enum: ['0', '2'] }, adSpend: { type: 'string' }, payoutPct: { type: 'string' } },
  required: ['feeRatePct'],
};
const TOOLS = [
  {
    name: 'marginfold_reconcile',
    description: '주문 내역과 마켓 정산 내역을 주문번호로 대조해 정상·금액 차이·정산 없음·중복·주문에 없는 정산·취소인데 정산됨을 분류하고, 실제 평균 차감률과 순마진을 계산합니다. 결정적 계산(정수, 부동소수점 없음)이라 수백 줄에서도 모델이 숫자를 틀리지 않습니다. 결과는 "다시 확인할 건"이며 미지급 확정이 아닙니다.',
    inputSchema: {
      type: 'object',
      properties: {
        orders: { type: 'array', description: '[주문번호, 결제금액, 원가(없으면 ""), 상태(없으면 "")] 배열. 같은 주문번호 여러 줄은 합산. 상태에 취소/반품/환불이 있으면 그 줄은 제외. 이름·전화·주소는 넣지 마세요.' },
        settlements: { type: 'array', description: '[주문번호, 정산금액] 배열. 환불·차감은 음수.' },
        config: CONFIG_SCHEMA,
        include_ok: { type: 'boolean', description: 'true면 정상 줄도 포함(기본: 확인할 건만)' },
      },
      required: ['orders', 'settlements', 'config'],
    },
  },
  {
    name: 'marginfold_reconcile_files',
    description: '로컬 CSV 두 개(주문·정산)의 경로를 받아 머리글 이름으로 열을 자동 추측해 같은 대조를 합니다. 사용한 열 연결을 columnMapping 으로 돌려주니 맞는지 확인하세요. 열이 안 잡히면 marginfold_reconcile 로 행을 직접 넘기세요.',
    inputSchema: {
      type: 'object',
      properties: { orders_path: { type: 'string' }, settlements_path: { type: 'string' }, config: CONFIG_SCHEMA, include_ok: { type: 'boolean' } },
      required: ['orders_path', 'settlements_path', 'config'],
    },
  },
  {
    name: 'marginfold_validate',
    description: '계산 없이 설정값과 행 형식(칸 수, 금액 해석, 개인정보 모양)만 점검합니다.',
    inputSchema: { type: 'object', properties: { orders: { type: 'array' }, settlements: { type: 'array' }, config: CONFIG_SCHEMA }, required: ['config'] },
  },
];

function call(name, a) {
  if (name === 'marginfold_reconcile') return shape(E.reconcile({ orders: a.orders, settlements: a.settlements, config: a.config }), { includeOk: !!a.include_ok });
  if (name === 'marginfold_reconcile_files') {
    const d = loadCsvPair(String(a.orders_path), String(a.settlements_path));
    return { ...shape(E.reconcile({ orders: d.orders, settlements: d.settlements, config: a.config }), { includeOk: !!a.include_ok }), columnMapping: d.mapping };
  }
  if (name === 'marginfold_validate') {
    const r = E.reconcile({ orders: a.orders || [], settlements: a.settlements || [], config: a.config });
    return { ok: r.ok && r.issues.length === 0, issueCount: r.issues.length, issues: r.issues };
  }
  return undefined;
}

const send = m => process.stdout.write(JSON.stringify(m) + '\n');
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', line => {
  if (!line.trim()) return;
  let req; try { req = JSON.parse(line); } catch { return; }
  const { id, method, params } = req;
  if (method === 'initialize') return send({ jsonrpc: '2.0', id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'marginfold-mcp', version: '0.1.0' } } });
  if (method === 'notifications/initialized') return;
  if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
  if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
  if (method === 'tools/call') {
    try {
      const out = call(params?.name, params?.arguments || {});
      if (out === undefined) return send({ jsonrpc: '2.0', id, error: { code: -32602, message: `Unknown tool: ${params?.name}` } });
      return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }] } });
    } catch (e) {
      return send({ jsonrpc: '2.0', id, result: { isError: true, content: [{ type: 'text', text: String(e.message) }] } });
    }
  }
  if (id !== undefined) send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
});
