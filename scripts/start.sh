#!/usr/bin/env bash
# 목적: 저장소를 받은 직후 한 번에 로컬 셀장고를 띄운다.
#   1) 계정·비밀번호를 물어 .env를 만든다(엔터는 기본값)  2) Docker로 전체 서비스를 빌드·실행한다
#   3) DB가 비어 있으면 시연 데이터를 넣는다(이미 있으면 유지/다시 적재를 묻는다)  4) 접속 주소와 계정을 알려 준다
#   /dev 계정 선택 화면의 운영자 아이디·비밀번호는 admin / admin(.env의 DEV_OPERATOR_ID·DEV_OPERATOR_PASSWORD)
# 사용: bash scripts/start.sh        시작(처음이면 설정·적재까지)
#       bash scripts/start.sh stop   종료(컨테이너만 내리고 DB 볼륨·.env는 남긴다)
# 필요: Docker Desktop(Compose v2), python3. 비밀번호는 화면에 다시 출력하지 않는다.
# 나머지 도구(배포·데이터 스크립트)는 scripts/tools/에 있다.
set -euo pipefail

ROOT="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TOOLS="$ROOT/scripts/tools"
cd "$ROOT"

say() { printf '\n▶ %s\n' "$*"; }
fail() { printf '\n✖ %s\n' "$*" >&2; exit 1; }

# 0. 필요한 프로그램
command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 || fail "Docker Desktop(Compose v2)이 필요합니다."
docker info >/dev/null 2>&1 || fail "Docker가 실행 중이 아닙니다. Docker Desktop을 켠 뒤 다시 실행하세요."

case "${1:-}" in
    "") ;;
    stop)
        [[ -f .env ]] || fail ".env가 없어 Compose 구성을 읽을 수 없습니다."
        docker compose down
        say "종료했습니다. DB는 남아 있으니 다시 시작하면 그대로 이어집니다."
        exit 0 ;;
    *) fail "사용법: bash scripts/start.sh [stop]" ;;
esac
command -v python3 >/dev/null 2>&1 || fail "python3가 필요합니다(시연 데이터 적재에 씁니다)."

# 입력 도우미: 질문, 기본값, 숨김 여부, 허용 패턴, 패턴 설명
ask() {
    local prompt="$1" default="$2" secret="$3" pattern="$4" hint="$5" value
    while true; do
        if [[ "$secret" == "secret" ]]; then
            read -r -s -p "  $prompt [엔터: 기본값]: " value || value=""; printf '\n'
        else
            read -r -p "  $prompt [${default:-없음}]: " value || value=""
        fi
        value="${value:-$default}"
        if [[ -z "$pattern" || "$value" =~ $pattern ]]; then REPLY="$value"; return; fi
        printf '    %s\n' "$hint"
    done
}

volume_name="skala-local_postgres18_data"
new_env=false

# 1. 계정·비밀번호(.env)
if [[ -f .env ]]; then
    say "기존 .env를 사용합니다. 값을 바꾸려면 .env를 지우고 다시 실행하세요."
else
    say "로컬 계정·비밀번호를 정합니다. 엔터만 누르면 기본값을 씁니다."
    ask "DB 사용자 이름" "skala" "" '^[a-z][a-z0-9_]{2,30}$' "영문 소문자로 시작하는 3~31자(소문자·숫자·_)로 입력하세요."
    db_user="$REPLY"
    ask "DB 비밀번호(기본 skala-local-pass)" "skala-local-pass" secret '^[A-Za-z0-9._-]{8,64}$' "8~64자, 영문·숫자·. _ - 만 쓸 수 있습니다."
    db_password="$REPLY"
    ask "로그인 공통 초기 비밀번호(기본 local-pass-1234)" "local-pass-1234" secret '^[^[:space:]\"'"'"'#]{8,64}$' "8~64자, 공백·따옴표·#은 쓸 수 없습니다."
    login_password="$REPLY"
    ask "OpenAI API 키(선택. 없으면 엔터, AI 기능만 꺼집니다)" "" secret '^[^[:space:]\"'"'"']*$' "공백·따옴표는 쓸 수 없습니다."
    openai_key="$REPLY"
    umask 077
    {
        printf '# scripts/start.sh가 만든 로컬 설정. 저장소에 커밋하지 않는다.\n'
        printf 'POSTGRES_DB=skala\nPOSTGRES_USER=%s\nPOSTGRES_PASSWORD=%s\n' "$db_user" "$db_password"
        # Compose의 작은따옴표 값은 $ 등을 보간하지 않는다(입력에서 따옴표는 거부).
        printf "APP_AUTH_INITIAL_PASSWORD='%s'\n" "$login_password"
        printf "OPENAI_API_KEY='%s'\nOPENAI_MODEL=gpt-6.2-sol\nAI_VLM_MODEL=\n" "$openai_key"
        # /dev 계정 선택 화면의 운영자 아이디·비밀번호
        printf 'DEV_OPERATOR_ID=admin\nDEV_OPERATOR_PASSWORD=admin\n'
    } > .env
    new_env=true
    printf '  .env를 만들었습니다(본인만 읽기 가능).\n'
fi

# 새 계정으로 바꿨는데 예전 DB가 남아 있으면 비밀번호가 맞지 않아 서버가 뜨지 않는다.
if $new_env && docker volume inspect "$volume_name" >/dev/null 2>&1; then
    say "이전에 쓰던 로컬 DB가 있습니다. 새 계정으로 쓰려면 DB를 지우고 다시 만들어야 합니다."
    read -r -p "  로컬 DB를 지우고 계속할까요? [y/N]: " answer || answer=""
    [[ "$answer" == "y" || "$answer" == "Y" ]] || { rm -f .env; fail "취소했습니다. 만든 .env는 지웠습니다."; }
    docker compose down >/dev/null 2>&1 || true
    docker volume rm "$volume_name" >/dev/null
fi

# 2. 서비스 빌드·실행
say "Docker로 서비스를 빌드하고 실행합니다(처음에는 몇 분 걸립니다)."
docker compose config --quiet </dev/null
docker compose up --build --detach --wait --wait-timeout 240 </dev/null
docker compose ps </dev/null

# 3. DB 적재
# .env는 셸 코드가 아니다. 실제 컨테이너 환경을 사용해 기존 설정도 안전하게 읽는다.
count="$(docker compose exec -T postgres sh -c 'exec psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -tAc "SELECT count(*) FROM submission"' </dev/null)"
load=false
if [[ "${count:-0}" == "0" ]]; then
    say "DB가 비어 있어 시연 데이터를 넣습니다(약 2분)."
    load=true
else
    say "DB에 이미 데이터가 있습니다(제출본 ${count}개)."
    printf '  1) 그대로 두고 바로 보기\n  2) 지우고 시연 데이터를 다시 넣기\n'
    read -r -p "  선택 [1]: " choice || choice=""
    [[ "${choice:-1}" == "2" ]] && load=true
fi
if $load; then
    bash "$TOOLS/demo-data/run.sh" --yes
    # 시연 조직 계정은 서버가 뜬 뒤에 들어가므로, 다시 시작해 초기 비밀번호를 채운다.
    docker compose restart backend >/dev/null </dev/null
    docker compose up --detach --wait --wait-timeout 240 backend >/dev/null </dev/null
fi

# 4. 안내
address="$(docker compose port frontend 8080 2>/dev/null || echo '127.0.0.1:5173')"
say "준비됐습니다."
cat <<EOF
  주소        http://${address}
  계정 고르기  http://${address}/dev   (운영자 아이디 admin / 비밀번호 admin 입력 후 계정 선택)
  P&L Agent   http://${address}/pl-agent/
  일반 로그인  아래 이메일 + 처음에 정한 로그인 초기 비밀번호
    경영기획팀  kim.plan@sk.com
    조직 담당자 park.media@sk.com (미디어사업부) 등
    경영진      ceo@sk.com
  종료: bash scripts/start.sh stop   (DB는 남습니다)
EOF
