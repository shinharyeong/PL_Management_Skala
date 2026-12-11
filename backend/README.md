# backend

셀장고 업무 API 서버입니다. 인증, 제출 요청, 제출·검증, Gap 검토·소명, 제출본 승인, 취합본(master), 홈·아카이브, 보고서, 인사이트를 맡습니다. 엑셀 파싱은 [`parser/`](../parser/)를 자식 프로세스로 실행하고, AI 기능은 [`ai/`](../ai/)를 호출합니다.

Spring Boot 3.4 · Java 21 · PostgreSQL · Flyway

## 구조

| 위치 | 내용 |
| --- | --- |
| `src/main/java/io/skala/backend/domain/` | 업무 영역별 패키지. 각 패키지는 `controller`·`service`·`dto`·`entity`·`repository`로 나눕니다 |
| `domain/request` | 연간·월간 제출 요청, 요청함, 제출 양식 다운로드 |
| `domain/submission` · `financial` | 업로드·파싱 결과 적재·검증·제출·승인 |
| `domain/review` | Gap 계산·검토 항목·소명 요청·회신·판단 |
| `domain/master` | 월별·연간 취합본(master) 생성과 파일 |
| `domain/dashboard` | 홈 전사 손익·할 일, 아카이브 |
| `domain/report` · `insight` · `helper` | 보고서, 소명 인사이트, 화면 도우미(AI 중계) |
| `domain/notification` · `user` · `file` · `devtools` | 알림, 로그인·권한, 파일 저장(로컬·S3), `/dev` 개발 도구 |
| `global/` | 보안·예외·공통 설정 |
| `src/main/resources/db/migration/` | Flyway 마이그레이션(`V날짜_시각__설명.sql`) |
| `src/main/resources/db/local/` | 로컬 전용 체험 계정·조직 시드 |

## 실행

로컬은 저장소 루트에서 `bash scripts/tools/dev-up.sh`로 DB·AI·프론트와 함께 띄웁니다.

## 테스트

테스트는 실제 PostgreSQL을 씁니다. 로컬 compose의 DB에 테스트 전용 DB를 만들어 연결합니다.

```bash
docker compose exec -T postgres psql -U skala -d skala -c "CREATE DATABASE skala_test"
set -a && . ../.env && set +a
TEST_DB_URL=jdbc:postgresql://127.0.0.1:15432/skala_test \
TEST_DB_USERNAME=$POSTGRES_USER TEST_DB_PASSWORD=$POSTGRES_PASSWORD ./gradlew test
```

이전 실행 데이터 때문에 실패하면 `skala_test`를 지우고 다시 만듭니다.

## 문서

- API: [API 명세](../docs/api/api-spec.md) · [OpenAPI](../docs/api/openapi.yaml)
- DB: [물리 ERD(DBML)](../docs/erd/physical-erd.dbml)
