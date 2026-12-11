"""셀장고 헬퍼 내부 API(backend 만 호출). 해석이 애매한 자유 입력에서 의도·사업부 표현·연도·월·검색어만 JSON 으로 뽑는다.
소명 원문 검색·권한 확인·바로가기 생성은 하지 않는다(backend 와 화면이 처리). 상태를 저장하지 않는다."""
import json
import re

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from ..config import Settings, get_settings
from ..services import llm
from .contract import internal_only

router = APIRouter(prefix="/v1/helper", tags=["helper (backend internal)"], dependencies=[Depends(internal_only)])

INTENTS = ("find_explanation", "follow_up", "procedure", "status_question", "navigate", "unknown")
MAX_KEYWORDS = 5
MAX_SUGGESTIONS = 2
SYSTEM = (
    "너는 경영기획팀용 업무 화면의 위치·절차 질문을 해석하는 도우미다. 사용자의 질문 한 줄에서 다음 값만 JSON 으로 추출한다. "
    "답을 지어내거나 소명 내용·수치·반영 여부를 추측하지 않는다.\n"
    '{"intent":"find_explanation|follow_up|procedure|status_question|navigate|unknown","organization":"사업부 표현 그대로 또는 null","year":숫자 또는 null,'
    '"month":1~12 숫자 또는 null,"keywords":["소명 항목·내용을 찾는 핵심 단어(최대 5개, 질문에 나온 단어만)"],"page":"화면·메뉴·기능 이름 또는 null",'
    '"changes":{"organization":문자열 또는 null,"year":숫자 또는 null,"month":숫자 또는 null,"keywords":배열 또는 null},"suggestions":["대체 검색어(최대 2개)"]}\n'
    "- find_explanation: 특정 사업부·월·항목의 소명(설명 원문)이 어디 있는지 묻는 경우.\n"
    "- follow_up: lastSearch(직전 검색 조건)가 주어졌고, 질문이 그 조건의 일부만 바꾸자는 경우(예: '그럼 5월은?'). "
    "바뀐 값만 changes 에 넣고 나머지는 null 로 둔다. lastSearch 에 없는 조건을 새로 만들지 않는다.\n"
    "조직·연도·월·항목을 모두 명시한 완전한 소명 검색은 lastSearch가 있어도 find_explanation으로 한다. "
    "이 경우 직전 조건과 같거나 일부만 달라도 새 질문에 적힌 조건을 그대로 추출한다. "
    "follow_up은 '그럼 5월은?', '같은 조건에서 2025년은?', '항목은 광고선전비로 바꿔줘'처럼 이전 조건을 이어 쓰는 질문이다.\n"
    "- procedure: 화면 기능을 어떻게 쓰는지(절차) 묻는 경우. page 에 기능 이름을 넣는다.\n"
    "- status_question: 수치나 반영 여부를 묻는 경우(예: '이 건 반영됐어?', '4월 매출 얼마야?'). 값을 답하지 않는다.\n"
    "- navigate: 메뉴나 화면 안 기능의 위치를 묻는 경우.\n"
    "- unknown: 위에 해당하지 않거나 판단할 수 없는 경우.\n"
    "failedKeywords 가 주어지면 그 검색어로 승인본 소명을 찾지 못한 것이다. 사용자가 말한 뜻과 가까운 업무 용어를 suggestions 에 최대 2개 넣고 intent 는 find_explanation 으로 한다. "
    "suggestions 는 공백 없는 한 단어씩 내고, itemNames(화면의 항목 이름 목록)가 주어지면 뜻이 가까운 항목 이름이나 그 일부 단어를 우선 쓴다. 목록에 없는 말을 사실처럼 만들지 않는다. "
    "질문에 없는 값은 null 또는 빈 배열로 둔다. '어디', '찾아줘', '소명' 같은 질문 표현은 keywords 에 넣지 않는다."
)


class SearchContext(BaseModel):
    organization: str | None = Field(default=None, max_length=40)
    year: int | None = Field(default=None, ge=2000, le=2100)
    month: int | None = Field(default=None, ge=1, le=12)
    keywords: list[str] = Field(default_factory=list, max_length=MAX_KEYWORDS)


class InterpretRequest(BaseModel):
    question: str = Field(min_length=1, max_length=150)
    thisYear: int = Field(ge=2000, le=2100)
    lastSearch: SearchContext | None = None                                  # 직전 검색 조건(이어 묻기용, 소명 원문 없음)
    failedKeywords: list[str] = Field(default_factory=list, max_length=MAX_KEYWORDS)   # 결과가 없던 검색어(대체 검색어 후보용)
    itemNames: list[str] = Field(default_factory=list, max_length=80)                  # 화면의 항목 이름(소명 원문 아님, 대체 검색어 후보용)


def _int(value: object, low: int, high: int) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and low <= value <= high else None


def _text(value: object, limit: int) -> str | None:
    return value.strip() if isinstance(value, str) and value.strip() and len(value.strip()) <= limit else None


def _words(value: object, limit: int) -> list[str]:
    out: list[str] = []
    for word in value if isinstance(value, list) else []:
        text = _text(word, 30)
        if text and text not in out:
            out.append(text)
        if len(out) >= limit:
            break
    return out


def _clean(data: object, this_year: int) -> dict:
    """모델 JSON 을 허용된 값으로만 줄인다(형식이 어긋나면 해당 값은 비운다).

    Args: data 모델 JSON, this_year 기준 연도.
    Returns: intent·organization·year·month·keywords·page, 이어 묻기의 바뀐 값 changes, 대체 검색어 suggestions(최대 2개).
    Raises: ValueError: 최상위가 객체가 아님. Side Effects: 없음."""
    if not isinstance(data, dict):
        raise ValueError("해석 결과 형식 오류")
    intent = data.get("intent") if data.get("intent") in INTENTS else "unknown"
    raw = data.get("changes") if isinstance(data.get("changes"), dict) else {}
    keywords_changed = raw.get("keywords") if isinstance(raw.get("keywords"), list) else None
    return {
        "intent": intent, "organization": _text(data.get("organization"), 40),
        "year": _int(data.get("year"), 2000, this_year + 1), "month": _int(data.get("month"), 1, 12),
        "keywords": _words(data.get("keywords"), MAX_KEYWORDS), "page": _text(data.get("page"), 40),
        "changes": {"organization": _text(raw.get("organization"), 40), "year": _int(raw.get("year"), 2000, this_year + 1),
                    "month": _int(raw.get("month"), 1, 12), "keywords": None if keywords_changed is None else _words(keywords_changed, MAX_KEYWORDS)},
        "suggestions": _words(data.get("suggestions"), MAX_SUGGESTIONS),
    }


def interpret(settings: Settings, req: "InterpretRequest") -> dict:
    """질문 한 줄과 필요한 검색 조건만 모델에 보내 해석 결과를 돌려준다(소명 원문·사용자 정보 없음).
    Raises: 모델·JSON 오류는 호출부가 처리. Side Effects: 모델 1회 호출, 저장·로그 없음."""
    payload = {"question": req.question, "thisYear": req.thisYear}
    if req.lastSearch:
        payload["lastSearch"] = req.lastSearch.model_dump()
    if req.failedKeywords:
        payload["failedKeywords"] = req.failedKeywords
        if req.itemNames:
            payload["itemNames"] = [name[:40] for name in req.itemNames]
    reply = llm.ask_json(settings, SYSTEM, json.dumps(payload, ensure_ascii=False), max_tokens=500, task="helper_interpret")
    return _clean(reply.data, req.thisYear)


@router.post("/interpret")
async def interpret_question(req: InterpretRequest):
    """Raises: HTTPException 503 키 없음·모델 사용 불가, 502 결과 검증 실패."""
    settings = get_settings()
    if not settings.openai_api_key:
        raise HTTPException(status_code=503, detail="OpenAI 키가 없어 질문을 해석할 수 없습니다.")
    try:
        return await run_in_threadpool(interpret, settings, req)
    except (ValueError, llm.ModelOutputLimitError):
        raise HTTPException(status_code=502, detail="HELPER_RESULT_INVALID: 질문 해석 결과를 확인하지 못했습니다.") from None
    except Exception:
        raise HTTPException(status_code=503, detail="질문 해석을 지금 사용할 수 없습니다.") from None
