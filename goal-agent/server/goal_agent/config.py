"""파일 생성 없이 독립 서버의 설정을 읽는다."""
from dataclasses import dataclass, field
from pathlib import Path
import os
from urllib.parse import urlsplit
from dotenv import dotenv_values


@dataclass(frozen=True)
class Config:
    """외부 업무 API와 모델 설정. 비밀은 repr에서 제외한다."""
    business_url: str = "https://p1-2.skala-ai.com"
    model: str = "gpt-6.2-sol"
    api_key: str = field(default="", repr=False)
    reasoning: str = "low"
    origin: str = "http://127.0.0.1:18700"
    cookie_path: str = "/"
    dev_login: bool = True
    dev_operator: tuple[str, str] | None = field(default=None, repr=False)
    max_model_calls: int = 12
    max_seconds: float = 210
    model_timeout_seconds: float = 65
    daily_call_limit: int = 30
    session_seconds: int = 7200


def load_config() -> Config:
    """명시한 설정 파일과 환경에서 실행 설정을 읽는다.

    Args: 없음. GOAL_ENV_FILE은 선택한 로컬 설정 경로다.
    Returns: 비밀 표시를 막은 Config.
    Raises: ValueError: 잘못된 업무 주소·origin.
    Side Effects: 설정 파일 읽기만 수행한다.
    """
    path = Path(os.environ.get("GOAL_ENV_FILE", Path(__file__).resolve().parents[2] / ".env"))
    values = {**(dotenv_values(path) if path.is_file() else {}), **os.environ}
    base = values.get("GOAL_BUSINESS_URL", Config.business_url).rstrip("/")
    origin = values.get("GOAL_ORIGIN", Config.origin).rstrip("/")
    for address in (base, origin):
        parsed = urlsplit(address)
        if parsed.scheme not in {"http", "https"} or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in {"", "/"}:
            raise ValueError("업무 주소와 origin은 인증값·경로 없는 HTTP(S) origin이어야 합니다.")
        # 점 없는 호스트(쿠버네티스 Service 이름, 예: http://backend:8080)는 클러스터 내부 연결이라 HTTP를 허용한다.
        internal = parsed.hostname in {"localhost", "127.0.0.1", "::1"} or "." not in parsed.hostname
        if parsed.scheme != "https" and not internal:
            raise ValueError("외부 연결에는 HTTPS가 필요합니다.")
    cookie_path = values.get("GOAL_COOKIE_PATH", Config.cookie_path)
    if not cookie_path.startswith("/") or any(ch in cookie_path for ch in ";, \t\r\n"):
        raise ValueError("GOAL_COOKIE_PATH는 /로 시작하는 경로여야 합니다.")
    model = (values.get("OPENAI_MODEL") or "").strip() or Config.model
    operator_id, operator_password = values.get("GOAL_DEV_OPERATOR_ID", "").strip(), values.get("GOAL_DEV_OPERATOR_PASSWORD", "")
    operator = (operator_id, operator_password) if operator_id and operator_password else None
    return Config(business_url=base, origin=origin, cookie_path=cookie_path, model=model,
                  api_key=values.get("OPENAI_API_KEY", ""), reasoning=values.get("OPENAI_REASONING_EFFORT", "low"),
                  dev_login=values.get("GOAL_DEV_LOGIN", "true").lower() == "true",
                  dev_operator=operator,
                  model_timeout_seconds=float(values.get("GOAL_MODEL_TIMEOUT_SECONDS", "65")),
                  daily_call_limit=int(values.get("GOAL_DAILY_CALL_LIMIT", "30")))
