# scripts

로컬 실행·시연 데이터·배포에 쓰는 스크립트입니다. 저장소 루트에서 실행합니다.

## 로컬 실행

```bash
bash scripts/start.sh        # 시작. 처음이면 계정·비밀번호 설정(.env) → 빌드·실행 → 시연 데이터 적재
bash scripts/start.sh stop   # 종료. DB 볼륨과 .env는 남김
```

Docker Desktop(Compose v2)과 python3가 필요합니다. DB가 이미 있으면 그대로 쓸지, 지우고 다시 넣을지 묻습니다. 끝나면 접속 주소(기본 <http://127.0.0.1:5173>)와 시연 계정을 알려 줍니다.

## 도구 (`tools/`)

| 위치 | 용도 | 실행 |
| --- | --- | --- |
| [`demo-data/`](tools/demo-data/README.md) | 로컬 DB를 비우고 합성 시연 데이터(10개 조직, 2024~2027)를 실제 업무 API 흐름으로 적재. `start.sh`가 처음 실행 때 호출 | `bash scripts/tools/demo-data/run.sh` |
| `deploy.sh` | 개인 kubectl로 `k8s/` 적용. runner가 없을 때, 매니페스트만 바꿨을 때, 이전 커밋 이미지로 되돌릴 때 사용. `seed-demo`로 빈 운영 DB에 체험 계정 시드 | `bash scripts/tools/deploy.sh [커밋 해시 \| seed-demo]` |
| `scenario-data/` | 2024~2026 합성 시나리오·보고서 틀을 업무 API로 추가하고 출처·합계를 검증. `--apply`를 줄 때만 쓰기 | `python3 scripts/tools/scenario-data/<스크립트>.py [--apply]` |
| `sync-rds-local.py` | 운영 RDS 스냅샷을 빈 로컬 PostgreSQL에 복원하고 전수 대사. 기본은 읽기 점검, `--apply`에서만 복원 | `python3 scripts/tools/sync-rds-local.py [--apply]` |

`deploy.sh`는 캠퍼스 네트워크와 `~/.kube/p1-2.yaml` 접속 설정이 필요합니다. 평소 배포는 `main` 병합 시 GitHub Actions가 합니다([인프라 구성](../docs/infrastructure.md)).

## 테스트

```bash
python3 -B -m unittest discover -s scripts/tests -q
```
