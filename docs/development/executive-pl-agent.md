# 경영진(EXECUTIVE) 역할과 P&L Agent 연결 설계

> 상태: **1~3단계 구현됨** — 역할·권한(1), goal-agent 하위 경로·토큰 연결(2), 배포·CI(3). 배포 전 `app-secrets`에 `APP_AUTH_INITIAL_PASSWORD`·`OPENAI_API_KEY` 필요. 검토 대상: backend·frontend 담당, `goal-agent/` 작성자, 인프라 담당.
> 결정된 범위: 경영진 계정은 **P&L Agent만** 사용한다. 역할 코드 값은 `EXECUTIVE`, 화면 표시는 `경영진`이다.

## 1. 목표

경영진(C레벨) 계정이 기존 이메일 인증으로 로그인하면 별도 로그인 없이 같은 도메인의 P&L Agent(`goal-agent/`) 화면이 열린다.
경영진은 손익·조직 비교·수락 소명을 **조회만** 하고, 승인·발송·수정 같은 업무 동작은 할 수 없다.

하지 않는 것:

- 경영진에게 기존 기획자 화면(월간·연간 관리, 아카이브 등)을 보여 주지 않는다.
- P&L Agent의 기능(대시보드, 대화, 인력 시뮬레이션)은 바꾸지 않는다. 연결 방식만 바꾼다.
- SSO 도입은 이 범위가 아니다. 기존 이메일 인증코드 로그인을 그대로 쓴다.

## 2. 전체 흐름

```
경영진 → p1-2.skala-ai.com (기존 로그인: 이메일 + 인증코드)
       → backend가 role=EXECUTIVE 세션 발급
       → frontend가 역할을 보고 /pl-agent/ 로 이동 (같은 탭)
       → P&L Agent 화면이 같은 탭 sessionStorage의 업무 토큰을 서버에 넘김
       → goal-agent 서버가 /api/v1/me 로 토큰과 역할을 확인하고 자체 세션(HttpOnly 쿠키) 발급
       → 이후 goal-agent 서버가 그 토큰으로 backend 조회 API만 호출
```

같은 도메인이라 `sessionStorage`를 그대로 읽을 수 있다. 업무 토큰은 goal-agent 서버 메모리에만 두고 브라우저 쿠키에는 goal-agent 세션 ID만 둔다(현재 goal-agent 방식과 같다).

## 3. backend

### 3.1 역할 추가

| 항목 | 변경 |
|---|---|
| `UserRole` | `EXECUTIVE` 추가 ("경영진") |
| DB 마이그레이션 | `app_user_role_check`에 `EXECUTIVE` 추가. `app_user_check`에 `(role = 'EXECUTIVE' AND organization_id IS NULL)` 추가 |
| 시드 | 시연용 경영진 계정 1개 (예: `ceo@sk.com`, 이름은 시연 데이터 담당과 협의) |

새 역할은 기존 `requireRole(UserRole.PLANNER)` 검사(약 99곳)에서 **기본으로 모두 거부된다.** 쓰기 API가 실수로 열리지 않으므로, 아래 조회 API만 골라서 허용한다.

### 3.2 주의: `isPlanner()`를 넓히지 않는다

`AuthenticatedUser.isPlanner()`는 `requireOrganizationAccess()`에서 "모든 조직 접근"을 판단하는 데도 쓰인다.
`isPlanner()`가 EXECUTIVE도 참이 되게 바꾸면 조직 범위 검사를 쓰는 쓰기 경로까지 열린다. 대신 조회 전용 판단을 따로 둔다.

```java
/** 전 조직 조회가 가능한 역할(경영기획팀·경영진). 쓰기 권한 판단에는 쓰지 않는다. */
public boolean canReadAllOrganizations() { return role == UserRole.PLANNER || role == UserRole.EXECUTIVE; }

/** 조회 API용: 허용한 역할 중 하나가 아니면 403 */
public void requireAnyRole(UserRole... allowed) { ... }
```

### 3.3 경영진에게 허용할 API

`goal-agent/server/goal_agent/business.py`의 허용 목록(`_request`의 `allowed`) 기준이다. 모두 **조회 또는 메모리 계산**이며 DB를 바꾸지 않는다.

| 메서드 | 경로 (`/api/v1` 생략) | 담당 서비스(현재 권한 검사 위치) |
|---|---|---|
| GET | `/me` | MeService |
| GET | `/masters` | MasterQueryService |
| GET | `/home/status`, `/home/pnl`, `/home/divisions`, `/home/op-drivers`, `/home/waterfall` | HomeQueryService, HomePnlQueryService |
| GET | `/organizations` | OrganizationController(컨트롤러에서 직접 검사) |
| GET | `/report/explanations` | ReportExplanationService |
| GET | `/report/templates`, `/report/templates/{id}`, `/report/periods` | ReportTemplateService |
| POST | `/report/data`, `/report/export` | ReportMetricService 등 (저장 없는 계산·XLSX 생성) |
| GET | `/insight/summary`, `/insight/signals`, `/insight/signals/{id}`, `/insight/runs`, `/insight/runs/{id}` | InsightQueryService, InsightRunService |
| GET | `/review-items/{id}` | ReviewItem 조회 서비스(조직 범위 검사 포함) |
| DELETE | `/auth/session` | 로그아웃(역할 무관) |

계속 거부할 대표 경로: `POST /insight/runs`, `/insight/backfill`, `/insight/signals/{id}/exclusion|resumption`, `/review-items/actions`, `/review-items/{id}/decisions`, `/report/templates`(POST), 제출·승인·요청 발송 전부.

구현 시 각 서비스의 `requireRole(UserRole.PLANNER)`를 위 경로에 한해서만 `requireAnyRole(PLANNER, EXECUTIVE)`로 바꾸고, 같은 서비스 안의 쓰기 메서드는 그대로 둔다. 조직 범위를 검사하는 조회는 `canReadAllOrganizations()`를 쓴다.

### 3.4 테스트

- 경영진 토큰으로 3.3의 조회 API가 200인지
- 같은 토큰으로 대표 쓰기 API(승인·소명 결정·요청 발송·인사이트 실행)가 403인지
- 기존 PLANNER·ORG_MANAGER 권한 테스트가 그대로 통과하는지

## 4. frontend (본 서비스)

| 위치 | 변경 |
|---|---|
| `src/app/live-store.js` `syncSession` | 지금은 `PLANNER`가 아니면 모두 `'org'`로 바꾼다. `EXECUTIVE`를 `'executive'`로 구분한다. **이걸 고치지 않으면 경영진이 조직 담당자 화면으로 들어간다.** |
| 로그인 후 이동 (`App.vue` `signIn`, 세션 복원) | 역할이 `executive`면 `window.location.assign('/pl-agent/')` |
| `src/app/router.js` 가드 | `executive`는 앱 화면 진입 시 `/pl-agent/`로 보낸다 |
| 개발 계정 목록 (`DevToolsService`) | 조직 없는 계정을 모두 "경영기획팀"으로 표시한다. EXECUTIVE는 "경영진"으로 표시한다 |

## 5. goal-agent

| 항목 | 현재 | 변경 |
|---|---|---|
| 화면 경로 | `/app.js`, `/styles.css` 등 루트 절대경로 | 상대경로(`app.js`) — `/pl-agent/` 아래에서 동작 |
| 자체 API 경로 | `/api/...` (backend의 `/api`와 겹침) | 상대경로 `api/...` → 브라우저 기준 `/pl-agent/api/...` |
| `web/api.js` 경로 검사 | `/api/`로 시작해야 허용 | 상대 `api/`로 시작해야 허용 |
| 로그인 | 개발 계정 선택(`/dev/sessions`)만 | **토큰 연결** 추가: `POST api/auth/token`에 업무 토큰을 받아 `/me`로 확인 후 세션 발급. 개발 로그인은 로컬 전용(`GOAL_DEV_LOGIN` 기본값 `false`) |
| 역할 검사 | `role != PLANNER`면 403 | `PLANNER`·`EXECUTIVE` 허용 |
| 업무 API 주소 검사 | localhost 외에는 HTTPS만 허용 | 클러스터 내부 주소(`http://backend:8080`) 허용. 공개 주소는 Ingress IP 허용 목록에 Pod가 막힐 수 있다 |
| 세션 쿠키 | 경로 지정 없음 | `path=/pl-agent` |
| `GOAL_ORIGIN` | `http://127.0.0.1:18700` | 운영 `https://p1-2.skala-ai.com` |

## 6. 배포

| 항목 | 변경 |
|---|---|
| `k8s/goal-agent.yaml` | Deployment·Service 추가. `OPENAI_API_KEY`는 기존 `app-secrets` 재사용. `GOAL_BUSINESS_URL=http://backend:8080` |
| Ingress | `/pl-agent` 경로를 별도 Ingress로 추가하고 `/pl-agent` 접두어를 떼어 전달(rewrite). 기존 `web` Ingress의 캠퍼스 IP 허용 목록·타임아웃 주석을 그대로 복사 |
| NetworkPolicy (`k8s/once/`) | backend가 goal-agent의 요청을 받는 것은 기존과 같다. goal-agent는 ingress 경유 접근만 받으면 되므로 별도 정책은 선택 |
| CI | `goal-agent` 변경 감지 시 Python 3.12 단위 테스트와 `node --test goal-agent/web/*.test.js` 실행 (지금은 CI가 이 폴더를 검사하지 않는다) |
| 이미지·배포 | `goal-agent` ECR 저장소와 이미지 빌드 추가. `deploy.yml`의 이미지 태그 개수 검사(현재 3)와 rollout 대상 갱신 |

## 7. 문서·PRD

- PRD(`docs/경영팀을부탁해_PRD_ver1.xlsx`)의 역할 정의와 메뉴·API 권한 표에 EXECUTIVE를 추가하고 변경 이력을 남긴다.
- `docs/development/standalone-goal-agent.md`·`goal-agent/README.md`의 접속·로그인 설명을 바꾼다.

## 8. 진행 순서

1. **역할·권한(backend + DB)**: 3장 전체와 4장의 `live-store` 역할 구분. 이것만으로 경영진 로그인이 안전하게 거부·허용된다.
2. **goal-agent 경로·로그인**(작성자와 협의): 5장.
3. **배포·연결**: 6장과 4장의 이동 처리.
4. PRD와 문서 갱신은 1단계와 함께 맞춘다.

## 8.1 1단계 구현 결과

- `V20261204_1100__executive_role.sql`: 역할 제약에 EXECUTIVE 추가, 시연 계정 `ceo@sk.com`(최경영 대표). 비밀번호는 서버 시작 시 `APP_AUTH_INITIAL_PASSWORD`로 채운다.
- `AuthenticatedUser`: `canReadAllOrganizations()`·`requireAnyRole(...)`·`requireOrganizationReadAccess(...)` 추가. `isPlanner()`·`requireOrganizationAccess()`는 그대로(쓰기 경로).
- 3.3 표의 조회 API만 `requireAnyRole(PLANNER, EXECUTIVE)`로 바꿈. `/me`는 `homePath=/pl-agent/`, 메뉴 없음. 배지는 모두 null.
- 본 서비스 frontend: 세션 저장소·`live-store`가 EXECUTIVE를 `executive`로 구분. goal-agent 연결 전까지 경영진은 `#/executive` 안내 화면만 보며 다른 화면 주소는 이 화면으로 돌린다.
- 검증: `ExecutiveAccessIntegrationTest`(허용 조회 13개 403 아님, 기획 전용 5개·쓰기 2개 403, 조직 담당자는 허용 목록도 403, 경영진에 조직 지정 불가).

## 8.2 2·3단계 구현 결과

- goal-agent: `POST /api/auth/token`(본 서비스 토큰 → `/me` 확인 → 세션, 토큰을 새로 발급·폐기하지 않음), 허용 역할 `PLANNER`·`EXECUTIVE`, 쿠키 경로 `GOAL_COOKIE_PATH`, 점 없는 내부 주소 HTTP 허용. 웹은 상대 경로(`styles.css`·`app.js`)와 `basePath()`로 `/pl-agent/api/…`를 부르고, 세션이 없으면 같은 탭 `sessionStorage`의 `management-session-v1` 토큰으로 자동 연결. 운영(`GOAL_DEV_LOGIN=false`)에서 연결되지 않으면 셀장고 로그인으로 안내.
- 배포: `k8s/goal-agent.yaml`(Deployment·Service·Ingress `/pl-agent/(.*)` → `/$1`), kustomization 이미지 `goal-agent-image`, `deploy.yml` 빌드·태그(4개)·rollout, Dockerfile은 저장소 루트 컨텍스트, 루트 `.dockerignore`에 goal-agent(테스트 파일 제외). 프로브는 `Host: p1-2.skala-ai.com`(앱의 Host 검사).
- 본 서비스: 경영진은 로그인 후 `/pl-agent/`로 이동(이미 그 경로면 안내만 보여 반복 이동 없음), `/pl-agent`는 `/pl-agent/`로 고침. 로컬 compose·nginx·Vite에 `/pl-agent/` 프록시. nginx `absolute_redirect off`.
- CI: `goal-agent` 작업(Python 3.12 unittest + `node --test`), 이미지 빌드 필터.

## 9. 정해야 할 것

- 시연용 경영진 계정의 이메일·이름
- 경영진에게 인력 시뮬레이션(목업 인원 기준)을 그대로 보여 줄지
- 경영진의 `report/export`(XLSX 내려받기) 허용 여부
