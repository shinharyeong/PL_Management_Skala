"""VLM이 제안하고 사용자가 2단계에서 확인하는 블록 자료 명세(BlockSpec). 숫자 계산은 전부 data_select.py에 맡긴다.

이 명세는 '이 블록을 채우려면 기간을 몇 개 골라야 하는지, 조직을 몇 개까지/정확히 몇 개 골라야 하는지'를
2단계에서 한 번 판단해, 3단계(데이터 선택) 화면이 그 판단만큼만 선택지를 보여주게 하기 위한 것이다.
판단은 block_classify.classify_blocks()가 VLM으로 제안하고, 사용자가 2단계에서 확인(confirmed=True)한다.
"""
from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


PeriodMode = Literal["single", "compare", "trend"]
CompareBasis = Literal["plan", "mom", "yoy", "qoq", "previous_estimate"]
OrgMode = Literal["company", "single", "fixed_set", "select_n"]

COMPARE_LABEL = {"plan": "계획 대비", "mom": "전월 대비", "yoy": "전년 동월 대비", "qoq": "전분기 대비", "previous_estimate": "직전 추정 대비"}


class PeriodSpec(Strict):
    """이 블록이 필요로 하는 기간의 모양. single=기준 월 하나, compare=기준 월+비교 시점 하나, trend=여러 달 추이."""
    mode: PeriodMode = "single"
    compare_basis: CompareBasis | None = None      # mode == "compare" 일 때만
    trend_months: int | None = Field(default=None, ge=2, le=36)   # mode == "trend" 일 때만
    allow_user_shift: bool = False                  # 블록 자신의 글에 다른 날짜 근거가 있어 사용자가 직접 비교 시점을 바꿀 수 있는지

    @model_validator(mode="after")
    def _check(self) -> "PeriodSpec":
        if self.mode == "compare" and not self.compare_basis:
            raise ValueError("compare 모드는 compare_basis가 필요합니다")
        if self.mode == "trend" and not self.trend_months:
            raise ValueError("trend 모드는 trend_months가 필요합니다")
        if self.mode != "compare":
            object.__setattr__(self, "compare_basis", None)
        if self.mode != "trend":
            object.__setattr__(self, "trend_months", None)
        return self


class OrgSpec(Strict):
    """이 블록이 필요로 하는 조직 범위. company=전사(조직 선택 없음), single=정확히 1개, fixed_set=원본과 같은 고정 개수,
    select_n=사용자가 몇 개든 고를 수 있음(원본 행 수보다 많이 골라도 됨)."""
    mode: OrgMode = "company"
    min_count: int = Field(default=0, ge=0)
    max_count: int | None = Field(default=None, ge=1)     # None = 적재된 조직 전체까지 자유
    default_count: int = Field(default=0, ge=0)            # 원본 PDF에 보이던 행 수(참고 표시용, 상한 아님)

    @model_validator(mode="after")
    def _check(self) -> "OrgSpec":
        if self.mode == "company":
            object.__setattr__(self, "min_count", 0); object.__setattr__(self, "max_count", None)
        elif self.mode == "single":
            object.__setattr__(self, "min_count", 1); object.__setattr__(self, "max_count", 1)
        elif self.mode == "fixed_set" and self.max_count is None:
            raise ValueError("fixed_set 모드는 max_count가 필요합니다")
        return self


class BlockSpec(Strict):
    """블록 하나의 자료 조건. 2단계에서 제안·확인되어 블록에 저장되고, 3~5단계가 그대로 따른다."""
    period: PeriodSpec = Field(default_factory=PeriodSpec)
    org: OrgSpec = Field(default_factory=OrgSpec)
    needs_explanation: bool = False                        # 이 블록이 Gap 소명 사유를 참조하는지(예: '주요 원인' 칸)
    shares_scope_with: list[str] = Field(default_factory=list)   # 같은 자료 조건(기간·조직)을 공유하는 다른 블록 id
    confirmed: bool = False                                 # 담당자가 2단계에서 이 명세를 확인했는지


def default_spec() -> dict:
    """제안을 못 받았거나 검증에 실패했을 때 쓰는 가장 안전한 기본값(기준 월 하나, 조직 선택 없음)."""
    return BlockSpec().model_dump()
