# 인프라 구성

SKALA 플랫폼이 제공하는 EKS 공유 클러스터(`skala-pg`)에 팀 네임스페이스 `p1-2` 하나로 배포합니다. 진입은 플랫폼 공용 NGINX Ingress Controller(`public-nginx`), 이미지 저장소는 ECR, 배포는 **main에 push되면 GitHub Actions(`deploy.yml`)가 캠퍼스 PC의 self-hosted runner에서** 합니다. 구성도는 [architecture.png](architecture.png), 매니페스트는 [`k8s/`](../k8s), 절차는 아래 4절입니다.

- 서비스는 frontend·backend·ai·goal-agent 네 파드와 모니터링(Prometheus·Grafana)입니다.
- backend가 엑셀 파서를 자식 프로세스로 실행하고, 파싱 작업은 DB 작업 큐(`parsing_job`)로 관리합니다.
- 업로드 원본·첨부·결과·제출 양식 등 파일은 모두 S3 팀 버킷에 둡니다.

> 비밀번호·키·토큰과 RDS 주소는 저장소에 넣지 않습니다(Secret과 팀 내부 문서). 팀 도메인, ECR 저장소 주소, Ingress의 캠퍼스 IP 허용 목록은 매니페스트에 필요해서 `k8s/`에 있습니다.

## 1. 요청 경로

| 경로 | 흐름 |
| --- | --- |
| 화면 `/` | 사용자 → Ingress Controller (HTTPS · 팀 도메인) → frontend |
| API `/api/*` | 사용자 → Ingress Controller → backend |
| P&L Agent `/pl-agent/` | 사용자 → Ingress Controller → goal-agent → backend 조회 API |
| 모니터링 `/grafana/` | 사용자 → Ingress Controller → Grafana |
| AI 요청 | backend → ai (클러스터 내부 호출, 내부 토큰) |
| 외부 호출 | ai·goal-agent → OpenAI API |

- Ingress Controller는 플랫폼이 운영하는 공용 컴포넌트이고 우리 네임스페이스 밖에 있습니다. 우리는 Ingress 리소스만 만듭니다.
- HTTPS와 팀 도메인은 플랫폼 가이드의 Ingress 예시를 따르며, 캠퍼스 IP만 허용합니다.

## 2. EKS 워크로드

팀 네임스페이스 자원 한도는 requests 기준 **4 vCPU · 16 GiB**(포털 자원 관리에서 변경, limits는 requests의 2배)입니다. 모든 파드를 1개로 두고 HPA는 쓰지 않습니다. PVC는 기본 StorageClass(EBS gp3)로 합계 20Gi · 5개까지입니다.

| 파드 | requests | limits | 비고 |
| --- | --- | --- | --- |
| frontend | 50m / 64Mi | 200m / 128Mi | nginx 8080(비루트) |
| backend | 500m / 1.5Gi | 1.5 / 2Gi | 파서 포함 이미지, 파일·제출 양식은 S3(ServiceAccount `s3-access`, 양식 키 `templates/submission-template.xlsb`). 볼륨이 없어 RollingUpdate로 중단 없이 교체 |
| ai | 200m / 512Mi | 1 / 1Gi | 클러스터 내부 전용(`http://ai:8000`). 보고서용 뷰(`report` 스키마)를 읽기 전용 연결(`default_transaction_read_only=on`)로 조회 |
| goal-agent | 100m / 256Mi | 1 / 768Mi | P&L Agent. Ingress `goal-agent`가 `/pl-agent/…`를 앞부분을 떼고 전달(18700). backend 조회 API만 부르고 DB 직접 접근 없음. 세션·대화는 메모리(×1). `OPENAI_API_KEY`만 `app-secrets`에서 받음 |

- JVM 힙은 `JAVA_TOOL_OPTIONS=-XX:MaxRAMPercentage=75`로 컨테이너 limit의 75%까지 씁니다(플랫폼 가이드 권장).
- 파싱 작업은 등록 트랜잭션이 커밋된 뒤 backend 스레드 풀에서 실행합니다. 재시작 때 남은 `QUEUED` 작업은 다시 실행하고, 제한 시간을 넘긴 `RUNNING` 작업은 실패로 정리합니다.

### 알림

| 종류 | 처리 |
| --- | --- |
| 화면 알림 (조직 제출, 소명 회신) | 이벤트를 처리하는 backend API가 같은 트랜잭션에서 `notification` 테이블에 저장 |
| 화면 알림 (기한 경과) | backend 예약 작업(`@Scheduled`, 5분 주기)이 마감 시각을 확인해 저장 |
| 화면 반영 | 알림 모아보기와 메뉴 배지는 주기적 조회(폴링)로 갱신 |
| 로그인 | 이메일(아이디)·비밀번호. 비밀번호는 `app_user.password_hash`(BCrypt). 비밀번호 없는 활성 계정은 backend 시작 시 `APP_AUTH_INITIAL_PASSWORD`(Secret `app-secrets`)로 채운다. 메일 발송은 없다 |

별도 알림 서비스나 파드는 두지 않습니다.

### 코드 구조

```
PL_Management_Skala/
├── .github/workflows/
│   ├── ci.yaml                 # PR·develop·main: 서비스별 테스트 + 이미지 빌드 확인(push 안 함)
│   └── deploy.yml              # main push: ECR push → kubectl apply -k (캠퍼스 self-hosted runner)
├── frontend/   Dockerfile      # node 빌드 → nginx
├── backend/    Dockerfile      # JDK 21 빌드 → JRE + python3 + parser/src
├── parser/                     # 엑셀 파서(표준 라이브러리만). backend 이미지에 포함
├── ai/         Dockerfile      # 보고서·소명 추적·도움말 AI(FastAPI). shared·parser/src를 함께 넣음
├── goal-agent/ Dockerfile      # P&L Agent(FastAPI + 웹)
├── shared/                     # ai·goal-agent 공통 LLM 호출 패키지
├── k8s/                        # kubectl apply -k 로 배포하는 매니페스트(Kustomize)
│   ├── kustomization.yaml      # 이미지 태그는 자리표시(<서비스>-main). deploy.yml이 임시 복사본에서 커밋 해시로 바꿔 적용
│   ├── frontend.yaml  backend.yaml  ai.yaml  goal-agent.yaml  ingress.yaml
│   ├── monitoring/             # Prometheus·Grafana와 대시보드
│   ├── once/                   # 개인 kubectl로 한 번만 적용: PVC·NetworkPolicy(Actions Role 권한 밖)
│   └── jobs/                   # 필요할 때 한 번 돌리는 Job(체험 계정 시드 등)
├── evaluation/                 # Agent 평가 사례·실행 코드·결과
├── docs/
└── scripts/                    # start.sh(로컬 한 번에 실행), tools/(배포·시연 데이터 도구)
```

## 3. 데이터

### S3 (팀 버킷 1개, prefix로 분리)

| prefix | 내용 |
| --- | --- |
| `drafts/excel/` | 조직이 업로드한 제출 엑셀(.xlsx·.xlsb, 20MiB) |
| `drafts/attachments/` | 소명 첨부 파일 |
| `uploads/pdf/` | 보고서 틀 분석용 PDF(30MiB) |
| `results/parser/` · `results/validation/` · `results/pdf/` | 파싱·검증·PDF 분석 결과 |
| `masters/excel/` | 월별·연간 취합본 엑셀 |
| `templates/` | 제출 양식 |

- 파일은 backend만 읽고 씁니다. ServiceAccount `s3-access`(IRSA)로 키 없이 접근하고, 용도별 prefix·확장자·크기는 `FilePurpose`가 정합니다.
- 프론트는 frontend 파드가 서빙하므로 버킷에 `frontend/`를 두지 않습니다.

### RDS PostgreSQL

- 여러 팀이 같이 쓰는 인스턴스이고 팀 DB 계정이 하나 주어집니다.
- 제출본, 버전, 소명, master, 자료 틀, 알림, 인사이트를 저장합니다. 스키마는 backend Flyway가 관리합니다.
- ai는 보고서용 뷰(`report` 스키마의 `fact`·`v_op`·`gap`·`explanation`·`dim_version`·`dim_org`)만 읽기 전용 연결로 조회합니다. SQL은 SELECT 한 문장·허용 뷰만 통과하는 검사기를 거친 뒤 실행합니다.
- 원본 파일의 메타데이터는 `stored_object`, 파일 자체는 S3 팀 버킷에 같은 키로 둡니다.
- 팀 계정 동시 연결은 50개까지라 backend 연결 풀을 5로 둡니다(`application-prod.yml`). 접속 값은 플랫폼 Secret `rds-credentials`(`SPRING_DATASOURCE_URL`, `DATABASE_URL`, `PGHOST`·`PGPORT`·`PGDATABASE`·`PGUSER`·`PGPASSWORD`·`PGSSLMODE`)에서 받습니다. backend는 `PGUSER`·`PGPASSWORD`를 Spring 이름으로 넘겨받습니다(`k8s/backend.yaml`).
- 공용 인스턴스라 자동 스냅샷으로 팀별 복원이 안 됩니다. 발표 전 등 중요한 시점에는 `pg_dump`로 직접 백업합니다(플랫폼 가이드 "백업과 복원").

## 4. 배포

| 항목 | 구성 |
| --- | --- |
| CI | GitHub Actions(`ci.yaml`, GitHub-hosted runner)가 backend·parser·ai·frontend·goal-agent 테스트와 linux/amd64 이미지 빌드를 확인한다. push는 하지 않는다 |
| 이미지 저장소 | ECR `881490135253.dkr.ecr.ap-northeast-2.amazonaws.com/teams/p1-2/app` 하나. 태그는 `<서비스>-<main 커밋 해시 12자리>`(예: `backend-1af26bbcdbad`)이고 덮어쓸 수 없다(IMMUTABLE). 노드가 IAM으로 받으므로 `imagePullSecrets`를 쓰지 않는다. push는 캠퍼스 네트워크에서만 된다 |
| CD | **main 기준.** develop → main PR이 머지되면 `deploy.yml`이 캠퍼스 PC의 self-hosted runner에서 돈다: GitHub OIDC로 Role `gha-p1-2`를 받아 → 서비스 4개(backend·ai·frontend·goal-agent)를 빌드해 ECR에 push(같은 태그가 이미 있으면 생략) → `k8s/` 임시 복사본에 태그 적용 → `kubectl apply -k` → rollout 확인. 인증은 main 브랜치와 캠퍼스 IP에서만 허용된다. 지금 배포된 버전은 이미지 태그로 안다. Actions 탭에서 다시 실행(Re-run)하면 같은 커밋을 다시 배포한다 |
| Runner | 캠퍼스 안 PC에 설치(repo → Settings → Actions → Runners). aws CLI v2·kubectl·docker가 있어야 하고, 배포할 때 켜져 있어야 한다. 터미널 창을 닫아도 돌도록 `~/actions-runner`에서 `./svc.sh install && ./svc.sh start`로 서비스 등록한다. 잠자기에 들어가면 배포가 대기 상태로 멈추므로(화면만 꺼지는 것은 괜찮음) 전원 어댑터를 연결하고 "디스플레이가 꺼져 있을 때 자동으로 잠자기 방지"를 켠다. 캠퍼스 밖 네트워크에서는 AWS 인증이 거부된다. 저장소가 공개라 Settings → Actions → General에서 외부 기여자의 fork PR 워크플로는 승인 후에만 돌게 한다 |
| Actions 로그 | 공개 저장소라 누구나 본다. 워크플로에서 Pod 로그·Secret·비밀번호를 출력하지 않는다 |
| Actions Role 권한 | Deployment·StatefulSet·Service·ConfigMap·Ingress·HPA·Job·CronJob 생성·수정. Secret·PVC·NetworkPolicy와 삭제는 안 되므로 그런 것은 `k8s/`의 kustomization 밖(`k8s/once/`)에 두고 개인 kubectl로 적용한다 |
| 개인 kubectl | 포털 가이드 「kubectl 접속」 명령으로 `~/.kube/p1-2.yaml`을 만든다. 토큰은 매일 06:00 재발급(26시간 유효), 캠퍼스 네트워크에서만. p1-2 안의 Secret·PVC 생성·삭제, logs·exec·port-forward가 된다. AWS 자격 증명은 없어 ECR push는 Actions로만 한다 |
| 처음 한 번(개인 kubectl) | `kubectl create secret generic app-secrets --from-literal=REPORT_AI_TOKEN="$(openssl rand -hex 32)"`(`OPENAI_API_KEY`는 선택. 로그인 초기 비밀번호 `APP_AUTH_INITIAL_PASSWORD`(8자 이상)도 여기에 넣는다) → `kubectl create secret generic grafana-admin --from-literal=admin-user=admin --from-literal=admin-password="$(openssl rand -base64 24 \| tr -d '/+=')"` → `kubectl apply -f k8s/once/` → 배포 → 제출 양식을 S3 버킷의 `templates/submission-template.xlsb`에 올린다. 빈 DB일 때만 `scripts/tools/deploy.sh seed-demo` |
| 개발 도구(/dev) | 운영자가 DB의 활성 계정을 골라 이메일 인증 없이 로그인하고 공통 문구를 고치는 기능. 켜 두되(`APP_DEV_TOOLS_ENABLED: "true"`, `APP_DEV_TOOLS_REQUIRE_ACCESS_KEY: "true"`) **운영자 아이디·비밀번호**를 입력해야 계정 목록과 로그인이 열린다. 값은 Secret `app-secrets`의 `APP_DEV_TOOLS_OPERATOR_ID`·`APP_DEV_TOOLS_OPERATOR_PASSWORD`에만 두고 저장소에는 적지 않는다(`kubectl -n p1-2 patch secret app-secrets --type merge -p '{"stringData":{"APP_DEV_TOOLS_OPERATOR_ID":"<아이디>","APP_DEV_TOOLS_OPERATOR_PASSWORD":"<비밀번호>"}}'` 후 `kubectl -n p1-2 rollout restart deploy/backend`). 둘 중 하나라도 없으면 `/dev`로는 아무도 들어올 수 없다. 5번 연속 틀리면 5분 동안 막는다. 헤더로 보내므로 아이디·비밀번호는 영문·숫자·기호(ASCII)만 쓴다. 실제 사용자가 쓰는 운영으로 바뀌면 `APP_DEV_TOOLS_ENABLED`를 `"false"`로 끈다 |
| 수동 배포 | runner가 없거나 매니페스트만 바꿨을 때, 되돌릴 때: `scripts/tools/deploy.sh [커밋 해시 12자리]`. ECR에 있는 `<서비스>-<해시>` 이미지로 `kubectl apply -k`만 한다(빌드 없음) |
| NetworkPolicy | `k8s/once/networkpolicy.yaml`(ai는 backend에서만). ai 계약 API는 `REPORT_AI_TOKEN` 내부 토큰으로도 막는다 |
| 비용 | 포털 자원 관리에서 끄고 켠다. 끄지 않으면 밤·주말에도 비용이 쌓인다 |
| 모니터링 | 팀 네임스페이스에 Prometheus·Grafana를 둔다(`k8s/monitoring/`). Grafana는 https://p1-2.skala-ai.com/grafana/ (캠퍼스 IP, 로그인 필요). 관리자 비밀번호는 `kubectl get secret grafana-admin -o jsonpath='{.data.admin-password}' \| base64 -d \| pbcopy`로 복사해 쓰고 채팅에 남기지 않는다. 대시보드 「PL Management · 백엔드」는 `k8s/monitoring/dashboards/backend.json`에서 만들어지며 화면에서 고친 내용은 파드가 바뀌면 사라진다(고칠 때는 JSON을 내보내 이 파일을 바꾼다) |
| 수집 범위 | backend의 `/actuator/prometheus`(HTTP 요청 수·응답 시간·상태 코드, JVM 메모리·GC·스레드, DB 커넥션 풀). prod에서는 actuator가 관리 포트 8081에만 열린다 — frontend nginx가 `/actuator`를 8080으로 넘기므로 같은 포트면 외부에 노출된다. 팀 권한에 Role 생성이 없어 쿠버네티스 자동 탐색·노드·파드 사용량 지표는 못 모은다(파드 CPU·메모리는 `kubectl top pods`). |
| 지표 보관 | PVC `prometheus-data` 5Gi(`k8s/once/`), 15일 또는 4GB 중 먼저 닿는 쪽까지 |
