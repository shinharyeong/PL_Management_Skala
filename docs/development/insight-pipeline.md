# 전사 소명 인사이트 파이프라인 설계 (초안)

상태: 초기 제안과 이후 구현 기록을 함께 보존한다. 4~5절의 분류 기반 규칙은 초기 설계이며,
현재 소명 주장 추적 구현·제한은 아래 「소명 주장 추적」 절과 [과거 이력 문서](history-dataset.md)를 따른다.
프론트 화면은 `frontend/src/insight/`에 있고 백엔드 조회 API(`/api/v1/insight`)만 읽는다. (폴더 이름을 `data`로 쓰면 루트 `.gitignore`의 `Data/` 규칙에 걸려 커밋에서 빠지므로 `source/`를 쓴다.)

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
- `insight_explanation_fact`: 소명 1건의 가공 결과(원문 해시, 정리 문장, 임베딩 `REAL[]`, 사실 JSON, 가공 버전). 분석 작업이 채운다.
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
| **분석 작업(배치)** | 구현 | `InsightRunService` 실행 큐 → `/v1/insight/track` → 결과·캐시 저장. 마스터 감지는 30초 주기이며 수동·과거 backfill 지원 |
| 신호 판정 규칙 | 이연·정상화 주장 추적 구현 | 현재 상태·숫자 계약은 아래 구현 절. 초기 5절의 3종 규칙 전체 구현을 뜻하지 않음 |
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
| POST `/runs?masterId=` | 지정 확정본의 새 수동 실행. 기존 완료 여부로 생략하지 않으며 원래 결과를 보존 |
| POST `/backfill?fromYear=&toYear=` | `{fromYear,toYear,selectedMasters,queuedRuns[],skippedMasters}`. 연월별 최신 확정본 중 완료·진행 중 분석이 없는 기준만 업무 월 순서로 예약 |
| GET `/runs?offset=0&limit=50` | 실행 ID 내림차순 배열. offset ≥ 0, limit 1~200. 반환 수가 limit보다 작으면 마지막 페이지 |
| GET `/runs/{id}` | 실행 상태·처리 건수·오류·시작/완료 시각. QUEUED·RUNNING·DONE·FAILED |
| POST `/signals/{id}/exclusion` · `/signals/{id}/resumption` | 추적 제외·재개(PLANNER). 결정은 `insight_track_decision`에 이력으로 쌓고 `insight_signal.group_key`(`claim:<소명 ID>`)로 연결해 재분석 후에도 유지. `signals` 항목에 `decision`, 상세에 `decisions` 추가 |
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
| POST `/v1/insight/track` | `{masterId, knowledgeAt, cache, openTracks}` → 검증한 추적 결과·가공 캐시. `knowledgeAt`은 시간대가 있는 실행 시작 시각이며 결과는 백엔드가 저장 |

`/track`의 주장 추출은 최대 20개 원문을 한 배치로 처리한다. 추론을 포함한 기본 출력 한도 4,000 토큰에서 종료된 경우에만 배치를 절반씩 나눠 다시 호출한다. 한 항목도 길이 한도에 걸리면 8,000 토큰으로 한 번만 재시도한다. JSON 형식·ID 계약·네트워크 실패에는 이 분할 재시도를 적용하지 않는다. 입력 ID마다 하나의 결과가 있어야 하며 누락·중복·추가 ID, 없는 주장 유형은 전체 실패로 처리한다. 앞쪽 배치만 성공했어도 부분 결과를 완료 캐시로 반환하지 않는다. 배치 N개 기준 최대 호출은 `3N-1`회로 유한하다.

확정 마스터 부재만 HTTP 404다. 단일 항목의 최종 출력 한도는 HTTP 502 `INSIGHT_OUTPUT_LIMIT`, 완료 JSON·추출·비교·설명 검증 오류는 HTTP 502 `INSIGHT_MODEL_RESULT_INVALID`로 구분한다. 오류 응답에 소명 원문·ID·원시 모델 응답은 넣지 않는다. 모델 사용 불가는 기존 HTTP 503이며, 재실행·결과 저장은 백엔드가 관리한다.
- AI 쪽 필수 검증: 인용이 입력 원문의 부분 문자열인지, `same`이면 `commonCause`가 비어 있지 않은지, 지표·방향이 서로 모순이면 `different`/`unsure`.
- 모델은 추론 모델(`gpt-6-luna`)이며 `max_completion_tokens`·`reasoning_effort=none`로 호출한다(이미 `ai/app/services/llm.py`가 처리).

## 7. 다양한 데이터가 쌓여도 돌아가게 하는 장치
- 처리 단위는 소명 1건 + 해시 + 버전. 새 소명은 증분, 모델/프롬프트 교체는 `pipeline_version` 증가로 해당 건만 재처리.
- 후보는 항상 구조(조직·항목·기간)로 먼저 좁힌 뒤 임베딩 순위를 쓴다 → 소명이 수십만 건이 되어도 비교 쌍이 폭발하지 않음.
- 임베딩 `real[]` 용량(1,536차원 기준 약 6KB/건): 수만 건은 문제없고, 수십만 건 이상이면 차원 축소 또는 pgvector/별도 저장소로 교체(저장 인터페이스를 한 곳에 둔다).
- 소명이 짧고 정형(시연 데이터)이어도, 길고 다양해도 같은 흐름이다. 표현이 다양할수록 `compare` 호출 비중이 늘므로 호출 수·토큰을 신호별로 기록한다.
- 실패 격리: 소명 1건 실패가 전체를 막지 않게 건 단위로 상태 기록, 재시도, 실패 목록 노출.

## 8. 충돌 방지 규칙
- 이 기능의 코드는 새 패키지(`backend .../domain/insight/**`), 새 AI 모듈(`ai/app/insight/**`), 새 마이그레이션 1개, 새 프론트 폴더(`frontend/src/insight/**`)에만 둔다.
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
- 수치: master_source → financial_line → financial_value 로 **버전 고정** 조회(그 월의 실행 시점 최신 seq). 계획은 master_source.plan_submission_id의 고정 제출본이다. `report.gap` 행 유무를 0으로 보지 않는다. 상태: CONFIRMED · MISSING(확정 자료 없음) · UNCONFIRMED(추정 참고).
- 상태: WAITING(대상 월 미확정) · NEEDS_REVIEW(자료 누락·기준 불명) · OPPOSITE_OBSERVED(반대 방향 관찰, 같은 건 확인 필요) · NOT_REFLECTED · PARTIAL · REFLECTED · NORMALIZED · NOT_NORMALIZED. Gap 기준(gap_threshold)은 판정이 아니라 '기준 미만' 표시와 누계 상쇄·정상화 확인에 쓴다.
- 화면 표시(4묶음): 세부 판정을 담당자용 네 묶음으로 보여 준다. **추적 중** = 확인 필요(PARTIAL·NEEDS_REVIEW·OPPOSITE_OBSERVED·NOT_REFLECTED·NOT_NORMALIZED: 일부만 반영됐거나 근거가 부족해 담당자가 봐야 하는 건) + 진행 중(WAITING: 예정 월 실적이 확정되면 시스템이 다시 확인). **처리 이력** = 확인 완료(REFLECTED·NORMALIZED) + 추적 제외(담당자가 직접 끝낸 건). 세부 판정(status)은 바꾸지 않고 묶음만 매긴다(frontend insight-presentation.js).
- 화면 구성(추적 에이전트): 목록 카드 = 상태 태그 1개 · 제목 · 사업부·항목 · `4월 소명 → 6월 반영 예정` · 의미 있는 금액(소명 기준월 계획 차이) 한 줄. 추적 중은 확인 필요 → 진행 중 순(같은 상태 안에서는 서버 순서), 처리 이력은 `전체/확인 완료/추적 제외` 드롭다운. 상세 = 제목·상태 태그 한 번 + 판정 이유 → 사업부·항목·기간 → 금액(소명에 적힌 금액 · 소명 기준월 계획 차이 · 차이 누계 · 감소분/남은 차이를 각각의 이름으로, 값이 없으면 0으로 채우지 않음) → 근거 소명(소명 ID 단위, 시간순; 연결 미확인 후보는 접힘) → 월별 확정 추이(출처 접힘) → 확인 필요일 때만 질문 초안. 상태·이유·기간·금액 표시는 frontend `insight-presentation.js` 한 곳을 참조한다.
- 비교 기준(comparedTo): 원문이 '계획 대비'를 말하지 않아도, 이 소명이 **실제로 답한 계획 대비 Gap**이 있으면 그 기준(PLAN, comparisonSource=GAP_BASIS)으로 판정한다(추측이 아니라 검토가 건 기준). 원문·Gap 모두 계획 기준이 없으면 NEEDS_REVIEW.
- 완료 판정 범위: 반영·상쇄 누계는 **약속한 대상 월까지만** 센다. 대상 월 뒤에 생긴 다른 Gap(신규 계약 등)은 이 약속과 무관하므로 섞지 않는다.
- 반복 소명: 같은 조직·항목에 같은 문장이 해마다 다시 나오면, 앞 약속의 대상 월이 지난 뒤의 것은 새 약속으로 추적한다(앞 약속 창 안이면 한 건으로 묶는다).
- 완료·정상화된 건은 12개월 동안 '처리 이력'에 남겨 기간 필터에서 보이게 하고 그 뒤 자연히 빠진다(backend openTracks). 같은 마스터의 이전 실행본은 openTracks 에서 제외한다(재분석 시 자기 과거를 이어받지 않음).
- 기간 필터(3·6개월·1년·직접 선택): 추적 건이 **약속한 기간(소명한 기준 월 ~ 약속한 대상 월)** 이 [기준 월 −(N−1)개월, 기준 월]과 겹치는 건만 보인다. 확인 구간(약속 월~현재)은 늘 현재까지 이어지므로 필터에 쓰지 않는다. 저장된 약속이 없는 옛 신호만 확인 구간으로 대신한다.
- 재실행: 같은 마스터를 다시 돌리면 그 마스터의 이전 결과를 새 결과로 바꾼다(중복 없음). v.02 가 나오면 그 월이 기간에 걸친 건을 다시 계산한다(수동/자동 실행).

### 명시적 분석 실행과 상태 조회

아래 POST는 기존 재무·소명을 보존하면서 분석 실행과 파생 결과를 저장한다. 읽기 전용 검증 명령이 아니다.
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

### 분할 이연과 재확정 추적 보완

`계획 100억원 대비 82억원`처럼 두 금액과 단위 사이에 비교 표현이 있는 승인 원문도 명시 계획 비교로 인정한다. 이 경우 실제 원문 구절을 `comparisonQuote`로 보존한다. 전년·이전·추정·전망 등의 계획 수식어가 붙은 표현, 계획이 없는 금액 비교, 단위 없는 수량 비교는 이 보완 규칙으로 PLAN에 승격하지 않는다. 계획과 이전 전망이 함께 언급되면 특정 기준을 뒷받침하는 유효 인용 없이는 불명으로 남긴다.

같은 `track-extract/4` 캐시를 재사용할 때도 `comparison_evidence`를 승인 원문에 다시 적용한다. 달라진 비교 근거만 정상 `facts` 결과에 반환해 backend의 기존 저장 경로로 반영하고 입력 캐시·최초 `originClaim`은 수정하지 않는다. 승계된 추적의 비교 근거도 `originText`로 재검증하므로 명시 구절 누락을 고치기 위해 과거 모든 달을 다시 모델 추출할 필요는 없다. 동일 입력의 검증 출처는 멱등적으로 유지한다. 숫자 상쇄나 같은 건 검증이 없는 완료를 만들어 내지는 않는다.

추출 버전 `track-extract/4`는 후속 회신의 일부 반영·남은 부분의 새 예정 월과 원문 비교 근거를 읽는다. 현재 실적 소명 중 최신
회차가 `ACCEPTED`인 원문만 사용한다. 원문 비교가 `same`이고 인용 검증을 통과한 후속 주장만 기존 약속의
`targetMonth`를 갱신한다. 최초 약속은 `originClaim`, 변경 근거는 `targetMonthChanges`에 남긴다. 이전 실행에서
확인한 `followups/evidenceIds`도 이어받으므로 새 회신이 없다고 같은 건 확인을 잃지 않는다. 동일 건 후속 회신을
독립된 신규 약속으로 중복 생성하지 않는다. 다른 건·추정 회신·미수락 회신은 기존 약속을 갱신하지 않는다.

기존 `claim/months/cumulative` 계약은 유지하며 `balance`에 `originDifferenceWon/cumulativeDifferenceWon`,
`offsetGapWon/remainingGapWon`, `progress`를 추가한다. 이는 **조직·보고항목 전체의 확정 실적−계획 누계**이며
단일 원인 가정의 참고 계산이다. `scope=ITEM_PLAN_VARIANCE_REFERENCE`, `transactionAmountVerified=false`를
함께 전달한다. 정산 원장 잔액이나 실제 매출 인식의 거래 단위 검증을 의미하지 않는다. 원문 `amountText`를
금액으로 추정 변환하지 않고, 확정 값이 누락되거나 원래 비교 기준이 `PREVIOUS/불명`이면 잔여 차이는 null이다.

새 대상 월이 미확정이면서 당월의 같은 건 회신과 반대 방향 차이로 부분 반영을 확인하면 `PARTIAL`이다.
다음 마감에서 추가 반영이 없으면 `WAITING`으로 표시하되 `balance.progress=PARTIAL`과 남은 계획 차이를 보존한다.
대상 월 확정 후에는 해당 실행 시점까지 최신 확정 버전의 누계로 판정한다. `REFLECTED`의 기존 기준은 동일 건
회신과 반대 방향 차이 및 Gap 기준 안의 누계이며, 정확히 영인 정산 잔액의 증명과 같지 않다. 완료 판정에는
**대상 반영 월의** 검증된 `same` 회신이 필요하다. 이전 달의 일부 반영만 같은 건으로 확인되었고 대상 월은
`unsure/different`이면 누계가 영이어도 `OPPOSITE_OBSERVED`, `balance.progress=UNVERIFIED`로 남긴다.

`comparedTo`에는 `comparisonQuote/comparisonSource`를 함께 남긴다. 모델의 PLAN/PREVIOUS 응답만 믿지 않고
원문 인용과 명시 비교 표현을 확인한다. “계획 대비”, “계획 수준으로 정상화”, 계획 금액과 실적 금액의 명시 비교는
실제 구절로 근거를 남길 수 있다. 단순 이연·증가·감소와 Gap 행의 존재만으로 PLAN을 채우지 않는다. 두 비교 기준이
함께 있고 어느 것을 뜻하는지 유효 인용이 없으면 불명이다. 버전 2의 근거 없는 비교 판단·놓친 계획 수준 표현을
재사용하지 않기 위해 버전 3에서 비교 검증을 추가했다. 최종 버전 4는 모델 추출의 입력 ID와 출력 ID가 정확히
일치하는 계약까지 적용한다. 누락 ID를 NONE으로 바꿔 저장했을 수 있는 버전 3 이전 캐시를 재사용하지 않는다.
승계된 추적도 `originText`로 비교 근거를 다시 검증한다. 최초
`originClaim`은 당시 추출 이력으로 보존한다. `followups`는 `quoteA/quote/commonCause/reason/missingInfo/issues`를
보존하여 같은 건 판단을 보류한 이유와 인용 검증 오류를 구분한다.

원 소명과 현재 회신 사이의 일부 반영·잔여 일정 변경은 `continuityEvidence`로 비교 모델에 제공한다.
이미 `same`이고 검증을 통과한 이전 회신 중 같은 조직·항목, 원 기준월 이후이면서 현재 비교 대상월 이전의
회신만 사용한다. 현재 마스터 원문에 없으면 승인·수락·업무기간·지식시각을 제한한 읽기 조회로 원문을 다시
확인하고, 저장된 인용이 실제 본문에 있는지 대조한다. 중간 회신도 지시가 아닌 업무 자료다. 모델은 A/B 본문
인용과 함께 `continuityCitations`의 원 ID·정확한 인용을 제시해야 하며, 없는 ID·변형 인용이나 필요한 중간
인용 누락은 `unsure`로 낮춘다. 중간 `same` 자체가 현재 회신의 동일성이나 정산 완료를 보장하지 않는다.

승인된 제출본의 소명을 직접 고쳐 분석 상태를 맞추지 않는다. 현재 소명 요청·회신·판단 API는 `PENDING` 제출본과
판단 전 회차에 한정되므로, 승인 후 비교 기준 보강은 정식 후속 확인 이력 기능이 필요하다. 기존 원문이 비교 기준을
말하지 않으면 `NEEDS_REVIEW`를 유지한다.

확정 실적의 시간 상한은 **분석 마스터의 업무 연월·같은 월 seq·실행 시작 시각 knowledgeAt**이다.
마스터 생성 ID를 시간 상한으로 쓰지 않으므로, 뒤늦게 넣은 과거 월의 큰 ID는 허용하고
새 9월 마스터보다 ID가 작은 기존 10월 마스터가 있어도 9월 분석에서 10월 실적을 읽지 않는다.
기준월 이후는 `UNCONFIRMED`이며 같은 실행 마스터의 `ESTIMATE`와 고정 계획만 참고한다. 이 추정은 확정 누계와
반영 판정에 포함하지 않는다. 11월 발행 이후 만들어진 10월 수정본도 10월까지만 실적을 다시 계산한다.
`test_older_id_future_month_is_never_read_as_confirmed`는 월·연도 경계의 미래 실적 조회 차단과 대기·잔여 차이를,
분할 이연 회귀는 늦은 10월 수정 분석에서 11월을 미확정으로 남기는 계약을 확인한다.

합성 회귀 `ai/tests/test_insight_tracking_scenario.py`는 월계획 100억, 9월 82억 → 10월 106억·12월로 연기
→ 11월 100억 → 늦은 10월 v2 112억 → 12월 106억 순서에서 하나의 추적 ID를 유지하고, 남은 계획 차이
18→12→12→6→0억 및 `WAITING→PARTIAL→WAITING→PARTIAL→REFLECTED`를 확인한다. 또한 다른 건의 회신,
비지원 비교, 누락 값, 새 회신 없음, 기존 JSON 호환, 최신 미수락 회신 제외를 검증한다. 실제 LLM 판정 정확도나
실제 RDS 적재 완료를 의미하지 않는 모의 조회·모델 시험이다.

백엔드 `V20261130_1100`은 실행별 신호를 추가 저장하고 기존 신호·근거를 삭제하지 않은 채 `superseded_by`로
후속 결과에 연결한다. 이어받는 자료는 기준 업무 월·같은 월 seq 이내이며 실행 시작 시각까지 완료된
추적 ID별 최신 전체 JSON이다. 과거 분석이 나중에 생성돼도 미래 업무 월의 결과를 대체하지 않는다.
같은 마스터 재실행과 수정 월이 추적 기간에 걸친 완료 건도 다시 확인한다.

`V20261130_1300`은 `master_source.plan_submission_id`에 기존 요청의 계획 원천을 먼저 고정한다. 이후 새 마스터는
발행 시점의 계획 제출본을 저장한다. Home·보고서 원천 뷰·`PgTrackStore.plan`은 이 고정 필드를 읽고, null을 현재
요청의 계획으로 대체하지 않는다. 적용 순서는 기존 계획 백필 완료 → 새 계획으로 요청 포인터 변경 → 새 마스터
발행이다. 예전 1200 번호 충돌의 정정 이력은 [마이그레이션 문서](migration-version-reconciliation.md)에 남긴다.
이 문서의 코드 계약과 운영 DB 적용·실모델 검증 결과는 구분한다.

과거 자료 최초 분석은 `POST /api/v1/insight/backfill`을 명시적으로 호출한다. 2000~2100년 중
연속 최대 5년을 허용하고 트랜잭션 잠금으로 동시 backfill의 중복 예약을 막는다. DONE·QUEUED·RUNNING은
생략하며 FAILED는 다시 예약할 수 있다. 화면의 최신 완료 기준은 업무 연도·월·seq로 고르므로
과거 분석을 늦게 추가해도 현재 기준을 되돌리지 않는다. 저장된 이전 실행은 자동으로 수정하지 않으므로
과거 분석 완료 후 현재 기준에 그 근거를 반영하려면 해당 master를 수동 재분석한다.

추적 상태 승계는 먼저 업무 연월·같은 월 seq·실행 시작 시각으로 허용 후보를 제한한 뒤, 그 안에서 가장 최근
계산 완료된 `run.finished_at`을 우선한다. 동일 시각의 run ID는 결정적인 순서를 위한 보조 값이며 업무 시간을
뜻하지 않는다. 이렇게 해야 다시 계산한 이전 월의 동일 건 근거가 오래된 동월 실행으로 되돌아가지 않는다.
현재 `PgTrackStore.explanations`는 선택 master의 활성 실적 소명을 읽으므로, 최신 master 한 번의 재분석만으로
건너뛴 모든 중간 월 회신을 다시 수집하지 않는다. 역사 데이터를 복원할 때에는 필요한 월을 업무 순서대로
재분석하고 마지막에 현재 master를 실행한다. 비교 근거가 없는 기존 원문은 재실행해도 임의로 확정하지 않는다.
요청·응답 세부 계약은 [인사이트 분석 API](../api/insight-analysis.yaml)를 따른다.

### 합성 제출 원천의 오프라인 파서 검증

`scripts/scenario-data/scenario_model.py`는 기존 여덟 보고항목 경로와 비용 계정 코드
`60110/63010/60020/64010`을 사용한다. 미디어 제휴상품은 일반 매출과 `OTT-2026-09-A 정산`의 두 원천 행으로
분리한다. 9월 계획은 일반 82억·정산 18억이며 실적은 82억·0억이다. 이후 월 계획은 일반 100억·정산 0억이고
정산 실적만 10월 6억→수정본 12억, 11월 0억, 12월 6억으로 바뀐다. 보고항목 합계와 원천 분리를 함께
확인하기 위한 합성 자료이며 미래 추정은 시연 가정이다.

`verify_parser.py --all-organizations`는 실제 `excel_parser.service_bridge` 자식 프로세스에 XLSX bytes를
stdin으로 전달한다. 열 조직의 연간 계획·9월·10월·10월 수정·11월·12월, 총 60개 workbook가 모두
`SUCCEEDED`·진단 0이었다. 전체 원 단위 값, 천원 배율, 기존 보고항목 경로, 비용 코드, 답안지 통제값
(매출·비용·영업이익 포함)을 대조했다. 파서 JSON·엑셀은 메모리에서만 다루며 이 검사는 RDS 적재·승인을 하지 않는다.

`run_runtime.py --check`는 비밀값 없는 실행 설정만 확인한다. 실제 실행 시 승인된 시나리오 storage와 로그는
`/private/tmp/pl-agent-verification/scenario-2026/` 안에만 생성한다. 백엔드는 업무 API 쓰기를 허용하고 AI 연결은
조회 전용이며, Flyway·자동 인사이트·마감 알림·파서 재시도 작업은 비활성화한다. 이 런타임은 기존 운영 파일을
자동 복사하거나 다운로드하지 않으므로 원본 파일 접근이 필요한 작업은 별도 승인된 처리 경로를 사용한다.

`scenario_model.stable_workbook`는 ZIP 엔트리 시각을 2026-01-01로 고정해 같은 합성 제출본의 바이트 해시가
생성 시각 때문에 달라지지 않게 한다. 정규화 후 미디어 여섯 시점도 생산 파서에서 다시 확인했다.

`run_insights.py --apply --phase all`은 manifest의 `master-9/10/11/10r/12`를 순서대로 실제 분석 API에 요청한다.
단계별 실행은 `--phase 9`처럼 지정한다. 앞선 단계 검증이 완료돼야 후속 단계로 넘어가며, 이미 등록한 실행은
GET으로 이어 확인한다. 실패 후 새 실행이 필요할 때만 `--rerun`을 명시한다. 시점별 상태·남은 계획 차이·동일
원소명/추적 ID·새 예정 월 근거·신호 중복 여부를 검사하고, 실제 합성 OTT 상세 응답은 승인 경로의
`insight-{phase}-run-{id}.json`에 저장한다. 불일치 시 결과를 수정하지 않고 오류로 종료한다. 실행하지 않은
스크립트 작성·구문 확인은 실제 Luna 또는 운영 DB 검증 완료를 뜻하지 않는다.

소명 `compare`는 같은 건의 원문 식별·후속 반영 근거를 대조한다. 이연 전월의 감소와 반영 월의 증가라는
방향 반전만으로 다른 건으로 단정하지 않도록 안내하며, 같은 식별자가 있어도 내용이 모순되면 `unsure`다.
이는 모델 지침이며 기존 양쪽 인용·공통 원인 검증을 대체하지 않는다.

### 합성 v1 급여 비용구분 정규화 예외

현재 합성 v1의 급여 보고항목 경로는 `영업비용/인건비/급여`, 계정은 `60020`으로 정확하지만 재사용한
`scripts/demo-data/workbook.py`의 비용구분 분기는 `인건복리비` 문자열만 인건비성으로 취급한다. 따라서 v1 XLSX의
급여 `비용구분`과 예산 코드표에는 `사업비성`이 기록됐다. 생산 파서는 이를 그대로 전달하고
`FinancialIngestionService`가 `financial_line.cost_type`에 그대로 저장한다. 금액·보고항목 경로 오류는 아니다.
현재 손익 집계는 보고항목 종류·경로를 사용하고 Agent 보호 계산은 후보의 `category`를 검사하므로 이 필드가
현행 금액·보호 계산에 직접 사용되지는 않는다. 후보 category를 원천 계정에 자동 대조하는 기능은 별도 과제다.

`scripts/scenario-data/normalize_metadata.py`의 기본 실행은 무접속 dry-run이며, root의 명시 `--apply` 실행만
DB를 변경한다. 최종 manifest의 신규 61개 승인 제출 ID·동결 모델 XLSX SHA256·stored_object SHA256을 대조하고,
계정 `60020`·급여 말단·`OpEx_세부`·실적집계기준 급여에 연결된 정확히 61행만 대상으로 삼는다. 기존 제출 58건의
행은 대상에 포함될 수 없다. 변경 전 감사 JSON을 생성한 뒤 transaction advisory lock과 행 잠금 아래
`cost_type`만 `인건비성`으로 정규화한다. 전체 재무 금액·비대상 재무행·전체 제출 원천의 전후 지문이 같아야
commit하며, 이전 감사의 예상 완료 상태와 일치하는 재실행만 noop로 허용한다.

원본 XLSX/ZIP·source_sha256·금액·파서 결과 객체는 변경하지 않는다. **DB 비용구분은 합성 원본의 알려진 표기
오류를 정규화한 값**이며 원본 셀과 다르다는 예외를 전후 감사 파일에 명시한다. 감사 파일은 승인된
`/private/tmp/pl-agent-verification/scenario-2026/metadata-normalization-before.json`과 `...-after.json`이며,
운영 storage의 `scenario-audits/` 복사는 root가 별도로 수행한다. 현재 v1 생성기는 적재 재개 해시를 보존하기
위해 동결한다. 생성기 v2의 명시적 비용분류 매핑·파서 metadata 검증은 별도 개정에서 처리한다.

`test_normalize_metadata.py`는 실제 DB·파일 없이 61행 범위, 원본 불변, 부분 변경 상태 거부, 전후 감사,
commit 후 감사 복구 noop, 금액 변경 시 중단을 검사한다. 스크립트 작성·모의 테스트는 RDS 적용 완료가 아니다.

### Agent 탐색 실패와 명시 재시도

`decision_discovery_plan`의 Luna 출력 한도는 조회 ID와 추론 토큰을 함께 수용하도록 500에서 1,500으로 늘렸다.
HTTP 200과 JSON 수신 성공은 제안 계약의 성공을 의미하지 않는다. 호출 로그는 출력 잘림·JSON 파싱·timeout 등
실패 종류를 구분하고, 후속 검증 로그에는 `goalProposal.targetQuote`, `hypotheses.0.sourceQuote` 등 스키마 필드와
고정 오류 코드만 남긴다. 답변·인용·금액·임의 추가 필드명·비밀값은 로그하지 않는다. 이전 포괄적
`MODEL_FAILED` 로그만으로 실제 과거 예외의 세부 원인을 확정할 수는 없다.

기준액·증가액·목표액이 한 문장에 있으면 `targetQuote`는 최종 목표 금액만 포함하는 연속 부분 인용이어야 한다.
모델 지침에 이 선택을 명시했으며 원문 전체의 복수 금액 인용을 허용하도록 검증을 완화하지 않았다.

현재 탐색은 공용 JSON object 응답을 받은 뒤 Pydantic·인용·참조·금액 규칙을 검사한다. native assistant의 strict
도구 호출과 별도 경로이며 이번에는 전송 스키마를 확장하지 않았다. `MODEL`은 모델 조회계획, 실제 근거 읽기,
모델 제안 검증이 모두 완료된 경우만 사용한다. 기본 조회계획 뒤 모델 가설만 검증된 경우에는 `TEMPLATE`를 유지하고
개별 `steps`와 한계에 부분 성공을 표시한다. 새 mode enum은 추가하지 않는다.

`seed_agent.py --apply --retry-discovery`는 같은 revision의 저장 실패 조사를 내용 해시별
`reports/agent-research-before-retry-*.json`으로 먼저 보존한 뒤 discover를 한 번만 다시 요청한다. 실제 응답은
검증 전에 `agent-research-observation-*.json`에 남기며 전체 단계가 성공해야 미발송 DRAFT 생성으로 진행한다.
옵션 없는 실행은 실패 조사를 자동 재시도하지 않고, 이미 완료된 조사는 옵션이 있어도 재사용한다.

`expectedRevision`은 분석 기준의 낙관적 잠금 값이며, 현재 `Research.revision`도 해당 분석 revision을 복사한다.
둘 중 어느 값도 조사 호출 횟수가 아니다. 따라서 같은 분석의 명시 재시도는 body만 바꾸지 않고, 기존 분석
revision·저장 조사 revision·이전 조사 JSON 해시를 `Api.call(request_scope=...)` 멱등 범위에 넣는다. 최초 요청의
실패 응답 캐시와 구분하면서 같은 저장 상태에 대한 요청 재전송은 동일 키로 보호한다. 실제 다음 실패 조사가
저장되면 해시가 달라져 다음 명시 재시도도 별도 요청이 된다. 다른 API 호출의 기존 멱등 키는 유지한다.
