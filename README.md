# skala_final_project

**경영팀을 부탁해** — 조직별 경영기획 엑셀을 받아 검증 → Gap 소명 → master 확정 → AI 보고서까지 한 흐름으로 잇는 SKALA 최종 프로젝트 모노레포입니다.

## 폴더 구조

| 폴더 | 내용 | 기술 |
| --- | --- | --- |
| [`frontend/`](frontend/) | 웹 프론트엔드 | Vue 3, Vite, Vue Router, Pinia |
| [`backend/`](backend/) | API 서버 | Spring Boot 3.4, Java 21, Gradle |
| [`ai/`](ai/) | AI 조회·보고서·의사결정 설명 | FastAPI, LangChain, LangGraph |
| [`parser/`](parser/) | 경영기획 Excel 파싱·검증 (.xlsx·.xlsm·.xlsb) | Python 3.11+ (표준 라이브러리) |
| [`docs/`](docs/) | 공통 문서 | |

## 로컬 실행

Docker Desktop과 저장소 루트의 로컬 `.env`를 준비한 뒤 실행합니다. 필수 변수·포트·비밀값·DB 볼륨은 [로컬 실행 환경](docs/development/local-environment.md)을 따릅니다.

기존 RDS의 확정 자료를 로컬에서 확인하려면 [RDS·로컬 DB 동기화](docs/development/local-database-sync.md)의 백업·빈 대상 복원·전수 대사 절차를 따릅니다. 기존 PostgreSQL 16/17 볼륨은 18에 직접 연결하지 않습니다.

```bash
bash scripts/dev-up.sh
# http://localhost:5173
python3 -B scripts/smoke-local.py
bash scripts/dev-down.sh
```

Compose는 Vue 정적 프런트, Java 21·Python 3.11 백엔드, PostgreSQL을 연결합니다. `/api`는 같은 출처로 프록시하며 개발 세션 토큰은 브라우저 메모리에서만 사용합니다. smoke는 실제 개발 DB에 합성 정상·손상 초안을 추가하고, 종료는 DB 볼륨을 보존합니다. `Data/`는 이 흐름에서 사용하지 않습니다. 영역별 개발 서버·테스트 명령은 각 폴더 README를 참고하세요.

## 구현 범위와 문서

서비스 API 0.9-draft는 전체 설계 39개 중 36개를 구현했습니다. 전체 파일 접수·파싱·금융 적재에서 연간 계획 확정, 금액 수정·OP Gap 소명, 기획자의 수용·보완 요청, 연간/월간 승인과 마스터 발행까지 연결합니다. 파싱만 완료하면 DRAFT/NOT_RUN이며 담당자의 검증·필수 소명 답변·최종 제출이 필요합니다. 최초 마스터는 전 사업조직 승인 후 발행하고 이후에는 새로 승인된 조직의 전체 스냅샷만 교체합니다.

홈은 연간 PLAN과 월간 ACTUAL을 구분하고 실적은 고정된 확정 계획과 비교합니다. Contingency는 명시적으로 입력한 전사 연간 값으로 별도 표시하며 월별 배분·차감은 하지 않습니다. 보고 항목 목록·요청 수정·별도 보고 데이터 구성 3개 API는 후속 범위이고 `/api/dev` 역할 선택·합성 양식 2개는 별도 개발 기능입니다. 구현 범위와 실제 실행 검증 결과는 구분하며 [로컬 실행 환경](docs/development/local-environment.md)의 기록을 따릅니다.

- [문서 목록](docs/README.md) — PRD·인프라 구성·로컬 실행 환경
- [경영 의사결정 에이전트](docs/development/pnl-decision-agent.md) — 자연어 질문에 따라 기존 손익·조직·워터폴·버전 비교 도구를 선택하는 대화형 Agent. 고정 근거 조사 → 조직 검토 요청·회신 → 후보 채택·시나리오 → 외부 추진 결정 기록·후속 전망 비교 → A4 요약으로 연결한다. 운영 DB 마이그레이션·실제 임원 전자결재·ERP 연계는 미수행이며 검증 범위를 문서에 구분한다.

## 배포·운영

- 서비스: https://p1-2.skala-ai.com (캠퍼스 네트워크에서만 접속)
- 배포: develop → main PR이 머지되면 [`deploy.yml`](.github/workflows/deploy.yml)이 캠퍼스 PC의 self-hosted runner에서 이미지를 ECR에 올리고 SKALA EKS(`skala-pg`, 네임스페이스 `p1-2`)에 적용합니다. 배포할 때 runner PC가 켜져 있고(잠자기 X) 캠퍼스 네트워크·Docker가 준비돼 있어야 합니다.
- 공용 반영 여부는 [배포 확인 절차](docs/development/production-release.md)에 따라 main 커밋·실행 이미지·모델 설정·실제 API 응답까지 확인합니다.
- 모니터링: https://p1-2.skala-ai.com/grafana/ (로그인 필요)
- 수동 배포·되돌리기, 처음 한 번 만드는 리소스(Secret·PVC), 팀 권한 범위는 [인프라 구성](docs/infrastructure.md)의 4절을 봅니다.

## 협업 규칙

브랜치 전략, 커밋·이슈·PR 규칙은 [CONTRIBUTING.md](CONTRIBUTING.md)를 따릅니다.

입력 데이터, 실행 결과, `.env` 등 비밀 정보는 커밋하지 않습니다.
