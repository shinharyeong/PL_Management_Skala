"""전사 소명 인사이트 내부 API(backend 만 호출). 상태를 저장하지 않는다. 설계: docs/development/insight-pipeline.md"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import AwareDatetime, BaseModel, Field
from starlette.concurrency import run_in_threadpool

import json

from ..chat import db as chat_db
from ..config import Settings, get_settings
from ..insight import service, tracking
from ..services import llm
from .contract import internal_only

router = APIRouter(prefix="/v1/insight", tags=["insight (backend internal)"], dependencies=[Depends(internal_only)])


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=service.MAX_EMBED_TEXTS)


class ExplanationText(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    text: str = Field(max_length=1000)
    org: str | None = Field(default=None, max_length=120)
    item: str | None = Field(default=None, max_length=120)
    month: str | None = Field(default=None, pattern=r"^\d{4}-(0[1-9]|1[0-2])$")


class ExtractRequest(BaseModel):
    explanations: list[ExplanationText] = Field(min_length=1, max_length=service.MAX_ITEMS)


class ComparePair(BaseModel):
    a: ExplanationText
    b: ExplanationText


class CompareRequest(BaseModel):
    pairs: list[ComparePair] = Field(min_length=1, max_length=service.MAX_ITEMS)


class Evidence(BaseModel):
    id: str = Field(min_length=1, max_length=64)
    org: str | None = Field(default=None, max_length=120)
    month: str | None = Field(default=None, max_length=10)
    quote: str | None = Field(default=None, max_length=300)
    text: str | None = Field(default=None, max_length=1000)


class ExplainRequest(BaseModel):
    facts: dict
    evidences: list[Evidence] = Field(min_length=1, max_length=12)


async def _call(fn, *args):
    try:
        return await run_in_threadpool(fn, *args)
    except service.Unavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc))


@router.post("/embed")
async def embed(req: EmbedRequest):
    return await _call(service.embed, req.texts)


@router.post("/extract")
async def extract(req: ExtractRequest):
    return await _call(service.extract, [e.model_dump() for e in req.explanations])


@router.post("/compare")
async def compare(req: CompareRequest):
    return await _call(service.compare, [p.model_dump() for p in req.pairs])


@router.post("/explain")
async def explain(req: ExplainRequest):
    return await _call(service.explain, req.facts, [e.model_dump() for e in req.evidences])


class TrackRequest(BaseModel):
    masterId: int
    knowledgeAt: AwareDatetime | None = None
    cache: dict = Field(default_factory=dict)          # 소명 id → {sha, version, fact, embedding, model} (backend 가 저장한 값)
    openTracks: list[dict] = Field(default_factory=list)  # 이전 마감에서 이어 확인할 추적 건(backend 가 저장한 결과)


class TrackExtractionError(ValueError):
    """모든 입력의 추출 결과를 확인하지 못해 추적 실행 전체를 실패시키는 계약 오류."""


def _extract_track_items(settings: Settings, items: list[dict], *, max_tokens: int = 4000,
                         retry_missing: bool = True) -> dict[str, dict]:
    """출력 한도로 잘린 배치만 분할하고 모든 입력 소명의 결과가 모여야 반환한다.

    Args: settings 모델 설정, items 추적 엔진이 전달한 최대 20개 소명의 ID·본문·기준월,
        max_tokens 기본 4000이며 단일 항목의 길이 실패 재시도에만 내부적으로 8000을 사용한다,
        retry_missing 응답에서 빠진 ID를 한 번 다시 물을지(재시도 호출에서는 False).
    Returns: 입력 ID마다 정확히 하나의 완성된 추출 결과를 가진 사전.
    Raises: ModelOutputLimitError: 한 항목도 출력 한도로 실패. TrackExtractionError: 응답 ID 중복·입력 밖 ID·형식 오류,
        또는 빠진 ID를 다시 물어도 빠짐.
        JSONDecodeError 또는 SDK 오류: 길이 이외의 모델 실패는 재시도하지 않는다.
    Side Effects: 모델 호출만 수행한다. 길이 실패 때만 절반씩 나누고 단일 항목은 8000으로 한 번만 재시도한다.
        응답에서 일부 ID만 빠지면 빠진 항목만 한 번 더 묻는다. 부분 결과·원문·ID를 저장하거나 로그로 남기지 않는다.
    """
    if not items:
        return {}
    expected = [str(item["id"]) for item in items]
    if len(items) > service.MAX_ITEMS or len(set(expected)) != len(expected) or max_tokens not in (4000, 8000) or (max_tokens == 8000 and len(items) != 1):
        raise TrackExtractionError("추적 소명 입력 범위를 확인하지 못했습니다.")
    payload = [{"id": str(item["id"]), "text": item["text"], "baseMonth": item["month"]} for item in items]
    try:
        reply = llm.ask_json(settings, tracking.EXTRACT_SYSTEM, json.dumps(payload, ensure_ascii=False), max_tokens=max_tokens)
    except llm.ModelOutputLimitError:
        if len(items) == 1:
            if max_tokens >= 8000:
                raise
            return _extract_track_items(settings, items, max_tokens=8000, retry_missing=retry_missing)
        middle = len(items) // 2
        left = _extract_track_items(settings, items[:middle], retry_missing=retry_missing)
        right = _extract_track_items(settings, items[middle:], retry_missing=retry_missing)
        return {**left, **right}
    rows = reply.data.get("items") if isinstance(reply.data, dict) else None
    if not isinstance(rows, list) or any(not isinstance(row, dict) or type(row.get("id")) not in (str, int)
                                       or row.get("claimType") not in tracking.CLAIM_TYPES for row in rows):
        raise TrackExtractionError("소명 추출 결과의 형식을 확인하지 못했습니다.")
    ids = [str(row["id"]) for row in rows]
    if len(set(ids)) != len(ids) or not set(ids) <= set(expected):
        raise TrackExtractionError("모든 소명의 추출 결과를 확인하지 못했습니다.")
    by_id = {str(row["id"]): row for row in rows}
    missing = [item for item in items if str(item["id"]) not in by_id]
    if missing:
        # 모델이 일부 ID를 빠뜨린 경우: 빠진 항목만 한 번 다시 묻는다. 다시 빠지면 실패한다(기본값으로 채우지 않음).
        if not retry_missing:
            raise TrackExtractionError("모든 소명의 추출 결과를 확인하지 못했습니다.")
        by_id.update(_extract_track_items(settings, missing, retry_missing=False))
    return {identifier: by_id[identifier] for identifier in expected}


def _ai() -> tracking.Ai:
    """추적 실행에 사용할 검증 가능한 AI 호출 계약을 구성한다.

    Args: 없음. Returns: 추출·임베딩·비교·설명 호출 묶음.
    Raises: Unavailable: 모델 키 없음. Side Effects: 설정만 읽으며 구성 단계에서는 모델·DB를 호출하지 않는다.
    """
    settings = get_settings()
    if not settings.openai_api_key:
        raise service.Unavailable("OpenAI 키가 없어 소명을 읽을 수 없습니다.")

    def extract(items: list[dict]) -> dict[str, dict]:
        """출력 길이 실패에 한해 배치를 축소하는 추출 어댑터다.

        Args: items 추적 후보 원문. Returns: 모든 입력의 추출 결과. Raises: 추출·모델 오류.
        Side Effects: 모델 호출만 하며 저장·원문 로그를 만들지 않는다.
        """
        return _extract_track_items(settings, items)

    def embed(texts: list[str]) -> tuple[str | None, list[list[float]]]:
        """기존 임베딩 API 한도에 맞춰 원문을 순서대로 묶는다.

        Args: texts 후보 원문. Returns: 모델 이름과 입력 순서 벡터. Raises: 임베딩 API 오류.
        Side Effects: 외부 임베딩 호출만 하며 DB·파일을 변경하지 않는다.
        """
        out, model = [], None
        for i in range(0, len(texts), service.MAX_EMBED_TEXTS):
            r = service.embed(texts[i:i + service.MAX_EMBED_TEXTS])
            out += r["vectors"]; model = r["model"]
        return model, out

    return tracking.Ai(extract=extract, embed=embed, compare=lambda pairs: service.compare(pairs)["results"],
                       explain=lambda facts, ev: service.explain(facts, ev))


def _track(req: TrackRequest) -> dict:
    """백엔드가 고정한 기준본·지식 시각으로 소명 추적을 수행한다.

    Args: req 기준 마스터, 실행 시작 시각, 가공 캐시, 이전 추적 건.
    Returns: 검증한 추적 결과와 저장용 가공 캐시.
    Raises: DB 또는 AI 호출 오류를 상위 HTTP 처리에 전달한다.
    Side Effects: 읽기 전용 DB 조회와 AI 호출. 생성한 DB 연결을 항상 닫는다.
    """
    con = chat_db.open_readonly()
    try:
        return tracking.run(req.masterId, req.cache, req.openTracks, tracking.PgTrackStore(con, req.knowledgeAt), _ai())
    finally:
        con.close()


@router.post("/track")
async def track(req: TrackRequest):
    """원천 마스터 부재와 모델 출력 실패를 구분해 내부 추적 결과를 반환한다.

    Args: req 고정 마스터와 이전 캐시·추적 건. Returns: 추적 결과와 완성된 가공 캐시.
    Raises: HTTPException: 없는 마스터 404, 출력 길이·추출 계약 오류 502, 모델 사용 불가 503.
    Side Effects: 읽기 전용 DB 조회와 모델 호출. 결과 저장은 백엔드가 수행하며 실패한 부분 결과는 반환하지 않는다.
    """
    try:
        return await _call(_track, req)
    except tracking.MasterNotFoundError:
        raise HTTPException(status_code=404, detail="요청한 확정 마스터를 찾을 수 없습니다.") from None
    except llm.ModelOutputLimitError:
        raise HTTPException(status_code=502, detail="INSIGHT_OUTPUT_LIMIT: 모델 출력 한도에 도달해 인사이트 분석을 완료하지 못했습니다.") from None
    except ValueError:
        raise HTTPException(status_code=502, detail="INSIGHT_MODEL_RESULT_INVALID: 모델 결과를 검증하지 못해 분석을 완료하지 못했습니다.") from None
