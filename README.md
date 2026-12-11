<div align="center">

<img src="frontend/public/assets/sheetfridge-logo-transparent.svg" width="220" alt="셀장고 로고">

# 경영팀을 부탁해 · 셀장고

**SKALA 판교캠퍼스 1반 2조 프로젝트**

### 조직별 경영기획 엑셀을 모으고, 차이의 이유까지 함께 보관하는 손익 관리 플랫폼

<sub>요청 → 엑셀 제출 → 자동 검증 → 계획 대비 Gap 검토 → 소명 → 승인 → 취합본 → 보고</sub>

**"숫자는 코드가 계산하고, AI는 근거를 읽습니다."**

조직마다 메일로 오가던 연간 계획·월간 실적 엑셀을 한곳에서 받고,<br>
계획과 어긋난 셀마다 담당자가 남긴 **소명(차이 사유)** 을 숫자와 함께 쌓습니다.<br>
쌓인 숫자와 소명 위에서 AI Agent가 보고서를 만들고, 약속을 추적하고, 경영 판단을 돕습니다.

[![서비스](https://img.shields.io/badge/서비스-p1--2.skala--ai.com-0E8448?style=for-the-badge)](https://p1-2.skala-ai.com)
[![API 명세](https://img.shields.io/badge/API-명세-2563EB?style=for-the-badge)](docs/api/api-spec.md)
[![인프라](https://img.shields.io/badge/인프라-EKS-FF9900?style=for-the-badge&logo=amazonaws&logoColor=white)](docs/infrastructure.md)

<sub>서비스 주소는 SKALA 캠퍼스 네트워크에서만 열립니다.</sub>

</div>

<br>

## 30초 요약

> **문제** — 경영기획팀은 매달 조직별 엑셀을 메일로 받아 손으로 합칩니다. 계획과 실적이 어긋난 칸을 눈으로 찾고, 이유를 다시 묻고, 답을 기다린 뒤 보고서를 처음부터 만듭니다. 이유는 메일에 흩어져 다음 달이면 찾을 수 없습니다.
>
> **해결** — 셀장고는 요청부터 취합까지 한 흐름으로 잇습니다. 조직은 받은 양식을 그대로 올리고, 파서가 셀 단위로 검증하고, 백엔드가 **계획·전월 추정 대비 Gap** 을 계산합니다. 기준을 넘는 칸만 골라 **소명** 을 요청하고, 수락된 제출본만 **취합본(master)** 에 반영합니다.
>
> **결과** — 확정 숫자와 소명이 같은 ID로 묶여 남습니다. 그 위에서 AI Agent가 **보고서를 채우고**, 소명 속 약속("다음 달 반영")을 **이후 실적으로 추적** 하며, 경영진은 **P&L Agent** 로 손익과 근거를 바로 묻습니다.

<br>

<details>
<summary><strong>프로젝트 배경 · 문제와 AI 적용 지점 자세히 보기</strong></summary>

## 문제와 AI 적용 지점

| 항목 | 내용 |
|:--|:--|
| **비즈니스 문제** | 조직별 경영기획 엑셀(연간 계획, 월간 실적·추정)의 수작업 취합, 차이 원인 확인을 위한 반복 문의, 보고서 재작성 |
| **대상 사용자** | 경영기획팀(요청·검토·승인), 조직 담당자(제출·소명), 경영진(조회 전용) |
| **유저 문제** | 기획팀은 어느 조직의 어느 칸이 왜 달라졌는지 모으기 어렵고, 조직은 같은 설명을 매달 반복하며, 경영진은 확정 숫자와 근거를 한 화면에서 보기 어려움 |
| **AI 적용 지점** | PDF 보고서 구조 추출과 데이터 채우기, 소명 속 약속 추출·추적, 자연어 손익 질의(text2SQL), 경영 판단 근거 정리, 업무 도움말 |
| **핵심 시나리오** | 요청 발송 → 엑셀 제출 → 자동 검증 → Gap 검토 → 소명 요청·회신 → 수락·승인 → 취합본 발행 → 손익 현황·AI 보고 |
| **데이터** | 시연용 합성 데이터: 10개 조직, 매출·비용 항목, 2024년부터의 월간 제출과 소명. 실제 ERP 거래나 실제 경영진 결정이 아닙니다 |

## 설계 원칙

| 원칙 | 이 프로젝트에서 |
|:--|:--|
| **숫자는 코드가** | 금액·차이·합계는 백엔드와 DB 뷰가 확정 데이터로 계산합니다. AI는 숫자를 만들지 않고 구조·문장·분류만 맡습니다 |
| **근거는 ID로** | 소명, 제출본, 검토 항목, 취합본을 ID로 연결합니다. AI가 인용한 근거 ID는 실제 조회 결과에 있는지 다시 검사합니다 |
| **모르면 멈춤** | 모델이 없거나 검증에 실패하면 규칙 기반 문장으로 대신하고 그 사실을 표시합니다. 근거 없는 추정 문장은 내보내지 않습니다 |
| **원본은 보존** | 제출 원본 엑셀과 이전 버전을 지우지 않습니다. 재제출은 새 버전이고, 취합본은 승인된 버전으로만 바뀝니다 |

</details>

## 실행 방법

**준비물:** Docker Desktop(Compose v2)과 python3. 저장소를 받은 뒤 루트에서 한 줄이면 됩니다.

```bash
bash scripts/start.sh          # 설정(.env) → 빌드·실행 → 시연 데이터 적재 → 접속 주소 안내
bash scripts/start.sh stop     # 종료. DB 볼륨과 .env는 남김
```

처음 실행하면 DB 계정·로그인 초기 비밀번호·OpenAI API 키(선택)를 묻습니다. 엔터만 누르면 기본값을 씁니다. 다시 실행하면 기존 `.env`와 DB를 그대로 쓰고, DB를 지우고 다시 넣을지 묻습니다.

| 주소 | 용도 |
|:--|:--|
| <http://127.0.0.1:5173> | 셀장고 웹(이메일 + 로그인 초기 비밀번호, 기본 `local-pass-1234`) |
| <http://127.0.0.1:5173/dev> | 시연 계정 고르기. 운영자 아이디 **`admin`** / 비밀번호 **`admin`** 입력 후 계정 선택 |
| <http://127.0.0.1:5173/pl-agent/> | P&L Agent(경영진 계정) |

| 시연 계정 | 역할 |
|:--|:--|
| `kim.plan@sk.com` | 경영기획팀 |
| `park.media@sk.com` 등 | 조직 담당자(미디어사업부 등 10개 조직) |
| `ceo@sk.com` | 경영진(로그인하면 P&L Agent로 이동) |

**AI 기능을 쓰려면 평가자가 OpenAI API 키를 직접 넣어야 합니다.** 첫 실행 때 키를 묻는 질문에 입력하거나, 루트 `.env`의 `OPENAI_API_KEY=`에 넣고 `bash scripts/start.sh`를 다시 실행합니다. 키가 없어도 서버는 정상으로 뜨고 제출·검증·승인 같은 업무 흐름은 그대로 동작하지만, 소명 추적(결과 0건)·자연어 조회·AI 보고서 생성·도움말·P&L Agent 답변은 동작하지 않습니다.

### `/dev`로 테스트하기

<http://127.0.0.1:5173/dev>에서 운영자 아이디 `admin` / 비밀번호 `admin`을 넣으면 계정 목록이 열리고, 계정을 누르면 사용자 비밀번호 없이 그 계정으로 로그인됩니다. 역할별 권한은 실제와 같습니다. 시연 데이터의 2026년 11월 상태 그대로 아래 흐름을 바로 확인할 수 있습니다.

| 계정 | 확인할 수 있는 것 |
|:--|:--|
| `kim.plan@sk.com` (경영기획팀) | 제출 요청 보내기, 검토 대기 제출 수락·승인·재제출 요청, Gap 소명 검토, 전사 손익·AI 보고서 |
| `yoon.plat@sk.com` (플랫폼사업부, 작성 중) | 엑셀 업로드 → 자동 검증 결과 → 수정 후 제출 |
| `kang.ent@sk.com` (엔터프라이즈사업부, 재제출 요청) | 반려 사유 확인 → 재제출(v.02) |
| `seo.mkt@sk.com` (마케팅부문, 소명 진행중) | Gap 소명 작성·회신 |
| `han.ai@sk.com` (AI사업부, 미제출) | 기한 알림, 처음부터 제출 |
| `ceo@sk.com` (경영진) | P&L Agent 질의. 로컬 P&L Agent의 계정 선택 로그인은 서버가 운영자 자격을 자동으로 붙여 admin / admin 입력 없이 들어갑니다 |

`/dev` 화면에서는 우클릭으로 화면 문구도 바로 고칠 수 있습니다. 화면 오른쪽 도움말에 질문하면 해당 화면으로 안내합니다.

### 배치 실행 방법(시연 데이터)

시연 데이터는 별도 데이터 파일 없이 Python 배치 프로그램이 합성해 실제 업무 API 흐름(업로드 → 검증 → 소명 → 제출 → 수락·승인)으로 적재합니다. `bash scripts/start.sh`가 처음 실행할 때 자동으로 돌리며, 따로 다시 돌릴 때는 아래 한 줄을 씁니다.

```bash
bash scripts/tools/demo-data/run.sh   # 로컬 DB를 비우고 다시 적재(확인을 묻고 진행, 약 2분)
```

10개 조직, 2024년 1월~2026년 11월 월별 제출과 2027 연간 계획이 들어갑니다. 구성과 시나리오 수정 방법은 [scripts/tools/demo-data/README.md](scripts/tools/demo-data/README.md)에 있습니다.

<details>
<summary><strong>그 밖의 스크립트</strong></summary>

저장소 루트에서 실행합니다. 자세한 옵션은 [scripts/README.md](scripts/README.md)를 봅니다.

| 스크립트 | 용도 |
|:--|:--|
| `bash scripts/tools/deploy.sh [커밋 해시 \| seed-demo]` | 개인 kubectl로 EKS에 직접 적용·이전 이미지로 되돌리기, 빈 운영 DB에 체험 계정 시드 |
| `python3 scripts/tools/sync-rds-local.py [--apply]` | 운영 RDS 스냅샷을 빈 로컬 DB로 복원·대사(기본은 읽기 점검) |

서비스별 개발 실행·테스트는 각 폴더 README([frontend](frontend/README.md) · [backend](backend/README.md) · [parser](parser/README.md) · [ai](ai/README.md) · [goal-agent](goal-agent/README.md))에 있습니다.

</details>

## 어떻게 동작하나요?

<p align="center"><img src="docs/readme/how-it-works.png" width="1000" alt="동작 흐름: 요청 발송, 엑셀 제출, 셀 단위 검증, Gap 계산, 기준 초과 시 소명 요청과 회신·검토, 제출본 승인, 취합본 발행, 전사 손익과 AI"></p>

<details>
<summary><strong>역할별 유즈케이스 보기</strong></summary>

<p align="center"><img src="docs/readme/use-cases.png" width="1200" alt="셀장고 역할별 유즈케이스: 경영기획팀, 조직 담당자, 경영진"></p>

[draw.io 원본](docs/readme/use-cases.drawio)

</details>

## AI Agent

| Agent | 하는 일 | 사람이 정하는 것 / 안전장치 |
|:--|:--|:--|
| **보고서 생성 Agent** | 숫자를 가린 PDF에서 제목·표·차트·문장 구조를 읽어 틀로 만들고, 확정 데이터로 채운 뒤 소명을 분류해 XLSX로 내보냅니다 | 숫자는 보고서용 DB 뷰와 검사된 SQL이 계산. 구조가 불확실한 블록은 `needs_review`로 남김 |
| **소명 추적 에이전트** | 월간 취합본이 발행되면 자동 실행. 소명 속 약속("다음 달 반영", "일시적")을 찾아 이후 확정 실적의 계획 차이로 추적합니다 | 금액·개월 수는 백엔드가 계산, AI는 문장 비교·설명만. 담당자가 추적 제외·완료를 결정 |
| **도움말 Agent** | 화면 오른쪽 도움말에서 질문을 해석해 실제 API로 손익·미제출 조직·소명 위치를 찾고 해당 화면으로 연결합니다 | 질문 해석만 AI, 조회는 기존 API와 사용자 권한 그대로 |
| **P&L Agent** | 경영진이 월별 영업이익 대시보드를 보며 대화로 조직 비교·소명을 묻고, 인력 증감 시나리오의 인건비·영업이익 영향을 계산합니다 | 계산은 Decimal 코드가 담당. 인력 기준은 "목업"으로 표시. 경영진은 조회 전용 |

## 사용자가 마주하는 화면

### ① 경영기획팀: 전사 손익과 월간 관리

<table>
<tr>
<td width="50%"><img src="docs/readme/planner-home.png" alt="전사 손익 현황: 매출·영업비용·영업이익 KPI, 계획 대비 요약, 마감 진행"></td>
<td width="50%"><img src="docs/readme/planner-monthly.png" alt="월간 관리: 조직별 회신 기한·담당자·검토 상태"></td>
</tr>
<tr>
<td align="center"><sub>전사 손익 현황 · 마감 진행</sub></td>
<td align="center"><sub>월간 시트 · 조직별 검토 상태</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/readme/planner-notifications.png" alt="알림 모아보기: 제출·소명 도착·기한 경과"></td>
<td width="50%"><img src="docs/readme/planner-reports.png" alt="보고서 생성 Agent: PDF에서 틀 만들기 또는 저장한 틀로 시작"></td>
</tr>
<tr>
<td align="center"><sub>알림 모아보기</sub></td>
<td align="center"><sub>보고서 생성 Agent</sub></td>
</tr>
</table>

### ② 조직 담당자: 제출과 이력

<table>
<tr>
<td width="50%"><img src="docs/readme/org-history.png" alt="조직 제출 이력: 월간 시트 제출 버전과 승인 상태"></td>
<td width="50%"><img src="docs/readme/login.png" alt="로그인: 사내 이메일과 비밀번호"></td>
</tr>
<tr>
<td align="center"><sub>제출 이력</sub></td>
<td align="center"><sub>로그인</sub></td>
</tr>
</table>

### ③ 경영진: P&L Agent

<p align="center"><img src="docs/readme/executive-pl-agent.png" width="820" alt="P&L Agent: 전사 손익을 중심으로 조직·계획 차이·수락 소명·인력 가정을 잇는 관계도와 대화창"></p>

<sub>화면의 조직·금액·담당자는 시연용 합성 데이터입니다.</sub>

## 리포지토리 구성

| 폴더 | 내용 | 기술 |
|:--|:--|:--|
| [`frontend/`](frontend/) | 셀장고 웹 앱(경영기획팀·조직 담당자 화면, 소개 화면) | Vue 3, Vite, PrimeVue, Pinia |
| [`backend/`](backend/) | 업무 API: 인증·요청·제출·Gap·소명·승인·취합본·홈·보고서·인사이트 | Spring Boot 3.4, Java 21, Flyway |
| [`parser/`](parser/) | 경영기획 엑셀(.xlsx·.xlsb) 파싱·검증. backend가 자식 프로세스로 실행 | Python 3.11+ 표준 라이브러리 |
| [`ai/`](ai/) | 보고서·자연어 조회·소명 추적·도움말 AI 서버(backend만 호출) | FastAPI, LangGraph, OpenAI |
| [`goal-agent/`](goal-agent/) | P&L Agent(경영진용 손익 관제와 대화) | FastAPI, LangGraph, Python 3.12 |
| [`shared/`](shared/) | AI·P&L Agent의 공통 LLM 호출, 한도·사용량·오류 처리 | Python 패키지 |
| [`evaluation/`](evaluation/README.md) | Agent 160개 평가 사례·합성 자료·실행 코드·결과. `run.py`로 실행·재채점 | Python, Node.js, Java |
| [`k8s/`](k8s/) | EKS 배포 매니페스트(kustomize), 모니터링 | Kubernetes, Prometheus, Grafana |
| [`scripts/`](scripts/README.md) | `start.sh` 하나로 로컬 실행·시연 데이터 적재, `tools/`에 배포·데이터 도구 | Bash, Python |
| [`docs/`](docs/) | API 명세·OpenAPI, ERD, 인프라 문서 | Markdown, OpenAPI, DBML |
| [`.github/`](.github/) | CI·배포 워크플로와 이슈·PR 템플릿 | GitHub Actions |

## 기술 스택

| 영역 | 사용 기술 |
|:--|:--|
| **Frontend** | Vue 3.5, Vite 8, PrimeVue 4.5, Pinia, Vue Router, Chart.js, Three.js, SheetJS |
| **Backend** | Java 21, Spring Boot 3.4, Spring Security(BCrypt), JdbcTemplate·JPA, Flyway |
| **Data** | PostgreSQL(운영 RDS, 로컬 18 + pgvector), 보고서용 읽기 전용 뷰(`report` 스키마) |
| **AI** | FastAPI, LangGraph, LangChain Core, OpenAI(텍스트·비전), 임베딩 |
| **Infra** | AWS EKS(SKALA 공유 클러스터), ECR, NGINX Ingress, GitHub Actions(self-hosted runner), Docker Compose |
| **Ops** | Prometheus, Grafana, Spring Actuator |

## 기술 문서

<details>
<summary><strong>시스템 구조</strong></summary>

## 시스템 구조

```mermaid
flowchart LR
  U[사용자<br/>경영기획팀 · 조직 담당자 · 경영진] -->|HTTPS · 캠퍼스 IP| ING[NGINX Ingress<br/>p1-2.skala-ai.com]
  ING -->|/| FE[frontend<br/>nginx · Vue]
  ING -->|/api| BE[backend<br/>Spring Boot + parser]
  ING -->|/pl-agent| GA[goal-agent<br/>P&L Agent]
  ING -->|/grafana| GF[Grafana]
  BE -->|보고서 · 인사이트 · 도움말| AI[ai<br/>FastAPI]
  GA -->|조회 · 업무 API| BE
  BE --> DB[(RDS PostgreSQL)]
  AI -->|읽기 전용 report 뷰| DB
  AI --> OAI[OpenAI API]
  GA --> OAI
  PR[Prometheus] -.-> BE
```

- 브라우저는 frontend와 backend(`/api`), P&L Agent(`/pl-agent/`)만 부릅니다. ai 서버는 클러스터 안에서 backend만 호출합니다(NetworkPolicy, 내부 토큰).
- 엑셀 파싱은 backend Pod 안에서 parser를 자식 프로세스로 실행합니다. 업로드 원본·첨부·제출 양식 등 파일은 S3 팀 버킷에 보관합니다(로컬 개발은 디스크).
- 상세: [인프라 구성](docs/infrastructure.md) · [ERD(DBML)](docs/erd/physical-erd.dbml) · [API 명세](docs/api/api-spec.md) · [OpenAPI](docs/api/openapi.yaml)

</details>

<details>
<summary><strong>배포와 CI</strong></summary>

## 배포 흐름

```mermaid
flowchart LR
  F[feature 브랜치] -->|PR| D[develop]
  D -->|CI: frontend · backend · ai · parser · goal-agent 테스트, 이미지 빌드 확인| D
  D -->|PR · merge commit| M[main]
  M -->|deploy.yml · 캠퍼스 self-hosted runner| R[이미지 4종 빌드<br/>backend · ai · frontend · goal-agent]
  R --> E[(ECR)]
  E --> K[EKS p1-2<br/>kubectl apply -k · rollout 확인]
```

- AWS 인증은 GitHub OIDC이고 캠퍼스 네트워크에서만 허용돼서, 배포는 캠퍼스 PC의 self-hosted runner에서 돕니다. 배포 시 runner PC가 켜져 있어야 합니다.
- 수동 배포·되돌리기·처음 한 번 만드는 리소스: [인프라 구성](docs/infrastructure.md)
- 모니터링: <https://p1-2.skala-ai.com/grafana/> (로그인 필요)

</details>

<details>
<summary><strong>권한 · 보안 · AI 신뢰성</strong></summary>

## 기술적으로 신경 쓴 점

### 권한과 보안
- **로그인**: 사내 이메일(아이디)·비밀번호. 비밀번호는 BCrypt 해시만 저장하고, 같은 이메일 5회 연속 실패 시 5분 잠급니다. 없는 계정과 틀린 비밀번호는 같은 오류로 응답합니다.
- **역할**: 경영기획팀(`PLANNER`)은 전 조직, 조직 담당자(`ORG_MANAGER`)는 자기 조직만, 경영진(`EXECUTIVE`)은 P&L Agent가 쓰는 조회 API만 허용합니다. 쓰기 권한 판단과 조회 판단을 분리했습니다.
- **비밀값**: DB·OpenAI 키·초기 비밀번호·내부 토큰은 Kubernetes Secret으로만 주입하고 코드·이미지·로그에 남기지 않습니다.
- **네트워크**: 서비스는 캠퍼스 IP만 허용하고, ai Pod는 backend만 부를 수 있습니다.

### AI 판단의 신뢰성
- 숫자는 코드가 확정 데이터로 계산하고, AI 응답 속 금액·인용 ID는 실제 조회 결과와 다시 대조합니다.
- AI가 쓰는 DB는 보고서용 **읽기 전용 뷰**이며, SQL은 SELECT 한 문장·허용 뷰만 통과하는 검사기를 거칩니다.
- 모델 키가 없거나 한도·검증 실패 시 규칙 기반 문장으로 대신하고 "대체 경로"임을 표시합니다.

</details>

## Agent 성능평가

**전체 정확도 98.1% — 160개 시나리오 중 157개 통과**

헬퍼·소명 추적·보고서·P&L 에이전트를 각각 40개 시나리오로 평가했습니다. 금액뿐 아니라 기간·조직·출처와 실제 기능 연결까지 확인합니다.

| Agent | 결과 | 확인한 내용 |
|:--|:--:|:--|
| 헬퍼 | **40/40 (100.0%)** | 질문 해석, 기능 안내, 조회 조건·화면 연결 |
| 소명 추적 | **40/40 (100.0%)** | 소명 관계 판단, 대상 월·확정 여부·추적 상태 |
| 보고서 | **38/40 (95.0%)** | 편집·조회 해석, SQL 제한, 원천 연결·내보내기 |
| P&L | **39/40 (97.5%)** | 손익 금액, 비교 기간, 조직·소명 출처 |
| **전체** | **157/160 (98.1%)** | **모든 필수 체크를 충족한 사례** |

> 금액만 맞아도 기간·조직·출처 등 필수 조건이 다르면 실패로 셉니다. 미실행·수집 오류는 0건입니다.

<details>
<summary><strong>데이터 구성과 평가 방법 보기</strong></summary>

- **평가일·모델:** 2026년 12월 11일 / `gpt-6.2-sol` / reasoning `low`
- **데이터:** 합성 조직·계획·실적·소명·버전 자료와 합성 PDF
- **집계:** 각 사례의 최신 관측 1개씩을 중복 없이 합산. 동일 코드에서 160개를 일괄 새로 실행한 결과는 아님

| 검증 범위 | 통과 | 확인 대상 |
|:--|--:|:--|
| 실제 LLM 평가 | 95/96 | 질문·편집 의도, 소명 해석, 근거 기반 답변 |
| 코드 계약 | 30/32 | 파싱, 금액, SQL 가드, 출처 검증 |
| 통합 흐름 | 32/32 | 컴포넌트·서비스·DB·파일 생성 연결 |

실제 모델 호출, Vue 메모리 렌더러, FastAPI·LangGraph, Spring·MockMvc, 평가 전용 PostgreSQL과 XLSX 생성·읽기를 사용했습니다.

미충족 3개는 저장된 소명 선택 정책, 엑셀 좌표 기준, 미래 월 상태 정의의 차이입니다. 기준 불일치는 통과에 포함하지 않습니다.

정답은 팀 검토 전 제안입니다. 정확도는 합성 시나리오의 필수 체크 충족률이며 공식 업무 정확도·환각률이나 실제 브라우저·배포 환경의 성공률을 뜻하지 않습니다. PDF 사례에는 규칙 기반 추출이 포함됩니다.

</details>

[상세 결과·평가 코드·실행 방법](evaluation/README.md)

## 문서

- [문서 목록](docs/README.md) — 인프라·ERD·API 명세
- [AI 평가 결과·실행 코드](evaluation/README.md) — 4개 에이전트의 평가 결과와 재실행 코드
- [협업 규칙](CONTRIBUTING.md) — 브랜치 전략, 커밋·이슈·PR 규칙. 입력 데이터, 실행 결과, `.env` 등 비밀 정보는 커밋하지 않습니다.

## 용어 사전

<details>
<summary>경영기획 업무가 처음이라면 펼쳐 보세요</summary>

| 용어 | 뜻 |
|:--|:--|
| **연간 계획(PLAN)** | 조직이 연초에 제출하는 12개월 손익 계획. 확정되면 월간 비교의 기준이 됩니다 |
| **실적(ACTUAL) · 추정(ESTIMATE)** | 월간 시트에 담기는 지난달까지의 확정 실적과 남은 달의 전망 |
| **Gap** | 계획 또는 전월 추정 대비 차이. 금액·비율 기준을 넘는 칸만 검토 대상이 됩니다 |
| **소명** | Gap이 생긴 칸에 조직 담당자가 남기는 차이 사유. 기획팀이 수락하거나 다시 요청합니다 |
| **제출본 · 버전** | 조직이 올린 엑셀 한 건. 재제출하면 새 버전이 생기고 이전 버전은 보존됩니다 |
| **취합본(master)** | 승인된 조직 제출본을 모아 발행한 전사 기준 데이터. 손익 현황·보고서·인사이트가 이 값을 씁니다 |
| **확정본** | 특정 월의 발행된 취합본. AI Agent는 고정한 확정본 기준으로만 계산합니다 |

</details>

## 팀

<table>
<tr>
<td align="center"><a href="https://github.com/shinharyeong"><img src="https://github.com/shinharyeong.png" width="80" alt=""><br><sub>@shinharyeong</sub></a></td>
<td align="center"><a href="https://github.com/jameschoi74"><img src="https://github.com/jameschoi74.png" width="80" alt=""><br><sub>@jameschoi74</sub></a></td>
<td align="center"><a href="https://github.com/younghoyk"><img src="https://github.com/younghoyk.png" width="80" alt=""><br><sub>@younghoyk</sub></a></td>
<td align="center"><a href="https://github.com/KR-Nom"><img src="https://github.com/KR-Nom.png" width="80" alt=""><br><sub>@KR-Nom</sub></a></td>
<td align="center"><a href="https://github.com/jjjung0308"><img src="https://github.com/jjjung0308.png" width="80" alt=""><br><sub>@jjjung0308</sub></a></td>
<td align="center"><a href="https://github.com/dongju-shin2"><img src="https://github.com/dongju-shin2.png" width="80" alt=""><br><sub>@dongju-shin2</sub></a></td>
</tr>
</table>

<div align="center"><sub>SKALA 최종 프로젝트 · 경영팀을 부탁해</sub></div>
