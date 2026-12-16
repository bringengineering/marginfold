// CLI와 MCP가 같이 쓰는 에이전트용 결과 모양. 계산은 전부 engine.js 가 한다(이 파일은 모양만 바꾼다).
import { createRequire } from 'node:module';
import { readFileSync, statSync } from 'node:fs';
import { extname } from 'node:path';
const require = createRequire(import.meta.url);
export const E = require('./engine.cjs');
export const T = require('./tabular.cjs');

/** 금액은 모두 "최소 화폐 단위 정수"(원이면 원). 사람이 읽는 표시는 text 필드에. */
export function shape(result, { includeOk = false, limit = 200 } = {}) {
  if (!result.ok) return { ok: false, issues: result.issues };
  const dec = result.summary.decimals;
  const lines = result.lines.filter(l => includeOk || E.ISSUE.has(l.status));
  return {
    ok: true,
    unit: dec === 0 ? 'minor units = 1 currency unit (e.g. KRW)' : 'minor units = 1/100 currency unit (e.g. cents)',
    note: '차이는 "다시 확인할 건"이지 미지급 확정이 아닙니다. 예상 정산액은 사용자가 준 차감률 가정에 따른 값입니다.',
    summary: result.summary,
    text: {
      effectiveFee: E.fmtBp(result.summary.effectiveFeeBp), assumedFee: E.fmtBp(result.summary.feeBp),
      gapMatched: E.fmtMoney(result.summary.gapMatched, dec), missingExpected: E.fmtMoney(result.summary.missingExpected, dec),
      orphanSettled: E.fmtMoney(result.summary.orphanSettled, dec), netProfit: E.fmtMoney(result.summary.margin.netProfit, dec),
      margin: E.fmtBp(result.summary.margin.marginBp),
    },
    lines: lines.slice(0, limit).map(l => ({ ...l, statusKo: E.STATUS_KO[l.status] })),
    linesOmitted: Math.max(0, lines.length - limit),
    rowIssues: result.issues,
  };
}

/** CSV 두 개(경로) → 엔진 입력. 열은 머리글 이름으로 자동 추측하고, 쓴 연결을 결과에 돌려준다. */
export function loadCsvPair(ordersPath, settlementsPath) {
  const read = p => {
    if (extname(p).toLowerCase() !== '.csv') throw Error(`.csv 파일만 읽습니다: ${p}`);
    if (statSync(p).size > 20_000_000) throw Error('20MB 이하 CSV만 읽습니다.');
    return T.parseCsvText(T.decodeCsvBytes(readFileSync(p)));
  };
  const o = read(ordersPath), s = read(settlementsPath);
  const oh = T.detectHeaderRow(o, [E.HINTS.orderId, E.HINTS.orderAmount]);
  const sh = T.detectHeaderRow(s, [E.HINTS.settleId, E.HINTS.settleAmount]);
  const om = T.guessMap(o[oh] || [], T.ORDER_KEYS), sm = T.guessMap(s[sh] || [], T.SETTLE_KEYS);
  return {
    orders: T.toOrderRows(o, oh, om), settlements: T.toSettleRows(s, sh, sm),
    mapping: {
      orders: Object.fromEntries(Object.entries(om).map(([k, i]) => [k, i < 0 ? null : o[oh][i]])),
      settlements: Object.fromEntries(Object.entries(sm).map(([k, i]) => [k, i < 0 ? null : s[sh][i]])),
    },
  };
}
