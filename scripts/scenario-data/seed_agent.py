#!/usr/bin/env python3
"""12월 합성 확정본으로 실제 Agent 조사와 미발송 DRAFT 한 건을 준비한다.

기본 실행은 계산 결과만 출력한다. --apply일 때만 공개 API를 호출하며 조직 요청 발송,
검토·추진 승인, 후보 금액 확정은 실행하지 않는다. 부모 실행자가 승인된 적재 이후 실행한다.
"""
from __future__ import annotations

import argparse
from datetime import datetime
from decimal import Decimal
import hashlib
import json
from pathlib import Path
from typing import Any

import scenario_model as model
from seed_reports import Api, encoded, save_result


PREFIX = model.LABEL
TITLE = PREFIX + " · 연간 손익 목표 검토"
MANIFEST = Path("/private/tmp/pl-agent-verification/scenario-2026/manifest.json")
PROTECTED = ["HEADCOUNT", "RND"]


def expected_financials() -> dict[str, Any]:
    """수정 확정 시나리오의 10개 조직·12개월 원 단위 손익과 목표를 계산한다.

    Args: 없음. Returns: 조직별 매출·비용·이익, 전사 이익, 이익보다 50억원 높은 목표.
    Raises: 모델 조직·항목 누락 시 KeyError. Side Effects: 없음; 천원 입력만 1000배한다.
    """
    organizations = {}
    for code, _ in model.ORGS:
        revenue = sum(model.amount(code, item, month, "실적", revised=True)
                      for item in model.ITEMS[:4] for month in range(1, 13)) * 1000
        cost = sum(model.amount(code, item, month, "실적", revised=True)
                   for item in model.ITEMS[4:] for month in range(1, 13)) * 1000
        organizations[code] = {"revenueWon": revenue, "costWon": cost, "profitWon": revenue - cost}
    profit = sum(item["profitWon"] for item in organizations.values())
    return {"organizations": organizations, "baselineProfitWon": profit,
            "targetProfitWon": profit + 50 * 100_000_000}


def request_template_drafts() -> dict[str, Any]:
    """현재 등록 API가 없는 제출 양식과 미발송 요청 문구의 차이를 명시한다.

    Args: 없음. Returns: API 지원 여부와 합성 검토용 문구 3종.
    Raises: 없음. Side Effects: 없음; request_template 저장·요청 생성·발송을 하지 않는다.
    """
    return {"registrationSupported": False, "registeredCount": 0,
            "reason": "request_template는 request_id·object_key·filename을 가진 제출 파일 메타데이터입니다. 현재 등록 API가 없고 설정 파일 하나를 다운로드하는 API만 있습니다.",
            "existingDownloadApi": "GET /api/v1/submission-template/file",
            "drafts": [
                {"kind": "MONTHLY_CLOSE", "title": "월간 마감", "text": f"[{PREFIX} · 합성 미발송 문구] 해당 월 실적과 잔여 기간 추정을 제출하고 계획 차이의 원인·금액·근거를 확인해 주세요."},
                {"kind": "DEFERRAL_CHECK", "title": "이연 확인", "text": f"[{PREFIX} · 합성 미발송 문구] OTT-2026-09-A의 최초 이연액, 월별 반영액, 남은 금액과 인식 일정을 정산 근거에 따라 확인해 주세요. 이미 반영한 효과는 다시 더하지 않습니다."},
                {"kind": "REVISED_SUBMISSION", "title": "수정 재제출", "text": f"[{PREFIX} · 합성 미발송 문구] 수정 사유와 변경 금액을 확인하고 새 제출 버전을 준비해 주세요. 기존 제출본과 소명·검토 이력은 보존합니다."},
            ]}


def analysis_payload(master_id: str, expected: dict[str, Any]) -> dict[str, Any]:
    """확정 마스터·목표·보호 비용이 명시된 분석 생성 입력을 만든다.

    Args: master_id 12월 확정 ID, expected 모델 계산. Returns: CreateRequest JSON.
    Raises: 없음. Side Effects: 없음; 효과 금액을 가설에 임의 배정하지 않는다.
    """
    return {"title": TITLE, "masterId": master_id, "targetProfitWon": str(expected["targetProfitWon"]),
            "protectedCategories": PROTECTED,
            "prompt": f"[{PREFIX} · 합성 시연] 2026년 12월 확정본의 조직별 계획 차이와 승인된 조직 소명·기획 검토 의견을 근거로 핵심 논점을 정리해 주세요. "
                      f"연간 영업이익 기준 {expected['baselineProfitWon']}원보다 50억원 높은 {expected['targetProfitWon']}원을 검토 목표로 삼습니다. "
                      "인력 감축과 R&D 축소는 제외합니다. 미디어 OTT 정산 완료와 AI사업부의 반복 매출 미달을 구분하고, 이미 확정된 실적이나 이연 반영액을 추가 개선 효과로 중복 계산하지 마세요. "
                      "이미 종료된 기간의 목표 달성이 불가능하면 그 한계를 밝히고 후속 조직 확인이 필요한 가설만 제시하세요. 발송·승인 없이 기획팀 검토 초안으로 남깁니다."}


def validate_analysis(analysis: dict[str, Any], payload: dict[str, Any], expected: dict[str, Any]) -> None:
    """API snapshot의 기간·출처·조직별 손익을 생성 모델과 전수 대조한다.

    Args: analysis 실제 응답, payload 생성 입력, expected 기대 금액.
    Returns: 없음. Raises: 기존 분석 변경·기간·조직·금액 불일치 시 ValueError.
    Side Effects: 없음; 불일치하면 실제 LLM 조사 전에 중단한다.
    """
    if any(analysis.get(key) != payload[key] for key in ("title", "prompt", "targetProfitWon")):
        raise ValueError("EXISTING_ANALYSIS_CHANGED")
    if set(analysis.get("protectedCategories") or []) != set(PROTECTED):
        raise ValueError("ANALYSIS_PROTECTION_CHANGED")
    if analysis.get("revision") != 1 or analysis.get("status") != "DRAFT" or analysis.get("candidates"):
        raise ValueError("ANALYSIS_ALREADY_CHANGED")
    snapshot = analysis.get("snapshot") or {}
    if (str(snapshot.get("masterId")) != payload["masterId"] or snapshot.get("year") != 2026
            or snapshot.get("baseMonth") != 12):
        raise ValueError("ANALYSIS_BASELINE_MISMATCH")
    organizations = snapshot.get("organizations") or []
    if len(organizations) != len(expected["organizations"]) or len(snapshot.get("sourceSubmissionIds") or []) != len(organizations):
        raise ValueError("ANALYSIS_ORGANIZATION_COUNT_MISMATCH")
    by_code = {item["code"]: item for item in organizations}
    if set(by_code) != set(expected["organizations"]):
        raise ValueError("ANALYSIS_ORGANIZATION_MISMATCH")
    for code, amounts in expected["organizations"].items():
        for key, value in amounts.items():
            if Decimal(str(by_code[code].get(key))) != Decimal(value):
                raise ValueError("ANALYSIS_AMOUNT_MISMATCH_" + code + "_" + key)
    if Decimal(str(snapshot.get("baselineProfitWon"))) != Decimal(expected["baselineProfitWon"]):
        raise ValueError("ANALYSIS_TOTAL_MISMATCH")


def ensure_analysis(api: Api, master_id: str, expected: dict[str, Any]) -> dict[str, Any]:
    """현재 사용자의 같은 합성 분석을 재사용하거나 공개 API로 한 건 생성한다.

    Args: api 인증 연결, master_id 명시된 12월 확정본, expected 계산 금액.
    Returns: 대사를 통과한 Analysis. Raises: 중복·원천·금액·API 오류.
    Side Effects: 조회 및 없는 분석 한 건 생성. 기존 분석은 수정하지 않는다.
    """
    baselines = api.call("GET", "/decision-agent/baselines?year=2026")["items"]
    found = [item for item in baselines if str(item["masterId"]) == master_id]
    if len(found) != 1 or found[0]["month"] != 12 or found[0]["sourceCount"] != len(model.ORGS):
        raise ValueError("EXPECTED_DECEMBER_MASTER_NOT_FOUND")
    summaries = api.call("GET", "/decision-agent/analyses")["items"]
    existing = [item for item in summaries if item["title"] == TITLE]
    if len(existing) > 1:
        raise ValueError("DUPLICATE_SCENARIO_ANALYSIS")
    payload = analysis_payload(master_id, expected)
    analysis = (api.call("GET", "/decision-agent/analyses/" + str(existing[0]["id"])) if existing
                else api.call("POST", "/decision-agent/analyses", payload))
    validate_analysis(analysis, payload, expected)
    return analysis


def ensure_research(api: Api, analysis: dict[str, Any], retry_discovery: bool = False) -> tuple[dict[str, Any], bool]:
    """저장된 같은 revision 조사를 재사용하고 없을 때 실제 discover를 한 번 실행한다.

    Args: api 인증 연결, analysis 대사된 분석, retry_discovery 실패 조사 명시 재시도. Returns: Research와 이번 호출 여부.
    Raises: revision 불일치·MODEL 외 fallback·실제 근거 없음·API 오류.
    Side Effects: 최대 한 번 실제 LLM 조사·근거 저장. 재시도 전 기존 실패 조사를 내용 해시별 JSON으로 보존한다.
    실제 응답도 검증 전에 감사 파일로 남기며 fallback을 성공으로 바꾸지 않는다.
    """
    path = "/decision-agent/analyses/" + str(analysis["id"])
    research = api.call("GET", path + "/research")
    if research is not None and (str(research.get("analysisId")) != str(analysis["id"])
                                 or research.get("revision") != analysis["revision"]):
        raise ValueError("RESEARCH_REVISION_MISMATCH")
    existing = (research or {}).get("discovery") or {}
    existing_steps = {step.get("key"): step.get("status") for step in existing.get("steps") or []}
    complete = existing.get("mode") == "MODEL" and all(existing_steps.get(key) == "COMPLETED"
               for key in ("reference_plan", "evidence_read", "hypothesis_proposal"))
    called = research is None or (retry_discovery and not complete)
    if called:
        request_options = {}
        if research is not None:
            save_result("agent-research-before-retry", encoded(research), "json")
            research_digest = hashlib.sha256(encoded(research)).hexdigest()
            request_options["request_scope"] = (f"discovery-retry:analysis-{analysis['id']}-revision-{analysis['revision']}:"
                                                f"research-{research['revision']}:{research_digest}")
        research = api.call("POST", path + "/discover", {"expectedRevision": analysis["revision"]}, **request_options)
    save_result("agent-research-observation", encoded(research), "json")
    if str(research.get("analysisId")) != str(analysis["id"]) or research.get("revision") != analysis["revision"]:
        raise ValueError("RESEARCH_REVISION_MISMATCH")
    discovery = research.get("discovery") or {}
    steps = {step.get("key"): step.get("status") for step in discovery.get("steps") or []}
    if discovery.get("mode") != "MODEL" or any(steps.get(key) != "COMPLETED"
            for key in ("reference_plan", "evidence_read", "hypothesis_proposal")):
        raise ValueError("RESEARCH_MODEL_NOT_COMPLETED_SAVED_RESULT_PRESERVED")
    if not research.get("evidence") or not research["discovery"].get("hypotheses"):
        raise ValueError("RESEARCH_HAS_NO_GROUNDED_HYPOTHESIS")
    return research, called


def grounded_hypotheses(research: dict[str, Any], analysis: dict[str, Any]) -> list[dict[str, Any]]:
    """저장된 인용·조직·금액 미확정 계약을 만족하는 실제 가설만 선택한다.

    Args: research 실제 MODEL 조사, analysis 조직 snapshot. Returns: AI사업부 우선 유효 가설.
    Raises: 유효한 가설이 없으면 ValueError. Side Effects: 없음; 가설·인용을 새로 만들지 않는다.
    """
    evidence = {item["refId"]: item for item in research["evidence"]}
    organizations = {str(item["id"]): item["code"] for item in analysis["snapshot"]["organizations"]}
    valid = []
    for item in research["discovery"]["hypotheses"]:
        references, quote = item.get("evidenceRefs") or [], item.get("sourceQuote") or ""
        org = str(item.get("organizationId"))
        if (org not in organizations or not item.get("id") or not references or not quote
                or item.get("amountWon") is not None or item.get("recognitionMonth") is not None
                or item.get("needsConfirmation") is not True):
            continue
        if all(ref in evidence and str(evidence[ref].get("organizationId")) == org for ref in references) and any(
                quote in evidence[ref].get("text", "") for ref in references):
            valid.append(item)
    if not valid:
        raise ValueError("NO_VALID_SAVED_HYPOTHESIS")
    return sorted(valid, key=lambda item: (organizations[str(item["organizationId"])] != "F25", str(item["id"])))


def ensure_work_item(api: Api, analysis: dict[str, Any], research: dict[str, Any], due_at: str) -> dict[str, Any]:
    """실제 저장 가설 한 건을 미발송 DRAFT로 생성하거나 같은 초안을 재사용한다.

    Args: api 인증 연결, analysis/research 검증 응답, due_at 미래 확인 기한.
    Returns: DRAFT WorkItem. Raises: 기존 상태·가설·revision·기한·API 오류.
    Side Effects: 부족한 DRAFT만 등록. issue·승인·발송 API를 호출하지 않는다.
    """
    valid = grounded_hypotheses(research, analysis)
    path = "/decision-agent/analyses/" + str(analysis["id"])
    existing = api.call("GET", "/decision-agent/work-items?analysisId=" + str(analysis["id"]))["items"]
    marker = f"[{PREFIX} · 합성 미발송 검토 초안]"
    if len(existing) > 1:
        raise ValueError("EXISTING_WORK_ITEMS_CHANGED")
    if existing:
        work = existing[0]
    else:
        deadline = datetime.fromisoformat(due_at)
        if deadline.tzinfo is None or deadline <= datetime.now(deadline.tzinfo):
            raise ValueError("DRAFT_DUE_AT_MUST_BE_FUTURE")
        hypothesis = valid[0]
        message = marker + " 저장된 근거 가설의 원인·추가 확인 자료·현실적인 개선 가능 여부를 기획팀이 검토할 초안입니다. "
        message += "조직에 발송하지 않았으며 금액·기한·추진 여부를 확정하지 않았습니다. 이미 반영된 효과와 추가 개선 가능액을 구분해 주세요."
        work = api.call("POST", path + "/work-items", {"expectedAnalysisRevision": analysis["revision"],
                        "candidateId": None, "hypothesisId": hypothesis["id"], "message": message, "dueAt": due_at})
    if (work.get("state") != "DRAFT" or work.get("revision") != 1
            or work.get("sourceAnalysisRevision") != analysis["revision"]
            or work.get("hypothesisId") not in {item["id"] for item in valid}
            or str(work.get("analysisId")) != str(analysis["id"])
            or not (work.get("message") or "").startswith(marker)):
        raise ValueError("EXISTING_DRAFT_CHANGED")
    if work.get("reply") or work.get("review") or work.get("decision") or work.get("progress"):
        raise ValueError("DRAFT_HAS_WORKFLOW_ACTION")
    return work


def main() -> int:
    """승인된 apply에서만 분석·실제 조사·DRAFT와 결과 영수증을 만든다.

    Args: --apply, --master-id(생략 시 승인 적재 manifest), --planner-email, --due-at, --retry-discovery.
    Returns: 성공 0 또는 오류 1. Raises: argparse 오류. Side Effects: 기본은 콘솔 계산만.
    apply는 공개 API 및 승인 reports 경로만 사용하며 DB 직접 쓰기·외부 발송을 하지 않는다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--master-id")
    parser.add_argument("--planner-email", default="kim.plan@sk.com")
    parser.add_argument("--due-at", default="2027-01-08T09:00:00+09:00")
    parser.add_argument("--retry-discovery", action="store_true")
    args = parser.parse_args()
    expected = expected_financials()
    if not args.apply:
        print(json.dumps({"mode": "DRY_RUN", "networkCalls": 0, "fileWrites": 0, "financials": expected,
                          "title": TITLE, "maximumDiscoverCalls": 1, "workItemState": "DRAFT",
                          "requestTemplates": request_template_drafts()}, ensure_ascii=False))
        return 0
    api, receipt = Api(), {"prefix": PREFIX, "expected": expected, "requestTemplates": request_template_drafts(),
                          "retryDiscoveryRequested": args.retry_discovery}
    try:
        master_id = args.master_id or str(json.loads(MANIFEST.read_text())["master-12"]["id"])
        if not master_id.isdigit() or int(master_id) < 1:
            raise ValueError("INVALID_MASTER_ID")
        session = api.call("POST", "/dev/sessions", {"email": args.planner_email})
        api.token = session["token"]
        analysis = ensure_analysis(api, master_id, expected)
        receipt["analysis"] = analysis
        research, called = ensure_research(api, analysis, args.retry_discovery)
        receipt.update({"research": research, "discoverCalledThisRun": called})
        work = ensure_work_item(api, analysis, research, args.due_at)
        receipt.update({"workItem": work, "status": "VERIFIED_MODEL_AND_DRAFT"})
        print(f"SCENARIO_AGENT verified analysis={analysis['id']} research=MODEL work_item={work['id']} state=DRAFT")
        return 0
    except Exception as error:
        receipt["status"] = "FAILED"
        receipt["error"] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        print("SCENARIO_AGENT failed=" + receipt["error"])
        return 1
    finally:
        if api.token:
            save_result("agent-receipt", encoded(receipt), "json")
            try:
                api.call("DELETE", "/auth/session")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
