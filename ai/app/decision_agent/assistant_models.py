"""업무 조회·초안·임시 보고서 준비 Agent의 입력·native Tool·관찰·종료 계약."""
from __future__ import annotations

from typing import Annotated, Any, Literal
from decimal import Decimal
import json

from pydantic import ConfigDict, Field, StrictInt, StrictStr, field_validator, model_validator

from .models import ContractModel, Identifier


class ConversationTurn(ContractModel):
    """사실 근거로 사용하지 않는 제한된 사용자·assistant 대화 문맥."""

    role: Literal["user", "assistant"]
    content: StrictStr = Field(min_length=1, max_length=2000)


class AssistantContext(ContractModel):
    """Spring 권한 검사 후 전달한 고정 기준. 모델이 이 값을 바꾸는 인자를 제공하지 않는다."""

    masterId: Identifier
    masterLabel: StrictStr = Field(min_length=1, max_length=700)
    year: StrictInt = Field(ge=2000, le=9999)
    baseMonth: StrictInt = Field(ge=1, le=12)
    analysisId: Identifier | None
    revision: StrictInt | None = Field(ge=1)
    asOf: StrictStr = Field(min_length=1, max_length=64)


class WorkspaceContext(ContractModel):
    """같은 기준의 보고서 편집 의도. 이전 설명은 새 조회를 대체하는 근거가 아니다."""

    reportTitle: StrictStr = Field(min_length=1, max_length=300)
    previousSummary: StrictStr | None = Field(default=None, max_length=1000)
    openQuestions: list[Annotated[StrictStr, Field(min_length=1, max_length=400)]] = Field(default_factory=list, max_length=6)
    intent: Literal["CREATE", "REFINE", "CONTINUE"]
    originalRequest: StrictStr | None = Field(default=None, max_length=2000)
    previousInputs: dict[str, Any] | None = None
    reportScope: list[Annotated[StrictStr, Field(min_length=1, max_length=400)]] = Field(default_factory=list, max_length=12)
    requiredTools: list[Literal[
        "company_pnl", "organization_pnl", "profit_drivers", "pnl_waterfall", "monthly_pnl",
        "report_item_breakdown", "approved_explanations", "explanation_overview", "explanation_detail",
        "explanation_trends", "historical_explanations", "financial_trends", "workflow_status", "goal_preview", "scenario_preview", "scenario_simulate",
        "submission_versions", "submission_comparison", "work_items", "analysis_context", "review_request_draft",
    ]] = Field(default_factory=list, max_length=21, description="현재 보고서에서 다시 확인할 도구 범위. 과거 숫자나 실행 인자를 제공하지 않는다.")

    @model_validator(mode="after")
    def validate_previous_inputs(self) -> "WorkspaceContext":
        """이전 가정 입력을 제한된 JSON 문맥으로만 받아 근거 원장과 분리한다.

        Args: self 서버가 제공한 보고서 편집 문맥.
        Returns: 숫자·필드를 바꾸지 않은 문맥.
        Raises: ValueError: 이전 입력이 유효한 JSON이 아니거나 바이트 상한을 넘은 경우.
        Side Effects: 메모리에서 JSON 크기만 검사한다. 이전 입력을 승인·검증하거나 계산하지 않는다.
        """
        if len(set(self.requiredTools)) != len(self.requiredTools):
            raise ValueError("보고서 재조회 도구는 중복할 수 없습니다.")
        if self.previousInputs is not None:
            try:
                size = len(json.dumps(self.previousInputs, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode())
            except (TypeError, ValueError) as error:
                raise ValueError("이전 가정 입력은 유효한 JSON 문맥이어야 합니다.") from error
            if size > 12000:
                raise ValueError("이전 가정 입력의 문맥 상한을 초과했습니다.")
        return self


class AssistantRequest(ContractModel):
    """대화 요청과 모델·그래프 상태에 넣지 않을 단기 capability."""

    message: StrictStr = Field(min_length=1, max_length=2000)
    history: list[ConversationTurn] = Field(max_length=8)
    context: AssistantContext
    toolAccessToken: StrictStr = Field(min_length=16, max_length=2048, repr=False)
    workspace: WorkspaceContext | None = None


class NoArguments(ContractModel):
    """임의 scope·SQL·URL 입력을 거부하는 빈 인자 계약."""


class DriverArguments(ContractModel):
    """계획 대비 손익 차이 순위의 표시 개수."""

    limit: StrictInt = Field(default=5, ge=1, le=10, description="계획 대비 영업이익 차이 표시 개수. 차이의 크기는 인과 원인이나 개선 가능액이 아니다.")


class OrganizationArguments(ContractModel):
    """서버가 고정 조직 안에서 추가 검증할 선택 조직 ID."""

    organizationId: Identifier | None = Field(default=None, description="생략하면 고정 마스터의 모든 허용 조직을 한 번에 조회한다. 특정 조직만 필요할 때 기존 관찰에서 읽은 조직 ID를 사용한다.")


class ExplanationArguments(OrganizationArguments):
    """고정 원천의 실제 승인 소명을 표본 캐시 없이 페이지로 읽는다."""

    limit: StrictInt = Field(default=50, ge=1, le=100)
    offset: StrictInt = Field(default=0, ge=0, le=10000, description="선택 조직의 실제 소명 페이지 시작 위치. hasMore이면 nextOffset을 사용한다.")


class MonthlyPnlArguments(ContractModel):
    """선택한 고정 기준월만 조회하며 기간·권한 범위를 임의 변경하지 않는 인자."""

    organizationId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]*$", max_length=100,
                                             description="기존 관찰의 조직 ID. 생략하면 허용 조직 전체를 조회한다.")


class ReportItemArguments(MonthlyPnlArguments):
    """보고 항목별 동일 제출본 계획·전망 비교를 읽을 선택 조건."""

    reportItemId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]*$", max_length=100,
                                           description="기존 근거 facts.reportItemId에서 읽은 보고 항목 ID. 임의 계정 ID를 입력하지 않는다.")
    offset: StrictInt = Field(default=0, ge=0, le=1000000)
    limit: StrictInt = Field(default=50, ge=1, le=200)


class ReportTemplatesArguments(ContractModel):
    """저장된 보고서 자료 틀의 식별자·버전·블록 목록을 페이지로 조회한다."""

    limit: StrictInt = Field(default=10, ge=1, le=20)
    cursor: StrictStr | None = Field(default=None, min_length=1, max_length=500,
                                     description="앞선 report_templates의 nextCursor를 그대로 사용한다. 임의로 만들지 않는다.")


class ReportPreviewArguments(ContractModel):
    """앞선 자료 틀 목록에서 확인한 버전을 고정 기준으로 채울 인자."""

    templateId: StrictStr = Field(pattern=r"^[1-9][0-9]{0,18}$",
                                   description="이번 실행의 report_templates에서 읽은 templateId.")
    version: StrictInt = Field(ge=1, le=2147483647, description="동일 목록 항목의 version. 최신 버전으로 생략하거나 임의 변경하지 않는다.")
    blockId: StrictStr | None = Field(default=None, min_length=1, max_length=64,
                                      description="생략하면 자료 틀 전체. 특정 블록은 같은 자료 틀 목록에서 확인한 blockId만 지정한다.")


class ReportExportArguments(ContractModel):
    """이번 실행의 성공한 보고서 미리보기만 임시 XLSX로 준비한다."""

    previewObservationId: StrictStr = Field(pattern=r"^obs-[1-9][0-9]*$", max_length=100,
                                             description="이번 실행에서 성공한 report_preview의 관찰 id. 이전 대화의 ID·직접 입력한 틀·기간을 사용하지 않는다.")


class ExplanationOverviewArguments(ContractModel):
    """고정 기준월의 전사 소명 분류·검토 현황과 페이지 상세를 읽는다."""

    comparison: Literal["ACTUAL_VS_PLAN", "ACTUAL_VS_PREVIOUS", "ESTIMATE_VS_PREVIOUS", "ESTIMATE_VS_PLAN"] = Field(
        default="ACTUAL_VS_PLAN", description="질문의 실제 비교 기준. 미지정이면 기준월 실적 대비 계획. 추정 질문은 ESTIMATE 비교를 명시하고 응답의 itemYear/itemMonth를 확인한다. 다른 비교를 합산하지 않는다.")
    organizationId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$",
                                             description="기존 관찰에서 확인한 조직 ID. 상세 필터이며 응답의 전사 합계 범위를 읽는다.")
    offset: StrictInt = Field(default=0, ge=0, le=10000)
    limit: StrictInt = Field(default=10, ge=1, le=20)


class ExplanationDetailArguments(ContractModel):
    """이번 실행에서 확인한 소명의 회신 이력과 원천 근거 페이지를 읽는다."""

    explanationId: StrictStr = Field(pattern=r"^[1-9][0-9]{0,18}$", description="이번 실행 approved_explanations·explanation_overview·explanation_trends에서 실제 읽은 explanationId.")
    offset: StrictInt = Field(default=0, ge=0, le=1000000)
    limit: StrictInt = Field(default=10, ge=1, le=20)


class ExplanationTrendsArguments(ContractModel):
    """고정 기준일까지의 월별 승인 소명을 동일 비교·조직·보고 항목으로 읽는다."""

    organizationId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$")
    reportItemId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$")
    comparison: Literal["ACTUAL_VS_PLAN", "ACTUAL_VS_PREVIOUS", "ESTIMATE_VS_PREVIOUS", "ESTIMATE_VS_PLAN"] = "ACTUAL_VS_PLAN"
    months: StrictInt = Field(default=12, ge=1, le=36, description="고정 월을 포함해 뒤로 읽을 월 수. 기간별 자료 누락과 현재 페이지 상한을 확인한다.")
    offset: StrictInt = Field(default=0, ge=0, le=1000000)
    limit: StrictInt = Field(default=50, ge=1, le=100)


class HistoricalExplanationArguments(OrganizationArguments):
    """현재 재무 기준과 분리한 과거 승인 소명·검토 의견의 기간·페이지 조회."""

    sourceType: Literal["MONTHLY", "ANNUAL_PLAN", "ALL_CONFIRMED"] = Field(default="MONTHLY", description="월별 확정 원천(기본), 연간 확정 계획 원천만, 또는 두 확정 원천 모두. 모든 승인·확정 소명을 검토할 때 ALL_CONFIRMED를 선택하며 미확정·미수락은 포함하지 않는다.")
    reportItemId: Identifier | None = None
    endMonth: StrictStr | None = Field(default=None, pattern=r"^[2-9][0-9]{3}-(?:0[1-9]|1[0-2])$", description="선택한 과거 조회 마지막 월. 기본값은 현재 기준월이며 미래 월은 서버가 거부한다.")
    months: StrictInt = Field(default=36, ge=1, le=60)
    offset: StrictInt = Field(default=0, ge=0, le=1000000)
    limit: StrictInt = Field(default=50, ge=1, le=100)


class FinancialTrendsArguments(OrganizationArguments):
    """고정 기준월 이하의 조직별 월간 확정 손익과 당시 고정 계획을 조회한다."""

    endMonth: StrictStr | None = Field(default=None, pattern=r"^[2-9][0-9]{3}-(?:0[1-9]|1[0-2])$", description="선택한 과거 조회 마지막 월. 기본값은 현재 기준월이며 미래 월은 서버가 거부한다.")
    months: StrictInt = Field(default=36, ge=1, le=60)
    offset: StrictInt = Field(default=0, ge=0, le=1000000)
    limit: StrictInt = Field(default=50, ge=1, le=200)


class WorkflowStatusArguments(ContractModel):
    """선택 기준월의 조직 제출·요청·회신·검토 상태를 읽는다."""

    organizationId: StrictStr | None = Field(default=None, pattern=r"^[1-9][0-9]{0,18}$")


ScenarioDecimal = Annotated[StrictStr, Field(pattern=r"^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$", max_length=25)]


class ScenarioAssumption(ContractModel):
    """사용자가 제공한 가정만 계산기에 전달하며 검증 완료나 실현 효과로 승격하지 않는다."""

    id: Identifier
    organizationId: StrictStr = Field(pattern=r"^[1-9][0-9]{0,18}$")
    title: StrictStr = Field(min_length=1, max_length=200)
    type: Literal["NET_PROFIT", "REVENUE"]
    amountEok: ScenarioDecimal
    contributionMarginPercent: Annotated[StrictStr, Field(pattern=r"^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,6})?$", max_length=23)] | None = None
    implementationCostEok: ScenarioDecimal
    embeddedEffectEok: ScenarioDecimal
    recognitionMonth: StrictInt = Field(ge=1, le=24)
    category: Literal["OPERATIONS", "PROCUREMENT", "REVENUE", "HEADCOUNT", "RND", "UNKNOWN"]
    duplicateGroup: StrictStr = Field(max_length=100)
    assumptionNote: StrictStr = Field(min_length=1, max_length=1000)

    @model_validator(mode="after")
    def validate_amounts(self) -> "ScenarioAssumption":
        """가정 금액과 매출 유형의 공헌이익률 계약을 검증한다.

        Args: self 형식 검증을 통과한 사용자 가정.
        Returns: 원문 십진 문자열을 그대로 가진 가정.
        Raises: ValueError: 양수가 아닌 금액·유형과 맞지 않는 공헌이익률.
        Side Effects: 없음. 금액 환산과 효과 계산은 Spring 계산기만 수행한다.
        """
        if Decimal(self.amountEok) <= 0:
            raise ValueError("가정 금액은 양수여야 합니다.")
        if self.type == "REVENUE" and (self.contributionMarginPercent is None or Decimal(self.contributionMarginPercent) > 100):
            raise ValueError("매출 가정에는 범위 안의 공헌이익률이 필요합니다.")
        if self.type == "NET_PROFIT" and self.contributionMarginPercent is not None:
            raise ValueError("순이익 효과 가정에는 공헌이익률을 지정하지 않습니다.")
        return self


class ScenarioSimulationArguments(ContractModel):
    """저장 분석 없이 사용자 가정을 기존 계산기로 검증하는 입력."""

    targetProfitEok: ScenarioDecimal
    targetYear: StrictInt = Field(ge=2000, le=9999)
    protectedCategories: list[Literal["HEADCOUNT", "RND"]] = Field(max_length=2)
    candidates: list[ScenarioAssumption] = Field(min_length=1, max_length=10)

    @model_validator(mode="after")
    def validate_inputs(self) -> "ScenarioSimulationArguments":
        """양수 목표·중복 후보·중복 보호 조건을 계산 전 거부한다.

        Args: self 형식 검증된 가정 시나리오.
        Returns: 금액을 바꾸지 않은 시나리오.
        Raises: ValueError: 양수가 아닌 목표·중복 식별자·보호 조건.
        Side Effects: 없음. 승인·저장·조회·금액 계산은 수행하지 않는다.
        """
        if Decimal(self.targetProfitEok) <= 0:
            raise ValueError("영업이익 목표는 양수여야 합니다.")
        if len(self.protectedCategories) != len(set(self.protectedCategories)):
            raise ValueError("보호 조건이 중복됐습니다.")
        if len(self.candidates) != len({item.id for item in self.candidates}):
            raise ValueError("가정 후보 ID가 중복됐습니다.")
        return self


class VersionArguments(ContractModel):
    """허용된 제출 버전 목록을 조회할 조직."""

    organizationId: Identifier


class ComparisonArguments(VersionArguments):
    """앞선 목록 Tool에서 확인한 비교 제출 ID. 범위 검증은 Spring이 수행한다."""

    baseSubmissionId: Identifier


class ScenarioArguments(ContractModel):
    """저장된 후보 중 시뮬레이션할 ID. 새 금액·가정·후보를 입력하지 않는다."""

    candidateIds: list[Identifier] | None = Field(default=None, max_length=100)


class DraftArguments(ContractModel):
    """저장된 후보 또는 가설에서 요청 화면에 전달할 초안의 출처."""

    sourceKind: Literal["candidate", "hypothesis"]
    sourceId: Identifier


class GoalPreviewArguments(ContractModel):
    """저장하지 않는 영업이익 목표 비교의 억 원 단위 입력."""

    targetProfitEok: StrictStr = Field(
        pattern=r"^(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$",
        description="사용자가 명시한 영업이익 목표의 억 원 단위 십진 문자열. 900억원은 '900'. 양수·소수 여덟 자리까지, 쉼표·단위·지수·부호 금지. 저장 없이 기존 연간 전망과 비교한다.")
    targetYear: StrictInt = Field(ge=2000, le=9999, description="사용자가 목표에 명시한 연도. 목표 연도를 명시하지 않은 경우에만 context.year를 사용한다. 선택 마스터와 다르면 임의로 기준 연도로 바꾸지 않는다.")

    @field_validator("targetProfitEok")
    @classmethod
    def positive_target(cls, value: str) -> str:
        """형식 검사를 통과한 목표가 최소 원 단위의 양수인지 확인한다.

        Args: value 억 원 단위 문자열.
        Returns: 계산하거나 반올림하지 않은 입력 문자열.
        Raises: ValueError: 목표가 양수가 아닌 경우.
        Side Effects: 없음. 금액 환산과 차이 계산은 Spring만 수행한다.
        """
        if Decimal(value) <= 0:
            raise ValueError("영업이익 목표는 양수여야 합니다.")
        return value


class ObservationDetailArguments(ContractModel):
    """이번 실행에서 이미 성공한 원문의 제한된 페이지를 다시 읽는다."""

    observationId: Identifier
    path: StrictStr = Field(pattern=r"^/data(?:/.*)?$", max_length=1000)
    offset: StrictInt = Field(default=0, ge=0, le=10000)
    limit: StrictInt = Field(default=5, ge=1, le=10)


class PlannedRequirement(ContractModel):
    """사용자 요청의 실제 부분 인용에 연결한 확인 항목."""

    id: Identifier
    requestQuote: StrictStr = Field(min_length=1, max_length=500)
    question: StrictStr = Field(min_length=1, max_length=400)


class AnalysisPlan(ContractModel):
    """모델이 조회 전에 선언하며 같은 실행 동안 변경하지 않는 요구 항목."""

    requirements: list[PlannedRequirement] = Field(min_length=1, max_length=6)


class GroundedFinding(ContractModel):
    """사실·해석·가설을 구분하고 각 문장의 실제 근거를 선택한다."""

    id: Identifier
    kind: Literal["FACT", "INTERPRETATION", "HYPOTHESIS"]
    text: StrictStr = Field(min_length=1, max_length=700, description="연결한 근거가 뒷받침하는 판단 하나를 한국어로 쓴다. 숫자가 없는 실제 조직명은 정확히 쓰고 비교 기준을 명시한다. 금액·비율·순번·날짜는 쓰지 않는다. 숫자 포함 조직명만 '해당 조직'으로 표현하고 이름 필드를 citationIds에 포함한다. 일부 조직의 결과를 전체로 일반화하거나 같은 문장을 반복하지 않는다.")
    citationIds: list[Identifier] = Field(min_length=1, max_length=4, description="실제 citationOptions ID를 하나 이상 네 개 이하 선택한다. 빈 배열은 금지다. 근거 없는 제안·확인 요청은 findings에 넣지 않고 requirement의 missingInformation·followUpQuestion에 작성한다.")
    uncertainty: StrictStr | None = Field(default=None, min_length=1, max_length=400)


class RequirementResolution(ContractModel):
    """계획한 항목마다 답한 근거 또는 아직 부족한 자료와 확인 질문을 기록한다."""

    id: Identifier
    status: Literal["ANSWERED", "NEEDS_INPUT", "UNSUPPORTED"]
    findingIds: list[Identifier] = Field(default_factory=list, max_length=8, description="실제 작성한 finding ID만 사용한다. ANSWERED는 하나 이상 필요하다. 근거 없는 미해결 항목은 빈 배열을 사용할 수 있다.")
    missingInformation: StrictStr | None = Field(default=None, min_length=1, max_length=400, description="ANSWERED이면 null. 미해결이면 필요한 자료·조건을 구체적으로 쓴다. 아직 조회하지 않은 자료를 존재하지 않는다고 단정하지 않는다.")
    followUpQuestion: StrictStr | None = Field(default=None, min_length=1, max_length=400, description="ANSWERED이면 null. 미해결이면 사용자가 제공할 구체적인 값·문서·시점을 요청한다. 우선순위 추천처럼 사용자가 판단을 요청한 질문을 그대로 되묻지 않는다. 이 질문에는 인용이 없어도 된다.")


class ReportIssue(ContractModel):
    """검증된 사실·검토 초안·실제 조직 소명을 하나의 핵심 논점으로 연결한다."""

    id: Identifier
    title: StrictStr = Field(min_length=1, max_length=120, description="논점의 핵심을 짧게 쓴다. 금액·비율·날짜를 새로 쓰지 않으며 연결한 사실의 범위를 넘지 않는다.")
    factFindingIds: list[Identifier] = Field(min_length=1, max_length=3, description="이 논점의 확인된 사실에 해당하는 FACT finding ID만 선택한다.")
    opinionFindingId: Identifier | None = Field(default=None, description="근거를 검토한 AI 기획 의견 초안인 INTERPRETATION finding ID. 실제 기획팀 결정으로 표현하지 않는다. 의견 근거가 부족하면 null.")
    explanationIds: list[Identifier] = Field(default_factory=list, max_length=3, description="현재 관찰의 explanationOptions에 있는 실제 소명 ID. 이 논점의 사실 또는 검토 초안에서 해당 회신·검토 의견의 citation ID를 실제로 인용해야 한다. 관련 소명이 없으면 빈 배열.")


class GroundedFinish(ContractModel):
    """질문별 요약과 근거가 연결된 설명·미해결 항목을 담는 종료 제안."""

    summary: StrictStr = Field(min_length=1, max_length=1000, description="findings를 종합한 핵심 판단과 미해결 사항. 숫자·금액·비율·날짜를 쓰지 않는다. 목표액은 '요청한 목표', 숫자 포함 이름은 '해당 조직'으로 표현한다. 실제 숫자는 화면의 목표 비교와 조직 표에 자동 표시된다.")
    findings: list[GroundedFinding] = Field(max_length=8)
    requirements: list[RequirementResolution] = Field(min_length=1, max_length=6)
    issues: list[ReportIssue] = Field(default_factory=list, max_length=3, description="보고서의 중요한 논점을 우선순위대로 최대 세 개 선정한다. 사실·조직 회신·AI 기획 검토 초안을 연결하며 같은 설명을 반복하지 않는다. 확인된 사실이 없으면 빈 배열.")
    nextActions: list[Literal["OPEN_DISCOVERY", "OPEN_SCENARIOS", "OPEN_WORKFLOW"]] = Field(default_factory=list, max_length=3)


class ProseRepairUpdate(ContractModel):
    """서버가 허용한 설명 필드 한 곳의 모델 작성 대체 문장."""

    path: StrictStr = Field(min_length=1, max_length=80)
    text: StrictStr = Field(min_length=1, max_length=1000, description="해당 필드의 의미와 근거를 유지하되 숫자·금액·비율 표현 없이 다시 쓴다. 실제 수치는 이미 연결된 인용에서 확인하며 임의 금액이나 새 사실을 추가하지 않는다.")


class ProseRepair(ContractModel):
    """숫자 검증에 실패한 설명만 고치는 로컬 도구 계약."""

    updates: list[ProseRepairUpdate] = Field(min_length=1, max_length=8)


class Citation(ContractModel):
    """이번 실행의 성공 관찰 scalar에 대한 정확한 인용."""

    observationId: Identifier
    path: StrictStr = Field(max_length=1000)
    quote: StrictStr = Field(min_length=1, max_length=2000)


class FinishAnswer(ContractModel):
    """모델의 정성 답변과 출처·수동 화면 이동 제안."""

    summary: StrictStr = Field(min_length=1, max_length=2000)
    citations: list[Citation] = Field(max_length=32)
    nextActions: list[Literal["OPEN_DISCOVERY", "OPEN_SCENARIOS", "OPEN_WORKFLOW"]] = Field(max_length=3)


class FinishSelection(ContractModel):
    """모델이 문장·숫자·경로를 생성하지 않고 실제 근거 ID만 선택하는 native 종료 계약."""

    citationIds: list[Identifier] = Field(max_length=12, description="이번 대화 ToolMessage의 citationOptions에 있는 id만 선택한다. 숫자·quote·JSON pointer·자유 문장을 작성하지 않는다. 사용자가 물은 지표와 조직에 해당하는 근거를 고른다.")
    answerStyle: Literal["RESULT", "NEEDS_INPUT"] = Field(default="RESULT", description="자료가 있으면 RESULT, 추가 기준·자료가 필요하면 NEEDS_INPUT. 정성 안내 문장은 코드가 구성한다.")
    nextActions: list[Literal["OPEN_DISCOVERY", "OPEN_SCENARIOS", "OPEN_WORKFLOW"]] = Field(default_factory=list, max_length=3, description="필요할 때만 제안할 업무 화면. 저장·발송·승인을 실행하지 않는다.")


class ObservationBasis(ContractModel):
    """Spring이 반환한 조회 시점·고정 범위. 추가 출처 메타데이터는 그대로 보존한다."""

    model_config = ConfigDict(extra="allow")
    masterId: Identifier
    year: StrictInt = Field(ge=2000, le=9999)
    baseMonth: StrictInt = Field(ge=1, le=12)
    analysisId: Identifier | None
    revision: StrictInt | None = Field(ge=1)
    capturedAt: StrictStr = Field(min_length=1, max_length=64)
    comparisonBasis: StrictStr = Field(min_length=1, max_length=2000)


class ToolObservation(ContractModel):
    """원문 그대로 반환할 Spring 실행 기록. AI가 합성한 오류와 구분한다."""

    id: Identifier
    tool: StrictStr = Field(min_length=1, max_length=100)
    label: StrictStr = Field(min_length=1, max_length=700)
    status: Literal["SUCCESS", "ERROR"]
    basis: ObservationBasis
    data: Any
    warnings: list[StrictStr] = Field(max_length=30)


ARGUMENT_MODELS = {
    "analysis_context": NoArguments, "company_pnl": NoArguments, "profit_drivers": DriverArguments,
    "organization_pnl": OrganizationArguments, "pnl_waterfall": NoArguments,
    "approved_explanations": ExplanationArguments, "submission_versions": VersionArguments,
    "submission_comparison": ComparisonArguments, "scenario_preview": ScenarioArguments,
    "work_items": NoArguments, "review_request_draft": DraftArguments,
    "goal_preview": GoalPreviewArguments,
    "observation_detail": ObservationDetailArguments,
    "monthly_pnl": MonthlyPnlArguments,
    "report_item_breakdown": ReportItemArguments,
    "report_templates": ReportTemplatesArguments,
    "report_preview": ReportPreviewArguments,
    "report_export": ReportExportArguments,
    "explanation_overview": ExplanationOverviewArguments,
    "explanation_detail": ExplanationDetailArguments,
    "explanation_trends": ExplanationTrendsArguments,
    "historical_explanations": HistoricalExplanationArguments,
    "financial_trends": FinancialTrendsArguments,
    "workflow_status": WorkflowStatusArguments,
    "scenario_simulate": ScenarioSimulationArguments,
}
TOOL_DESCRIPTIONS = {
    "analysis_context": "선택된 저장 analysis의 목표·후보·기존 계산이 질문에 필요한 경우 읽는다. context의 master·연도·기준월은 이미 고정되어 있으므로 단순 기준 재확인용 선행 조회로 쓰지 않는다. 저장 분석 없는 목표 비교는 goal_preview를 직접 사용한다.",
    "company_pnl": "고정 master의 전사 연간 전망·계획 차이와 업무 API의 지표별 증감·유불리 판정을 조회한다. 질문의 미해결 항목에 필요한 추가 근거를 판단한다. 비용 증가를 이익 개선으로 해석하지 않는다.",
    "profit_drivers": "계획 대비 영업이익 차이가 큰 상위 항목을 요약 조회한다. 전체 항목의 PLAN·연간 전망 표를 제공하지 않으므로 전체 보고 항목별 계획·전망·차이 요청은 report_item_breakdown을 선택한다. 절댓값이 큰 차이는 큰 미달일 수도 있으며 개선 순위가 아니다. 차이는 인과 원인이나 개선 가능액이 아니다.",
    "organization_pnl": "organizationId를 생략하면 모든 허용 조직의 손익·계획 대비 OP 차이·증감·유불리·순위를 한 번에 조회한다. signed 순위는 OP 차이 내림차순, absolute 순위는 절댓값순이다. 원인·개선 가능성은 이 수치만으로 단정하지 말고 필요한 소명이나 상세 근거를 추가로 확인한다.",
    "monthly_pnl": "선택한 마스터의 고정 기준월 손익을 조회한다. 연간 전망이 아닌 period=MONTH이며 company는 전사, organizations.columns/summary는 허용 또는 선택 조직이다. organizations.total은 전사 합계여서 조직 필터의 합계로 쓰지 않는다. 임의 다른 월·연도 조회나 시계열 전체 조회는 아니다.",
    "report_item_breakdown": "보고 항목별 전체 비교표가 필요할 때 선택한다. 조직×보고 항목의 연간 전망·동일 제출본 PLAN·차이·이익 영향을 읽으며 organizationId/reportItemId를 생략하면 고정 마스터의 전체 허용 범위를 조회한다. limit은 최대 200이며 total·offset·hasMore·nextOffset으로 모든 페이지를 이어 읽을 수 있다. profit_drivers의 상위 차이 요약만으로 이 표를 대신하지 않는다. Home의 확정 연간 계획 비교와 기준이 다르므로 수치를 합치지 않는다. facts.reportItemId는 보고 항목 ID이며 개별 원장 계정행이 아니다. 원인이나 절감 가능액은 이 차이만으로 확정하지 않는다.",
    "report_templates": "기존 보고서 API에서 자료 틀의 실제 templateId·version·이름·블록 목록을 조회한다. nextCursor가 있으면 다음 페이지가 있다. blocksTruncated가 true이면 표시된 블록 목록은 일부이므로 전체라고 주장하지 않는다. 적합한 틀이 확인되면 report_preview로 채운다. 여러 틀 중 선택 근거가 없으면 사용자에게 선택을 요청하고 임의의 ID·버전·블록을 만들지 않는다.",
    "report_preview": "이번 실행의 report_templates에서 확인한 자료 틀·버전을 기존 보고서 API로 채운다. master·연월은 서버가 고정하고, 보고서 API의 원천 기준과 다르면 오류로 중단한다. 현재 기준의 구조형 표와 계획·전월 비교를 지원하며 저장 SQL/metricId·다른 기간·다기간 블록은 Agent 경로에서 제한될 수 있다. 오류가 난 블록을 지원한다고 말하지 말고 해당 자료 틀·블록 선택을 확인한다. 자료 틀 저장·수정은 하지 않으며 미리보기 성공만으로 파일이 준비됐다고 말하지 않는다. 파일 요청은 성공한 관찰 id로 report_export를 호출한다.",
    "report_export": "이번 실행의 성공한 report_preview와 동일한 기준·틀·블록으로 기존 XLSX 내보내기 API를 실행하고 임시 다운로드 자료를 준비한다. 결과의 ready=true일 때만 다운로드 가능하다고 안내한다. artifactId·만료 시각·파일 정보는 실제 응답에서 확인한다. DB 저장·외부 발송·승인은 하지 않으며 파일 링크나 ID를 직접 만들지 않는다. PDF 생성은 이 도구의 지원 범위가 아니다.",
    "explanation_overview": "기존 전사 소명 API의 비교별 Gap·수락 소명·분류·수락 전 현황을 읽는다. 전사 summary/categoryTotals와 선택 조직 상세 범위를 구분한다. itemYear/itemMonth/itemScenario가 소명 대상 기간이며 추정 비교는 기준월 다음 월일 수 있다. hasApplicablePeriod=false이면 대상 기간이 없는 것이며 자료 누락으로 단정하지 않는다. hasMore이면 nextOffset으로 페이지를 더 읽을 수 있으며 observation_detail은 현재 페이지 원문만 확장한다. matchesGapTotal=true만으로 분류가 완료됐다고 판단하지 말고 summary의 unclassifiedAcceptedCount·reviewingCount·fullyClassified를 확인한다. categoryTotals의 subtotal=true는 상위 합계이므로 하위 분류와 다시 합산하지 않는다. Gap 단순 합계는 영업이익 영향·개선 가능액이 아니며 reviewing은 미회신 확정이 아니다. 분류 제안은 확정 분류가 아니고 다기간 추세·반복 원인 분석을 수행한 자료도 아니다.",
    "pnl_waterfall": "고정 master 손익의 워터폴 구성과 비교 기준을 조회한다.",
    "approved_explanations": "선택 조직의 승인 소명을 offset/limit 페이지로 읽는다. 조직 ID 생략 시 고정 마스터의 허용 조직 전체다. total은 선택 범위의 전체 건수이고 items는 현재 페이지다. hasMore이면 nextOffset으로 이어 읽는다. 저장된 조사 표본을 재사용하지 않고 현재 고정 원천의 실제 전체 건수를 반환한다. items.organizationId와 facts의 항목·기간을 분석 대상과 대조하고 label이 아닌 text의 실제 회신에서 사유를 읽는다. 소명 승인 자체를 개선액 검증이나 새 과제 승인으로 해석하지 않는다. observation_detail은 이미 반환된 원문만 확장한다.",
    "submission_versions": "조직의 승인된 과거 제출 목록을 읽는다. 비교하려면 먼저 이 도구로 base ID를 확인한다.",
    "submission_comparison": "앞선 submission_versions에서 확인한 과거 제출과 고정 제출을 비교한다.",
    "scenario_preview": "선택 analysis의 기존 후보만 Spring 계산기로 시뮬레이션한다. 새 금액 입력·저장은 없다.",
    "work_items": "선택 analysis의 요청·회신·검토·결정·후속 상태를 읽는다.",
    "review_request_draft": "저장된 candidate 또는 hypothesis로 사용자가 확인할 요청 화면 초안을 만든다. 저장·발송하지 않는다.",
    "goal_preview": "사용자가 명시한 영업이익 목표(억 원)와 목표 연도를 Spring 계산기로 기존 고정 연간 전망과 비교한다. targetYear는 필수이며 목표 연도가 기준과 다르면 계산하지 않는다. 기간 불일치는 해당 연도 마스터 선택 또는 목표 연도 확인이 필요한 미해결 항목이다. 저장·새 분석 생성은 없다. 목표 부족액·초과액·전망 기준 충족 여부를 반환하며 실적 달성으로 해석하지 않는다. 임의 목표를 만들지 않는다.",
    "observation_detail": "현재 실행의 SUCCESS 관찰에서 /data 아래 원문을 페이지로 읽는다. observationId와 availableDetails의 path를 사용한다. 배열은 limit개, 문자열은 limit×400자, 객체는 limit개 속성이다. nextOffset이 있으면 같은 원천·경로의 그 offset을 요청한다. 상세 도구 결과 자체를 다시 원천으로 삼지 않는다. DB·파일·URL 임의 조회는 불가능하다.",
    "explanation_detail": "이번 실행의 소명 조회에서 확인한 explanationId로 상세 회신·검토 이력·연결 근거를 읽는다. 원문 회신과 검토 결과를 구분하고 첨부 존재만으로 첨부 내용까지 확인했다고 말하지 않는다. 이전 대화의 ID나 임의 ID는 사용하지 않으며 페이지 상한과 각 근거의 기간을 확인한다.",
    "historical_explanations": "현재 손익 기준과 별도로 기준월 이하 과거 승인 소명과 실제 기획 검토 의견을 조회한다. sourceType=MONTHLY는 월별 확정 원천만, ANNUAL_PLAN은 연간 확정 PLAN 소명만, ALL_CONFIRMED는 둘 다다. 전체 소명 요청은 ALL_CONFIRMED, 연간 계획 근거 요청은 ANNUAL_PLAN을 선택한다. sourceMasterType·sourceMasterIds·sourceMasterSeqs·sourceYear를 보존하고 monthly periods와 annualPeriods를 섞지 않는다. 특정 연도 범위는 endMonth와 months로 정확히 지정한다. 현재 마스터의 제출본에 제한하지 않는다. 조직·항목·business기간·knowledgeAsOf와 수정본 정보를 확인하고 동일 사건·수정 이력을 현재 손익에 중복 합산하지 않는다. 전체 집계와 읽은 원문 페이지를 구분하며 모든 원문 요청은 nextOffset으로 이어 읽는다. 필요한 소명의 실제 explanationId로 explanation_detail을 호출한다.",
    "financial_trends": "endMonth와 months로 지정한 현재 기준월 이하의 월별 최신 확정본에서 조직별 실적 매출·비용·영업이익과 고정 연간 계획·차이를 조회한다. periods의 결측과 total/nextOffset을 확인하며 모든 조직·월의 시계열 요청은 페이지를 끝까지 읽는다. 임의로 누락 월을 0으로 대체하거나 현재 전망에 과거 금액을 더하지 않는다.",
    "explanation_trends": "고정 기준일 이전 월별 마스터의 승인 소명을 같은 비교 기준으로 조회한다. 기간별 마스터·대상 기간·누락과 페이지 상한을 확인한다. 같은 조직·보고 항목의 반복 회신과 같은 분류의 반복을 구분하고, 분류 반복만으로 동일 인과가 검증됐다고 말하지 않는다. 실제 소명 원문을 비교한 범위에서만 반복 원인을 해석하며 서로 다른 비교 Gap을 합산하지 않는다.",
    "workflow_status": "선택 기준월의 제출·소명 요청·회신·검토 상태를 기존 업무 서비스로 확인한다. 현재 업무 상태와 고정 재무 마스터의 시점을 구분한다. 실제 상태가 뒷받침할 때만 미회신·검토 대기라고 설명한다. 화면 이동은 사용자 확인용이며 요청 발송·승인·업무 변경을 수행하지 않는다.",
    "scenario_simulate": "사용자가 명시한 목표와 개선 가정을 저장 없이 Spring 계산기로 검증한다. 기존 analysis 선택은 필요 없다. 금액·공헌이익률·추가 비용·기반 전망 반영액·반영 월·보호 조건을 임의로 만들거나 누락 값을 영으로 채우지 않는다. 필요한 값이 없으면 확인 질문을 한다. 모든 후보는 ASSUMPTION이며 승인·검증 완료·실현 효과로 표현하지 않는다. 순효과·중복·보호 비용·기간 제외와 잔여 Gap은 계산기의 실제 응답만 사용한다.",
}
