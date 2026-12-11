#!/usr/bin/env bash
# 목적: 로컬 Docker(compose) DB를 비우고 실데이터형 시연 데이터(조직 10개·2024~2027)를 처음부터 넣는다.
# 주의: 로컬 DB와 업로드 파일(/data/storage)을 지운다. 제출 양식(/data/templates)은 남긴다. 운영 DB에는 쓰지 않는다.
# 사용: bash scripts/tools/demo-data/run.sh   (저장소 루트의 .env, 실행 중인 로컬 compose 필요. 약 2분)
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
cd "$ROOT"
[[ -f .env ]] || { echo ".env가 없습니다. bash scripts/start.sh로 먼저 설정하세요." >&2; exit 1; }

# --yes: 확인 없이 진행(scripts/start.sh가 이미 물어봤을 때)
if [[ "${1:-}" != "--yes" ]]; then
  read -r -p "로컬 DB와 업로드 파일을 모두 지우고 다시 넣습니다. 계속할까요? [y/N] " answer
  [[ "$answer" == "y" || "$answer" == "Y" ]] || { echo "취소했습니다."; exit 1; }
fi

backend="$(docker compose ps -q backend)"
[[ -n "$backend" ]] || { echo "로컬 compose가 실행 중이 아닙니다. bash scripts/start.sh 먼저 실행하세요." >&2; exit 1; }
docker exec "$backend" sh -c 'rm -rf /data/storage/*'
# 볼륨 이름은 compose 설정에 따라 바뀌므로(예: postgres18_data) 실행 중인 postgres가 쓰는 볼륨을 직접 찾는다.
pg_volume="$(docker inspect "$(docker compose ps -q postgres)" --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}')"
[[ -n "$pg_volume" ]] || { echo "postgres 데이터 볼륨을 찾지 못했습니다." >&2; exit 1; }
docker compose stop backend postgres >/dev/null
docker compose rm -f postgres >/dev/null
docker volume rm "$pg_volume" >/dev/null
docker compose up -d --wait --wait-timeout 300 >/dev/null
# /dev 로그인에 쓰는 운영자 아이디·비밀번호는 실행 중인 backend 설정을 그대로 쓴다.
export DEV_OPERATOR_ID="$(docker compose exec -T backend printenv APP_DEV_TOOLS_OPERATOR_ID)"
export DEV_OPERATOR_PASSWORD="$(docker compose exec -T backend printenv APP_DEV_TOOLS_OPERATOR_PASSWORD)"
# 업무 API와 화면 주소는 compose가 실제로 연 포트에서 읽는다.
export DEMO_API_BASE="http://$(docker compose port backend 8080)/api/v1"
web="$(docker compose port frontend 8080)"
python3 -B "$HERE/model.py" | docker compose exec -T postgres sh -c 'exec psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'

cd "$HERE"
# 빈 DB에 여러 조직 파일을 동시에 처음 올리면 답안지 항목 생성이 충돌할 수 있어 한 번 더 시도한다.
python3 -B seed.py setup y2024 || python3 -B seed.py y2024
python3 -B seed.py y2025 y2026 nov y2027
python3 -B extra.py
echo "완료: http://${web}/dev 에서 운영자 아이디·비밀번호(기본 admin / admin)를 넣고 계정을 골라 들어가세요. 2027 연간 기한 경과 알림은 약 5분 안에 생깁니다."
