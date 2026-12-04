# 경영팀을 부탁해 · API 명세 (초안)

| 항목 | 내용 |
| --- | --- |
| 작성일 | 2026-11-23 |
| 기준 | PRD ver1 기능 요구사항(유효 77개, 취소선 제외) · 물리 ERD 설계안([`docs/erd/physical-erd.dbml`](../erd/physical-erd.dbml)) · 인프라 구성([`docs/infrastructure.md`](../infrastructure.md)) |
| 대상 | 브라우저(frontend) → backend 공개 API. backend ↔ report-ai 내부 호출은 마지막 절에 따로 정리 |
| 상세 명세 | [`openapi.yaml`](openapi.yaml)(OpenAPI 3.1) — API별 요청 헤더·경로/쿼리 변수·요청 바디·성공 응답·오류 응답·예시. 이 문서는 개요·FR 대응·정할 것만 다룸 |
| 보는 법 | 저장소 루트에서 `npx @redocly/cli@1.25.11 preview-docs docs/api/openapi.yaml`(브라우저 미리보기) 또는 `build-docs`로 HTML 생성. 생성한 HTML은 커밋하지 않음 |

## 0. 공통 규칙

| 항목 | 규칙 |
| --- | --- |
| Base URL | `/api/v1` (Ingress `/api/*` → backend) |
| 인증 | 이메일(아이디)·비밀번호 로그인 후 받은 세션 토큰을 `Authorization: Bearer <token>`으로 보냄. 비밀번호는 `app_user.password_hash`(BCrypt)에만 저장, 로그인 실패 횟수는 메모리 보관 |
| 역할 | `PLANNER` 경영기획팀 · `ORG_MANAGER` 조직 담당자 · `EXECUTIVE` 경영진. 조직 담당자는 자기 조직 데이터만 조회·수정(FR-MENU-002). 경영진은 조직 없이 P&L Agent가 쓰는 조회 API만 허용(home status·pnl·divisions·op-drivers·waterfall, masters, organizations, report explanations·templates·periods·data·export, insight summary·signals·runs, review-items/{id}). 승인·발송·수정은 모두 403([설계](../development/executive-pl-agent.md)). 표의 권한 열 P=PLANNER, O=ORG_MANAGER |
| 금액 | 원 단위 정밀 십진수를 **문자열**로 주고받음(예: `"1240000000"`). 화면 단위(천원·백만원·억원) 변환은 `unit` 쿼리로 요청하거나 프론트에서 처리. 빈 값·계산 불가는 `null` (0으로 바꾸지 않음) |
| 비율 | 기준값이 0이면 `rate: null`, `rateLabel: "산정 불가"` |
| 시각 | ISO-8601, UTC 저장·KST 표시 (`2026-11-12T09:00:00Z`) |
| 목록 | `?cursor=&limit=` (기본 50, 최대 100). 응답 `{ items: [...], nextCursor }` — 0-2 참고 |
| 상태 변경 명령 | `Idempotency-Key` 헤더와 `expectedStateToken` 본문 필드 — 0-1, 0-2 참고 |
| 오류 형식 | RFC 9457 Problem Details(`application/problem+json`) + `code`·`requestId`·`errors` — 0-3 참고 |
| 파일 | 업로드는 `multipart/form-data`로 backend에 보내고, 형식·크기·조직 검사 후 현재는 로컬 디스크/PVC에 저장(`stored_object`에는 위치·크기·해시). 제출 트랜잭션에서 초안 원본·첨부를 보존 위치로 복사하고, 다운로드는 backend가 권한 확인 후 전달. S3 전환·초안 7일 자동 삭제는 2차 목표이며 현재 자동 정리는 구현하지 않음 |
| 버전 표기 | 조직 제출본 `YYYY-MM-NN`(제출 회차 `seq`) · 승인 버전 `ver{월}.{NN}`(`approved_seq`) · 연간 `YYYY-PLAN-NN` · 월간 master `master_ver{월}.{NN}` · 연간 master `master_plan{연도}.{NN}` — 모두 서버가 계산해 `label`로 내려줌 |

### 0-1. 공통 요청 헤더

| 헤더 | 필수 | 값 | 설명 |
| --- | --- | --- | --- |
| `Authorization` | 로그인·공개 API 외 전부 | `Bearer <token>` | AUTH-02에서 받은 세션 토큰. 없거나 만료되면 `401 UNAUTHENTICATED` |
| `Content-Type` | 본문이 있는 요청 | `application/json`, 파일 업로드는 `multipart/form-data` | 파일은 multipart의 `file` 필드로 보냄 |
| `Accept` | 선택 | `application/json` | 파일 다운로드 API는 파일 스트림(`200`) |
| `Idempotency-Key` | 업무 상태를 저장하는 POST·PUT·PATCH·DELETE 명령 | 클라이언트가 만든 고유 문자열(UUID 권장, 최대 128자) | 같은 사용자·경로·키로 다시 보내면 첫 성공 응답을 그대로 돌려줌(24시간 보관). 같은 키에 다른 본문이면 `409 IDEMPOTENCY_KEY_REUSED`, 첫 요청이 처리 중이면 `409 REQUEST_IN_PROGRESS`. 인증·저장 없는 조회형 POST·아래 명시한 메모리 로그아웃은 예외 |
| `X-Request-ID` | 선택 | 클라이언트 추적 ID | 보내면 그대로 쓰고, 없으면 서버가 만들어 응답 헤더로 돌려줌 |

### 0-2. 공통 성공 응답

**본문**: 감싸는 봉투(`{ success, data }` 같은 것) 없이 리소스 JSON을 그대로 내려준다.

| 상황 | 상태 코드 | 본문 | 헤더 |
| --- | --- | --- | --- |
| 조회 | `200 OK` | 리소스 객체 또는 목록 | — |
| 생성 | `201 Created` | 만든 리소스 | `Location: /api/v1/...` |
| 비동기 작업 접수(파싱·PDF 분석) | `202 Accepted` | 작업 상태 `{ "id", "status": "QUEUED" }` | `Location`: 상태 조회 경로 |
| 수정·명령 | `200 OK` | 바뀐 리소스 | — |
| 삭제·로그아웃 | `204 No Content` | 없음 | — |
| 파일 다운로드 | `200 OK` | 파일 바이트 | `Content-Type`(xlsx·pdf 등), `Content-Disposition: attachment; filename*=UTF-8''...` |
| 멱등 재전송 | 첫 응답과 같음 | 첫 응답과 같음 | `Idempotency-Replayed: true` |

모든 응답에 붙는 헤더: `X-Request-ID`, `Cache-Control: private, no-store`

**목록 응답**

```json
{
  "items": [ { "id": "12", "...": "..." } ],
  "nextCursor": "eyJvIjo1MH0"
}
```

- 다음 페이지는 `?cursor=<nextCursor>`로 요청. 마지막 페이지면 `nextCursor: null`
- `limit` 기본 50, 1~100. 범위 밖이면 `400 INVALID_REQUEST`, 잘못된 커서는 `400 INVALID_CURSOR`

**리소스 공통 필드**

| 필드 | 타입 | 설명 |
| --- | --- | --- |
| `id` | string | DB ID를 문자열로 내려줌(JS 숫자 정밀도 문제 방지) |
| `stateToken` | string | 현재 상태 지문. 수정 명령의 `expectedStateToken`에 그대로 넣음 |
| `label` | string | 화면 표시용 버전 이름(`2026-11-01`, `ver10.01`, `master_ver10.01`) |
| `*At` | string | ISO-8601 UTC 시각 |
| 금액 | string \| null | 원 단위 십진수 문자열, 값이 없으면 `null` |

### 0-3. 공통 오류 응답

**형식** (`Content-Type: application/problem+json`)

```json
{
  "type": "about:blank",
  "title": "Conflict",
  "status": 409,
  "detail": "다른 사용자가 먼저 변경했습니다. 다시 조회해 주세요.",
  "instance": "/api/v1/submissions/12/submit",
  "code": "RESOURCE_CHANGED",
  "requestId": "8f3c2a1e-...",
  "errors": [ { "field": "dueAt", "code": "INVALID_VALUE" } ]
}
```

| 필드 | 설명 |
| --- | --- |
| `status` | HTTP 상태 코드 |
| `detail` | 화면에 그대로 보여 줄 수 있는 한국어 설명. 내부 경로·스택·원본 예외 문구는 넣지 않음 |
| `instance` | 오류가 난 요청 경로(쿼리 제외) |
| `code` | 프론트가 분기할 오류 코드(대문자·밑줄). **화면 분기는 `detail`이 아니라 `code`로 함** |
| `requestId` | 서버 로그 추적용. 문의할 때 이 값을 전달 |
| `errors` | 입력 필드 오류 목록(`field`, `code`). 없으면 빈 배열 |

**공통 오류 코드** (모든 API에 생길 수 있어 API별 표에는 다시 적지 않음)

| 상태 | code | 언제 | 프론트 처리 |
| --- | --- | --- | --- |
| 400 | `INVALID_REQUEST` | 필수 값 누락, 형식·범위 오류, 알 수 없는 쿼리 | `errors`의 필드에 표시 |
| 400 | `INVALID_CURSOR` | 잘못되거나 다른 조건의 커서 | 첫 페이지부터 다시 조회 |
| 401 | `UNAUTHENTICATED` | 토큰 없음·만료 | 로그인 화면으로 이동 |
| 403 | `FORBIDDEN` | 역할이 맞지 않거나 다른 조직의 데이터 | "권한이 없습니다" 안내 |
| 404 | `RESOURCE_NOT_FOUND` | 경로의 리소스가 없거나 볼 수 없음 | 목록으로 돌아가기 |
| 405 | `METHOD_NOT_ALLOWED` | 지원하지 않는 메서드 | 개발 오류 |
| 409 | `RESOURCE_CHANGED` | `expectedStateToken`이 현재 상태와 다름 | 다시 조회한 뒤 재시도 |
| 409 | `IDEMPOTENCY_KEY_REUSED` | 같은 `Idempotency-Key`를 다른 본문에 재사용 | 새 키로 요청 |
| 409 | `REQUEST_IN_PROGRESS` | 같은 키의 첫 요청이 처리 중(`Retry-After: 1`) | 1초 뒤 같은 키로 재전송 |
| 413 | `FILE_TOO_LARGE` | 업로드 한도 초과 | 파일 크기 안내 |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | 지원하지 않는 본문 형식 | 개발 오류 |
| 429 | `RATE_LIMITED` | 요청이 너무 많음 | 잠시 후 재시도 |
| 500 | `INTERNAL_ERROR` | 예상하지 못한 서버 오류 | "잠시 후 다시 시도" + `requestId` 표시 |
| 503 | `PROCESSING_UNAVAILABLE` | 파서·AI 등 처리 서비스 일시 불가 | 잠시 후 재시도 |

**상태 코드 사용 원칙**

| 상태 | 쓰는 경우 | 예 |
| --- | --- | --- |
| 400 | 요청 자체가 잘못됨(형식·필수 값) | 날짜 형식 오류 |
| 401 / 403 | 인증 없음 / 권한 없음 | 조직 담당자가 다른 조직 제출본 조회 |
| 404 | 리소스 없음 | 없는 제출본 ID |
| 409 | 지금 상태에서는 할 수 없음(다시 조회하면 해결될 수 있음) | 이미 마감된 요청, 검토 대기 중인 제출본이 이미 있음 |
| 422 | 형식은 맞지만 업무 규칙 위반(사용자가 내용을 고쳐야 함) | 파일 이름·조직 불일치, 미작성 소명 |

API별 업무 오류 코드(`REQUEST_ALREADY_EXISTS`, `PENDING_ALREADY_EXISTS`, `ANSWER_REQUIRED` 등)는 `openapi.yaml`의 각 API 오류 응답에 적는다.

표 열: **ID · 메서드 · 경로 · 설명 · 주요 요청 · 주요 응답 · 권한 · FR · 관련 테이블**

## 1. 로그인·사용자 (FR-AUTH, FR-MENU)

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ~~AUTH-01~~ | — | ~~`/auth/codes`~~ | 2026-12-04 삭제: 이메일 인증코드 대신 비밀번호 로그인(AUTH-02)으로 바꿈 | — | — | — | — | — |
| AUTH-02 | POST | `/auth/sessions` | 이메일(아이디)·비밀번호로 로그인. 없는·비활성·비밀번호 미설정 계정과 불일치를 같은 오류로 응답, 같은 이메일 5번 연속 실패 시 5분 잠금 | `email`, `password` | `token`, `expiresAt`, `me{user,role,organization,homePath,menus}` · 오류 `INVALID_CREDENTIALS`(400), `LOGIN_LOCKED`(429) | 공개 | AUTH-002, 003, 004 | app_user |
| AUTH-03 | DELETE | `/auth/session` | 인증된 현재 메모리 세션 종료. DB 멱등 기록 없음 | 본문 없음, 기존 `Idempotency-Key`는 선택이며 무시 | `204`; 종료된 토큰의 후속 요청은 `401 UNAUTHENTICATED` | P·O | AUTH-007 | — |
| AUTH-04 | GET | `/me` | 로그인 사용자·역할·조직. 메뉴 구성과 조직 고정에 사용. 경영진은 `homePath`=`/pl-agent/`, `menus`=[] | — | `user`, `role`, `organization{id,code,name}`(O만), `menus[]` | P·O·경영진 | AUTH-004, MENU-001, 002 | app_user, organization |
| AUTH-05 | GET | `/me/badges` | 메뉴 배지 건수. 0이면 프론트에서 숨김 | — | P: `unreadNotifications`, `monthlyReviewNeeded`, `annualReviewNeeded` · O: `openRequests` | P·O | MENU-004 | notification, review_item, submission, request_target |

AUTH-03은 인증 확인 후 현재 토큰만 메모리에서 폐기한다. 멱등 키가 없어도 실행하며,
기존 클라이언트가 보낸 키는 검증·저장하지 않는다. 다른 세션은 유지하고, 폐기한 토큰으로
재호출하면 인증 단계에서 거부하므로 이전 성공 응답을 DB에서 재생하지 않는다.

## 2. 알림 모아보기 (FR-NOTI-A) — 경영기획팀

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| NOTI-01 | GET | `/notifications` | 알림 목록(날짜 묶음) + 요약 지표 + 유형별 건수 | `type`=ALL·SUBMISSION·REPLY·OVERDUE, `unreadOnly`, `sort`=LATEST | `summary{unreadCount, replyPendingCount, overdueOrganizationCount}`, `typeCounts`, `groups[{date, items[{id,type,title,organization,actor,occurredAt,read,link{path,query}}]}]` | P | NOTI-A-001, 002, 003, 005 | notification |
| NOTI-02 | POST | `/notifications/read` | 읽음 처리. 모두 읽음 또는 선택 | `ids[]` 또는 `all: true` | `unreadCount` | P | NOTI-A-004 | notification.read_at |
| NOTI-03 | POST | `/notifications/unread` | 선택 알림 보관 해제. 로그인한 담당자의 알림만 처리하고 재시도 시 같은 결과 | `ids[]`(1~200개), `Idempotency-Key`; `all`은 허용하지 않음 | `unreadCount` | P | NOTI-A-004 | notification.read_at |

`link`는 [검토하기]·[현황 보기]로 이동할 화면 경로와 선택할 요청·조직·항목 ID를 담는다(FR-NOTI-A-005). 수락·재요청은 이동한 화면의 API로 한다.

## 3. 홈 · 전사 손익 현황 (FR-HOME) — 경영기획팀

공통 쿼리: `period`=MONTH·YEAR(FR-HOME-004), `year`, `month`, `masterId`(이전 master 선택 시, 없으면 최신), `scope`=COMPANY, `unit`.

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HOME-01 | GET | `/home/status` | 데이터 상태와 마감 진행 막대 | `year`, `month` | `dataStatus`=CONFIRMED·PROVISIONAL·NONE, `master{id,label}`, `masters[]`(이전 master 선택용), `dueAt`, `dDay`, `steps[{key: REQUESTED·SUBMITTED·GAP_REVIEW·EXPLAINED·MASTER, done, total, date}]` | P | HOME-001, 002 | master_version, submission_request, request_target, submission, review_item |
| HOME-02 | GET | `/home/todos` | 오늘 할 일(연간/월간 탭) | `tab`=ANNUAL·MONTHLY, `year`, `month` | `items[{key, label, count, link}]` (요청 필요·미제출·검토 필요 조직·소명 검토 필요 조직). 검토 필요 조직은 조직별 현황 `workflowStatus`=REVIEW_NEEDED와 같은 기준이며 소명 회신 대기 조직은 세지 않음 | P | HOME-003 | submission_request, request_target, submission, review_item |
| HOME-03 | GET | `/home/pnl` | 핵심 KPI 3개 + 전사 손익 요약표(답안지 행 순서) | 공통 쿼리 | `dataStatus`, `kpis[{key: REVENUE·COST·OP, actual, vsPlanRate, vsPlanAmount}]`, `rows[{reportItemId, kind: ITEM·OP, name, level, actual, vsPlanRate, vsPlanAmount, vsPrevEstimateRate, vsPrevEstimateAmount, gapExceeded, explanation?}]`, `opMargin{actualRate, planRate, vsPlanPoint, prevEstimateRate, vsPrevEstimatePoint}` | P | HOME-001, 004, 005, 006 | master_source → financial_line/value, report_item, gap_comparison, review_explanation |
| HOME-04 | GET | `/home/op-drivers` | 항목·조직별 영업이익 변동 원인 Top 5 (계획 대비, 비용 증가는 음수) | 공통 쿼리, `limit`=5 | `dataStatus`, `items[{organization, reportItemId, reportItemName, opDiff, opDiffRate}]`(차이 절댓값 큰 순), `decreases`, `increases`(각각 limit개, 감소·증가 별도 선정), `total` | P | HOME-007 | master_source, financial_value, annual_master_source |
| HOME-05 | GET | `/home/divisions` | 사업부별 손익 표(사업부 = 제출 조직 17개) | 공통 쿼리 | `dataStatus`, `columns[{organization, revenue, op, opContributionRate, opMarginRate, vsPlanAmount}]`(조직 코드 순), `total{revenue, op, opMarginRate, vsPlanAmount}` | P | HOME-008 | master_source, financial_value |
| HOME-06 | GET | `/home/waterfall` | 손익 흐름(워터폴) 단계 금액 | 공통 쿼리 | `dataStatus`, `steps[{key: REVENUE·COST·OP, reportItemId, name, amount, kind: TOTAL·DEDUCTION, breakdown[{reportItemId, name, amount}]}]` | P | HOME-009 | report_item, financial_value |
| HOME-07 | GET | `/home/division-pnl` | 사업부 한 곳의 월간 매출·영업비용·영업이익 실적·계획(보고서 손익 참고자료, 읽기 전용) | `year`, `month`, `organizationId`, `masterId?` | `dataStatus`, `included`(그 달 출처에 조직이 있는지), `values[{key: REVENUE·COST·OP, actual, plan}]`(값 없으면 null) | P | - | master_source, financial_value |

`dataStatus`: 그 달 master가 있으면 CONFIRMED, 아직 모든 조직이 승인되지 않아 master가 없으면 승인된 제출본만으로 계산한 PROVISIONAL, 승인본이 하나도 없으면 NONE. 잠정 값은 저장하지 않는다.

HOME-03~06 계산 기준:

- 실적: 그 달 master(`masterId`가 없으면 최신 master)의 조직별 승인본. master가 없으면 조직별 최신 승인본(잠정)
- 계획: 월간 요청을 보낼 때 고정한 확정 연간 계획(`request_target.confirmed_plan_submission_id`)의 계획 값. 월간 시트 안의 계획 열은 쓰지 않는다
- 월간 전월 추정: 전월 요청의 최신 master(없으면 최신 승인본)에 적힌 이번 달 추정 값. 1월은 없음(null)
- 연간 전년 실적 대비: 전년 12월 요청의 최신 master(없으면 최신 승인본)의 1~12월 ACTUAL 합계와 비교한다. 전년 추정은 포함하지 않으며 자료가 없으면 null이다. 호환성을 위해 응답 필드명 vsPrevEstimateAmount/Rate·prevEstimateRate는 유지한다.
- `period=YEAR`: 연간 전체. 실적 = 고른 달 시트의 1월~그 달 실적 + 다음 달~12월 추정, 계획 = 1~12월 계획, 전월 대비 = 전월 시트의 같은 연간 전망. `month`가 없으면 승인본이 있는 가장 최근 달. `period=MONTH`에서 `month`가 없으면 이번 달(KST)
- 매출 = REVENUE 항목 합, 영업비용 = COST 항목 합, 영업이익 = 매출 − 영업비용. 영업이익률 = 영업이익 / 매출 × 100은 금액이 아니라서 `opMargin`으로 따로 내려준다
- `gapExceeded`·`explanation`: 승인본 항목 중 Gap 기준을 넘은 실적 항목, 그 항목의 마지막 수락 소명("조직명: 소명", 여러 조직이면 줄바꿈)
- HOME-06: 답안지에 매출원가·매출총이익·영업외손익이 없어 매출(TOTAL) → 영업비용 중계정(DEDUCTION) → 영업이익(TOTAL) 순으로 내려준다. `breakdown`은 그 단계의 하위 항목

## 4. 연간 계획 관리 · 월간 시트 요청 (FR-YEAR, FR-MONTH-001~003) — 경영기획팀

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| REQ-01 | GET | `/organizations` | 요청 대상 조직 목록(체크박스 표) | `active=true`, `q` | `items[{id, code, name, managers[{name, email}]}]` | P | YEAR-001, MONTH-001 | organization, app_user |
| REQ-02 | POST | `/submission-requests` | 연간 계획·월간 시트 요청 일괄 발송 | `type`=ANNUAL_PLAN·MONTHLY_ACTUAL, `year`, `month`(월간만), `dueAt`(지금 이후), `message`, `organizationIds[]`(기본 전체) | `201` `request{id, type, year, month, status: OPEN}` · 오류 `REQUEST_ALREADY_EXISTS`, 지난 기한 `400` | P | YEAR-001, MONTH-001 | submission_request, request_target, notification |
| REQ-03 | GET | `/submission-requests` | 요청 목록(진행 중인 요청) | `type`, `year`, `status` | `items[{id, type, year, month, requestedAt, dueAt, status, submittedCount, targetCount}]` | P | YEAR-002, MONTH-002 | submission_request, request_target, submission |
| REQ-03A | POST | `/submission-requests/{requestId}/targets` | 진행 중인 월간 요청의 미요청 조직에 추가 발송 | `organizationIds[]`, `dueAt`, `message` | 요청 요약 · 기존 제출·기한 유지, 추가 조직별 발송 시각·기한·메시지 저장. 이미 발송한 조직이 섞이면 전체 취소(`REQUEST_TARGET_ALREADY_SELECTED`) | P | MONTH-001 | request_target.dispatch_* |
| REQ-04 | GET | `/submission-requests/{requestId}` | 조직별 진행 현황 표 | — | `request`, `targets[{organization, selected, requestedAt(=조직별 요청 발송일), dueAt, displayStatus: NOT_REQUESTED·SUBMITTED·OVERDUE·WAITING, latestSubmission{id, status, label}}]` · 미요청 조직의 발송일·기한은 null | P | YEAR-002, MONTH-002 | request_target, submission |
| REQ-05 | GET | `/submissions` | 조직 행을 눌렀을 때 회신 이력 카드 | `requestId`, `organizationId` | `items[{id, label, status, submittedBy, submittedAt, replyMessage, file{name, url}, reviewComment, reviewedAt}]` | P | YEAR-003, MONTH-003 | submission |
| REQ-06 | POST | `/submissions/{submissionId}/decisions` | 회신 수락 또는 재제출 요청(재요청 시 코멘트 필수). 전 조직 수락 시 연간·월간 master 자동 생성. 선택 검토·소명 요청 항목이 미완료이면 EXPLANATIONS_NOT_ACCEPTED(409). 선택하지 않은 미승인 항목은 반영하지 않으며, 승인 시점의 '승인됨'(소명 수락·항목 승인) 항목만 reflected_at으로 기록하고 월간 취합·다운로드·홈·보고서에도 같은 기준 적용 | `decision`=APPROVE·REJECT, `comment`(REJECT 필수), `rejectedReviewItemIds[]`(반려 항목), `expectedStateToken` | `submission{status, approvedLabel}`, `masterPublished{id, label}?` · 오류 `COMMENT_REQUIRED` | P | YEAR-003, MONTH-003, HIST-004 | submission.reject_reason·approved_seq, review_item.rejected, master_version, annual_master |
| REQ-07 | GET | `/submissions/{submissionId}/file` | 회신 첨부(제출 엑셀) 다운로드 | — | 파일 스트림 | P·O | YEAR-003, MONTH-003, ARCH-002 | stored_object |

## 5. 월간 시트 관리 · Gap 검토 (FR-MONTH-004~012) — 경영기획팀

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| GAP-01 | GET | `/submissions/{submissionId}/comparison` | 기준 대상·비교 대상 버전으로 Gap 계산 결과 | `baseSubmissionId`(기본: 현재 기준 버전; 금액은 원 단위, 조직은 제출본으로 결정) | `base{label}`, `target{label}`, `rows[...]` | P | MONTH-004 | submission, financial_value |
| GAP-02 | GET | `/submissions/{submissionId}/comparison/file` | Gap 계산 결과 엑셀 다운로드 | GAP-01과 같음 | xlsx 스트림 | P | MONTH-004 | — |
| GAP-03 | GET | `/gap-thresholds/current` | 현재 Gap 기준(비교 3종) | — | `items[{comparison: ACTUAL_VS_PLAN·ESTIMATE_VS_PREVIOUS·ESTIMATE_VS_PLAN, percentEnabled, percent, amountEnabled, amount}]` | P | MONTH-005 | gap_threshold |
| GAP-04 | POST | `/gap-thresholds/preview` | 기준 적용 전 영향 건수 미리보기 | `comparison`, `percentEnabled`, `percent`, `amountEnabled`, `amount` | `affectedCount` | P | MONTH-005 | gap_threshold, review_item |
| GAP-05 | POST | `/gap-thresholds` | 기준 적용(새 행 생성, 이후 제출부터 적용) | GAP-04와 같음 + `expectedStateToken` | `threshold{id, appliedAt}` | P | MONTH-005 | gap_threshold, gap_threshold_guard |
| GAP-06 | GET | `/review-items` | Gap 계층형 표(대/중/소/상세)와 상태 탭 건수 | `requestId`, `organizationId`, `comparison`, `tab`=NEEDS_REVIEW·SELECTED·IN_PROGRESS·RE_REVIEW·ACCEPTED·EXCLUDED·ALL, `sort`=DIFF·RATE, `order`, `q`, `unit` | `tabCounts`, `tree[{reportItem, level, plan, actual, diff, rate, stage(1~5), reviewItemId?, children[]}]` | P | MONTH-006 | review_item, report_item, gap_comparison, review_explanation |
| GAP-07 | POST | `/review-items/actions` | 선택 항목 처리: 제외 / 선택 항목 검토하기 / 일괄 소명 요청 | `action`=EXCLUDE·SELECT·REQUEST_EXPLANATION, `items[{reviewItemId, expectedStateToken}]`, `note`(제외 사유), `dueAt`(지금 이후)·`message`(소명 요청) | `items[{reviewItemId, workflowState}]`, `tabCounts` · 지난 기한 `400` | P | MONTH-007, 009, 010, 012 | review_item.workflow_state, review_workflow_event, review_explanation, notification |
| GAP-08 | GET | `/review-items/{reviewItemId}` | Gap 상세: 선택 항목 요약 + 버전별 소명 이력·담당자 메모 | — | `summary{path, plan, actual, diff, rate, threshold}`, `explanations[{round, requestNote, requestedBy, dueAt, answer, answeredBy, verdict, reviewNote, attachments[], inheritedFrom?, approvedLabel?}]` | P·O | MONTH-009, 011 | review_item, review_explanation, review_attachment |
| GAP-09 | GET | `/review-items/{reviewItemId}/evidence` | 답안지 셀에 걸린 원천 셀 목록(셀 오름차순) | — | `items[{sourceSheet, sourceCell, account, description(거래내역·산출근거), amount}]` | P·O | MONTH-009 | financial_line, financial_value, account_item |
| GAP-10 | GET | `/review-items/{reviewItemId}/versions` | 같은 셀을 버전별 한 줄 비교(확정 v1.01 · 현재 · 신규 업로드) | — | `columns[{submissionId, label, state: CONFIRMED·CURRENT·NEW, approvedAt}]`, `rows[{cell, values[], change, sourceAmount, basis, uploadExplanation}]` | P | MONTH-010 | submission, financial_line, financial_value, review_explanation |
| GAP-11 | POST | `/review-items/{reviewItemId}/decisions` | 소명 수락 / 재요청 | `verdict`=ACCEPT·REQUEST_AGAIN, `note`(재요청 시 필수), `dueAt`(재요청 시 필수·지금 이후, 없거나 지났으면 422 `DUE_REQUIRED`), `expectedStateToken` | `explanation{round, verdict}`, `workflowState` | P | MONTH-011, YEAR-003 | review_explanation |

## 6. 조직별 현황 · 아카이브 (FR-ARCH) — 경영기획팀

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ARCH-01 | GET | `/organizations` | 조직 검색·선택 (REQ-01과 같음) | `q` | 조직 목록 | P | ARCH-001 | organization |
| ARCH-02 | GET | `/organizations/{organizationId}/versions` | 월별 최종 버전, 월을 고르면 그 달 버전 이력 | `year`, `month`(선택) | `months[{month, finalLabel}]`, `history[{submissionId, label, status, lastModifiedAt, file{name, url}}]` | P | ARCH-002 | submission |
| ARCH-03 | GET | `/submissions/{submissionId}/change-history` | 버전의 변경 이력(변경 일자별 항목·소명 사유, 소명/재소명). 아카이브 화면은 승인된 제출본만 보이고, 이 값과 PROOF-02의 answerCell·reflected로 제출 원본 엑셀에서 승인됨 항목의 답안지 칸에만 사유를 표시한다 | — | `dates[{changedAt, state: EXPLAINED·RE_EXPLAINED, items[{no, code, name, month, scenario, explanation, explanationId, round}]}]` (`explanationId`는 review_explanation.id로 ARCH-06 검색 결과와 같은 값, `round` 1 = 최초 소명·2 이상 = 재소명) | P | ARCH-003 | review_item, review_explanation |
| ARCH-04 | GET | `/masters` | 월별 master 목록과 상태 | `year` | `items[{id, month, label, state: WAITING·CONFIRMED, createdAt}]` | P | ARCH-004 | master_version |
| ARCH-05 | GET | `/masters/{masterId}/file` | master 엑셀 다운로드 | — | xlsx 스트림 | P | ARCH-004 | master_source |
| ARCH-06 | GET | `/archive/explanations` | 승인된 월간 제출본의 소명 검색(셀장고 헬퍼). 승인(APPROVED) 제출본의 답변 있는 소명만, 읽기 전용 | `organizationId`, `year`, `month`(제출 월 또는 소명 대상 월), `q`(공백 구분 검색어 최대 5개, 모두 항목명·소명 글에 포함), `limit`(1~50, 기본 20) | `items[{explanationId, submissionId, organizationId, organizationName, year, submissionMonth, versionLabel, approvedLabel, itemCode, itemName, targetMonth, scenario, round, answeredAt, explanation}]`, `years[]`(걸린 제출 연도), `truncated` | P | — | review_explanation, review_item, submission |

## 7. 요청함 (FR-NOTI-U) — 조직 담당자

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| INBOX-01 | GET | `/inbox` | 내 조직의 열린 요청 카드(제출 요청·소명 요청) | — | `organization`, `openCount`, `items[{kind: SUBMISSION·EXPLANATION, title, requestId, submissionId, draftSubmissionId, dueAt, action: START_SUBMISSION·START_EXPLANATION, link}]` — `draftSubmissionId`는 마지막 제출본 이후 업로드한 최신 초안(없으면 null), `submissionId`는 재제출 요청·소명 대상 제출본 | O | NOTI-U-001, 002 | submission_request, request_target, submission, review_explanation |

## 8. 엑셀 업로드·검증 (FR-UPLOAD) — 조직 담당자

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| UP-01 | GET | `/submission-template/file` | 제출 양식 다운로드(연간·월간 공통 파일 하나) | — | 파일 스트림 · 파일이 없으면 404 `TEMPLATE_NOT_FOUND` | P·O | UPLOAD-002 | — |
| UP-03 | POST | `/submission-requests/{requestId}/submissions` | 엑셀 업로드 → 파일 규칙 확인 → 로컬/PVC 초안 저장 → 제출 초안 생성 → 프로세스 내 파싱 작업 등록 | multipart `file`(.xlsx·.xlsb, 요청당 1개) | `202` `submission{id, status: DRAFT, kind: ANNUAL_PLAN·MONTHLY_ACTUAL, title}`, `parsingJob{status: QUEUED}` · 오류 `INVALID_FILENAME`(422), `ORGANIZATION_MISMATCH`, `UNSUPPORTED_FILE_TYPE`(415), `FILE_TOO_LARGE`(413) | O | UPLOAD-001, 003, 004, 005 | submission, stored_object, parsing_job |
| UP-04 | GET | `/submissions/{submissionId}` | 제출본 상태 조회. 파싱 진행 중에는 폴링 | — | `submission{status, label, ...}`, `parsingJob{status: QUEUED·RUNNING·SUCCEEDED·FAILED}`, `validation{canSubmit}` | P·O | UPLOAD-005 | submission, parsing_job |
| UP-05 | GET | `/submissions/{submissionId}/diagnostics` | 검증 결과 · 수정 필요 표 | — | `errorCount`, `items[{sourceCell, item, rule, guide}]` (예: 손익제출!N40 · 설비 임차료 · 금액 누락) | O | UPLOAD-006 | parsing_job, submission_validation |
| UP-06 | POST | `/submissions/{submissionId}/parsing-retries` | 같은 파일로 파싱 재시도 | `expectedStateToken` | `parsingJob{status: QUEUED, attemptNo}` | O | UPLOAD-005 | parsing_job |

'파일 다시 선택'은 UP-03으로 새 DRAFT를 만든다. 이전 DRAFT의 파싱·소명은 섞지 않는다.

## 9. 변경 확인·소명·제출 (FR-PROOF, FR-RESUB) — 조직 담당자

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| PROOF-01 | POST | `/submissions/{submissionId}/validation` | 비교 기준 대비 변경 감지·소명 대상 생성 | `expectedStateToken` | `baseline{submissionId, label, kind: PREV_MONTH_APPROVED·REJECTED·NONE}`, `progress{answered, required}`, `canSubmit` · 연간 계획 첫 제출은 `kind: NONE` | O | PROOF-001, 007, RESUB-005 | review_item, gap_comparison, submission_validation |
| PROOF-02 | GET | `/review-items` | 소명 대상 목록(매출/비용 → 대상 월 실적/추정 → 항목). Gap 기준은 내려주지 않음 | `submissionId`, `view=ORG` | `tree[{group, month, scenario, items[{reviewItemId, name, sourceCell, answerCell?(소명이 붙는 답안지 칸, 예 답안지!AF14), reflected(제출본 승인 때 승인됨이던 항목), baseline, current, previous?, rate, rateLabel, answerState: EMPTY·WRITTEN}]}]` | O | PROOF-002, RESUB-005 | review_item, financial_value |
| PROOF-03 | GET | `/review-items/{reviewItemId}` | 변경 내역 상세 + 지난 소명 사유(승인 배지) (GAP-08과 같은 경로, 조직 보기) | — | `rows[{sourceCell, baseline, previous?, current, diff, rate}]`, `previousExplanation{answer, verdict: ACCEPTED, label}?`, `requestNote?`(재제출 요청 메시지) | O | PROOF-003, 004, RESUB-005 | review_item, review_explanation |
| PROOF-04 | PUT | `/review-items/{reviewItemId}/answer` | 이번 소명 작성·수정(제출 전까지) | `answer`, `expectedStateToken` | `answerState: WRITTEN`, `progress` | O | PROOF-005 | review_explanation |
| PROOF-05 | POST | `/review-items/{reviewItemId}/attachments` | 소명 파일 첨부(검사 후 로컬/PVC 초안 저장, 제출 시 보존) | multipart `file`(1~16MiB), `expectedStateToken` | `attachment{id, name, size}` | O | PROOF-005 | review_attachment, stored_object |
| PROOF-06 | GET | `/review-items/{reviewItemId}/attachments` · `/attachments/{attachmentId}/file` | 첨부 목록·다운로드 | — | 목록 · 파일 스트림 | P·O | PROOF-005, MONTH-011 | review_attachment |
| PROOF-07 | GET | `/submissions/{submissionId}/submit-preview` | 제출 내용 확인 화면 | — | `file{name, savedAs}`, `expectedLabel`, `baseline{label}`, `items[{name, month, scenario, amount}]` | O | PROOF-008, 009, RESUB-007 | submission, review_item |
| PROOF-08 | POST | `/submissions/{submissionId}/submit` | 제출하기 → 새 제출본 '검토 대기' | `replyMessage`, `expectedStateToken` | `submission{status: PENDING, seq, label}` · 오류 `ANSWER_REQUIRED`(미작성 항목 목록), `VALIDATION_FAILED` | O | PROOF-006, 010, RESUB-007, YEAR-003 | submission.reply_message, notification |

## 10. 제출 이력·재제출 (FR-HIST, FR-RESUB-001) — 조직 담당자

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| HIST-01 | GET | `/submissions` | 제출본 목록·필터(월간/연간 탭) | `type`=MONTHLY_ACTUAL·ANNUAL_PLAN, `year`, `month`, `displayStatus`=PENDING·APPROVED·RESUBMIT_REQUESTED·SUPERSEDED | `total`, `items[{id, requestTitle, period, submittedAt, displayStatus, label, actions}]` | O | HIST-001, 002 | submission |
| HIST-02 | GET | `/submissions/{submissionId}` | 제출본 상세(검토 대기·재제출 요청·반려된 제출본) | — | `status`, `submittedAt`, `file`, `baseline`, `previousSubmission?`, `explanations[{item, month, answer}]`, `inheritedExplanations[]`, `rejectComment?`, `rejectedItems[{reviewItemId, sourceCell, reason, previousExplanation}]`, `nextSubmission?`, `history[{event: SUBMITTED·RESUBMIT_REQUESTED·RESUBMITTED, actor, at}]`, `approvedItemCount`(Gap 검토 승인됨 항목 수, 승인 확인창용) | O | HIST-003, 004, RESUB-001 | submission, review_item.rejected, review_explanation |

재제출 흐름(FR-RESUB-001, 005, 007)은 새 API 없이 UP-01~06 → PROOF-01~08을 그대로 쓴다. 비교 기준이 반려된 제출본이면 PROOF-02·03 응답에 `previous`(직전 제출값)가 함께 온다.

## 11. AI 보고서 만들기 (FR-RPT) — 경영기획팀

보고서 결과물은 DB에 저장하지 않는다. 저장 대상은 자료 틀(버전), 지표 사전, 소명 분류뿐이다.

| ID | 메서드 | 경로 | 설명 | 주요 요청 | 주요 응답 | 권한 | FR | 관련 테이블 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| RPT-01 | POST | `/report/pdf-jobs` | PDF 업로드 → 저장 → report-ai에 분석 요청(비전 LLM, 12절. 1차 HTTP, 2차 RabbitMQ `pdf.jobs`) | multipart `file`(.pdf), `maskNumbers`(기본 true) | `202` `job{id, status: RUNNING}` · report-ai 전달 실패 시 `503 REPORT_AI_UNAVAILABLE`(작업은 FAILED) | P | RPT-001 | pdf_job, stored_object |
| RPT-02 | GET | `/report/pdf-jobs/{jobId}` | 분석 상태·추출 블록(구성 확인용). 폴링 | — | `status`, `definition`(AI가 추출한 틀 초안, 확인 필요 블록은 `needs_review`), `pages[{no, maskedImageUrl}]`(`GET /report/pdf-jobs/{jobId}/pages/{no}` PNG, 숫자 가림), `errorCode`, `errorMessage` · 실패 시 직접 만들기 안내 | P | RPT-001, 010, 011 | pdf_job |
| RPT-03 | GET | `/report/templates` | 틀 목록(경영기획팀 공용, 최신 순) | `cursor`, `limit` | `items[{id, name, latestVersion, createdAt, updatedAt}]`, `nextCursor` | P | RPT-003 | report_template |
| RPT-04 | POST | `/report/templates` | 틀 저장(새 틀, v1). AI 추출 확정본 또는 직접 만든 틀 | `name`, `definition`(AI 틀 형식, 백엔드는 봉투 `schema_version·name·blocks[].id·kind`만 검사), `sourcePdfJobId?` | `201` `template{id, name, version: 1, latestVersion, definition}` · 오류 `INVALID_TEMPLATE`(422) | P | RPT-002, 010, 011 | report_template, report_template_version |
| RPT-05 | POST | `/report/templates/{templateId}/versions` | 틀 새 버전 저장(이전 버전 유지) | `definition`, `expectedVersion` | `201` `template{version, latestVersion, definition}` · 오류 `REPORT_REVISION_CHANGED`(409), `INVALID_TEMPLATE`(422) | P | RPT-002, 008 | report_template_version |
| RPT-06 | GET | `/report/templates/{templateId}` | 틀 불러오기(구성 확인 건너뜀) | `version`(기본 최신) | `template`, `definition` | P | RPT-003 | report_template_version |
| RPT-07 | GET | `/report/periods` | 기준 월 선택지와 월별 상태 | `year`(기본 올해) | `default{year, month}`(최근 확정 월, 없으면 최근 잠정 월), `year`, `months[{month, state: CONFIRMED·PROVISIONAL·NONE, masterId?}]` (보고서용 뷰 `dim_version` 기준) | P | RPT-004 | master_version, submission |
| RPT-08 | GET | `/report/metrics` | 지표 사전 목록 | `q` | `items[{id, code, name, description}]` | P | RPT-005 | metric |
| RPT-09 | POST | `/report/metrics` | 자주 쓰는 SQL을 지표 사전으로 등록(검사는 report-ai `/v1/sql-check`) | `code`, `name`, `description`, `sqlText` | `201` `metric{id, code, name}` · 오류 `SQL_NOT_ALLOWED`(422), `METRIC_CODE_EXISTS`(409), `REPORT_AI_UNAVAILABLE`(503) | P | RPT-006 | metric |
| RPT-10 | POST | `/report/data` | 블록 데이터 채우기(지표 또는 확정 SQL, AI 문장 없음). report-ai로 위임 | `base{year, month}`, `blocks[]`(틀의 블록 그대로, `metricId`는 backend가 지표 SQL로 바꿔 넘김) | `dataStatus`, `blocks[{id, …}]`(AI 형식, 계산할 수 없는 칸은 `missing`) | P | RPT-004, 005 | db-mcp 보고서용 뷰 |
| RPT-11 | POST | `/report/nl-query` | 자연어 질의 → SQL 생성·미리보기(text2SQL, 읽기 전용) | `question`, `baseYear`, `baseMonth` | `status: OK·CLARIFY·UNKNOWN`, `sql`, `explanation`, `preview{columns, rows}`, `clarifyQuestion`, `clarifyOptions[]` | P | RPT-006 | db-mcp 보고서용 뷰 |
| RPT-12 | GET | `/report/explanation-categories` | 소명 사유 유형 분류표 | `tableVersion`(기본 최신) | `items[{id, code, name, parentCode, catchAll, assignable}]` (상위 유형 = 하위 합, catchAll = '기타') | P | RPT-007 | explanation_category |
| RPT-13 | GET | `/report/explanations` | Gap 설명 블록용 승인 소명 카드 + 제안 분류 | `year`, `month`, `comparison` (실적 비교는 기준 월, 추정 비교는 기준 월+1 항목) | `items[{explanationId, organization, item, gapAmount, answer, categoryId, suggestedCategoryId, suggestionSource: RULE·LAST_MONTH}]`, `reviewing[]`, `gapTotal`, `categoryTotals`, `classifiedTotal`, `matchesGapTotal` | P | RPT-007 | review_explanation, explanation_classification, gap_comparison |
| RPT-14 | PUT | `/report/explanations/{explanationId}/classification` | 소명 카드를 분류함에 배치 | `categoryId`(null이면 빼기), `comparison?` | `explanationId`, `categoryId`, `categoryTotals`, `classifiedTotal`, `gapTotal`, `matchesGapTotal` · 오류 `EXPLANATION_NOT_ACCEPTED`(409), `CATEGORY_NOT_ASSIGNABLE`(400) | P | RPT-007 | explanation_classification |
| RPT-15 | POST | `/report/ai/edit` | 대화로 자료 편집 → 변경안(블록 추가·삭제·이동·글꼴). 숫자는 바꾸지 않음 | `definition`, `instruction` | `status: EDIT·CLARIFY·REFUSED·UNAVAILABLE`, `message`, `proposals[{op: add_block·remove_block·move_block·set_style·add_column, target, description, patch}]` | P | RPT-012 | — (저장 안 함) |
| RPT-16 | POST | `/report/export` | 자료 XLSX 내보내기(1개씩, 저장 안 함). 틀·기준 월로 다시 채워 숫자는 원 단위 값 그대로. PNG·PDF는 화면(브라우저)에서 만든다 | `templateId`, `version?`(기본 최신), `period{year, month}`, `blockId?`, `format`=XLSX | xlsx 스트림 · 오류 `REPORT_AI_UNAVAILABLE`(503) | P | RPT-008, 009 | — |

## 11-1. 경영 의사결정 에이전트

계산 계약은 [decision-agent.yaml](decision-agent.yaml), 근거 조사·조직 워크플로 계약은
[decision-workflow.yaml](decision-workflow.yaml), 읽기 전용 대화 계약은
[decision-assistant.yaml](decision-assistant.yaml), 업무·계산 규칙은
[개발 설계](../development/pnl-decision-agent.md)를 따른다. 기존 제출·Gap 소명을 변경하지 않고
확정 원천을 활용하는 별도 분석·개선 과제 기능이다. ERP 연동은 포함하지 않는다.
분석과 전체 근거에는 소유 PLANNER만 접근한다. ORG_MANAGER는 자기 조직에 발행된 확인 요청과
회신·진행 상태만 다루며 전사 분석이나 다른 조직 금액을 받지 않는다.

| Method | 경로(`/api/v1` 기준) | 동작 |
| --- | --- | --- |
| POST | `/decision-agent/assistant` | 선택 master·선택 분석으로 읽기 전용 대화, 멱등 저장 없음 |
| GET | `/decision-agent/baselines?year=` | 확정 월간 마스터 선택지 |
| GET | `/decision-agent/analyses` | 본인의 분석 목록, 최신 수정 순 |
| POST | `/decision-agent/analyses` | 목표·조건·확정 기준 스냅샷 생성 |
| GET | `/decision-agent/analyses/{id}` | 고정 기준과 저장된 분석 조회 |
| PUT | `/decision-agent/analyses/{id}/candidates` | 후보 전체 교체·이전 결과 무효화 |
| POST | `/decision-agent/analyses/{id}/runs` | 저장한 후보 계산·의사결정서 초안 생성 |
| POST | `/decision-agent/goal-proposals` | 자연어 목표·연도·보호 조건 제안, 사용자 확인 필수 |
| GET | `/decision-agent/analyses/{id}/research` | 최초 고정 근거와 마지막 가설, 미조사는 204 |
| POST | `/decision-agent/analyses/{id}/discover` | 고정 원천 손익·수락 소명에서 금액 미정 개선 가설 발굴 |
| GET | `/decision-agent/work-items?analysisId=` | 소유 분석 또는 발행된 자기 조직 요청함 |
| POST | `/decision-agent/analyses/{analysisId}/work-items` | candidateId/hypothesisId 중 하나로 확인 요청 초안 생성 |
| GET | `/decision-agent/work-items/{id}` | 요청·회신·검토·결정·추적 이력 |
| POST | `/decision-agent/work-items/{id}/issue` | 기획자 확인 후 인앱 요청함에 발행 |
| POST | `/decision-agent/work-items/{id}/replies` | 조직의 실현 가능 여부·후보·근거 회신 |
| POST | `/decision-agent/work-items/{id}/reviews` | 기획자 수락·보완 요청·거절 |
| POST | `/decision-agent/work-items/{id}/decisions` | 외부 경영 결정자·증빙·추진 여부 기록 |
| GET | `/decision-agent/work-items/{id}/followup-baselines` | 같은 연도 후속월·담당 조직의 확정 기준 선택지 |
| POST | `/decision-agent/work-items/{id}/progress` | 조직의 실행 경과와 후속 확정본 전망 비교 |
| POST | `/decision-agent/work-items/{id}/cancel` | 사유를 남겨 요청/미완료 과제 취소 |

상태 변경은 공통 `Idempotency-Key`를 쓰고, 후보 저장·분석 실행은
`expectedStateToken` 대신 정수 `expectedRevision`을 보낸다. 불일치는
`409 RESOURCE_CHANGED`다. 분석·요청 목록은 `{items}`이며 아직 cursor를 제공하지 않는다.
마스터 ID·금액은 문자열이고 미계산 `result`·`narrative`는 null이다.

기준은 생성할 때 복사해 고정한다. 근거 검토 후보와 가정을 구분하고 보호 비용·기간·
사용자 지정 중복 그룹·순효과를 검증한다. `COMPLETED`는 계산/초안 완료,
후보 `REVIEWED`는 기획자의 근거 검토 표시다. 수동 후보의 근거 검토 표시와 조직 회신을
수락하여 반영한 후보를 구분하려면 연결된 WorkItem과 그 검토 이력을 함께 확인한다.
이 표시 자체는 추진 승인·효과 실현을 의미하지 않는다.
자연어 조건을 임의로 강제하거나 과거 Gap 소명을 미래 개선액으로 자동 변환하지 않는다.

### 읽기 전용 대화와 실제 Tool 호출

`POST /decision-agent/assistant`는 PLANNER용이며 `masterId`, `message`, `history`를 받는다.
저장 분석은 선택 사항이지만 선택하면 `analysisId`와 `expectedRevision`을 함께 보내고
본인 소유·고정 master 일치를 검사한다. 질문 최대 2,000자, 문맥 최대 8개·각 2,000자이며
과거 assistant 답변은 현재 사실의 근거가 아니다. 프론트는 이전 요구 항목의 질문·상태와
종류별 번호가 붙은 짧은 설명을 후속 참조 문맥에 포함할 수 있지만, 인용·관찰 원문·원문 수치를
재전송하지 않는다. 이 POST는 `Idempotency-Key`나 업무 저장을 사용하지 않는다.

첫 모델 호출은 로컬 `plan_analysis`로 현재 질문의 실제 부분 인용(`requestQuote`)과 확인할 항목을
선언한다. 그다음 모델이 관찰에 따라 조회·상세 읽기를 선택하고 `finish_answer`에서 각 요구 항목의
해결 여부와 설명을 구조화한다. 수락한 계획의 ID·사용자 부분 인용·확인 질문은 종료 때 변경하지 않는다.

모델이 고른 Tool을 기존 Spring 서비스에 직접 연결한다. `company_pnl`, `profit_drivers`,
`organization_pnl`, `pnl_waterfall`은 HomePnlQueryService, `submission_versions`는
ArchiveQueryService, `submission_comparison`은 VersionComparisonService를 재사용한다.
`analysis_context`는 고정 snapshot과 선택 분석, `approved_explanations`는 저장 Research 또는
기존 ResearchStore의 읽기 추출, `scenario_preview`는 저장 후보의 기존 정밀 계산,
`work_items`는 소유 분석의 상태, `review_request_draft`는 저장된 후보·가설의 확인용 초안이다.
분석이 필요한 Tool에서 분석이 없으면 ERROR와 선택 안내를 반환한다. 신규 집계 SQL은 추가하지 않는다.
`goal_preview`는 선택 마스터의 연간 전망과 입력 목표를 기존 정밀 계산기로 비교하며 저장하지 않는다.
`observation_detail`은 이번 실행의 성공 관찰 중 `/data` 아래 원문을 상세 읽기한다. 새 DB·URL·파일을
조회하거나 다른 실행·실패 관찰·상세 읽기 결과를 다시 원천으로 사용할 수 없다. 인자는
`observationId`, `path`, `offset`(기본 0, 최대 10000), `limit`(기본 5, 1~10)이다.
배열은 limit개 행, 객체는 limit개 속성, 문자열은 limit×400자(최대 4000자), scalar는 offset 0만
반환한다. 결과는 `sourceObservationId/path/offset/nextOffset/total/value`이며 `nextOffset=null`은
남은 자료가 없다는 뜻이다. 모델에는 제한 문맥의 축약 여부와 상세 읽기 가능한 경로도 제공한다.

현재 전망은 고정 마스터 원천이며 Home의 계획·전월 비교와 현재 소명은 조회 시점 기준이다.
`profit_drivers`는 계획 대비 영업이익 차이 순위로 인과 원인·개선 가능액을 증명하지 않는다.
제출 버전은 기준월·APPROVED·마스터 발행 이전으로 제한하고, 성공한 버전 관찰에 실제 반환된
기준 ID만 고정 제출본과 비교한다. 소명 승인은 새 과제의 승인·실현이 아니며 후속 전망 차이도
개별 과제의 실현 성과로 해석하지 않는다. 파일·URL·변경용 토큰은 관찰에서 제거한다.

`mode`는 MODEL/UNAVAILABLE, `status`는 COMPLETED/NEEDS_INPUT/LIMIT_REACHED/FAILED다.
서버는 모델의 context·toolCalls·observations를 실제 메모리 호출 원장과 전부 대조하고,
RFC6901 pointer의 scalar 인용을 재검사한다. 금액 등 숫자 문자열은 부호와 모든 자릿수가 정확히
일치해야 하고 일반 원문 문자열만 부분 인용할 수 있다. boolean·null도 정확 표기만 허용한다.
`brief`는 질문별 `summary`, `requirements`, `findings`를 포함하며 `answer`는 `brief.summary`와 같다.
이전 응답과 호환되도록 `brief` 누락·null도 처리한다. 현재 구조화 계약은 다음과 같다.

| 필드 | 계약 |
| --- | --- |
| `requirements` | 1~6개. 계획의 `id/requestQuote/question`과 `status`, `findingIds`, `missingInformation`, `followUpQuestion` |
| 요구 항목 `status` | `ANSWERED`는 실제 findingIds가 필요하며 부족 정보·확인 질문은 null. `NEEDS_INPUT/UNSUPPORTED`는 부족 정보·확인 질문이 모두 필요 |
| `findings` | 최대 8개. `id/kind/text/citations/uncertainty`를 포함하며 kind는 `FACT/INTERPRETATION/HYPOTHESIS` |
| 설명별 `citations` | 같은 실행의 성공 원장과 일치하는 인용 1~4개. 실제 업무 `/data` 근거를 포함하며 최상위 citations는 중복 없는 동일 합집합, 최대 32개 |
| `uncertainty` | 해석·가설은 필수. 원인의 확정이나 검증된 개선 효과로 표시하지 않음 |
| 길이 상한 | summary 1000자, 설명 700자, uncertainty 400자, question/부족 정보/확인 질문 각 400자, requestQuote 500자 |

모든 요구 항목이 근거에 연결된 `ANSWERED`일 때만 `COMPLETED`다. 남은 항목이 있으면
`NEEDS_INPUT`이며, 관찰이 없어도 구체적인 확인 질문을 반환할 수 있다. 모델 장애·호출 한도는
기존 실패·한도 상태로 유지하고 완료로 바꾸지 않는다. 설명에는 새 숫자·금액·비율·미검증 효과나
저장·발송 완료 주장을 넣지 않는다. 실제 인용한 이름 필드와 정확히 같은 숫자 포함 조직명만 예외다.
금액은 원문 인용으로 정밀 표시한다. 이 검증은 형식과 근거 연결을 확인하며 설명의 의미나
가설의 실현 가능성을 보증하지 않는다.

서버 검증 실패는 UNAVAILABLE/FAILED로 표시하고 실제 관찰만 남긴다. 프론트에서 같은 기준의
유효한 응답 중 brief만 잘못된 경우에는 해당 설명과 원래 answer를 숨기고 FAILED와 고정 안내를
표시하며 성공 관찰의 수치·출처를 부분 보고서에 유지한다. master·analysis·revision 불일치는
응답 표시를 차단한다. 후속 행동은 조회·시나리오·업무 화면 이동이며 초안 저장·발송은
별도 사용자 확인과 기존 업무 API로 처리한다.

상세 DTO·도구 인자는 [decision-assistant.yaml](decision-assistant.yaml), 계획·설명·완료 의미는
[근거 기반 대화 분석 계약](../development/agent-analysis-contract.md)을 따른다.

capability는 180초·동시 200실행, 실제 고유 조회는 8회, 모델 호출은 6회·AI 루프는 70초다.
기존 AI HTTP timeout 기본값은 90초다. 모델 대기 중 DB 연결·트랜잭션을 보유하지 않는다.
매 Tool 요청과 최종 반환 전 사용자 활성·PLANNER·분석 revision을 다시 확인한다.
동일 정규 인자 결과는 같은 실행 안에서 재사용한다. 관찰 누적 192KiB 예산과 공개 응답 256KiB
상한을 적용하고 큰 자료는 범위를 좁히라는 ERROR로 반환한다. 현재 구조화 brief 흐름의 실제 모델·
읽기 전용 RDS 왕복 검증은 진행 중이다. 단위/native 어댑터·HTTP 대역 검증과 기존 종료 계약의
실제 API 검증 기록을 새 분석 흐름의 검증 완료로 확대하지 않는다.

### 근거·가설과 요청의 연결

첫 조사에서 분석의 `sourceSubmissionIds`에 속한 손익 최대 100항목과 수락 소명 최대 50개를
복사해 보존한다. 손익 비교는 **동일 제출본의 계획 대비 연간 전망**이며, 12개월 계획이
불완전하면 계획·차이 금액은 null이다. 다른 확정 연간 계획이나 인과 원인으로 해석하지 않는다.
재발굴은 같은 근거에서 가설만 교체한다. `Research.revision`은 해당 실행의 분석 버전이며
`discover`가 Analysis.revision을 증가시키지는 않는다.

`Hypothesis.amountWon`·`recognitionMonth`는 null, `needsConfirmation`은 true다.
가설로 요청 초안을 만들 때 서버가 회신용 candidateId를 발급한다. 담당 조직은
`FEASIBLE`일 때 후보와 근거를, `NOT_FEASIBLE`일 때 금액 후보 없이 사유·근거를 회신한다.
회신 후보는 ASSUMPTION으로 저장되며 기획자가 ACCEPT해야 REVIEWED 후보로 분석에 반영된다.
요청 발행은 인앱 요청함 상태 변경이며 외부 메일·메신저 전송은 없다.

### 상태·권한·버전과 효과 반영

기본 전이는 `DRAFT → REQUESTED → REPLIED → ACCEPTED → APPROVED → IN_PROGRESS/COMPLETED`다.
회신 검토의 `REQUEST_CHANGES`는 회신 round를 증가시키고 재회신을 허용한다.
`REJECTED`, `DECLINED`, `CANCELLED`로 종료할 수도 있다. 조직 조회는 자기 조직 조건과
**ISSUED 이력 존재**를 모두 검사하므로 발행 전에 취소한 초안도 노출하지 않는다.
멱등 응답을 재사용하기 전 현재 역할·조직을 다시 검사한다.

요청 수정은 요청의 `expectedRevision`을 사용한다. 초안 생성은 `expectedAnalysisRevision`,
검토·외부 결정 기록·취소는 두 버전을 모두 받는다. 성공마다 요청 revision을 증가시키며,
ACCEPT로 후보를 추가·교체하거나 REJECT/DECLINE/CANCEL로 후보를 제거하면 분석 revision도
증가하고 result/narrative를 null로 만든다. 연결 후보가 이미 없으면 요청만 바꾼다.
원본/수락 후보와 현재 편집이 다르면 409로 차단해 새 편집을 지우지 않는다.

APPROVE 기록에는 최신 계산에서 같은 REVIEWED 후보가 포함되어야 한다. 결정자 이름·증빙·기한과
당시 해당 후보의 `candidateEffectWon`을 고정한다. **PLANNER가 외부 경영 결정을 기록**하는 기능이며
별도 EXECUTIVE 역할 인증이나 전자 결재를 수행하지 않는다. DECLINE의 candidateEffectWon은 null이다.

실행 완료에는 같은 연도·기준월 이후·담당 조직을 포함한 확정 master와 증빙이 필요하다.
`Progress.profitChangeWon`은 해당 조직의 후속 연간 전망에서 고정 연간 전망을 뺀 값이다.
**조직 전망 변화는 해당 과제의 실현 성과나 인과 효과를 확정하지 않는다.**
모든 요청 전이는 기존 이력을 유지하면서 감사 이벤트 한 건을 추가한다.

### 적용·검증 범위

새 API는 분석·조사·요청 migration이 적용된 환경에서 동작한다. 이 개발 작업에서는 migration
소스만 작성했으며 운영 DB 쓰기·migration 적용·독립 DB 생성·실제 알림 전송은 수행하지 않는다.
운영 DB는 허용된 조회만 사용한다. 단위·mock·대역 검증과 실제 DB 통합 검증을 구분하며,
실제 DB migration 및 업무 흐름 통합은 아직 검증하지 않았다. 실행 결과는 개발 문서에 기록한다.

## 11-1. 셀장고 헬퍼 (경영기획팀)

우측 하단 `?` 말풍선. 메뉴·화면 위치와 업무 절차, 승인본 소명 위치를 짧은 경로와 바로가기로 안내한다. 화면 이동·펼치기·포커스까지만 하며
추적 제외·재개·승인 같은 업무 변경 API는 연결하지 않는다. 등록된 문구와 규칙으로 처리하고, 그렇게 풀리지 않는 자유 입력에만 AI 해석을 쓴다.

| 메서드 | 경로 | 동작 |
| --- | --- | --- |
| GET | `/archive/explanations` | ARCH-06 승인본 소명 검색(위 표). 결과의 `explanationId`는 ARCH-03 변경 이력과 같은 값이며 화면이 소명 행을 정확히 강조하는 데 쓴다 |
| POST | `/helper/interpret` | 자유 입력 해석(PLANNER). 본문 `{question, lastSearch?, failedKeywords?}`. 응답 `{intent, organization, year, month, keywords, page, changes, suggestions}`. AI 실패 시 503 `HELPER_AI_UNAVAILABLE` |

- `intent`: `find_explanation`·`follow_up`(직전 검색에서 바뀐 값만 `changes`)·`procedure`·`status_question`·`navigate`·`unknown`.
- 모델에는 질문 한 줄, 기준 연도, 직전 검색 조건, 결과 없던 검색어와 항목 이름만 보낸다. 소명 원문은 보내지 않으며 응답은 서버가 다시 검증한다.
- 직전 검색 조건은 화면 메모리에만 두고 새 검색이나 로그아웃에서 지운다. 값이 확정되지 않은 조건은 추정하지 않는다.
- 결과가 없을 때만 대체 검색어 후보(최대 2개)로 같은 승인본 검색을 다시 한다. 수치·반영 여부 질문은 해당 화면으로 안내만 하고 판정·계산하지 않는다.

## 11-2. 전사 소명 인사이트의 과거 분석·실행 이력

기획팀(`PLANNER`) 전용이며 상세 계약은 [insight-analysis.yaml](insight-analysis.yaml),
추적 판정·시간 범위는 [인사이트 개발 문서](../development/insight-pipeline.md)를 따른다.

| 메서드 | 경로 | 동작 |
| --- | --- | --- |
| POST | `/insight/backfill?fromYear=2024&toYear=2025` | 연월별 최신 확정본의 최초 분석 예약. DONE·QUEUED·RUNNING이 있는 기준본은 건너뛰고 FAILED는 재시도 가능 |
| GET | `/insight/runs?offset=0&limit=50` | 실행 ID 내림차순 배열. offset은 0 이상, limit은 1~200. 이전 20건 고정 한도를 제거 |
| GET | `/insight/runs/{id}` | QUEUED·RUNNING·DONE·FAILED, 처리 건수·오류·시작/완료 시각 |
| POST | `/insight/runs?masterId=` | 기존 결과를 보존하며 지정 기준본의 새 MANUAL 분석 생성 |
| POST | `/insight/signals/{id}/exclusion` | 추적 건을 후속 확인 대상에서 제외. 본문 `{memo?}`(선택, 500자 이하). 현재 결정 `{action,memo,decidedBy,decidedAt}` 반환 |
| POST | `/insight/signals/{id}/resumption` | 제외한 추적 건을 다시 추적. 제외 기록이 없으면 204 |

추적 제외·재개는 자료 기준 판정(`status`)과 소명 원문을 바꾸지 않고 담당자 결정을 `insight_track_decision`에
이력으로 추가한다. 결정은 추적 식별자(`group_key`)에 묶여 재분석 후에도 유지되고, 이미 제외된 건의 반복 요청은
새 행 없이 현재 결정을 돌려준다. 이미 반영 완료된 건의 제외는 400이고 `PLANNER`가 아니면 403이다.
`GET /insight/signals`의 각 항목은 `decision`(가장 최근 결정, 없으면 null), `GET /insight/signals/{id}`는
추가로 `decisions`(최신순 이력)를 포함한다. 제외 건은 `/insight/summary` 건수, `/insight/monthly-marks`의
질문 초안, `/insight/checks`의 신호 상태에서 빠진다.

backfill은 2000~2100년 중 연속 최대 5년을 받고 트랜잭션 잠금으로 동시 중복 예약을 막는다.
`{fromYear,toYear,selectedMasters,queuedRuns,skippedMasters}`는 예약 결과이며 분석 완료가 아니다.
인사이트 실행 API는 기존 분석 큐 계약을 사용하며 공통 `Idempotency-Key`를 요구하지 않는다.
원본 재무·소명을 바꾸지는 않지만 AI 호출과 파생 분석 결과 저장이 발생한다.

백엔드는 실행 시작 시각을 `knowledgeAt`으로 AI에 전달한다. 숫자·추적 승계는 이 시각까지
존재하는 기준 업무 연월과 같은 월의 선택 seq까지만 읽는다. 과거 월의 늦게 생성된 마스터 ID는
읽을 수 있고 미래 업무 월은 읽지 않는다. 과거 분석을 나중에 추가해도 화면의 최신 기준은
업무 연도·월·seq로 고르므로 2026년에서 2024년으로 되돌아가지 않는다.
저장된 이전 분석은 자동 수정되지 않으며, 새 과거 근거를 최신 보고서에 반영하려면 해당
최신 기준본을 수동 재분석한다.

## 12. backend ↔ report-ai 내부 API (클러스터 내부)

`POST /v1/insight/track`은 `masterId`, `knowledgeAt`(시간대를 포함한 ISO-8601 시각),
`cache`, `openTracks`를 받아 읽기 전용 조회·AI 추출·비교·계산 결과를 돌려준다.
기존 내부 토큰을 요구하며 결과와 가공 캐시는 백엔드만 저장한다. 이전 내부 호출과의 호환을
위해 `knowledgeAt` 생략 시 AI 조회 객체를 생성한 UTC 시각을 사용하지만 현재 백엔드는 항상 실행 시작 시각을 보낸다.

`POST /v1/decision-agent/compose`는 Spring이 보낸 고정 `snapshot`, `candidates`,
`result`와 분석 맥락으로 `mode`, `summary`, `decisionRequests`, `limitations`,
`steps`를 반환한다. 기존 내부 토큰 검사를 적용하고 실제 수신 본문을 256KiB로 제한한다.
이 compose 흐름의 LangGraph는 금액 계산·업무 상태 변경 없이 설명과 검토 안건을 구성한다.
모델에는 허용 문장의 식별자 선택만 맡긴다. 모델 미설정·장애·계약 위반 또는 AI 서비스
장애는 `TEMPLATE`로 표시하며 Spring 계산 결과는 유지한다.

`POST /v1/decision-agent/interpret-goal`은 목표 확인 제안을, `/v1/decision-agent/discover`는
금액 미정 가설을 반환한다. discover는 Spring이 전달한 근거 목록과 단기 capability로
`POST /internal/decision-agent/evidence/read`를 호출해 고정 근거를 읽는다. 내부 토큰과
`X-Decision-Tool-Token`, 분석 ID·revision·허용 참조를 모두 검사하며 capability는 3분 후 만료되고
AI 실행 종료 시 폐기한다. 내부 읽기는 DB나 업무 상태를 변경하지 않으며 Ingress에 공개하지 않는다.

`POST /v1/decision-agent/assistant`는 message/history/context와 실행 capability를 받아 로컬
`plan_analysis → native 조회/상세 읽기 → 구조화 finish_answer` 흐름을 실행한다. 종료 제안의
`citationIds`를 실제 원문 인용으로 복원한 뒤 요구 항목의 해결 상태와 `brief`를 검증한다.
형식 오류는 안전한 고정 코드와 허용된 필드 경로·오류 종류만 모델에 돌려 수정할 수 있게 한다.
Pydantic 입력값·원문·임의 키 이름은 오류 안내와 로그에서 제외한다. 실제 읽기 도구 13개는
내부 `POST /internal/decision-agent/tools/call`의 `{tool, arguments}`로
호출하며 내부 토큰과 실행 capability를 모두 검사한다. 도구 오류도 원장에 남기지만 SQL·비밀값은
반환하지 않는다. 대화·도구 경로는 DB 상태와 멱등 응답을 기록하지 않는다.

report-ai app은 상태를 저장하지 않는다. 저장·권한·감사는 backend가 맡고, 프론트는 report-ai를 직접 부르지 않는다. report-ai가 백엔드를 거치지 않는 것은 보고서용 뷰 읽기(읽기 전용) 하나뿐이다.

**전송과 내용을 나눈다.** 아래 요청·응답 본문이 계약이고, 1차·2차는 전송 방식만 다르다. 2차로 바뀌어도 본문은 그대로다.

| 구분 | 1차 배포(현재: 파드 3개, PVC 저장) | 2차(목표: RabbitMQ·S3·db-mcp) |
| --- | --- | --- |
| PDF 분석 요청 | backend → report-ai `POST /v1/pdf-jobs` (multipart: `jobId`, `maskNumbers`, `file`) → `202` | RabbitMQ `pdf.jobs` 메시지 `{pdfJobId, objectKey, maskNumbers}`, report-ai가 S3 `uploads/pdf/`에서 읽음 |
| 보고서용 뷰 조회 | report-ai 앱이 읽기 전용 계정으로 직접(`AI_DATABASE_URL`, `AI_DB_SCHEMA=report`) | db-mcp 사이드카(같은 읽기 전용 역할) |
| 결과 보고·동기 호출 | 아래 HTTP 그대로 | 그대로 |

| 방향 | 경로 | 요청 | 응답 | 공개 API |
| --- | --- | --- | --- | --- |
| report-ai → backend | `POST /internal/pdf-jobs/{jobId}/result` | `status: SUCCEEDED·FAILED`, `definition`(틀 초안, `TemplateDefinition`), `pages[{no, width, height, imagePng(base64, 숫자 가림)}]`, `error{code, message}` | `204` | RPT-02 |
| backend → report-ai | `POST /v1/data` | `base{year, month}`, `blocks[]` | `dataStatus`, `blocks[{id, …}]` | RPT-10 |
| backend → report-ai | `POST /v1/nl-query` | `question`, `baseYear`, `baseMonth`, `conversationId?` | RPT-11 응답과 같은 모양(`status`, `sql`, `explanation`, `preview`, `clarifyQuestion`, `clarifyOptions`) | RPT-11 |
| backend → report-ai | `POST /v1/sql-check` | `sql` | `ok`, `sql`, `code`, `message`(실행하지 않음) | RPT-09 |
| backend → report-ai | `POST /v1/edit` | `definition`, `instruction` | RPT-15 응답과 같은 모양(`status`, `message`, `proposals[]`) | RPT-15 |
| backend → parser-worker | RabbitMQ `parse.jobs` (메시지: `parsingJobId`) | — | — | UP-03 (2차) |

- 틀 형식(`definition`)의 기준은 AI다. backend는 저장 봉투만 검사한다(`backend/src/main/resources/report/template-definition.schema.json`, AI `model.py StoredTemplate`에서 `python ai/tools/export_template_schema.py`로 생성, AI 테스트가 어긋나면 실패).
- 공통 헤더: 양방향 모두 `X-Internal-Token`(Secret `REPORT_AI_TOKEN`). 운영(backend `prod` 프로필 `app.report-ai.require-token=true`, report-ai `AI_REQUIRE_INTERNAL_TOKEN=true`)은 토큰이 설정되지 않으면 내부 보고·계약 API를 거부하고 상대를 부르지 않는다. 비어 있어도 통과하는 것은 로컬 개발(기본값 false)뿐이다. backend → report-ai는 `X-Request-Id`, `X-User-Id`(감사·호출 한도용)도 보낸다. backend `/internal/**`는 Ingress에 열지 않는다(Ingress는 `/api`만). 주소: backend `REPORT_AI_URL`(`http://ai:8000`), report-ai `AI_BACKEND_URL`(`http://backend:8080`).
- report-ai 연결 실패·시간 초과·5xx는 공개 API에서 `503 REPORT_AI_UNAVAILABLE`, report-ai의 4xx는 `400 REPORT_AI_REJECTED`. 결과 보고가 이미 끝난 작업에 다시 오면 바꾸지 않는다. 틀 초안이 저장 봉투에 맞지 않으면 작업을 `FAILED`(`INVALID_TEMPLATE`)로 둔다.
- report-ai가 키 없음·한도 초과·실패로 AI를 못 쓰면 규칙 기반으로 답하고 응답에 그 사실을 표시한다(`UNAVAILABLE` 등). 숫자는 항상 코드가 보고서용 뷰에서 계산한다.

## 13. FR 대응 확인

유효 기능 요구사항 77개 모두 위 API 중 하나 이상에 대응한다. 화면 표시만 하는 요구사항(FR-AUTH-007 팝업, FR-UPLOAD-001 제목 구분, FR-MENU-001 메뉴 구성)은 각각 AUTH-03, UP-03 응답의 `kind`, AUTH-04 응답으로 처리한다.

## 14. 정할 것

1. `/home/*` 6개를 화면 위젯별로 나눌지, 한 번에 받는 `/home/dashboard`로 합칠지
2. S3 수명 주기 규칙(`drafts/` 7일 삭제) 설정 권한을 SKALA 플랫폼이 주는지 — 안 되면 backend 예약 작업으로 정리


## 개발용 진입점과 공통 문구 (2026-11-25)

`/dev`와 `/dev/`는 프론트 SPA 진입점이며 로컬·배포 빌드에서 동일하게 사용한다. 내부 화면은 기존 hash 라우팅(`/dev#/monthly`)으로 이동한다. URL은 접근 제한 수단이 아니다.

- `GET /api/v1/dev/accounts`: 개발 도구가 켜져 있을 때 DB의 활성 사용자 전체를 `[{email,name,hint}]`로 반환한다(경영기획팀 먼저, 조직 코드·이메일 순). 헤더 `X-Dev-Access-Key`가 서버의 접근 키와 같아야 한다(다르거나 없으면 403). 로그인 세션은 필요 없다.
- `POST /api/v1/dev/sessions`: `{email}`과 헤더 `X-Dev-Access-Key`를 받아 DB의 활성 계정에 기존 AUTH 로그인 응답 `{token,expiresAt,me}`를 반환한다(201). 이메일 인증은 생략하지만 서버의 역할·소속·API 권한 검사는 유지한다. 접근 키 불일치·없는 계정·비활성 계정은 403.
- `GET /api/v1/ui-copy`: `[{key,value,revision,updatedAt}]`. 모든 사용자 화면이 읽는 공통 문구 수정값이며 비로그인 조회 가능. 원본 JSON을 기본값으로 쓰고 알려진 문자열 키만 병합한다. no-store.
- `PUT /api/v1/dev/ui-copy`: `{key,value,expectedRevision}`. 개발 도구가 켜져 있고 활성 계정으로 인증해야 한다. 최초 수정 revision=0, 이후 현재 revision을 보낸다. 성공은 수정값과 증가한 revision을 반환하고, 동시 수정은 409 RESOURCE_CHANGED, 잘못된 키/빈 값/1만 자 초과는 400이다. 서버 DB에 저장하므로 일반 화면·다른 사용자·재배포 후에도 유지된다.

`app.dev-tools.enabled` 기본 false. 꺼지면 계정 조회·개발 로그인·문구 쓰기는 404이며 공통 문구 읽기는 유지한다. 켜져 있으면 `app.dev-tools.access-key`(`APP_DEV_TOOLS_ACCESS_KEY`, `app-secrets`)와 같은 `X-Dev-Access-Key`가 있어야 계정 조회·개발 로그인이 된다. 키를 설정하지 않으면 켜도 모두 403이다. 로컬 프로필과 배포 ConfigMap(개발·시연 클러스터)은 `require-access-key: false`로 키 없이 쓴다(`docs/infrastructure.md` 4절 「개발 도구」). 사용자·조직을 자동 생성하지 않는다.

Flyway `V20261125_1800__shared_ui_copy.sql`: `ui_copy_override` 테이블. 기존 업무 테이블과 금액 데이터는 변경하지 않는다.

### 관리 목록·알림의 공통 업무 상태

`workflowStatus`는 요청·조직의 최신 제출본과 현재 소명 회차로 계산하며, 요청 상세의 조직 행과 알림에 동일하게 제공한다.

| 코드 | 표시 | 색 | 판단 기준 |
| --- | --- | --- | --- |
| REQUEST_NEEDED | 요청 필요 | 회색 | 해당 조직에 요청 미발송 |
| WAITING | 제출 대기 | 파랑 | 시트 미제출 또는 파일 재제출 대기 |
| ANSWER_WAITING | 소명 대기 | 보라 | 소명·소명 보완 요청 후 조직 답변 대기 |
| REVIEW_NEEDED | 검토 필요 | 주황 | 제출본 검토 또는 요청한 소명의 회신 검토 필요 |
| APPROVED | 승인 완료 | 초록 | 최신 제출본 승인 완료 |

회신을 받은 항목과 회신 대기 항목이 섞이면 경영기획팀이 처리할 수 있는 회신 검토를 우선 표시한다. 기한 경과는 회신 기한의 경고 정보로 유지한다. 읽음/안 읽음은 업무 처리 상태와 별개다. 소명 수락만으로 제출본 승인 완료가 되지 않는다.

승인 완료된 요청·조직의 제출·소명·기한 경과 알림은 목록과 배지에서 함께 제외한다. 수락한 개별 소명 회신 알림도 제외한다. 제출·소명 원본과 버전 이력은 삭제하지 않는다. 알림 화면은 30초 간격으로 현재 상태를 갱신한다.

### 월간 비교 정책 — monthly-comparison/2.0

- 원본 엑셀은 모든 월을 저장한다. 월간 review_item은 요청 연도의 당월 ACTUAL과 다음 달~12월 ESTIMATE만 생성한다. PLAN·과거 ACTUAL·당월 이전 ESTIMATE는 월간 검토 대상이 아니다. 연간 계획 검증은 기존 정책을 유지한다.
- 첫 제출: 당월 실적은 확정 연간 계획의 같은 월 PLAN 및 전월 마지막 승인본의 같은 월 ESTIMATE와 비교한다. 미래 월 추정은 전월 마지막 승인본의 같은 월 ESTIMATE와 비교한다.
- 재제출: 같은 요청·조직의 직전 제출본(반려본 포함)의 같은 월·구분과 비교한다. 당월 계획 차이나 전월 추정 차이가 재제출의 새 변경으로 잡히지 않는다. 검토 대기 중 중복 제출 제한은 유지한다.
- 검증 시 submission.review_baseline_submission_id와 review_policy_version을 저장한다. 제출 전 기준이 바뀌면 재검증해야 하며, 제출 후 조회는 저장된 기준을 사용한다. 전월 자료가 없는 첫 운영 월은 비교 가능한 계획만 사용한다. 기존 1월 운영 규칙대로 확정 연간 계획을 사용하며 미래 추정의 전월 비교는 없다.
- gap_comparison.basis=PREVIOUS인 ACTUAL도 지원한다. ACTUAL_VS_PREVIOUS 조건을 별도로 설정할 수 있으며, 아직 없으면 ACTUAL_VS_PLAN 조건을 사용한다. 미래 ESTIMATE에는 PLAN 비교를 저장하지 않는다.
- 차이율·금액 조건은 각각 >=, 켠 조건은 AND. 첫 실적의 두 비교 중 하나라도 넘으면 해당 검토 항목의 gap_exceeded=true다. 비율 판정은 표시용 반올림값을 사용하지 않는다. 누락값과 0은 구분한다.
- 계산기 조회는 호환성을 위해 ACTUAL_VS_PLAN 및 ESTIMATE_VS_PLAN으로 실적/추정 행을 함께 받는다. 네 금액 열은 참고 표시이며, 실제 조건 필터와 호버 비교는 각 상세 행의 comparisons 배열을 사용한다. 이 배열에는 label·basis·baselineSubmissionId·baselineScenario·baselineAmount·currentAmount·diff·rate를 제공한다.
- previousEstimate는 첫 제출에서 고정한 전월 파일의 같은 월 추정으로 표시한다. 재제출의 실제 기준은 comparisons의 직전 실적/추정이다.
- V20261127_1200 마이그레이션은 원본 financial 값과 소명 이력을 유지한다. 기존 파생 검토/GAP 결과를 monthly_review_policy_archive에 보존한 뒤 범위 밖 항목을 비활성화하고 기존 제출의 Gap을 새 정책에 맞춰 계산한다. 보존된 당시 조건을 우선 적용한다. 기존 초안은 재검증이 필요하다.

### 계산기 항목 승인과 4개 탭

계산기 탭은 전체 / 검토 필요(NEEDS_REVIEW·SELECTED·RE_REVIEW) / 회신 대기(IN_PROGRESS) / 승인됨(ACCEPTED)이다. 검토 필요의 상세 행은 검토 전·회신 도착으로 구분한다.
`POST /review-items/actions`의 `APPROVE`는 소명 요청 전 항목을 직접 승인한다. workflow_state=APPROVED로 저장하고 APPROVE 이력을 남긴다. 소명 수락과 직접 승인 모두 API tab=ACCEPTED로 집계한다. 기존 EXCLUDE 명령은 직접 승인의 호환 별칭이며 EXCLUDED 상태 항목도 승인으로 이관한다. 제출본 승인·master 생성은 별도 절차다. 기존 EXCLUDE 이벤트 기록은 보존한다.

### 알림 읽음/안 읽음 분리 조회

`GET /notifications?unreadOnly=true`는 본문의 안 읽은 알림, `readOnly=true`는 하단 읽은 알림 영역에 사용한다. 둘 다 true이면 400이다. 각 목록은 occurredAt DESC, id DESC로 정렬하며 페이지 커서는 읽음 필터별로 분리한다. typeCounts는 선택한 읽음 상태의 유형별 전체 건수, summary.unreadCount는 기존처럼 사용자 전체 안 읽음 배지 건수다. 하단 읽은 알림은 기본 접힘이며 화면 하단에 고정하고 펼친 목록은 내부 스크롤과 독립적인 더 보기를 제공한다. 알림 제목은 생성 시 저장한 값을 유지한다.

### 월간 제출 전 소명 작성 기준 (2026-12-02)

- `POST /submission-requests`에 월간 요청의 `gapCriteria`를 함께 보낸다: `{percentEnabled: true, percent: "5", amountEnabled: true, amount: "10000000"}`. 금액 단위는 원이며 숫자는 문자열이다.
- 켠 조건을 모두 충족하고 실제 금액이 변경된 항목만 최초 소명 작성 필수다. 경계값은 `>=`이며 증감의 절댓값으로 판정한다. 비교 값이 없으면 기준 충족으로 보지 않는다.
- 기준은 요청에 저장되며 발송 후 변경하지 않는다. 추가 대상 발송은 같은 기준을 사용한다. 계산기의 조회 필터 변경은 제출 전 작성 의무에 영향을 주지 않는다.
- 요청 요약·상세, 조직 요청함의 제출 요청 카드, 제출본 응답에 `gapCriteria`를 제공한다. 두 조건을 모두 끄거나 연간 요청에 기준을 지정하면 400이다.
- 구형 클라이언트가 월간 생성 요청에서 생략하면 현재 `ACTUAL_VS_PLAN` 기준을 요청에 복사한다(설정이 없으면 5%·1천만원). 이후 전역 설정을 참조하지 않는다.
- 배포 전에 발송된 요청의 `gapCriteria=null`은 기존 변경 항목 소명 의무를 유지한다. 기존 초안·회신·승인 내역을 소급 수정하지 않는다.
- 기준 미만 변경 항목은 초안의 변경 확인 목록에 `answerState=NOT_REQUIRED`로 표시한다. 소명 필수 건수·제출 차단은 필수 항목만 계산한다. 재제출 요청 시 명시적으로 반려한 항목은 금액 조건과 관계없이 보완한다.

### 알림 보관 표시 (2026-12-02)

- 화면에서 `read=true`를 보관됨, `read=false`를 미보관으로 표시한다. 기존 필드와 저장 형식은 유지한다.
- 카드 클릭은 해당 업무 화면으로 이동만 하며 보관하지 않는다. 보관 버튼은 `/notifications/read`에 선택 ID를, 해제 버튼은 `/notifications/unread`에 선택 ID를 보낸다.
- 본인 소유 알림만 변경하며 다른 담당자의 ID는 변경하지 않는다. 알림 카드와 메뉴 배지는 API를 다시 읽어 갱신한다.
- 업무 완료 후 알림 노출 여부는 기존 서버의 가시성 정책을 유지한다. 보관 해제가 완료된 업무의 알림까지 다시 노출시키지는 않는다.
