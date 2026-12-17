# Marginfold — 주문 × 정산 대조기 (로컬 MVP)

> 상태: **로컬 저장소 전용. GitHub·배포·npm·결제 연결 없음** (대표 승인 전).
> 시장조사 근거: `~/apps/_research/2026-12-platform/시장조사.md`

주문 파일과 마켓 정산 파일을 주문번호로 건별 대조해 **정산 없음 · 금액 차이 · 중복 의심 · 주문에 없는 정산 · 취소인데 정산됨**을 찾고, 실제 평균 차감률과 순마진을 계산합니다. 서버 없음(브라우저 전용, CSP로 네트워크 차단) + MCP + CLI.

## 파일
| 파일 | 역할 |
|---|---|
| `engine.cjs` | **계산은 여기 한 곳.** 정수 연산, 의존성 0. 브라우저·CLI·MCP 공유 |
| `tabular.cjs` | CSV 해석(UTF-8/BOM/EUC-KR), 머리글 줄 탐지, 열 연결 |
| `app.html` | 작업 화면(빌드 산출물: 엔진·fflate·견본 인라인). `node scripts/build.mjs` |
| `index.html` | 랜딩(가격은 **가정** 표시) |
| `agent-cli.mjs` / `marginfold-mcp.mjs` / `agent-core.mjs` | CLI / MCP(stdio) / 공통 결과 모양 |
| `test/` | 시험 23개: 단위 + 견본 종단 + **독립 참조 구현과 무작위 400판 교차 검산** |
| `samples/` | 합성(가상) 견본. 이상 건 수는 `견본_정답.json` |

## 쓰는 법
```bash
npm test                      # = node --test test/
node scripts/build.mjs        # app.html 다시 만들기 (엔진/템플릿 고친 뒤 꼭)
open app.html                 # 작업 화면 (#demo 를 붙이면 견본이 바로 로드)
node agent-cli.mjs --orders samples/견본_주문.csv --settlements samples/견본_정산_euckr.csv --fee 5.8 --format text
echo '{"orders":[["A","90000","",""]],"settlements":[["A","82176"]],"config":{"feeRatePct":"5.8"}}' | node agent-cli.mjs
```
CLI 종료 코드: 0=차이 없음 · 3=확인할 건 있음 · 1/2=입력 오류.

MCP 설정: `{"mcpServers":{"marginfold":{"command":"node","args":["<경로>/marginfold-mcp.mjs"]}}}` — 도구 `marginfold_reconcile`, `marginfold_reconcile_files`(.csv만, 20MB 이하), `marginfold_validate`.

## 계산 규칙 (engine.cjs 머리말에도 있음)
- 예상 정산액 = 반올림(주문금액 × (100% − 차감률)), **주문 단위로 한 번** 반올림(0.5 올림). 취소·반품·환불 글자가 있는 상태의 줄은 제외.
- 같은 주문번호의 여러 주문 줄은 합산, 여러 정산 줄도 합산.
- 상태: `ok`·`split`(분할, 합계 일치)·`diff`·`duplicate`(같은 금액 줄을 하나만 남기면 맞음)·`missing`·`orphan`·`canceled`·`canceled_paid`·`held`(유보 대기).
- 1차 지급 비율(`payoutPct`, 기본 100): 쿠팡 주정산처럼 70%만 먼저 들어오면 70으로. 지급 비율만큼만 들어온 건은 `held`(문제 아님), 전액·합산 일치는 정상. CLI `--payout 70`.
- 통화: 정산 파일에 통화 열이 있고 값이 섞이거나 고객 결제 통화와 다르면 대조를 멈춤(단일 통화만 지원). 마켓별 열 맞춤은 `docs/열맞춤표.md`.
- 차감률은 **기본값 없음**(사용자가 정산서로 확인). 금액 해석이 안 되는 줄·칸 수가 틀린 줄·전화/이메일 모양이 든 번호 칸은 **조용히 넣지 않고 issues로 보고**.

## 한계 / 미검증 (솔직히)
- 쿠팡·스마트스토어 **실제 정산 파일 양식은 한 번도 못 봤다.** 열 이름 추측은 일반 한글 머리글 기준이고, 시험은 합성 견본뿐. 실파일로 확인 필요(대표 승인 후 사람이 파일 제공).
- 마켓별 정산 규칙(쿠폰 분담, 부분 취소, 정산 시차)은 모델링하지 않음. 그래서 결과는 "다시 확인할 건".
- 부가세·소득세 계산 안 함. 세무 판단 아님.
- 브라우저 종단 시험은 ego-browser로 1회 수행(견본·EUC-KR CSV·xlsx·네트워크 차단). 자동화 시험 코드로 남기진 않음.
- 가격(무료 + $19 팩)은 **가정**. 앱은 현재 전 기능 무료, 결제 코드 없음.
- 엑셀이 긴 주문번호를 숫자로 저장하면 15자리 넘는 부분이 깨짐 → 텍스트로 저장.

## 다음 후보 (우선순위 순)
1. 실제 쿠팡·스마트스토어·Shopify·Etsy 정산 파일로 프리셋 검증(열 이름·부호 규칙).
2. 해외 Payout CSV 수수료 분해 프리셋(Etsy 오프사이트 광고비 등).
3. Orderfold 와 랜딩 교차 링크, 발주서 vs 거래명세서 대조(Billfold 후보) 모듈.
