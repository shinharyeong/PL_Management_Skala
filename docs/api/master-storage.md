# Master 합산 및 파일 저장 API

경영기획팀(PLANNER) Bearer 인증이 필요하다. 연간·월간은 별도 master ID 공간이다.

| 동작 | 월간 | 연간 |
|---|---|---|
| 전사 합산 조회 | `GET /api/v1/masters/{id}/aggregate` | `GET /api/v1/annual-masters/{id}/aggregate` |
| 파일 최초 생성·저장 | `POST /api/v1/masters/{id}/file` | `POST /api/v1/annual-masters/{id}/file` |
| 저장된 파일 다운로드 | `GET /api/v1/masters/{id}/file` | `GET /api/v1/annual-masters/{id}/file` |

## 합산 기준

해당 master_source / annual_master_source에 고정된 승인본만 사용한다. 최신 업로드는 참조하지 않는다.
동일 보고 항목 × 연도 × 월 × 시나리오의 금액을 모든 대상 조직에 걸쳐 합산한다.
연간 master는 해당 연도 PLAN만, 월간 master는 해당 연도의 PLAN / ACTUAL / ESTIMATE를 각각 집계한다.
시나리오를 섞지 않으며 전년도 참고값을 포함하지 않는다. DB 원 단위 BigDecimal 합산이며 LLM은 사용하지 않는다.
서로 다른 계층의 항목을 모두 더한 별도 총액은 만들지 않는다.

응답은 다음 형태의 배열이다. `amount` 단위는 원이다.

```json
[{"itemCode":"REVENUE-BASE","itemName":"기본료","year":2026,"month":11,"scenario":"ACTUAL","amount":3500.000000}]
```

## 파일 수명 주기

- 승인 처리에서 master가 발행될 때 엑셀 생성·저장까지 수행한다.
- 저장 실패 시 승인/master 발행 트랜잭션을 롤백한다.
- 최초 파일 생성 POST는 200을 반환한다. 이미 생성됐으면 같은 objectKey / sizeBytes / sha256을 반환한다.
- master 행 잠금으로 동일 버전의 중복 파일 생성을 차단한다. 과거 파일을 덮어쓰지 않는다.
- 기존 master의 file_object_key는 마이그레이션 직후 NULL이다. POST로 한 번 생성할 수 있다.
- 다운로드 GET은 저장된 바이트를 반환한다. 파일 미생성은 409 RESOURCE_CHANGED, 없는 master는 404, 비경영기획팀은 403이다.
- 프론트의 master 다운로드는 POST로 생성 여부를 확보한 다음 GET한다.
- 파일 양식은 현재 MasterExcelTemplate의 답안지 / 매출 / OpEx 구성이다. 답안지는 전사 합산, 세부는 조직별 원문 행을 보존한다. **첨부 xlsb의 셀 주소·수식·서식을 그대로 복제한 템플릿 엔진은 아직 아니다.**

파일 생성 응답:

```json
{"objectKey":"masters/excel/2026/11/<uuid>.xlsx","sizeBytes":123456,"sha256":"<64 hex characters>"}
```

## S3 설정

기본 저장소는 기존 로컬 디스크다. 실제 S3 연결에는 다음 환경변수를 설정한다.

```sh
STORAGE_PROVIDER=s3
S3_BUCKET=<private-bucket>
AWS_REGION=ap-northeast-2
```

인증은 AWS SDK 기본 자격 증명 체인을 사용한다. 운영에서는 워크로드 IAM 역할을 연결한다.
개발에서는 AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / 선택적 AWS_SESSION_TOKEN을 사용할 수 있다.
S3 호환 스토리지 테스트에만 S3_ENDPOINT를 지정한다(이 경우 path-style 사용).
역할에는 해당 버킷/프리픽스의 GetObject 및 PutObject 권한이 필요하다. 초안 확정 복사도 같은 권한을 사용한다.
버킷은 미리 생성해야 한다. 공개 ACL이나 presigned URL은 사용하지 않는다.

저장소 provider 변경은 기존 파일을 옮기지 않는다. 로컬→S3 전환 전 기존 object_key와 바이트를 동일하게 이관해야 한다.
DB와 S3는 분산 트랜잭션이 아니므로 업로드 후 DB 커밋 실패로 남은 미참조 객체는 별도 정리 대상이다.
제출 원본 / 소명 첨부 / 파서 결과 / 보고서 파일도 공통 FileStorage를 통해 선택한 저장소를 사용한다.

AWS SDK 운영 참고: https://docs.aws.amazon.com/sdk-for-java/latest/developer-guide/
