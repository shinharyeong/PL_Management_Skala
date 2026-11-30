# 2026 시나리오 보고서 입력 목록

`scripts/scenario-data/report_catalog.py`는 저장·조회 API가 이미 지원하는 입력만 만든다. import와 함수 호출은 파일·네트워크·DB에 접근하지 않는다. 기존 2026 이력을 보존하며 실행·재실행 시 기존 틀을 재사용할지는 상위 실행기가 결정한다. 이 모듈을 실행해도 등록 작업은 일어나지 않는다.

## 함수와 호출 관계

| 함수 | 결과와 사용처 |
| --- | --- |
| `template_payloads(label)` | `monthly_pnl`, `deferral_review`, `executive_review`별 `{name, definition}`. 각각 `POST /api/v1/report/templates` 요청 본문 |
| `monthly_version_payload(expected_version, label)` | 월간 손익 틀에 비용 상세·소명 원문·한계 설명을 추가한 `{definition, expectedVersion}`. 생성된 월간 틀 ID의 `/versions`에 전달. 최초 최신 버전 1을 확인한 뒤 등록하면 v2 |
| `metric_payloads(prefix)` | 일반 보고서 화면에서 선택할 SQL 지표 두 개의 `{code,name,description,sqlText}`. `POST /api/v1/report/metrics` 요청 본문. 기본 틀에는 연결하지 않음 |
| `classification_rules()` | 시나리오 의미와 기존 분류표 코드의 대응. 실제 소명을 문장 키워드로 자동 판정하지 않음 |
| `classification_payload(scenario_key, category_items)` | 최신 분류표에서 실제 유형 ID를 찾아 `{categoryId}` 반환. 분류 미실행 사례는 `None` 반환 |

소스 폴더명이 `scenario-data`이므로 상위 실행기는 같은 폴더에서 `from report_catalog import ...`로 사용하거나 `importlib.util.spec_from_file_location`으로 불러온다. 이름 접두사는 `template_payloads`와 `monthly_version_payload`에 동일하게 전달한다. 틀 등록·버전 추가·지표 등록·소명 분류에는 기존 API의 인증과 `Idempotency-Key`를 사용한다. 저장된 이름·지표 코드를 먼저 확인하여 단순 재실행으로 버전이나 새 항목을 중복 추가하지 않는다.

## 제공하는 자료 틀

| 키 | 블록 | 기간·범위 |
| --- | --- | --- |
| `monthly_pnl` | 제목·범위 안내·매출/비용/이익 계획 비교표·조직별 영업이익 막대 | 기준월 실적. 조직 차트는 조회 상위 10개 |
| `deferral_review` | 제목·범위 안내·계획/전월 비교표·수락 소명 목록·한계 | 기준월 비교와 소명 원문. 이연 유형만 선별하거나 이후 실현을 판정하지 않음 |
| `executive_review` | 제목·범위 안내·손익 숫자 카드·계획/직전 추정 비교표·소명 목록·한계 | 경영진의 월간 검토자료. 연간 목표 달성·추진 승인·확정 기획 의견을 만들지 않음 |
| 월간 틀 v2 | 기존 블록 유지 + 영업비용 구성·소명 목록·한계 | 원래 v1은 보존 |

`definition`은 `schema_version=1`, `name`, `source=manual`, `blocks`로 구성한다. 블록에 금액이나 특정 조직 ID를 넣지 않으며 생성 시 실제 조회 값을 채운다. 기본 틀에 사용하는 `title/paragraph/footnote/metric_table/chart/numbercard/explist/breakdown`은 Agent의 지원 종류이고, SQL·metricId·월 추이·다른 기준월을 넣지 않는다.

현재 엔진의 `metric_table`은 **당월 값**을 사용하므로 Agent의 연간 전망 수치와 구분한다. `explist`는 조회된 첫 Gap 비교 그룹을 표시한다. 전체 소명·이연 유형 전용 목록을 보장하지 않는다. 분류 결과를 생성 보고서로 직접 전달하는 기능도 현재 별도 연결이 필요하므로 틀의 안내 문장에 이 한계를 유지한다.

## SQL 지표는 일반 보고서 화면 전용

- `organization_monthly_plan_gap`: 같은 `v_op` 버전·연월에 실적과 계획이 모두 있는 조직의 `actual_op_won`, `plan_op_won`, `diff_won`. 원천이 없는 조직을 0원으로 보완하지 않는다.
- `accepted_monthly_replies`: `explanation`의 기준월 실적·수락 원문 회차. 이연 분류만 선별하지 않으며 여러 수락 회차가 있을 수 있다.

두 SQL은 `version=:version`, `year=:base_year`, `month=:base_month`를 바인딩하고 100행으로 제한한다. 금액을 하드코딩하지 않으며 읽기 전용 뷰 계약만 사용한다. 코드 접두사를 달리할 수 있다. 기본값은 `SCN26`이다.

서버에서 지표 등록 응답의 실제 ID를 받은 뒤 일반 보고서 블록에 `{id, kind: 'table', title, metricId}`를 사용할 수 있다. **Agent `report_preview`는 metricId/SQL 블록을 지원하지 않으므로 위 세 기본 틀에 추가하지 않는다.** SQL 컬럼은 `V20261124_1500__report_views.sql`과 `ai/app/chat/schema.py`의 `v_op`, `explanation` 계약에 맞춘다.

## 소명 분류 시나리오

| 시나리오 키 | 실제 분류 | 상태 의미 |
| --- | --- | --- |
| `recurring_gap` | 코드 1 월정액 추정 Gap | 월정액 설명의 이후 지속 여부 검토 |
| `deferral_pending`, `deferral_realized` | 코드 3 이연 효과 | 이연 설명. 실현 여부는 분류와 별도의 후속 원천으로 검증 |
| `temporary_resolved`, `temporary_persistent` | 코드 4 일시적 효과 | 일회성 설명의 이후 해소·잔존 여부 검토 |
| `other_reviewed` | 코드 5 기타 과추정 등 | 검토자가 명시적으로 기타로 배정 |
| `unclassified` | 호출 없음 | 수락했으나 분류하지 않은 사례를 유지 |
| `awaiting_reply` | 호출 없음 | 미회신·수락 전은 분류할 수 없음 |

실행 순서는 `GET /report/explanation-categories` → 새 시나리오의 수락 소명 ID·대상 비교 확인 → `classification_payload` → 본문이 있을 때만 `PUT /report/explanations/{id}/classification?comparison=...`이다. 대상은 **새 시나리오에서 실제로 수락된 소명**이어야 한다. 모듈은 수락 처리·기존 분류 해제·기존 소명 수정·인사이트 결과 삽입을 하지 않는다. 상위 분류 코드 2는 `assignable=false`이므로 직접 배정하지 않는다.

`ACTUAL_VS_PLAN`의 대상은 기준월 실적, `ESTIMATE_VS_PLAN`의 대상은 다음 월 추정이다. 비교를 생략하거나 서로 다른 비교의 금액을 합산해 개선액으로 사용하지 않는다. `matchesGapTotal`은 미분류 소명도 기타에 포함하는 금액 대사 결과이므로 분류 완료를 뜻하지 않는다.

## PDF 추출 시연은 별도 실제 작업

PDF 추출을 시연하려면 실제 `%PDF-` 헤더의 30MB 이하 PDF를 `POST /api/v1/report/pdf-jobs`의 multipart `file`, `maskNumbers=true`로 보낸다. `GET /api/v1/report/pdf-jobs/{id}`의 `SUCCEEDED`와 `definition`을 확인한 뒤 저장 요청에 `sourcePdfJobId`를 지정한다. 원본·추출 결과는 `stored_object`와 `pdf_job`을 통해 저장된다. 수동 틀만 등록한 것을 PDF 추출 결과로 기록하면 안 된다. 이 모듈은 PDF를 생성하거나 업로드하지 않는다.

## 검증 범위

기존 `StoredTemplate` Pydantic 모델로 세 정의와 v2를 검증하고, 실제 `sqlguard.validate`로 두 SQL을 검증했다. 블록 ID 중복·Agent 지원 종류·정의 사본 분리, 분류 키 여덟 종류와 미존재/중복 유형 거절을 메모리에서 확인했다. API 등록·RDS SQL 실행·브라우저·XLSX 왕복은 이 모듈 검증에 포함하지 않으며 상위 실행기가 실제 데이터로 별도 확인한다.
