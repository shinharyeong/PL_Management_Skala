"""기존 공용 업무 API를 인증 사용자와 고정 기준으로만 읽는 HTTP 어댑터."""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation, localcontext
import json
import re
from typing import Any
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

import httpx


MAX_RESPONSE_BYTES = 1024 * 1024
MAX_REQUEST_BYTES = 16 * 1024
COMPARISONS = frozenset({"ACTUAL_VS_PLAN", "ESTIMATE_VS_PREVIOUS", "ESTIMATE_VS_PLAN"})
COMPARISON_NOTE = (
    "연간 전망은 기준 월까지의 누적 실적과 잔여 월 추정의 합계입니다. "
    "계획 비교와 소명은 공용 업무 API의 조회 시점 기준이며, 과거 발행 당시의 상태까지 고정되었다고 보장하지 않습니다."
)


class BusinessError(Exception):
    """업무 응답 본문·인증값을 포함하지 않는 공개 오류."""

    def __init__(self, code: str, message: str, status: int = 502) -> None:
        """안전한 오류 코드와 문장을 보관한다.

        Args: code 오류 식별자, message 공개 문장, status HTTP 상태.
        Returns: 없음.
        Raises: 없음.
        Side Effects: 없음.
        """
        super().__init__(message)
        self.code = code
        self.message = message
        self.status = status


def _identifier(value: Any) -> str:
    """정규 양수 long 문자열만 식별자로 받는다.

    Args: value 검증할 식별자.
    Returns: 검증된 문자열.
    Raises: BusinessError 잘못된 형식·범위.
    Side Effects: 없음.
    """
    if not isinstance(value, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", value) or int(value) > 9223372036854775807:
        raise BusinessError("INVALID_ARGUMENT", "식별자는 양수 숫자 문자열이어야 합니다.", 400)
    return value


def _integer(value: Any, minimum: int, maximum: int) -> int:
    """불리언과 실수를 제외하고 제한 범위 정수를 검사한다.

    Args: value 입력, minimum 하한, maximum 상한.
    Returns: 검증한 정수.
    Raises: BusinessError 형식·범위 오류.
    Side Effects: 없음.
    """
    if type(value) is not int or not minimum <= value <= maximum:
        raise BusinessError("INVALID_ARGUMENT", "조회 조건의 숫자 범위를 확인해 주세요.", 400)
    return value


def _object(value: Any) -> dict[str, Any]:
    """업무 API의 객체 응답 계약을 검사한다.

    Args: value 응답 값.
    Returns: 원본 객체.
    Raises: BusinessError 계약 불일치.
    Side Effects: 없음.
    """
    if not isinstance(value, dict):
        raise BusinessError("UPSTREAM_CONTRACT", "업무 서버의 응답 형식을 확인하지 못했습니다.")
    return value


def _objects(value: Any) -> list[dict[str, Any]]:
    """공개 조회의 객체 배열 계약을 확인한다.

    Args: value 업무 API 응답.
    Returns: 검증된 객체 배열.
    Raises: BusinessError 배열 또는 행 형식 오류.
    Side Effects: 없음.
    """
    if not isinstance(value, list) or any(not isinstance(row, dict) for row in value):
        raise BusinessError("UPSTREAM_CONTRACT", "업무 서버의 목록 응답을 확인하지 못했습니다.")
    return value


def _money(value: Any) -> Decimal | None:
    """공용 손익의 정확한 원 금액을 검증하며 결측을 유지한다.

    Args: value 원 단위 십진 문자열 또는 None.
    Returns: 정확한 Decimal 또는 결측 None.
    Raises: BusinessError 금액 유형·형식·길이 오류.
    Side Effects: 없음. 실수 변환·반올림·결측 영 대체를 하지 않는다.
    """
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 100 or not re.fullmatch(r"-?\d+(?:\.\d+)?", value):
        raise BusinessError("UPSTREAM_CONTRACT", "조직 손익의 원 단위 금액 형식을 확인하지 못했습니다.")
    return Decimal(value)


def _monthly_comparisons(columns: list[dict[str, Any]], basis: dict[str, Any]) -> list[dict[str, Any]]:
    """공용 조직 집계의 차이를 보존하여 미달 순서와 비교 식별자를 구성한다.

    Args: columns HOME 조직 집계, basis 선택한 확정 마스터·연월.
    Returns: 차이 오름차순의 조직별 계획·실적·차이와 서버 순위. 비교 결측은 마지막이며 순위는 None.
    Raises: BusinessError 중복 조직·잘못된 금액·조직 응답.
    Side Effects: 없음. API 집계 차이는 재계산하지 않고 계획만 실적-차이로 정확하게 복원한다.
    """
    rows, identifiers = [], set()
    for column in columns:
        organization = _object(column.get("organization"))
        identifier = _identifier(organization.get("id"))
        if identifier in identifiers or not isinstance(organization.get("name"), str) or not organization["name"].strip():
            raise BusinessError("UPSTREAM_CONTRACT", "조직 손익의 조직 식별 정보를 확인하지 못했습니다.")
        identifiers.add(identifier)
        actual, gap = _money(column.get("op")), _money(column.get("vsPlanAmount"))
        with localcontext() as context:
            context.prec = 220
            plan = format(actual - gap, "f") if actual is not None and gap is not None else None
        rows.append({"organization": dict(organization), "actualWon": column.get("op"), "planWon": plan,
                     "gapWon": column.get("vsPlanAmount"), "rank": None,
                     "comparisonKey": f"{basis['id']}:{basis['year']}:{basis['month']:02d}:ACTUAL_VS_PLAN:{identifier}"})
    rows.sort(key=lambda row: (row["actualWon"] is None or row["gapWon"] is None,
                              _money(row["gapWon"]) if row["gapWon"] is not None else Decimal(0),
                              row["organization"].get("code") or "", int(row["organization"]["id"])))
    for index, row in enumerate(rows, 1):
        if row["actualWon"] is not None and row["gapWon"] is not None:
            row["rank"] = index
    return rows


def review_evidence_row(source: dict, review_item_id: str, explanation_id: str, basis: dict) -> dict:
    """같은 인사이트 원문 행의 검토 항목·소명 ID와 기준을 대조한다.

    Args: source 이미 조회한 인사이트 상세 관찰, review_item_id 검토 항목, explanation_id 소명, basis 현재 고정 기준.
    Returns: 조직·월·원문이 확인된 원천 행.
    Raises: BusinessError 다른 관찰·기준·실행 또는 존재하지 않는 ID 조합.
    Side Effects: 없음. 이름이나 원문 유사도로 다른 소명을 연결하지 않는다.
    """
    review_item_id, explanation_id = _identifier(review_item_id), _identifier(explanation_id)
    source, basis = _object(source), _object(basis)
    if source.get("tool") != "insight_signal" or not isinstance(source.get("id"), str):
        raise BusinessError("UNOBSERVED_EXPLANATION", "먼저 조회한 소명 추적 상세의 실제 원문 행을 선택해 주세요.", 400)
    data = _object(source.get("data"))
    source_basis, run = _object(data.get("basis")), _object(data.get("run"))
    if any(str(source_basis.get(key)) != str(basis.get(key)) for key in ("id", "year", "month")) \
            or str(run.get("masterId")) != str(basis.get("id")) or run.get("status") != "DONE" \
            or str(run.get("id")) != str(data.get("runId")):
        raise BusinessError("BASIS_MISMATCH", "선택 원문과 현재 분석의 기준·완료 실행이 일치하지 않습니다.", 409)
    matches = [row for row in _objects(data.get("evidenceRows"))
               if str(row.get("reviewItemId")) == review_item_id and str(row.get("explanationId")) == explanation_id]
    if len(matches) != 1:
        raise BusinessError("UNOBSERVED_EXPLANATION", "같은 원문 행에서 확인한 검토 항목 ID와 소명 ID를 선택해 주세요.", 400)
    row = matches[0]
    org = _object(row.get("organization"))
    _identifier(str(org.get("id")))
    month, answer = row.get("month"), row.get("answer")
    if not isinstance(org.get("name"), str) or not org["name"].strip() or not isinstance(answer, str) or not answer.strip() \
            or not isinstance(month, str) or not re.fullmatch(r"\d{4}-(?:0[1-9]|1[0-2])", month) \
            or month > f"{_integer(basis.get('year'), 2000, 9999):04d}-{_integer(basis.get('month'), 1, 12):02d}":
        raise BusinessError("UPSTREAM_CONTRACT", "선택 원문의 조직·기간·내용을 확인하지 못했습니다.")
    return row


def _accepted_explanation_case(data: dict[str, Any], organization_id: str, explanation_id: str) -> dict[str, Any]:
    """보고서에 수락된 카드 중 선택한 조직과 소명 식별자가 일치하는 한 건을 고른다.

    Args: data 고정 기준의 월간 소명 보고서, organization_id 선택 조직, explanation_id 선택 소명.
    Returns: 소명 ID, 조직 표시 정보, 항목, 항목 차이, 실제 회신 원문만 담은 카드.
    Raises: BusinessError 소명·조직 불일치, 중복 카드 또는 응답 계약 오류.
    Side Effects: 없음. 전사 합계나 다른 소명은 포함하지 않는다.
    """
    matches = [item for item in _objects(data.get("items")) if item.get("explanationId") == explanation_id]
    if len(matches) > 1:
        raise BusinessError("UPSTREAM_CONTRACT", "같은 소명 식별자의 수락 카드가 여러 건 반환됐습니다.")
    if not matches:
        raise BusinessError("EXPLANATION_NOT_FOUND", "선택 기준의 해당 조직에서 수락 소명을 확인하지 못했습니다.", 404)
    card = matches[0]
    organization = _object(card.get("organization"))
    if organization.get("id") != organization_id:
        raise BusinessError("EXPLANATION_NOT_FOUND", "선택 기준의 해당 조직에서 수락 소명을 확인하지 못했습니다.", 404)
    if any(not isinstance(value, str) or not value.strip() for value in (organization.get("name"), card.get("item"), card.get("answer"))):
        raise BusinessError("UPSTREAM_CONTRACT", "수락 소명의 조직·항목·원문을 확인하지 못했습니다.")
    _money(card.get("gapAmount"))
    return {"explanationId": explanation_id, "organization": {key: organization.get(key) for key in ("id", "name", "code")},
            "item": card["item"], "gapAmount": card.get("gapAmount"), "answer": card["answer"]}


def _insight_period(value: Any) -> str:
    """저장 인사이트를 읽을 공개 API 기간 형식을 검사한다.

    Args: value 기간 입력.
    Returns: 2m~12m 또는 year.
    Raises: BusinessError 미지원 기간.
    Side Effects: 없음.
    """
    if not isinstance(value, str) or not re.fullmatch(r"(?:[2-9]|1[0-2])m|year", value):
        raise BusinessError("INVALID_ARGUMENT", "인사이트 기간은 2m~12m 또는 year입니다.", 400)
    return value


def _check_template_tree(value: Any) -> None:
    """저장 틀 안의 SQL·지표 SQL·임의 질의와 다른 기간 실행을 거부한다.

    Args: value 저장 틀 블록 또는 하위 값.
    Returns: 없음.
    Raises: BusinessError 지원하지 않는 질의·기간 설정.
    Side Effects: 없음. 입력을 수정하거나 SQL을 실행하지 않는다.
    """
    if isinstance(value, list):
        for item in value:
            _check_template_tree(item)
    elif isinstance(value, dict):
        for key, item in value.items():
            if key.casefold() in {"sql", "sqltext", "sql_text", "metricid", "qspec", "query"} and item is not None:
                raise BusinessError("UNSUPPORTED_TEMPLATE_QUERY", "SQL·지표 SQL·임의 질의를 가진 자료 틀은 독립 Agent에서 실행하지 않습니다.", 422)
            if key == "period" and item is not None:
                if not isinstance(item, dict) or item.get("rule", "base") != "base" or any(item.get(k) not in (None, 0) for k in ("offset", "year", "month", "n")):
                    raise BusinessError("UNSUPPORTED_TEMPLATE_PERIOD", "별도 월이나 기간을 지정한 자료 틀은 현재 기준본에 함께 채울 수 없습니다.", 422)
            _check_template_tree(item)


def _now() -> datetime:
    """기준 자동 선택에 사용할 한국 현재 시각을 반환한다.

    Args: 없음.
    Returns: 서울 시간대 현재 시각.
    Raises: 없음.
    Side Effects: 시스템 시각 읽기만.
    """
    return datetime.now(ZoneInfo("Asia/Seoul"))


class BusinessClient:
    """업무 상태 변경 기능 없이 공개 조회와 기존 로그인을 연결한다."""

    def __init__(self, base_url: str, token: str | None = None,
                 access_key: str | None = None, transport: httpx.AsyncBaseTransport | None = None) -> None:
        """운영 접속 주소와 요청별 인증을 고정한다.

        Args: base_url 업무 서버 출처, token 기존 사용자 토큰, access_key 개발 접근 키, transport 검증 대역.
        Returns: 없음.
        Raises: BusinessError 자격증명·경로가 포함된 주소 또는 잘못된 형식.
        Side Effects: 없음; 네트워크·DB·파일에 접근하지 않는다.
        """
        parsed = urlsplit(base_url)
        if parsed.scheme not in {"https", "http"} or not parsed.hostname or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in {"", "/"}:
            raise BusinessError("INVALID_UPSTREAM", "업무 서버는 경로와 인증값 없는 HTTP 출처로 설정해 주세요.", 500)
        try:
            parsed.port
        except ValueError:
            raise BusinessError("INVALID_UPSTREAM", "업무 서버 포트 설정을 확인해 주세요.", 500) from None
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.access_key = access_key
        self.transport = transport

    async def _request(self, method: str, path: str, *, params: dict[str, Any] | None = None,
                       body: dict[str, Any] | None = None, access_key: str | None = None,
                       binary: bool = False) -> Any:
        """허용한 업무 경로만 크기·시간 제한 안에서 호출한다.

        Args: method 허용 메서드, path 고정 경로, params 검증된 조건, body 로그인·검증된 보고서 본문, access_key 개발 키, binary XLSX 바이트 여부.
        Returns: 해석한 JSON, XLSX 바이트 또는 빈 응답의 None.
        Raises: BusinessError 경로·통신·크기·HTTP·JSON 오류; 응답 원문은 포함하지 않는다.
        Side Effects: 공개 업무 조회·메모리 보고서 생성. 로그인·로그아웃 외 업무 저장은 없다.
        """
        allowed = {"/dev/accounts", "/me", "/masters", "/home/status", "/home/pnl", "/home/divisions", "/home/division-pnl",
                   "/home/op-drivers", "/home/waterfall", "/organizations", "/report/explanations",
                   "/report/templates", "/report/periods", "/insight/summary", "/insight/signals", "/insight/runs"}
        readable = path in allowed or re.fullmatch(r"/(?:report/templates|insight/signals|insight/runs|review-items)/[1-9][0-9]{0,18}", path)
        if not ((method == "GET" and readable) or (method == "POST" and path in {"/dev/sessions", "/report/data", "/report/export"}) or (method == "DELETE" and path == "/auth/session")) or (binary and (method, path) != ("POST", "/report/export")):
            raise BusinessError("UNSUPPORTED_OPERATION", "허용된 업무 조회 경로가 아닙니다.", 400)
        encoded = json.dumps(body, ensure_ascii=False, allow_nan=False).encode() if body is not None else None
        if encoded and len(encoded) > MAX_REQUEST_BYTES:
            raise BusinessError("REQUEST_TOO_LARGE", "요청 내용이 허용 크기를 넘었습니다.", 400)
        headers = {"Accept": "application/json"}
        if self.token:
            headers["Authorization"] = "Bearer " + self.token
        if access_key:
            headers["X-Dev-Access-Key"] = access_key
        if encoded:
            headers["Content-Type"] = "application/json"
        try:
            async with httpx.AsyncClient(base_url=self.base_url, transport=self.transport, timeout=20.0,
                                         follow_redirects=False, trust_env=False) as client:
                async with client.stream(method, "/api/v1" + path, params=params, content=encoded, headers=headers) as response:
                    if not 200 <= response.status_code < 300:
                        errors = {
                            401: ("AUTH_REQUIRED", "업무 서버에 다시 로그인해 주세요."),
                            403: ("FORBIDDEN", "이 계정으로 해당 자료를 조회할 수 없습니다."),
                            404: ("UPSTREAM_NOT_FOUND", "업무 서버에서 요청한 자료나 API를 찾지 못했습니다."),
                            429: ("UPSTREAM_RATE_LIMIT", "업무 서버의 조회 한도에 도달했습니다."),
                        }
                        code, message = errors.get(response.status_code, ("UPSTREAM_ERROR", "업무 서버가 요청을 처리하지 못했습니다."))
                        raise BusinessError(code, message, response.status_code if response.status_code >= 400 else 502)
                    raw = bytearray()
                    async for chunk in response.aiter_bytes():
                        if len(raw) + len(chunk) > MAX_RESPONSE_BYTES:
                            raise BusinessError("RESPONSE_TOO_LARGE", "자료가 응답 상한을 넘어 전체를 읽지 못했습니다. 조회 범위를 줄여 주세요.")
                        raw.extend(chunk)
                    if response.status_code == 204:
                        return None
                    if binary:
                        if response.headers.get("content-type", "").split(";")[0] != "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" or not raw.startswith(b"PK\x03\x04"):
                            raise BusinessError("UPSTREAM_CONTRACT", "업무 서버의 XLSX 응답을 확인하지 못했습니다.")
                        return bytes(raw)
                    return json.loads(raw)
        except BusinessError:
            raise
        except httpx.TimeoutException:
            raise BusinessError("UPSTREAM_TIMEOUT", "업무 서버 응답 시간이 초과됐습니다.", 504) from None
        except httpx.HTTPError:
            raise BusinessError("UPSTREAM_UNAVAILABLE", "업무 서버에 연결하지 못했습니다.", 502) from None
        except (ValueError, UnicodeError):
            raise BusinessError("UPSTREAM_CONTRACT", "업무 서버의 JSON 응답을 확인하지 못했습니다.") from None

    async def accounts(self) -> list[dict[str, Any]]:
        """기존 개발 로그인 계정 선택지를 읽는다.

        Args: 없음.
        Returns: email·name·hint 계정 목록.
        Raises: BusinessError 접근 거부·응답 오류.
        Side Effects: 기존 개발 계정 GET만 수행.
        """
        result = await self._request("GET", "/dev/accounts", access_key=self.access_key)
        if not isinstance(result, list) or any(not isinstance(item, dict) for item in result):
            raise BusinessError("UPSTREAM_CONTRACT", "개발 계정 목록을 확인하지 못했습니다.")
        return result

    async def login(self, email: str, access_key: str | None = None) -> dict[str, Any]:
        """선택한 기존 계정으로 업무 서버의 세션을 발급받는다.

        Args: email 선택 계정 이메일, access_key 선택 개발 접근 키.
        Returns: token·expiresAt·me 원본 로그인 응답.
        Raises: BusinessError 이메일 형식·인증·응답 오류.
        Side Effects: 기존 서버 메모리 로그인 세션 생성; 메일 발송과 업무 저장 없음.
        """
        if not isinstance(email, str) or len(email) > 254 or not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", email):
            raise BusinessError("INVALID_ARGUMENT", "계정 이메일을 확인해 주세요.", 400)
        result = _object(await self._request("POST", "/dev/sessions", body={"email": email},
                                             access_key=self.access_key if access_key is None else access_key))
        if not isinstance(result.get("token"), str) or not result["token"] or not isinstance(result.get("me"), dict):
            raise BusinessError("UPSTREAM_CONTRACT", "업무 서버의 로그인 응답을 확인하지 못했습니다.")
        return result

    async def me(self) -> dict[str, Any]:
        """사용자 토큰을 기존 서버에서 검증한다.

        Args: 없음.
        Returns: user·role·organization·menus 사용자 응답.
        Raises: BusinessError 인증·응답 오류.
        Side Effects: GET /me 호출만.
        """
        return _object(await self._request("GET", "/me"))

    async def logout(self) -> None:
        """현재 업무 서버의 메모리 로그인 세션을 폐기한다.

        Args: 없음.
        Returns: 없음.
        Raises: BusinessError 인증·연결 오류.
        Side Effects: 기존 로그인 세션만 삭제; 업무 자료는 변경하지 않는다.
        """
        await self._request("DELETE", "/auth/session")

    async def bases(self, year: int) -> dict[str, Any]:
        """연도의 확정 마스터와 미래 월을 제외한 자동 선택 기준을 조회한다.

        Args: year 조회 연도.
        Returns: items 확정본 목록과 defaultId; 현재보다 미래인 연도는 자동 선택하지 않는다.
        Raises: BusinessError 입력·응답 오류.
        Side Effects: GET /masters만 수행. 구서버는 month 조건을 지원하지 않아 연도 목록에서 검증한다.
        """
        year = _integer(year, 2000, 9999)
        result = _object(await self._request("GET", "/masters", params={"year": year}))
        if not isinstance(result.get("items"), list):
            raise BusinessError("UPSTREAM_CONTRACT", "확정 마스터 목록을 확인하지 못했습니다.")
        items = []
        for source in result["items"]:
            row = _object(source)
            if row.get("state") != "CONFIRMED":
                continue
            if row.get("year") != year or not isinstance(row.get("label"), str):
                raise BusinessError("UPSTREAM_CONTRACT", "확정 마스터의 기준 연도가 일치하지 않습니다.")
            items.append({"id": _identifier(row.get("id")), "year": year,
                          "month": _integer(row.get("month"), 1, 12), "seq": _integer(row.get("seq"), 1, 2147483647),
                          "label": row["label"], "createdAt": row.get("createdAt")})
        items.sort(key=lambda item: (item["month"], item["seq"], int(item["id"])), reverse=True)
        today = _now()
        eligible = [item for item in items if year < today.year or (year == today.year and item["month"] <= today.month)]
        return {"items": items, "defaultId": eligible[0]["id"] if eligible else None}

    async def snapshot(self, master_id: str, year: int) -> dict[str, Any]:
        """확정 마스터의 연간 전망을 읽어 분석 기준을 만든다.

        Args: master_id 선택 확정본, year 기준 연도.
        Returns: basis·currentProfitWon·pnl. 금액은 원 단위 정확한 십진 문자열.
        Raises: BusinessError 미확정·누락·전망 금액 오류.
        Side Effects: 마스터와 손익 GET만 수행.
        """
        master_id = _identifier(master_id)
        bases = await self.bases(year)
        master = next((item for item in bases["items"] if item["id"] == master_id), None)
        if master is None:
            raise BusinessError("BASIS_NOT_FOUND", "선택한 연도에서 확정 마스터를 찾지 못했습니다.", 404)
        pnl = _object(await self._request("GET", "/home/pnl", params={"period": "YEAR", "year": year,
                                                                                 "month": master["month"], "masterId": master_id}))
        if not isinstance(pnl.get("kpis"), list):
            raise BusinessError("UPSTREAM_CONTRACT", "손익 KPI 목록을 확인하지 못했습니다.")
        values = [item.get("actual") for item in pnl["kpis"] if isinstance(item, dict) and item.get("key") == "OP"]
        profit = values[0] if len(values) == 1 else None
        if pnl.get("dataStatus") != "CONFIRMED" or not isinstance(profit, str) or not re.fullmatch(r"-?\d+(?:\.\d+)?", profit):
            raise BusinessError("INCOMPLETE_BASIS", "확정된 연간 영업이익 전망을 확인하지 못했습니다.")
        try:
            if not Decimal(profit).is_finite():
                raise InvalidOperation
        except InvalidOperation:
            raise BusinessError("INCOMPLETE_BASIS", "영업이익 금액을 확인하지 못했습니다.") from None
        basis = {**master, "capturedAt": datetime.now(timezone.utc).isoformat(), "comparisonNote": COMPARISON_NOTE}
        return {"basis": basis, "currentProfitWon": profit, "pnl": pnl}

    async def _assert_latest(self, basis: dict[str, Any]) -> None:
        """masterId 없는 소명·보고서 API가 선택 기준과 같은 최신본을 읽는지 검사한다.

        Args: basis 서버가 고정한 기준.
        Returns: 없음.
        Raises: BusinessError 해당 월 최신본과 선택 기준이 다름.
        Side Effects: 확정본 목록 GET만.
        """
        items = (await self.bases(basis["year"]))["items"]
        latest = next((item for item in items if item["month"] == basis["month"]), None)
        if latest is None or latest["id"] != basis["id"]:
            raise BusinessError("BASIS_MISMATCH", "이 조회는 해당 월 최신본만 제공합니다. 확정 기준을 다시 선택해 주세요.", 409)

    async def _historical_basis(self, args: dict[str, Any], basis: dict[str, Any]) -> dict[str, Any]:
        """현재 분석 기준 이전 월의 최신 확정본을 비교 전용으로 고른다.

        Args: args year·month 입력, basis 현재 분석 기준.
        Returns: 별도의 비교 기준 객체. 현재 기준은 변경하지 않는다.
        Raises: BusinessError 미래 조회·미확정 월·입력 오류.
        Side Effects: GET /masters만 수행한다.
        """
        year, month = _integer(args.get("year"), 2000, 9999), _integer(args.get("month"), 1, 12)
        if (year, month) > (basis["year"], basis["month"]):
            raise BusinessError("FUTURE_REFERENCE", "현재 분석 기준 이후의 월은 과거 비교로 읽을 수 없습니다.", 400)
        if (year, month) == (basis["year"], basis["month"]):
            return dict(basis)
        master = next((item for item in (await self.bases(year))["items"] if item["month"] == month), None)
        if master is None:
            raise BusinessError("BASIS_NOT_FOUND", "비교할 월의 확정 마스터가 없습니다.", 404)
        return {**master, "capturedAt": datetime.now(timezone.utc).isoformat(), "comparisonNote": COMPARISON_NOTE}

    async def _assert_report_basis(self, basis: dict[str, Any]) -> None:
        """마스터 목록과 보고서 기준 월 API가 같은 확정본을 선택하는지 확인한다.

        Args: basis 서버가 고정한 마스터 기준.
        Returns: 없음.
        Raises: BusinessError 최신본·보고서 기준 월·확정 상태 불일치.
        Side Effects: GET /masters와 /report/periods만 수행한다.
        """
        await self._assert_latest(basis)
        periods = _object(await self._request("GET", "/report/periods", params={"year": basis["year"]}))
        rows = [row for row in _objects(periods.get("months")) if row.get("month") == basis["month"]]
        if periods.get("year") != basis["year"] or len(rows) != 1 or rows[0].get("state") != "CONFIRMED" or str(rows[0].get("masterId")) != basis["id"]:
            raise BusinessError("BASIS_MISMATCH", "보고서 기준 월이 선택한 확정 마스터와 일치하지 않습니다.", 409)

    async def _completed_insight_run(self, master_id: str) -> dict[str, Any]:
        """선택 기준의 최신 완료 실행을 제한된 페이지 안에서 확인한다.

        Args: master_id 고정 마스터 ID.
        Returns: 원문 오류·비밀을 제외한 완료 실행 메타데이터.
        Raises: BusinessError 미완료·조회 상한·API 오류.
        Side Effects: 최대 다섯 페이지의 GET /insight/runs만 수행한다.
        """
        for offset in range(0, 1000, 200):
            rows = _objects(await self._request("GET", "/insight/runs", params={"offset": offset, "limit": 200}))
            for row in rows:
                if str(row.get("master_id")) == master_id and row.get("status") == "DONE":
                    return {"id": _identifier(str(row.get("id"))), "masterId": master_id, "status": "DONE", "finishedAt": row.get("finished_at")}
            if len(rows) < 200:
                raise BusinessError("INSIGHT_NOT_READY", "선택 기준의 완료된 인사이트 분석이 없습니다. 소명 데이터가 없다는 뜻은 아닙니다.", 409)
        raise BusinessError("INSIGHT_LOOKUP_LIMIT", "인사이트 실행 이력 조회 한도 안에서 선택 기준을 찾지 못했습니다. 데이터 부재로 판단할 수 없습니다.", 409)

    async def _stored_template(self, template_id: str, version: int | None) -> dict[str, Any]:
        """저장 틀의 정확한 버전을 읽고 허용한 계산 블록인지 확인한다.

        Args: template_id 저장 틀 ID, version 선택 버전 또는 최신 버전.
        Returns: 검증된 id·name·version·definition 객체.
        Raises: BusinessError 틀·버전 불일치·지원하지 않는 질의·블록.
        Side Effects: GET /report/templates/{id}만 수행한다.
        """
        identifier = _identifier(template_id)
        params = {} if version is None else {"version": _integer(version, 1, 2147483647)}
        template = _object(await self._request("GET", "/report/templates/" + identifier, params=params))
        resolved = _integer(template.get("version"), 1, 2147483647)
        if template.get("id") != identifier or (version is not None and resolved != version):
            raise BusinessError("UPSTREAM_CONTRACT", "요청한 자료 틀 버전과 업무 응답이 다릅니다.")
        definition = _object(template.get("definition"))
        blocks = _objects(definition.get("blocks"))
        if not blocks or len(blocks) > 500:
            raise BusinessError("UNSUPPORTED_TEMPLATE", "자료 틀에는 지원 가능한 블록이 한 개 이상 필요합니다.", 422)
        allowed = {"title", "paragraph", "footnote", "metric_table", "table", "spec_table", "chart", "numbercard", "breakdown", "explist"}
        ids = set()
        for block in blocks:
            identifier = block.get("id")
            if not isinstance(identifier, str) or not 1 <= len(identifier) <= 64 or identifier in ids:
                raise BusinessError("UPSTREAM_CONTRACT", "자료 틀의 블록 식별자를 확인하지 못했습니다.")
            ids.add(identifier)
            if block.get("kind") not in allowed:
                raise BusinessError("UNSUPPORTED_TEMPLATE", "이 자료 틀에 독립 Agent가 지원하지 않는 블록이 있습니다.", 422)
            _check_template_tree(block)
        return {"id": template_id, "name": template.get("name", "보고서"), "version": resolved, "definition": definition}

    async def template_preview(self, template_id: str, version: int | None, basis: dict[str, Any]) -> dict[str, Any]:
        """저장된 안전한 틀을 고정 기준 월의 실제 값으로 메모리에서 채운다.

        Args: template_id 저장 틀 ID, version 선택 버전, basis 서버가 고정한 확정 기준.
        Returns: template·basis·data·source·warnings 미리보기.
        Raises: BusinessError 틀 미지원·최신 기준 불일치·데이터 출처 불일치·HTTP 오류.
        Side Effects: 저장 틀 GET과 읽기 전용 POST /report/data만 수행한다. 파일·DB 저장 없음.
        """
        template = await self._stored_template(template_id, version)
        await self._assert_report_basis(basis)
        base = {"year": _integer(basis.get("year"), 2000, 9999), "month": _integer(basis.get("month"), 1, 12)}
        data = _object(await self._request("POST", "/report/data", body={"base": base, "blocks": template["definition"]["blocks"]}))
        await self._assert_report_basis(basis)
        source = data.get("source")
        expected_version = f"master-{base['year']}-{base['month']:02d}"
        if data.get("dataStatus") != "CONFIRMED" or not isinstance(source, dict) or any(source.get(k) != value for k, value in {**base, "version": expected_version}.items()):
            raise BusinessError("BASIS_MISMATCH", "보고서 데이터의 확정 월·버전이 선택한 마스터와 다르거나 출처가 없습니다.", 409)
        blocks = _objects(data.get("blocks"))
        if [b.get("id") for b in blocks] != [b["id"] for b in template["definition"]["blocks"]]:
            raise BusinessError("UPSTREAM_CONTRACT", "채워진 보고서 블록이 선택한 저장 틀과 다릅니다.")
        warnings = [COMPARISON_NOTE, "저장 틀의 월간 손익 자료이며 독립 Agent의 연간 전망·목표 시나리오와 범위가 다릅니다.", "틀의 고정 문구는 작성자의 문장입니다. 현재 실적에 대한 AI 검증 결과가 아닙니다."]
        if any(block.get("missing") for block in blocks):
            warnings.append("일부 블록에 확인되지 않은 값이 있습니다. missing 표시를 0으로 해석하지 마세요.")
        return {"template": template, "basis": dict(basis), "data": data, "source": {"path": "/api/v1/report/data", "params": {**base, "templateId": template_id, "version": template["version"]}}, "warnings": warnings}

    async def template_export(self, template_id: str, version: int | None, basis: dict[str, Any]) -> dict[str, Any]:
        """검증한 저장 틀 버전으로 업무 서버의 XLSX 메모리 내보내기를 호출한다.

        Args: template_id 저장 틀 ID, version 선택 버전, basis 고정 확정 기준.
        Returns: content 바이트·안전한 filename·mediaType·basis·template·warnings.
        Raises: BusinessError 기준 변경·틀 미지원·XLSX 형식/크기·HTTP 오류.
        Side Effects: 읽기 API와 메모리 XLSX 생성 API만 호출하며 파일·DB 저장 없음.
        """
        preview = await self.template_preview(template_id, version, basis)
        template = preview["template"]
        body = {"templateId": template_id, "version": template["version"], "period": {"year": basis["year"], "month": basis["month"]}, "format": "XLSX"}
        content = await self._request("POST", "/report/export", body=body, binary=True)
        await self._assert_report_basis(basis)
        return {"content": content, "filename": f"report-{template_id}-v{template['version']}-{basis['year']}-{basis['month']:02d}.xlsx",
                "mediaType": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "basis": dict(basis),
                "template": {key: template[key] for key in ("id", "name", "version")},
                "warnings": preview["warnings"] + ["XLSX는 공용 API가 동일한 틀 버전과 월로 다시 조회합니다. 미리보기와 정확히 같은 조회 시각의 스냅샷이라고 보장하지 않습니다."]}

    async def review_explanation(self, review_item_id: str, explanation_id: str, basis: dict, source: dict) -> dict:
        """실제 추적 원문의 소명 ID로 현재 기획 검토 의견을 읽는다.

        Args: review_item_id 조회된 검토 항목 ID, explanation_id 같은 행의 소명 ID, basis 고정 기준, source 현재 분석의 인사이트 상세 관찰.
        Returns: 원문·기획 의견·소명 판정의 관찰. 추진 승인·실현 효과는 포함하지 않는다.
        Raises: BusinessError ID·월·시나리오·원문 변경, 다른 실행, 응답 계약·인증·통신 오류.
        Side Effects: 업무 GET만 수행한다. 첨부 파일을 읽거나 업무 상태를 변경하지 않는다.
        """
        row = review_evidence_row(source, review_item_id, explanation_id, basis)
        source_data = source["data"]
        expected_run = _identifier(str(source_data["run"]["id"]))
        before = await self._completed_insight_run(_identifier(str(basis["id"])))
        if before["id"] != expected_run:
            raise BusinessError("INSIGHT_CHANGED", "원문을 읽은 뒤 인사이트 실행이 바뀌었습니다. 추적 상세를 다시 조회해 주세요.", 409)
        path = "/review-items/" + _identifier(review_item_id)
        detail = _object(await self._request("GET", path))
        if str(detail.get("id")) != review_item_id or detail.get("scenario") != "ACTUAL" \
                or type(detail.get("month")) is not int or detail["month"] != int(row["month"][5:]):
            raise BusinessError("BASIS_MISMATCH", "소명 상세의 항목·실적 구분·월이 원문 근거와 일치하지 않습니다.", 409)
        selected = [item for item in _objects(detail.get("explanations")) if str(item.get("id")) == explanation_id]
        if len(selected) != 1:
            raise BusinessError("EXPLANATION_NOT_FOUND", "해당 항목에서 선택한 소명 ID의 검토 기록을 확인하지 못했습니다.", 409)
        explanation = selected[0]
        answer = explanation.get("answer")
        if not isinstance(answer, str) or row["answer"] not in answer:
            raise BusinessError("EXPLANATION_CHANGED", "조회한 소명 원문과 현재 상세 내용이 달라졌습니다. 추적 상세를 다시 확인해 주세요.", 409)
        verdict = explanation.get("verdict")
        review_note = explanation.get("reviewNote")
        if verdict not in {"PENDING", "ACCEPTED", "REJECTED"} or (review_note is not None and not isinstance(review_note, str)):
            raise BusinessError("UPSTREAM_CONTRACT", "기획 검토 의견과 소명 판정 형식을 확인하지 못했습니다.")
        after = await self._completed_insight_run(_identifier(str(basis["id"])))
        if after["id"] != expected_run:
            raise BusinessError("INSIGHT_CHANGED", "검토 의견 조회 중 인사이트 실행이 바뀌었습니다. 다시 조회해 주세요.", 409)
        note_state = "NOT_PROVIDED" if "reviewNote" not in explanation else "PRESENT" if review_note and review_note.strip() else "EMPTY"
        keys = ("requestNote", "round", "approvedLabel", "answeredAt", "answeredBy", "requestedAt", "requestedBy", "dueAt", "inheritedFrom")
        data = {"basis": dict(basis), "sourceEvidenceId": source["id"], "sourceRunId": expected_run,
                "signalId": str(_object(source_data.get("card")).get("id")),
                "organization": dict(row["organization"]), "month": row["month"],
                "reviewItemId": review_item_id, "explanationId": explanation_id,
                "answer": answer, "reviewNote": review_note, "reviewNoteState": note_state, "verdict": verdict,
                **{key: explanation.get(key) for key in keys}}
        return {"label": "조직 소명과 기록된 기획 검토 의견", "data": data,
                "source": {"path": "/api/v1" + path, "params": {"explanationId": explanation_id, "sourceEvidenceId": source["id"]}},
                "warnings": ["동일 소명 ID의 현재 검토 기록입니다. 원문은 대조했지만 과거 승인 시점의 검토 의견 스냅샷은 아닙니다.",
                             "verdict는 소명에 대한 수락·보완 판정입니다. 개선안 추진 승인이나 실현 효과 확인을 뜻하지 않습니다.",
                             "조직과 연도는 인사이트 원문의 ID 연결을 따릅니다. 상세 API는 조직·연도를 별도로 반환하지 않으며 첨부 내용은 읽지 않았습니다."]}

    async def monthly_pnl(self, basis: dict[str, Any], organization_id: str | None = None) -> dict[str, Any]:
        """기준월 조직 손익과 같은 월·계획 비교의 수락 소명을 한 관찰로 연결한다.

        Args: basis 서버가 선택한 확정 마스터·연월, organization_id 선택 조직 또는 전체 None.
        Returns: 공용 집계의 정밀 금액·미달 순위·출처·조직별 관련 수락 소명. 소명 불가와 범위 내 빈 결과를 구분한다.
        Raises: BusinessError 손익·권한·인증·응답 오류. 소명 API의 비인증 오류는 명시적 UNAVAILABLE로 보존한다.
        Side Effects: 기존 업무 GET만 수행한다. 원천·업무 상태·파일을 변경하지 않는다.
        """
        basis = _object(basis)
        params = {"masterId": _identifier(basis.get("id")), "year": _integer(basis.get("year"), 2000, 9999),
                  "month": _integer(basis.get("month"), 1, 12), "period": "MONTH"}
        if organization_id is not None:
            organization_id = _identifier(organization_id)
        divisions = _object(await self._request("GET", "/home/divisions", params=params))
        company = _object(await self._request("GET", "/home/pnl", params=params))
        if divisions.get("dataStatus") != "CONFIRMED" or company.get("dataStatus") != "CONFIRMED":
            raise BusinessError("INCOMPLETE_BASIS", "선택한 확정 마스터의 기준월 손익을 확인하지 못했습니다.")
        rows = _monthly_comparisons(_objects(divisions.get("columns")), basis)
        if organization_id is not None and not any(row["organization"]["id"] == organization_id for row in rows):
            raise BusinessError("INVALID_ARGUMENT", "선택 기준에 포함된 조직이 아닙니다.", 400)
        explanations, reviewing = [], []
        scope = {"status": "AVAILABLE", "scope": "THRESHOLD_EXCEEDED_ACCEPTED", "comparison": "ACTUAL_VS_PLAN",
                 "year": params["year"], "month": params["month"],
                 "relationship": "SAME_ORGANIZATION_MONTH_COMPARISON", "planSubmissionVerified": False,
                 "message": "같은 조직·기준월의 계획 대비 임계값 초과 항목에 연결된 수락 소명입니다. 영업이익 차이 전체의 원인이나 금액 대사를 뜻하지 않습니다."}
        try:
            observation = await self.query("explanations", {"comparison": "ACTUAL_VS_PLAN"}, basis)
            explanations = _objects(observation["data"].get("items"))
            reviewing = _objects(observation["data"].get("reviewing"))
            allowed = {row["organization"]["id"] for row in rows}
            for card in explanations + reviewing:
                if _identifier(_object(card.get("organization")).get("id")) not in allowed:
                    raise BusinessError("BASIS_MISMATCH", "소명 원천의 조직이 선택한 마스터의 손익 범위와 다릅니다.", 409)
            for card in explanations:
                _identifier(card.get("explanationId"))
                if not isinstance(card.get("answer"), str) or not card["answer"].strip():
                    raise BusinessError("UPSTREAM_CONTRACT", "수락 소명 원문을 확인하지 못했습니다.")
        except BusinessError as error:
            if error.code in {"AUTH_REQUIRED", "FORBIDDEN"} or error.status in {401, 403}:
                raise
            scope.update(status="UNAVAILABLE", code=error.code, message=error.message)
            explanations, reviewing = [], []
        for row in rows:
            identifier = row["organization"]["id"]
            row["explanations"] = [{**card, "comparisonKey": row["comparisonKey"], "comparison": "ACTUAL_VS_PLAN",
                                    "year": params["year"], "month": params["month"]}
                                   for card in explanations if card["organization"]["id"] == identifier]
            row["reviewing"] = [dict(card) for card in reviewing if card["organization"]["id"] == identifier]
            available = scope["status"] == "AVAILABLE"
            row["acceptedCount"] = len(row["explanations"]) if available else None
            row["reviewingCount"] = len(row["reviewing"]) if available else None
            row["explanationStatus"] = "UNAVAILABLE" if not available else "AVAILABLE" if row["explanations"] else "NONE_IN_THRESHOLD_SCOPE"
        if organization_id is not None:
            rows = [row for row in rows if row["organization"]["id"] == organization_id]
        worst = next((row for row in rows if row["rank"] is not None and _money(row["gapWon"]) < 0), None)
        plan_count = sum(row["planWon"] is not None for row in rows)
        plan_status = "UNAVAILABLE" if not plan_count else "AVAILABLE" if plan_count == len(rows) else "PARTIAL"
        data = {"basis": dict(basis), "period": "MONTH", "unit": "KRW", "comparison": "ACTUAL_VS_PLAN",
                "worstUnderperformance": None if worst is None else {"organizationId": worst["organization"]["id"],
                    "organization": dict(worst["organization"]), "gapWon": worst["gapWon"], "rank": worst["rank"]},
                "organizations": rows, "rankingStatus": "COMPLETE" if plan_status == "AVAILABLE" else "PARTIAL",
                "rankingBasis": "BACKEND_OP_PLAN_DIFFERENCE_ASC", "selectedOrganizationId": organization_id,
                "planSource": {"kind": "HOME_APPROVED_PLAN", "status": plan_status,
                    "label": "승인 계획 비교값 미제공" if plan_status == "UNAVAILABLE" else "선택 확정 마스터에 연결된 승인 연간 계획의 기준월 PLAN",
                    "system": "경영팀을 부탁해", "path": "/api/v1/home/divisions", "year": params["year"],
                    "fromMonth": params["month"], "toMonth": params["month"], "submissionId": None,
                    "amountDerivation": "ACTUAL_MINUS_BACKEND_DIFFERENCE"},
                "explanationScope": scope, "company": company, "total": divisions.get("total")}
        warnings = ["월간 실적은 선택 기준월만 비교합니다. 연간 전망과 합치거나 목표 계산의 연간 금액을 덮어쓰지 않습니다.",
                    "실적과 차이는 기존 HOME 조직 집계 원값입니다. 계획액은 공용 API의 실적-계획 차이를 실적에서 차감해 정확히 복원했습니다. 계획 제출본 ID는 공용 API가 제공하지 않습니다.",
                    "조직 순서는 서버가 공용 집계 차이를 오름차순으로 정렬한 결과입니다. 비교 금액이 없는 조직은 마지막이며 순위를 부여하지 않습니다.",
                    "수락 소명은 같은 조직·월·계획 비교의 임계값 초과 보고 항목입니다. 소명 카드 Gap은 조직 영업이익 차이와 다른 단위의 비교이며 전체 차이의 원인·금액 일치를 증명하지 않습니다.",
                    "공용 소명 카드에는 비교 계획 제출본 ID가 없어 손익과 소명의 계획 제출본 일치까지 검증하지 못했습니다. 계획 비교값이 없으면 소명 Gap으로 조직 손익 차이를 대신 계산하지 않습니다.",
                    "해당 범위의 수락 소명이 없더라도 모든 소명 이력이 없다는 뜻은 아닙니다. 기준월이 같아도 최신 마스터가 아니면 공용 소명 API를 연결할 수 없습니다."]
        if scope["status"] != "AVAILABLE":
            warnings.append(scope["message"])
        if organization_id is not None:
            warnings.append("organizations는 선택 조직이며 company와 total은 전사 합계입니다. rank는 전체 조직 기준입니다.")
        return {"label": "기준월 조직별 영업이익 계획·실적과 수락 소명", "data": data,
                "source": {"path": "/api/v1/home/divisions", "params": params,
                           "related": [{"path": "/api/v1/home/pnl", "params": params},
                                       {"path": "/api/v1/report/explanations", "params": {"year": params["year"], "month": params["month"], "comparison": "ACTUAL_VS_PLAN"},
                                        "status": scope["status"]}]}, "warnings": warnings}

    async def query(self, tool: str, args: dict[str, Any], basis: dict[str, Any]) -> dict[str, Any]:
        """모델 도구를 허용한 공용 조회로 연결하고 기준을 서버 값으로 고정한다.

        Args: tool 허용 도구, args 도구별 인자, basis snapshot에서 고정한 기준.
        Returns: label·data·source·warnings의 실제 API 관찰. 추적 상세는 조회 전후 최신 완료 실행에 속한 것만 반환한다.
        Raises: BusinessError 미지원 도구·인자·기준 변경·인사이트 미완료·이전 실행·조회 중 실행 변경·HTTP 오류.
        Side Effects: 업무 API GET만; 모델이 URL·사용자·master를 바꿀 수 없다.
        """
        fields = {
            "company_pnl": set(), "organization_pnl": {"organizationId"}, "monthly_pnl": {"organizationId"}, "profit_drivers": {"limit"},
            "waterfall": set(), "explanations": {"comparison", "organizationId", "explanationId"},
            "report_templates": {"limit", "cursor"}, "report_template": {"templateId", "version"},
            "insight_summary": {"period"}, "historical_masters": {"year"},
            "insight_signals": {"period"}, "insight_signal": {"signalId"},
            "historical_pnl": {"year", "month", "period", "organizationId"},
            "historical_explanations": {"year", "month", "comparison", "organizationId"},
        }
        if not isinstance(tool, str) or tool not in fields or not isinstance(args, dict) or set(args) - fields[tool] or any(value is None for value in args.values()):
            raise BusinessError("INVALID_ARGUMENT", "허용되지 않은 도구나 조회 조건입니다.", 400)
        basis = _object(basis)
        pinned = {"masterId": _identifier(basis.get("id")), "year": _integer(basis.get("year"), 2000, 9999),
                  "month": _integer(basis.get("month"), 1, 12), "period": "YEAR"}
        organization = _identifier(args["organizationId"]) if "organizationId" in args else None
        if tool == "monthly_pnl":
            return await self.monthly_pnl(basis, organization)
        labels = {"company_pnl": "전사 연간 전망", "organization_pnl": "조직별 연간 손익", "profit_drivers": "계획 대비 이익 차이",
                  "waterfall": "손익 워터폴", "explanations": "승인 소명 근거", "report_templates": "보고서 자료 틀",
                  "report_template": "보고서 자료 틀 상세", "insight_summary": "전사 소명 인사이트", "historical_masters": "과거 확정 기준",
                  "insight_signals": "고정 기준의 소명 추적 목록", "insight_signal": "소명 추적 상세와 원문 근거",
                  "historical_pnl": "과거 확정 손익 비교자료", "historical_explanations": "과거 월 승인 소명 비교자료"}
        warnings = [COMPARISON_NOTE]
        if tool in {"company_pnl", "organization_pnl", "profit_drivers", "waterfall"}:
            path = {"company_pnl": "/home/pnl", "organization_pnl": "/home/divisions",
                    "profit_drivers": "/home/op-drivers", "waterfall": "/home/waterfall"}[tool]
            params = dict(pinned)
            if tool == "profit_drivers":
                params["limit"] = _integer(args.get("limit", 10), 1, 10)
                warnings.append("변동 순위는 개선 가능액이나 원인 확정이 아닙니다. 설정한 순위 개수까지만 반환합니다.")
            data = _object(await self._request("GET", path, params=params))
            if data.get("dataStatus") != "CONFIRMED":
                raise BusinessError("INCOMPLETE_BASIS", "확정 기준의 손익 자료를 확인하지 못했습니다.")
            if organization:
                columns = data.get("columns")
                if not isinstance(columns, list):
                    raise BusinessError("UPSTREAM_CONTRACT", "조직별 손익 응답을 확인하지 못했습니다.")
                selected = [item for item in columns if str(item.get("organization", {}).get("id")) == organization]
                if not selected:
                    raise BusinessError("INVALID_ARGUMENT", "선택 기준에 포함된 조직이 아닙니다.", 400)
                data = {**data, "columns": selected}
                warnings.append("columns는 선택 조직이며 total은 전사 합계입니다.")
        elif tool == "explanations":
            comparison = args.get("comparison", "ACTUAL_VS_PLAN")
            if not isinstance(comparison, str) or comparison not in COMPARISONS:
                raise BusinessError("INVALID_ARGUMENT", "공용 서버가 지원하는 소명 비교 기준이 아닙니다.", 400)
            explanation_id = _identifier(args["explanationId"]) if "explanationId" in args else None
            if explanation_id and (not organization or args.get("comparison") != "ACTUAL_VS_PLAN"):
                raise BusinessError("INVALID_ARGUMENT", "수락 소명 한 건을 읽으려면 조직과 기준월 계획 대비 비교를 지정하세요.", 400)
            await self._assert_latest(basis)
            path = "/report/explanations"
            params = {"year": pinned["year"], "month": pinned["month"], "comparison": comparison}
            data = _object(await self._request("GET", path, params=params))
            await self._assert_latest(basis)
            if not isinstance(data.get("items"), list) or not isinstance(data.get("reviewing"), list):
                raise BusinessError("UPSTREAM_CONTRACT", "소명 카드 응답을 확인하지 못했습니다.")
            if explanation_id:
                card = _accepted_explanation_case(data, organization, explanation_id)
                return {"label": "선택 보고 항목의 수락 소명", "data": {
                    **params, "masterId": pinned["masterId"], "scope": "ACCEPTED_EXPLANATION_CASE",
                    "organizationId": organization, "items": [card],
                }, "source": {"path": "/api/v1" + path, "params": params}, "warnings": [
                    "선택한 기준월의 보고 항목 차이와 조직이 제출한 수락 소명 한 건입니다.",
                    "소명 수락은 영업이익 전체 차이의 원인 확인이나 개선 효과·추진 승인을 뜻하지 않습니다.",
                ]}
            if organization:
                data = {**data, "items": [item for item in data.get("items", []) if str(item.get("organization", {}).get("id")) == organization],
                        "reviewing": [item for item in data.get("reviewing", []) if str(item.get("organization", {}).get("id")) == organization]}
                warnings.append("소명 카드는 선택 조직이며 gapTotal·categoryTotals·classifiedTotal은 전사 합계입니다.")
            warnings.append("임계값을 초과한 항목의 수락된 소명만 제공합니다. 전체 소명 이력이 아니며, reviewing은 수락 전 항목입니다.")
            warnings.append("금액은 해당 비교의 Gap이며 검증된 개선 효과가 아닙니다. 추정 비교는 기준 월 다음 달 항목입니다.")
        elif tool == "report_templates":
            path, params = "/report/templates", {"limit": _integer(args.get("limit", 20), 1, 100)}
            if "cursor" in args:
                if not isinstance(args["cursor"], str) or not 1 <= len(args["cursor"]) <= 500:
                    raise BusinessError("INVALID_ARGUMENT", "보고서 목록 페이지 조건을 확인해 주세요.", 400)
                params["cursor"] = args["cursor"]
            data = _object(await self._request("GET", path, params=params))
            if data.get("nextCursor"):
                warnings.append("다음 페이지가 있습니다. 전체 보고서 자료 틀을 읽은 결과가 아닙니다.")
        elif tool == "report_template":
            path, params = "/report/templates/" + _identifier(args.get("templateId")), {}
            if "version" in args:
                params["version"] = _integer(args["version"], 1, 2147483647)
            data = _object(await self._request("GET", path, params=params))
        elif tool in {"historical_pnl", "historical_explanations"}:
            historical = await self._historical_basis(args, basis)
            if tool == "historical_explanations":
                query_args = {key: args[key] for key in ("comparison", "organizationId") if key in args}
                observation = await self.query("explanations", query_args, historical)
                return {**observation, "label": labels[tool], "data": {**observation["data"], "basis": historical,
                        "comparison": args.get("comparison", "ACTUAL_VS_PLAN")},
                        "warnings": observation["warnings"] + ["과거 월의 비교 근거입니다. 현재 목표·기준 전망을 변경하거나 미래 개선액으로 더하지 않습니다."]}
            period = args.get("period", "MONTH")
            if not isinstance(period, str) or period not in {"MONTH", "YEAR"}:
                raise BusinessError("INVALID_ARGUMENT", "손익 비교 기간은 MONTH 또는 YEAR입니다.", 400)
            path = "/home/divisions" if organization else "/home/pnl"
            params = {"year": historical["year"], "month": historical["month"], "masterId": historical["id"], "period": period}
            pnl = _object(await self._request("GET", path, params=params))
            if pnl.get("dataStatus") != "CONFIRMED":
                raise BusinessError("INCOMPLETE_BASIS", "과거 비교 월의 확정 손익을 확인하지 못했습니다.")
            if organization:
                rows = [row for row in _objects(pnl.get("columns")) if str(row.get("organization", {}).get("id")) == organization]
                if not rows:
                    raise BusinessError("INVALID_ARGUMENT", "과거 비교 기준에 포함된 조직이 아닙니다.", 400)
                pnl = {**pnl, "columns": rows}
                warnings.append("columns는 선택 조직이며 total은 과거 기준의 전사 합계입니다.")
            data = {"basis": historical, "period": period, "pnl": pnl}
            warnings.append("과거 월의 비교 근거입니다. MONTH는 그달 실적, YEAR는 그 기준월의 누적 실적과 잔여 추정입니다. 현재 전망은 변경하지 않습니다.")
        elif tool == "insight_signals":
            period = _insight_period(args.get("period", "6m"))
            before = await self._completed_insight_run(pinned["masterId"])
            path, params = "/insight/signals", {"masterId": pinned["masterId"], "period": period}
            items = _objects(await self._request("GET", path, params=params))
            after = await self._completed_insight_run(pinned["masterId"])
            if before["id"] != after["id"]:
                raise BusinessError("INSIGHT_CHANGED", "조회 중 인사이트 완료 실행이 바뀌었습니다. 다시 조회해 주세요.", 409)
            data = {"basis": dict(basis), "run": before, "items": items}
            warnings.append("완료·정상화된 건도 포함한 저장 추적 목록입니다. 영향액은 항목의 계획 차이 참고값이며 개선 가능액이나 인과 효과가 아닙니다.")
        elif tool == "insight_signal":
            signal_id = _identifier(args.get("signalId"))
            before = await self._completed_insight_run(pinned["masterId"])
            path, params = "/insight/signals/" + signal_id, {}
            detail = _object(await self._request("GET", path))
            card = _object(detail.get("card"))
            if str(card.get("id")) != signal_id:
                raise BusinessError("UPSTREAM_CONTRACT", "요청한 추적 건과 응답이 일치하지 않습니다.")
            if detail.get("runId") is None:
                raise BusinessError("INSIGHT_NOT_READY", "추적 상세의 완료 실행 출처를 확인하지 못했습니다.", 409)
            run_id = _identifier(str(detail["runId"]))
            run = _object(await self._request("GET", "/insight/runs/" + run_id))
            if str(run.get("id")) != run_id or str(run.get("master_id")) != pinned["masterId"] or run.get("status") != "DONE":
                raise BusinessError("BASIS_MISMATCH", "추적 상세가 선택 기준의 완료 분석에 속하지 않습니다.", 409)
            if run_id != before["id"]:
                raise BusinessError("INSIGHT_CHANGED", "선택한 추적 상세는 현재 완료 분석의 이전 실행에 속합니다. 추적 목록을 다시 조회해 주세요.", 409)
            evidence_rows = []
            for row in _objects(detail.get("evidences")):
                if not isinstance(row.get("orgName"), str) or not isinstance(row.get("quote"), str):
                    raise BusinessError("UPSTREAM_CONTRACT", "추적 원문의 조직과 문장을 확인하지 못했습니다.")
                evidence_rows.append({"organization": {"id": _identifier(str(row.get("organizationId"))), "name": row["orgName"]},
                    "answer": row["quote"], **{key: row.get(key) for key in ("month", "role", "category", "reviewItemId", "explanationId")}})
            after = await self._completed_insight_run(pinned["masterId"])
            if before["id"] != after["id"]:
                raise BusinessError("INSIGHT_CHANGED", "조회 중 인사이트 완료 실행이 바뀌었습니다. 추적 목록을 다시 조회해 주세요.", 409)
            data = {**detail, "basis": dict(basis), "evidenceRows": evidence_rows,
                    "run": {"id": run_id, "masterId": pinned["masterId"], "status": "DONE", "finishedAt": run.get("finished_at")}}
            warnings.append("소명 원문과 저장된 AI 해석을 구분합니다. 추적 수치는 계획 차이의 반영 참고값이며 개선액·승인·인과 효과로 해석하지 않습니다.")
        elif tool == "insight_summary":
            period = _insight_period(args.get("period", "6m"))
            path, params = "/insight/summary", {"period": period}
            try:
                data = _object(await self._request("GET", path, params=params))
            except BusinessError as error:
                if error.status == 404:
                    raise BusinessError("TOOL_UNAVAILABLE", "현재 공용 서버에는 전사 소명 인사이트 API가 배포되지 않았습니다.", 404) from None
                raise
            if data.get("masterId") is None:
                raise BusinessError("INSIGHT_NOT_READY", "완료된 인사이트 분석 기준을 확인하지 못했습니다. 소명 데이터가 없다는 뜻은 아니며, 선택 기준의 분석 완료를 먼저 확인해 주세요.", 409)
            if str(data["masterId"]) != pinned["masterId"]:
                raise BusinessError("BASIS_MISMATCH", "인사이트의 분석 기준이 선택한 확정본과 다릅니다.", 409)
            warnings.append("저장된 인사이트 요약 조회이며 새 분석을 실행하지 않습니다.")
        else:
            year = _integer(args.get("year"), 2000, 9999)
            path, params = "/masters", {"year": year}
            data = await self.bases(year)
            warnings.append("과거 확정본 목록이며 현재 분석 기준을 변경하지 않습니다.")
        return {"label": labels[tool], "data": data, "source": {"path": "/api/v1" + path, "params": params}, "warnings": warnings}
