# 2024·2025 손익·소명 합성 이력

이 데이터는 2026년 시나리오와 같은 10개 조직의 과거 24개월을 채워 연도 비교, 소명 근거 조회, 후속 반영 추적을 검증하기 위한 합성 자료다. 실제 ERP 전표나 계약 증빙으로 취급하지 않는다. 식별 표식은 `SCN-HISTORY-2024-2025-20261130`이며 조직 회신과 기획팀 검토 의견에도 명시한다.

## 범위와 모델

| 구분 | 구성 |
| --- | --- |
| 조직 | 네트워크·미디어·MNO·B2B·Enterprise·Platform·AI·마케팅·고객·지원 10개 기존 조직 |
| 기간 | 2024·2025년 각각 1~12월 |
| 원천 | 조직별 연간계획 20개 + 월별 제출 240개 = XLSX 260개 |
| 재무 셀 | 연간계획 96개 × 20 + 월별 192개 × 240 = 48,000개 |
| 계정 | 기존 2026 시나리오의 매출 4개·영업비용 4개 항목 재사용 |
| 월별 제출 | 12개월 PLAN + 마감 월까지 ACTUAL + 나머지 월 ESTIMATE |
| 원천 단위 | XLSX 천 원, 저장·검산은 원 단위 |
| 원천 보존 | 기존 제출·금액·검토·소명·마스터 행을 보존하고 새 제출/확정 버전 추가 |

계획은 2026년 조직별 규모에 연도별 성장률과 합계가 일정한 월별 계절성을 적용한다. 매출·영업비용·영업이익 합계는 각 개별 셀에서 계산하고 XLSX의 검증용 합계와도 대조한다. 급여는 원천 비용 성격을 `인건비성`으로 유지한다.

| 연도 | 계획 영업이익 | 실적 영업이익 | 실적−계획 |
| --- | ---: | ---: | ---: |
| 2024 | 491.04억 원 | 469.04억 원 | −22억 원 |
| 2025 | 754.08억 원 | 767.08억 원 | +13억 원 |

2024년보다 2025년의 사업 규모와 손익이 성장하지만 모든 조직이 동시에 개선되지는 않는다. MNO의 단가 하락, AI사업부 전환 지연, Enterprise 유지보수 성장, Platform 제휴 확대, 고객 수수료 절감처럼 조직별 원인이 다르다.

## 후속 검증용 사건

| 사건 | 시간 흐름 | 검증 목적 |
| --- | --- | --- |
| 미디어 OTT 정산 | 5월 이연 → 6월 일부 반영 → 7월 대기 → 8월 잔여 반영 | 같은 건 연결·부분 반영·기한 변경·완료 |
| 연말 OTT 정산 | 2024년 12월 −9억 → 2025년 1월 +9억 | 연도 경계를 넘는 소명 연결 |
| B2B 검수 | 4월 지연 → 6월 반영 | 매출 인식 시점 및 반영 대기 |
| 네트워크 복구비 | 7월 일시 비용 → 8월 정상화 | 일시적 비용 주장 검증 |
| 마케팅 비용 | 3월 증가 → 4월 지속 → 5월 정상화 | 약속한 시점의 미해소·후속 정상화 |
| 지원 전환 비용 | 10월 일회성 비용 | 이연 매출과 일회성 비용 구분 |

5월 전망은 당시에 안내된 6월 전액 회수를 사용한다. 6월 회신을 받은 이후에만 잔여분의 8월 회수로 전망을 바꾼다. 나중에 알게 된 결과를 과거 추정에 미리 넣지 않는다. 숫자 차이와 조직 답변만으로 인과관계를 확정하지 않으며 기획팀 의견을 별도 열에 저장한다.

2025년 5월 이후 마감에서 새로 생성하는 ACTUAL 사건 회신·검토 의견에는 합성 데이터 작성자가
비교 가정을 명시한다. 사건의 당월 차이는 확정 연간계획의 해당 월 PLAN 대비 ACTUAL이며,
원금·일부 반영액·잔여 예정액은 각각의 시점으로 구분한다. 재제출 Gap의 PREVIOUS 비교를
이 사건의 기준으로 쓰지 않는다고 원문에 밝힌다. 이는 AI가 빈 기준을 추측하는 기능이 아니라
새 합성 원문에 작성자가 가정을 추가한 것이다. 2024년 전체와 2025년 4월까지의 원문·검토 메모,
이미 승인된 회신·상속 원본은 그대로 남는다. 이전 원문에 비교 기준이 없다면 AI가 미확인으로
판정하는 것이 정상이며 새 문구로 소급 보정하지 않는다. PLAN·ESTIMATE 및 사건 없는 회신은
변경하지 않는다. `workbook_bytes`는 회신 생성 함수를 사용하지 않아 260개 재무 원천 해시도 동일하다.

## 적재 경로와 테이블

`history_model.workbook_bytes` → 제출 API → 실제 Excel 파서 → 업무 검증 → 조직 회신 → 기획팀 수락 → 제출 승인 → 월별 마스터 발행 순서다. 기존 `seed_scenario`의 로그인·업무 API 클라이언트를 재사용한다.

| 저장 영역 | 새로 연결하는 내용 |
| --- | --- |
| `submission_request`, `request_target` | 연간·월별 요청과 10개 대상 조직 |
| `submission`, 파싱 작업 | 실제 XLSX 파일 해시·버전·처리 상태 |
| `financial_line`, `financial_value` | 조직·항목·월·PLAN/ACTUAL/ESTIMATE 금액 |
| `review_item`, `gap_comparison` | 실제 비교·검증 결과와 검토 범위 |
| `review_explanation` | 조직 회신 `answer`, 기획팀 판단 `review_note`, 수락 이력 |
| `explanation_classification` | 승인된 소명의 보고서 분류 |
| `annual_master`, `annual_master_source` | 해당 연도 10개 계획 제출본 확정 |
| `master_version`, `master_source` | 해당 월 10개 제출본과 각각의 계획 제출본 고정 |
| `insight_analysis_run`, `insight_signal`, 근거 테이블 | 별도 분석을 실행한 뒤 생성되는 결과·연결 근거 |

월별 제출에 해당 연도의 이전 실적도 포함되므로 같은 사건의 소명이 여러 제출 버전에 존재한다. 이는 버전별 근거 보존이며 독립 사건 수와 소명 행 수가 같다는 의미가 아니다.

Gap이 0인 대기·정상화 월에는 자동 소명 항목이 없을 수 있다. `ensure_followup_replies`가 PENDING 단계에서 기획팀 질문 요청과 조직 회신 API를 거쳐 답변을 남긴다. 기존 소명이나 승인된 제출본을 직접 덮어쓰지 않는다. 보고서 분류는 해당 제출본의 수락·Gap 초과 항목에만 적용하므로 모든 회신이 분류 행을 가지지는 않는다.

기존 2025년 요청은 대상 조직이 일부만 있으므로 빠진 `request_target`만 추가한다. 월별 요청의 계획 참조는 새로 승인된 연간계획에 연결하며, 과거 `master_source.plan_submission_id`는 바꾸지 않는다. 기존 DRAFT는 유지한다. 다른 자료의 PENDING이 있거나 기존 대상이 제외 상태이면 자동으로 처리하지 않고 중단한다.

## 원본·재실행·저장소

최초 실행 전에 9개 원본 테이블의 전체 행 해시를 `manifest.json`에 저장한다. 최종 검증은 새 행이 늘어나는 것을 허용하되 기존 행 해시가 모두 남아 있는지 검사한다. 계획·소명·원본 금액 삭제나 수정은 허용하지 않는다.

최신 1500 migration은 `review_item.reflected_at` 열을 추가하므로 이전 전체 행 JSON과 바이트가 달라진다. 새 snapshot은 비교 열 목록을 함께 저장하고 모든 열을 기본 보호한다. 옛 manifest는 수정하지 않는다. 옛 review_item 해시만 불일치하면 검증기는 정확한 1500 성공 checksum과 이행 전·후 감사 기록을 대조한다. 감사에서 새 열 부재·정확한 승인 시각 backfill이 확인되고 현재 기존 열·새 열 해시도 그 감사와 같을 때에만 `reflected_at` 하나를 제외한 옛 행 해시를 다시 비교한다. 이후 다른 review_item 변경이 생기면 이 제한된 이행 증거로 면제하지 않고 중단한다. 나머지 테이블·열 검사는 완화하지 않으며 적용 여부는 `originalRowsProjection`으로 출력한다.

- 작업 산출물: `/private/tmp/pl-agent-verification/history-2024-2025/`의 원천 XLSX, 영수증 JSON, 마이그레이션 감사 JSON.
- 실행 파일 저장소: `/private/tmp/pl-agent-verification/scenario-2026/storage`를 기존 런타임과 공유한다.
- 운영 저장소: 기존 `p1-2` 네임스페이스 backend의 `/data/storage`. 소스 해시를 확인한 신규 객체만 복사하며 기존 객체는 덮어쓰지 않는다.
- API 업로드 파일명: `D100_2024-PLAN.xlsx`, `D100_2024-01.xlsx`처럼 업무 API 규칙을 따른다. 합성 표식은 파일 내용·회신·영수증에 유지한다.
- 같은 XLSX SHA와 같은 조직·요청의 제출본을 찾아 중단 지점부터 계속한다. 이름이 비슷하다는 이유로 기존 제출을 재사용하지 않는다.
- 계획 → 1월 → … → 12월 → 다음 연도 순서로 실행한다. 영수증을 공유하므로 적재 CLI를 동시에 여러 개 실행하지 않는다.

`sync_storage`는 기존 2026 작업 영수증과 현재 영수증의 객체를 대조한다. 승인 전에 원본 파일을 동기화하고 마스터 발행 후 생성된 확정 파일도 동기화한다. 잘못된 파일 경로·심볼릭 링크·기존 파일의 다른 SHA는 실패로 처리한다.

## 운영 순서

모든 명령은 저장소 루트에서 실행한다. 기본 실행은 읽기 사전 점검이며 `--apply`가 있어야 업무 데이터를 추가한다. 운영 변경은 사용자 승인을 받은 실행 담당자만 수행한다. 비밀번호나 토큰을 인자로 쓰지 않는다.

```bash
# 원본·대상·PENDING 충돌 읽기 점검
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/seed_history.py

# 실제 파서로 260개 파일·48,000개 셀 전수 검사. 파일은 메모리에서 생성한다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/verify_history.py --parser-only --all-organizations --all-months

# 승인된 운영 적재. 다음 연도는 앞 연도의 완료 확인 후 실행한다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/seed_history.py --apply --year 2024 --phase all --storage-root /private/tmp/pl-agent-verification/scenario-2026/storage
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/seed_history.py --apply --year 2025 --phase all --storage-root /private/tmp/pl-agent-verification/scenario-2026/storage

# 완료된 연도만 먼저 읽기 검증하거나, 연도 생략으로 양쪽을 검증한다.
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/verify_history.py --year 2024
PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B scripts/scenario-data/verify_history.py
```

`--phase plan` 또는 `--phase 1` … `--phase 12`로 특정 단계만 재개할 수 있다. 재실행에 필요한 원본 XLSX와 영수증을 임의로 삭제하거나 합성 모델 상수를 적재 중에 바꾸지 않는다.

최초 적재 때 계획 snapshot의 1200 번호 충돌을 1300으로 정정하고 19개 migration을 검증·적용했다. 이후 최신 develop 통합에서는 `migrate_history_runtime.py`와 `MigrateHistoryRuntime.java`가 고정된 **21개** SQL과 기존 19~21개 이력만 검사한다. 검토 정보 뷰의 옛 1400을 본문 변경 없이 1600으로 정정하고, 공유 1400 답안지 칸 테이블·1500 승인 항목 시각을 적용한다. 1500의 `review_item.reflected_at` backfill은 별도 기대 해시로 검사하며 기존 열·금액·소명·확정 원천은 보존한다. 자세한 조건은 [migration 정정 절차](migration-version-reconciliation.md)를 따른다. 적재·업무 변경과 동시에 실행하지 않으며 일반적인 임의 DB 업그레이드 도구로 사용하지 않는다.

## 인사이트 최초 분석과 시간 기준

데이터 적재와 AI 분석 완료는 별개다. 완료된 2024·2025 월별 최신 기준본을 `POST /api/v1/insight/backfill?fromYear=2024&toYear=2025`로 처음 분석한다. 기획팀 권한을 요구하며 완료·대기·실행 중인 기준본은 건너뛴다. 트랜잭션 advisory lock으로 동시 backfill 요청의 중복 예약을 막고 업무 월 순서로 실행한다. 실패 실행은 재요청할 수 있다. 요청·응답과 페이지 변수는 [분석 실행 API 명세](../api/insight-analysis.yaml)를 따른다.

후적재로 2024년 마스터 ID가 2026년 마스터보다 커질 수 있다. 마스터 ID는 업무 시간으로 사용하지 않는다.

1. 화면 최신 완료 실행은 업무 연도 → 월 → 동일 월 수정 seq → 실행 ID 순서로 선택한다. 2024·2025를 나중에 넣어도 2026년 최신 화면을 되돌리지 않는다.
2. 실행 시작 시각 `knowledgeAt`을 고정한다. 그 시각 뒤에 생성된 마스터와 끝난 분석은 이번 실행에 사용하지 않는다.
3. 숫자 조회와 이전 주장 승계는 기준 업무 월 이후 자료를 배제한다. 같은 월은 선택한 seq까지 허용한다. 과거 월의 늦게 적재된 ID는 허용한다.
4. 완료된 추적도 수정 확정 월이 해당 추적 기간에 속하면 재검증한다. 기간 밖의 완료 건을 무조건 다시 열지 않는다.
5. 기존 결과와 근거는 삭제하지 않는다. 다음 판정의 `superseded_by` 연결도 업무 월·seq 기준으로 제한하여 과거 분석이 미래 결과를 대체하지 않게 한다.

실행 목록은 `GET /api/v1/insight/runs?offset=0&limit=50`으로 읽는다. 기존 배열 응답을 유지하며 최대 limit은 200이다. 과거 분석 완료 후 기존 2026년 최신 기준본을 수동 재분석해야 해당 실행이 새 과거 근거를 반영한다. 저장된 과거 실행은 자동으로 바뀌지 않는다. 보고서 분류 변경 시 자동 재분석은 이번 변경 범위에 포함하지 않는다.

## 검증과 한계

모델 단위 검증은 계절성, 손익 계산, 이연 회수, 연도 경계, 미래 정보 배제, 원천 파일 안정성을 다룬다. 실제 파서 검증은 모든 셀·합계·조직·원천 분류를 대조한다. `verify_database`는 각 제출본의 APPROVED 상태·SHA·48,000개 셀·10개 조직 마스터 구성·계획 snapshot·기존 행 보존을 확인한다. 최신 재무 기준은 2026년 12월로 유지되어야 한다.

AI 시간 범위 회귀 테스트는 다음 명령으로 DB 생성과 실제 `.env` 로딩을 끄고 실행한다.

```bash
AI_ENV_FILE=/private/tmp/pl-agent-verification/no-insight-test.env PYTHONDONTWRITEBYTECODE=1 PYTHONPATH=ai /private/tmp/pl-agent-verification/venv/bin/python -B -m pytest --noconftest -q -p no:cacheprovider --basetemp=/private/tmp/pl-agent-verification/insight-history-unit ai/tests/test_insight_history_scope.py ai/tests/test_insight_tracking.py ai/tests/test_insight_tracking_scenario.py ai/tests/test_insight_api.py
```

데이터가 존재한다는 검증으로 Agent가 모든 소명을 읽었다거나 인과관계를 확정했다는 결론을 내리지 않는다. 실제 Tool 조회 범위·누락 표시·보고서 수치·추적 판정은 별도 통합 검증 대상이다. 매출 인식·비용 집행의 현실성은 합성 가정이며 실무 승인이나 ERP 대사를 대신하지 않는다.

## 소스와 호출 범위

| 파일 | 공개 역할 및 주요 호출 |
| --- | --- |
| `scripts/scenario-data/history_model.py` | `plan_won`/`events` → `forecast_delta`/`amount` → `workbook_bytes`; `explanation`/`review_note` → 조건부 `actual_comparison_context`; `annual_summary` |
| `scripts/scenario-data/seed_history.py` | `main` → `run_phase` → `prepare`/`request_for`/`freeze_plan_targets` → `complete_submission` → `ensure_followup_replies`/`classify_submission`/`sync_storage` → `checkpoint` |
| `scripts/scenario-data/verify_history.py` | `verify_parser`와 `verify_database`를 분리; `expected_cells`/`require`로 검증 계약 명시 |
| `InsightRunService` | `backfill` → `enqueue` → `execute` → `openTracks`/AI 호출 → `save`; `runs` 페이지 조회 |
| `InsightQueryService` | 업무 연월로 최신 완료 실행 선택; 검토 항목은 nullable Gap ID 대신 `gap_key`로 연결 |
| `ai/app/api/insight.py` | `TrackRequest.knowledgeAt` 시간대 검증 → `_track` |
| `ai/app/insight/tracking.py` | `PgTrackStore.confirmed_master`의 기준 업무 월·동일 월 seq·지식 시각 제한 |

개별 함수의 입출력·예외·부작용은 소스 docstring과 [함수 명세서](function-reference.md)를 함께 확인한다.

## 2026-11-30 운영 적재 검증

두 연도를 실제 업무 API로 적재하고 `verify_history.py` 및 운영 저장소 SHA 대조를 완료했다. 아래 건수는 합성 제출 버전별 이력이며 독립 거래·사건의 수가 아니다.

| 항목 | 확인 결과 |
| --- | ---: |
| 신규 제출본 | 260개 |
| 원천 모델과 일치한 재무 값 | 48,000개 |
| 신규 승인 소명 | 1,786건: 2024년 178건, 2025년 1,608건 |
| 직접 기록한 검토 메모 | 1,599건 |
| 원 소명에서 연결한 검토 메모 | 187건 |
| 직접·상속 모두 없는 검토 메모 | 0건 |
| 로컬·운영 저장 객체 해시 일치 | 1,611개 |

`submission`, `financial_line`, `financial_value`, `review_item`, `review_explanation`, `master_version`, `master_source`, `annual_master`, `annual_master_source`의 기존 행 해시는 모두 보존됐다. 월간 확정본 24개와 조직별 고정 계획 원천을 전수 대조했으며, 최신 자동 기준은 2026년 12월·마스터 31이다. 기존 요청 대상의 새 계획 참조와 추가된 인사이트 결과는 원본 보존 대상과 구분한다.

적재 후 전체 DB에는 제출 379개, 재무 행 3,031개, 재무 값 69,468개, 검토 항목 27,488개, 소명 4,974개, 월간 마스터 55개가 있다. 전체 소명 수와 Agent가 특정 기준·승인 범위에서 읽은 소명 수는 같지 않다. 실제 인용한 범위와 아직 읽지 않은 페이지를 보고서에서 확인해야 한다.

AI 단위 회귀는 실제 dotenv와 독립 DB 생성을 사용하지 않고 실행했다.

```bash
# ai/에서 실행. 실제 모델 호출 없이 Assistant·Insight 단위 테스트를 검증한다.
AI_ENV_FILE=/dev/null PYTHONDONTWRITEBYTECODE=1 /private/tmp/pl-agent-verification/venv/bin/python -B -m pytest --noconftest -p no:cacheprovider tests/test_assistant*.py tests/test_insight*.py -q
```

위 회귀는 최종 비교 기준 보완까지 포함해 217개 테스트를 통과했다. 데이터 모델 19개 테스트, 실제 파서의 260개 파일·48,000개 셀 검사, 프론트 302개 테스트와 빌드도 통과했다. 백엔드는 309개 테스트 중 242개를 실행해 통과했고 DB 대역 등이 필요한 67개는 건너뛰었다. 별도 테스트 DB는 생성하지 않았으며 실제 RDS 읽기 대사와 승인된 합성 자료 적재로 연결을 검증했다.

최종 역사 조회 SQL은 월별 확정 소명 4,245건(43페이지), 연간계획 확정 소명 384건(4페이지), 두 범위 합계 4,629건(47페이지)을 중복·누락 없이 반환했다. `sourceType=MONTHLY`, `ANNUAL_PLAN`, `ALL_CONFIRMED`로 선택하며 연간 원천의 ID·차수·조직 커버리지는 월별과 분리한다. 전체 DB의 나머지 345건은 미수락 48건, 제출본 미승인 161건, 월별 확정 원천 미포함 136건이다. 이를 확정 근거로 자동 승격하지 않는다.

`track-extract/4`로 2024·2025년의 월별 24개 기준과 기존 2026년 최신 기준을 순서대로 재분석한 25건이 모두 `DONE`으로 완료됐다. 기존 실패·이전 판정은 이력으로 보존한다. 실제 Luna가 생성한 두 연도 비교 보고서를 XLSX로 내려받아 `과거 확정 손익` 시트의 실적·계획·차이 원금액 여섯 개를 원천 모델과 대조했다. 보고서가 서버 전체 집계를 사용하더라도 개별 원문 페이지를 전부 읽지 않았으면 부분 확인 표시를 유지한다.

2025년 미디어사업부의 연간계획 확정 소명·기획 검토 의견만 요청한 실제 모델 응답도 생성하고 XLSX로 내려받았다. 이 응답과 두 연도 비교 응답을 Chrome에 연결해 데스크톱·390px 모바일 화면을 확인했다. 연간계획 보고서는 논점 제목과 2025년 원천을 표시하고 현재 2026년 전망을 별도로 구분한다. 두 연도 비교는 특정 한 연도로 단정하지 않는 제목과 2024·2025년 표를 표시한다. 브라우저 오류·실패 API·가로 넘침은 없었고, 이 화면 검증에는 추가 모델 호출이나 업무 쓰기를 사용하지 않았다.

실제 추적 결과에서 2025년 OTT 사건은 5월 대기 20억 → 6월 일부 반영·잔여 12억 → 7월 대기·잔여 12억 → 8월 반영 확인·잔여 0원으로 연결됐다. 2024년 7월 복구비는 8월 정상화로 확인됐다. 최종 점검에서 기존 2026년 소명의 `계획 100억원 대비 82억원`을 비교 기준으로 인식하지 못하던 결함을 발견해 금액·단위 표현 검증과 기존 캐시의 원문 재검증을 보완했다. 최신 2026년 기준만 정상 API로 다시 분석한 실행 67은 `DONE`이며, 원 소명 3051은 `REFLECTED`·잔여 차이 0원이다. 기존 실행 66의 `NEEDS_REVIEW` 결과와 소명·재무 원문은 보존한다. 이 잔여 차이는 조직·항목의 계획 차이 누계에 대한 참고 계산이며 거래별 정산 잔액을 검증한 값은 아니다.

모델의 문장 의미·동일 사건 판정은 수치 대사와 별개이며, 비교 기준이 명시되지 않은 승인 원문은 임의로 고치거나 완료 판정하지 않는다.
