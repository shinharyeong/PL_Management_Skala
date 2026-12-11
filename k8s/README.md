# k8s

SKALA EKS 공유 클러스터(네임스페이스 `p1-2`)에 올리는 매니페스트입니다. 평소 배포는 `main` push 때 GitHub Actions(`.github/workflows/deploy.yml`)가 `kustomization.yaml` 기준으로 적용합니다. 직접 적용·되돌리기는 [`scripts/tools/deploy.sh`](../scripts/tools/deploy.sh)를 씁니다.

| 파일·폴더 | 내용 |
| --- | --- |
| `kustomization.yaml` | 배포 묶음과 이미지 태그 |
| `frontend.yaml` · `backend.yaml` · `ai.yaml` · `goal-agent.yaml` | 각 서비스 Deployment·Service·설정 |
| `ingress.yaml` | NGINX Ingress 경로 |
| `monitoring/` | Prometheus·Grafana와 대시보드 |
| `jobs/` | 필요할 때 한 번 돌리는 Job: 체험 계정 시드(`seed-demo.yaml`), 파일 저장소 S3 이전(`storage-to-s3.yaml`) |
| `once/` | 처음 한 번만 만드는 리소스(PVC, NetworkPolicy) |
| `dev/` | 개발용 RDS 터널 |

Secret 값(DB·API 키·초기 비밀번호)은 저장소에 두지 않고 클러스터에서 직접 만듭니다. 처음 한 번 만드는 리소스와 배포 절차는 [인프라 구성](../docs/infrastructure.md)을 따릅니다.
