# 전사 소명 인사이트 파이프라인 설계 (초안)

상태: 제안. 이 파일은 **새 문서**이고 기존 파일을 바꾸지 않는다. 백엔드·AI·프론트가 같은 계약으로 연결하기 위한 기준이다.
프론트 화면은 `frontend/src/insight-demo/`에 있고 백엔드 조회 API(`/api/v1/insight`)만 읽는다. (폴더 이름을 `data`로 쓰면 루트 `.gitignore`의 `Data/` 규칙에 걸려 커밋에서 빠지므로 `source/`를 쓴다.)

## 1. 원칙
- 숫자(금액·개월 수·영향·방향)는 **백엔드(코드)가 확정 데이터로 계산**한다. AI는 글을 읽고 비교하고 설명 문장·질문 초안만 쓴다. 판단·원인 추측 문장은 쓰지 않는다.
- **저장·권한·감사는 백엔드(Spring)**가 맡는다. AI 서버는 상태를 저장하지 않는 계산 서비스(임베딩, 비교, 설명)다.
- 소명 원문은 RDS 원본(`review_explanation`)을 그대로 쓴다. 벡터는 **파생 색인**이고 언제든 다시 만들 수 있다. pgvector·별도 벡터 DB는 쓰지 않는다(`real[]` 일반 배열).
- 공식 신호는 **월간 master가 실제로 발행됐을 때** 만든다. 소명 제출·수락만으로 공식 신호를 만들지 않는다.
- 새 데이터가 많아지고 다양해져도 같은 구조가 돌도록 모든 단계를 **ID로 연결**한다(아래 2절). 이름·행 이름 매칭을 쓰지 않는다.
- 기존 표·뷰·API는 바꾸지 않는다. 새 표·새 API·새 패키지만 **추가**한다(충돌 방지).

## 2. 연결 키 (모든 데이터가 이 키로 이어진다)
```
organization.id ─┐
request.id ──────┼─ master_version.id (월간 master 발행, trigger_submission_id)
submission.id ───┤
report_item.id ──┼─ review_item.id (year, month, scenario, comparison 기준) ─ review_explanation.id (round, verdict)
                 │                                                              └─ explanation_classification (사람이 한 사유 유형)
                 └─ insight_* 신규 표가 위 ID를 외래키/참조로 가진다
```
- 신호의 근거는 항상 `review_explanation.id`로 가리킨다. 금액은 `review_item`/`report.gap`/`report.fact`에서 같은 ID로 읽는다.
- 월간 표시(칩)는 `review_item.id`(항목)와 `organization.id`로 붙인다. 화면의 이름 매칭(`row.name`)은 임시 폴백이고 항목 ID가 확정되면 제거한다.

## 3. 신규 DB 표 (구현됨: `backend/src/main/resources/db/migration/V20261127_1500__insight_pipeline.sql`)
- `insight_explanation_fact`: 소명 1건의 가공 결과(원문 해시, 정리 문장, 임베딩 `REAL[]`, 사실 JSON, 가공 버전). **분석 작업이 채운다(미구현).**
- `insight_signal`: 공식 신호(master_id, signal_type, group_key, status, title, 기간, months_count, impact, trend_json, org_rows_json, ai_explanation, superseded_by). UNIQUE(master_id, signal_type, group_key)로 재실행 멱등.
- `insight_signal_evidence`: 신호 ↔ 근거(소명 ID, 검토 항목 ID, 조직 ID, 월, 인용, 질문 초안, Gap 안내 문장).
- 추가만 했다: 기존 표·뷰·API 변경 없음, `CREATE EXTENSION`/`vector` 타입 없음. 조직별 열람은 경영기획팀(PLANNER)만 허용.
- 로컬 확인용 예시 신호: `scripts/demo-data/insight_seed.sql` (조직 F12 '제휴상품' 10·11월 소명 근거 1건).

## 3-1. 구현 현황 (누가 무엇을 이어서 하나)
| 영역 | 상태 | 비고 |
|---|---|---|
| DB 마이그레이션 | 완료, 로컬 적용 확인 | 위 파일 |
| 백엔드 조회 API 4개 `/api/v1/insight/{summary, signals, signals/{id}, monthly-marks}` | **완료, 로컬 호출 확인** | `domain/insight/**`. 저장된 값을 그대로 읽음(계산 없음) |
| AI 내부 API 4개 `/v1/insight/{embed, extract, compare, explain}` | **완료, 실제 호출 확인** | `ai/app/insight/**`, `ai/app/api/insight.py`. 검증 실패 시 unsure/기본 문장 |
| 프론트 연결 | 완료 | 실제 API만 사용. 기간(2m~11m·year) 선택 지원. 로컬에서 확인 |
| **분석 작업(배치)** | **미구현 — 백엔드팀이 이어서** | 아래 4절 단계: 소명 수락 가공 큐, master 발행 시 분석 큐, 후보 좁히기, 숫자 계산, AI 호출(위 AI API), 신호 저장 |
| 신호 판정 규칙(3종) | 미구현 | 5절 기준 |
| 상세행 키, 칩 2종/4종, 미제출 master 규칙 | 미확인 | 9절 |

## 4. 파이프라인
```
[소명 수락]  → 가벼운 전처리 큐: 정리(normalized_text) → 임베딩 → AI 사실 추출 → insight_explanation_fact 저장 (멱등: explanation_id + text_sha256 + pipeline_version)
[master 발행] → 분석 큐(masterId 기준)
   ① 후보 좁히기(코드): 같은 조직·항목·비교 기준, 또는 같은 항목군·기간
   ② 근거 검색: 임베딩 코사인은 "후보 순서"에만 사용(자동 병합 금지)
   ③ 같은 원인 판정: AI(compare). 지표·방향·시점도 함께 비교. same|different|unsure + 원문 인용 2개
      - 검증(백엔드): 인용이 실제 원문에 있고, same이면 "공통 원인 구절"이 지정돼야 함. 실패/unsure → NEEDS_CHECK
   ④ 숫자 검증(코드): 확정 마스터로 월별 금액·개월 수·영향 계산, Gap은 해당 비교 기준(비교 유형별 기준)을 사용
   ⑤ 설명(AI explain): 근거 소명 인용으로 설명 문장·질문 초안. 추측·판단 금지
   ⑥ 저장: insight_signal / evidence (UNIQUE로 재실행 멱등)
[재확정/재제출] → 그 월을 근거로 읽은 후속 신호까지 재계산하고 이전 신호는 superseded_by로 연결
```

## 5. 신호 기준: 분류한 소명이 이후 달 데이터에서 지켜졌는지 (파일럿 기본값, 설정으로 조정)
흐름: 조직 엑셀 업로드 → Gap → 소명(월간 조직 현황) → 모든 조직 승인 → master → 보고서 4단계에서 소명 4종 분류(`explanation_classification`) → **전사 인사이트가 분류대로 이후 달이 흘러갔는지 확인**.
판정은 금액·월 비교라 코드(SQL)가 하고, AI 는 어긋난 건의 원인을 소명 원문 인용으로 설명만 한다. 임베딩/RAG 는 판정에 쓰지 않는다(분류 안 된 소명 후보 찾기·설명 근거 인용 용도만, 설계 6.2).
r = 이후 달 차이 / 소명 달 차이. 이후 달 값은 실적이 있는 달은 같은 기준의 Gap(Gap 행이 없으면 0 = 해소), 실적이 없는 달은 추정(ESTIMATE)이 있을 때만 쓰고 "(추정)"으로 표시.
| 분류(4단계) | 신호 `signal_type` | 신호가 되는 경우 |
|---|---|---|
| 월정액 추정 Gap | `RECURRING_CHECK` | 이후 달 중 부호가 바뀌었거나 r 이 0.5~1.5 밖인 달이 있음 |
| 이연 효과 | `DEFERRAL_CHECK` | 이후 달이 있는데 반대 방향(r ≥ 0.5)이 한 번도 없음 |
| 일시적 효과 | `TEMPORARY_CHECK` | 이후 달에 같은 방향 r ≥ 0.5 로 남아 있음 |
| 기타 과추정 등 | (없음) | 확인하지 않음 |
- 이후 달 자료가 없으면 신호가 아니라 "확인 대기"다. 금액·비교 기준이 없는 소명은 확인하지 않는다.
- 정렬: 확인 상태 → 최근 월 영향액 → 지속 개월. 영향액에 개월 수를 다시 곱하지 않는다.
- 구 규칙(`REPEAT_REASON`, `SHARED_REASON`, `PROMISE_CHECK`)은 문장 유사도 기반이라 기본 기준에서 뺐다(테이블 값은 허용).
- 참고 구현: `scripts/demo-data/insight_generate.sql`.

## 6. API 계약 (프론트가 소비 중)
### 6.1 백엔드 공개 API (`/api/v1/insight`, 인증은 기존 방식)
| 메서드·경로 | 응답 |
|---|---|
| GET `/summary` | `{ signalCount, masterId, asOfMonth }` |
| GET `/signals?masterId=` | `[{ id, signalType, status, title, tags[], orgSummary, impact{kind, amountWon}, monthsCount }]` |
| GET `/signals/{id}` | 상세: `relatedOrgs[{organizationId,name}], itemPath, period{from,to}, companyImpact, trend{months[],rows[]}, aiExplanation, orgRows[], evidences[{organizationId, reviewItemId, explanationId, month, quote}]` |
| GET `/monthly-marks?organizationId=&requestId=` | `[{ reviewItemId, chip{kind,label}, card{title, evidences[], guide, signal{id,count}|null}, questionDraft, gapNote{confirmText, signalCount, signalId}|null }]` |
- 금액은 원 단위 문자열. 문장은 백엔드가 저장한 값 그대로 내려준다(프론트는 서식만).
- 현재 목업은 `itemKey`(항목 이름)로 매칭한다 → 실연동에서는 `reviewItemId`로 교체한다(프론트 `markOf` 한 곳만 수정).
- 태그: 사유 유형 칩은 사람이 분류한 값(`explanation_classification`)만 표시. **칩을 2종(이연/일시적)만 보일지, 보고서 분류 4종을 항상 보일지는 결정 필요**(목업은 2종).

### 6.2 AI 내부 API (상태 없음, 백엔드만 호출, `X-Internal-Token`)
| 경로 | 입력 → 출력 |
|---|---|
| POST `/v1/insight/embed` | `{texts[]}` → `{vectors[][], model}` |
| POST `/v1/insight/extract` | `{explanations[{id,text,org,item,month}]}` → `{facts[{id, metric, direction, timeframe, promise{type,targetMonth}, quote}]}` |
| POST `/v1/insight/compare` | `{pairs[{a:{id,text,...}, b:{...}}]}` → `{results[{aId,bId,result: same|different|unsure, commonCause, quoteA, quoteB, missingInfo}]}` |
| POST `/v1/insight/explain` | `{signal facts(코드가 계산한 숫자)+근거 인용}` → `{explanation, questionDraft}` |
- AI 쪽 필수 검증: 인용이 입력 원문의 부분 문자열인지, `same`이면 `commonCause`가 비어 있지 않은지, 지표·방향이 서로 모순이면 `different`/`unsure`.
- 모델은 추론 모델(`gpt-6-luna`)이며 `max_completion_tokens`·`reasoning_effort=none`로 호출한다(이미 `ai/app/services/llm.py`가 처리).

## 7. 다양한 데이터가 쌓여도 돌아가게 하는 장치
- 처리 단위는 소명 1건 + 해시 + 버전. 새 소명은 증분, 모델/프롬프트 교체는 `pipeline_version` 증가로 해당 건만 재처리.
- 후보는 항상 구조(조직·항목·기간)로 먼저 좁힌 뒤 임베딩 순위를 쓴다 → 소명이 수십만 건이 되어도 비교 쌍이 폭발하지 않음.
- 임베딩 `real[]` 용량(1,536차원 기준 약 6KB/건): 수만 건은 문제없고, 수십만 건 이상이면 차원 축소 또는 pgvector/별도 저장소로 교체(저장 인터페이스를 한 곳에 둔다).
- 소명이 짧고 정형(시연 데이터)이어도, 길고 다양해도 같은 흐름이다. 표현이 다양할수록 `compare` 호출 비중이 늘므로 호출 수·토큰을 신호별로 기록한다.
- 실패 격리: 소명 1건 실패가 전체를 막지 않게 건 단위로 상태 기록, 재시도, 실패 목록 노출.

## 8. 충돌 방지 규칙
- 이 기능의 코드는 새 패키지(`backend .../domain/insight/**`), 새 AI 모듈(`ai/app/insight/**`), 새 마이그레이션 1개, 새 프론트 폴더(`frontend/src/insight-demo/**`)에만 둔다.
- 기존 파일 수정은 최소한의 연결 지점으로 제한한다(프론트: 사이드바 메뉴, 표 칩 자리, Gap 안내 줄. 위치와 줄 수는 PR 설명에 적는다).
- Flyway 파일명은 `V<YYYYMMDD>_<HHMM>__insight_pipeline.sql`로 겹치지 않게 하고, 확장(`CREATE EXTENSION`)이나 `vector` 타입을 쓰지 않는다(마이그레이션 실패 시 backend가 못 뜬다).
- 머지 전 `origin/develop`을 먼저 합치고, 같은 줄을 건드리는 파일이 생기면 연결 지점만 다시 적용한다(이 브랜치에서 `LiveGapTable.vue`로 이미 한 번 경험).

## 9. 확인이 필요한 것
- 다음 달 반영을 확인할 상세행 키(거래·상세 코드)가 데이터에 있는지(경영기획·데이터 담당).
- 미제출 조직을 master 대상에서 누가 어떤 기준으로 제외하는지(PM·백엔드).
- 소명 원문을 외부 임베딩/LLM API로 배치 전송해도 되는지(보안).
- 칩 2종 vs 보고서 분류 4종 표시(제품).
- 로컬 시연 데이터에서 REPEAT/SHARED/PROMISE 후보가 실제로 몇 건 잡히는지는 **아직 집계하지 않았다**.

## 9. 소명 주장 추적 (구현, 2026-11-30)

여러 달에 걸쳐 소명에서 말한 내용(이연·정상화)이 이후 확정 실적과 누계에 어떻게 나타나는지 추적한다. 1차는 **이연/정상화 주장** 한 종류.

### 흐름
```
master 발행 ─(예약 작업이 새 master 감지, 서버 기동 이후분만)→ insight_analysis_run(QUEUED) ─커밋 뒤 스레드→ AI /v1/insight/track
   수동 실행: POST /api/v1/insight/runs?masterId=… (같은 경로)          │ 읽기 전용 조회 계약(PgTrackStore) + AI 추출·임베딩·compare·explain
                                                                      ↓
backend 저장: insight_explanation_fact(소명 id별 추출·임베딩 캐시) · insight_signal(window_key='track', group_key=추적 ID) · insight_signal_evidence(ORIGIN/FOLLOWUP/RELATED)
화면: 가장 최근 마감(master)의 완료된 실행만 읽는다. 0건 완료도 최신 결과다.
```
- 추출 대상: 그 마스터 구성(master_source)의 최신 수락 소명 중 시점 표현(다음 달·N월·이연·정상화·일시적·늦어져 등)이 있는 것만 AI 로 보낸다. 인용이 원문에 없거나 대상 월을 정할 수 없으면 주장으로 확정하지 않는다. 사람 분류는 참고(태그 강조)만.
- 재사용: 원문 해시·가공 버전(track-extract/1)·임베딩 모델이 같으면 다시 부르지 않는다.
- 후속 회신: 직전 마감 추적 건마다 같은 조직·항목 소명을 임베딩 코사인 Top-3 로 좁히고 compare 로 같은 건인지 확인한다(코사인만으로 확정하지 않음, 후보·유사도·판정은 track_json.followups 에 남김).
- 수치: master_source → financial_line → financial_value 로 **버전 고정** 조회(그 월의 실행 시점 최신 seq). 계획은 request_target.confirmed_plan_submission_id. `report.gap` 행 유무를 0으로 보지 않는다. 상태: CONFIRMED · MISSING(확정 자료 없음) · UNCONFIRMED(추정 참고).
- 상태: WAITING(대상 월 미확정) · NEEDS_REVIEW(자료 누락·기준 불명) · OPPOSITE_OBSERVED(반대 방향 관찰, 같은 건 확인 필요) · NOT_REFLECTED · PARTIAL · REFLECTED · NORMALIZED · NOT_NORMALIZED. Gap 기준(gap_threshold)은 판정이 아니라 '기준 미만' 표시와 누계 상쇄·정상화 확인에 쓴다.
- 재실행: 같은 마스터를 다시 돌리면 그 마스터의 이전 결과를 새 결과로 바꾼다(중복 없음). v.02 가 나오면 그 월이 기간에 걸친 건을 다시 계산한다(수동/자동 실행).

### 로컬 비파괴 실행
```bash
TOKEN=$(curl -s -X POST localhost:8080/api/v1/dev/sessions -H 'Content-Type: application/json' -d '{"email":"kim.plan@sk.com"}' | python3 -c 'import json,sys;print(json.load(sys.stdin)["token"])')
curl -s -X POST "localhost:8080/api/v1/insight/runs?masterId=22" -H "Authorization: Bearer $TOKEN"   # 9월 마감
curl -s -X POST "localhost:8080/api/v1/insight/runs?masterId=23" -H "Authorization: Bearer $TOKEN"   # 10월 마감(이어 확인)
curl -s "localhost:8080/api/v1/insight/runs" -H "Authorization: Bearer $TOKEN"                       # 실행 상태
```
`scripts/demo-data/insight_generate.sql` 은 참고용 옛 규칙이며 이 화면의 데이터가 아니다.

### 백엔드 팀 남은 일
- 마스터 발행 시점에 직접 등록(지금은 30초 주기 감지). 운영 다중 인스턴스면 실행 잠금(SELECT … FOR UPDATE SKIP LOCKED) 필요.
- 사람 분류가 바뀌면 해당 건 재검증 실행 연결(지금 태그는 조회 때 최신 분류를 읽고, 판정은 다음 실행에서 반영).
- 같은 사유 반복·여러 조직 공통 사유를 같은 추적 구조로 확장, 백엔드 단위·통합 테스트.
