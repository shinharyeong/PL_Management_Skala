"""전사 소명 인사이트 내부 API(backend 만 호출). 상태를 저장하지 않는다. 설계: docs/development/insight-pipeline.md"""
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import json

from ..chat import db as chat_db
from ..config import get_settings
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
    cache: dict = Field(default_factory=dict)          # 소명 id → {sha, version, fact, embedding, model} (backend 가 저장한 값)
    openTracks: list[dict] = Field(default_factory=list)  # 이전 마감에서 이어 확인할 추적 건(backend 가 저장한 결과)


def _ai() -> tracking.Ai:
    settings = get_settings()
    if not settings.openai_api_key:
        raise service.Unavailable("OpenAI 키가 없어 소명을 읽을 수 없습니다.")

    def extract(items):
        reply = llm.ask_json(settings, tracking.EXTRACT_SYSTEM, json.dumps(
            [{"id": i["id"], "text": i["text"], "baseMonth": i["month"]} for i in items], ensure_ascii=False), max_tokens=4000)
        return {str(x.get("id")): x for x in (reply.data or {}).get("items", []) if isinstance(x, dict)}

    def embed(texts):
        out, model = [], None
        for i in range(0, len(texts), service.MAX_EMBED_TEXTS):
            r = service.embed(texts[i:i + service.MAX_EMBED_TEXTS])
            out += r["vectors"]; model = r["model"]
        return model, out

    return tracking.Ai(extract=extract, embed=embed, compare=lambda pairs: service.compare(pairs)["results"],
                       explain=lambda facts, ev: service.explain(facts, ev))


def _track(req: TrackRequest) -> dict:
    con = chat_db.open_readonly()
    try:
        return tracking.run(req.masterId, req.cache, req.openTracks, tracking.PgTrackStore(con), _ai())
    finally:
        con.close()


@router.post("/track")
async def track(req: TrackRequest):
    """마스터 하나의 소명 주장 추적을 한 번 실행한다(읽기 전용 조회 + AI). 결과 저장은 backend 가 한다."""
    try:
        return await _call(_track, req)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))
