# 공용 서버 배포 확인

공용 주소는 `https://p1-2.skala-ai.com`이다. RDS 데이터 적재, develop 병합, main 병합, 실제 서버 배포는 서로 다른 작업이다. GitHub PR이나 로컬 화면이 최신이어도 공용 서버가 갱신된 것으로 판단하지 않는다.

## 병합과 실행

1. 작업 PR의 테스트와 필수 리뷰 승인을 확인한 뒤 develop에 squash 병합한다.
2. develop → main 배포 PR에서 최종 변경과 CI를 확인하고 필수 리뷰 승인 후 merge commit으로 병합한다.
3. main push로 시작된 `deploy` workflow가 성공했는지 확인한다. 캠퍼스 네트워크의 self-hosted runner가 필요하다.
4. frontend·backend·ai Deployment의 이미지 태그가 모두 배포 main 커밋의 앞 12자리인지, rollout과 readiness가 완료됐는지 확인한다.
5. 새 backend의 Flyway validation, 공용 주소의 화면·개발 세션·손익 조회·알림·Agent 응답을 확인한다. 미읽음 처리나 승인 같은 업무 변경을 조회 검증에 섞지 않는다.

GitHub 필수 리뷰가 없거나 실행기가 대기 중이면 배포 완료로 보고하지 않는다. 보호 규칙을 우회하거나 로컬 코드만 운영에 별도 덮어써서 main과 실행 버전을 다르게 만들지 않는다.

## 모델 설정과 요청 시간

- AI는 기존 `app-secrets`에서 `OPENAI_API_KEY`와 `REPORT_AI_TOKEN`을 읽는다. 실제 키는 Git·이미지·명령 인자·로그에 포함하지 않는다. 설정 확인에서는 값 대신 존재 여부만 출력한다.
- `k8s/ai.yaml`에서 모델 `gpt-5.6-sol`, Chat Completions reasoning `none`(`AI_REASONING_EFFORT`), 조회 스키마 `report`를 명시한다. `k8s/goal-agent.yaml`은 같은 모델과 Responses reasoning `low`(`OPENAI_REASONING_EFFORT`)를 사용한다. 공용 AI 모델은 헬퍼·보고서·인사이트에 함께 적용된다. 사용자 요청으로 해제한 일일 호출 제한은 현재 구현의 정수 한도 `2147483647`로 반영한다. 실행 한 건의 도구·모델 호출 및 시간 제한은 별도로 유지한다.
- 2026-12-07에는 사용자가 명시적으로 승인한 모델 변경만 공용 `ai`·`goal-agent` Deployment의 환경변수에 적용했다. 모델 전환 때 이미지·업무 데이터는 변경하지 않았다. 이후 배포 전에 같은 매니페스트 변경을 배포 브랜치에 포함해야 이전 모델로 되돌아가지 않는다.
- Agent 기본 실행 제한은 180초, backend의 AI 응답 대기는 240초다. 공용 Ingress와 frontend nginx의 응답 대기는 모두 300초로 두어 프록시가 먼저 504를 반환하지 않게 한다.
- Secret을 갱신해도 기존 Pod 환경은 자동 갱신되지 않는다. 새 이미지 rollout 후 키 존재·선택 모델·내부 인증·실제 응답을 다시 확인한다.

## DB 사전 확인

2026-11-30 배포 준비에서 PR #143의 migration 21개와 RDS의 성공 이력 21개를 읽기 전용으로 대조했다. 버전·script·description·Flyway CRC32 불일치와 미적용 migration은 없었고 신규 테이블과 주요 열·뷰도 존재했다. 자세한 번호 정정 근거는 [migration 이력 정합](migration-version-reconciliation.md)을 따른다. 이 대조는 새 운영 프로세스의 실제 Flyway validation 성공 확인을 대신하지 않는다.

배포 후 코드 롤백을 검토할 때도 현재 RDS 스키마와 구버전의 호환성을 먼저 확인한다. 데이터나 migration 이력을 임의로 되돌리지 않는다.
