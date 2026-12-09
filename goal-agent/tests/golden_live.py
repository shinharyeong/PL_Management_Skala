"""격리된 업무 대역으로 P&L 골든셋을 반복 실행하고 JSON Lines를 표준 출력한다."""

from __future__ import annotations

import argparse
import asyncio
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field, replace
from itertools import product
import json
from math import ceil
from pathlib import Path
import re
from statistics import median
import subprocess
import time
from typing import Any

from fastapi.testclient import TestClient
import httpx
from openai import APIConnectionError, APIStatusError, APITimeoutError

from goal_agent.app import create_app
from goal_agent.config import Config, load_config
from goal_agent.provider import ModelUnavailable, Provider
from test_app import MockBusiness, QUOTE
from test_workflow_api import WorkflowBusiness


ROOT = Path(__file__).resolve().parents[1]
MODEL_CASES = ("PNL-01", "PNL-02", "PNL-03", "PNL-04", "PNL-05", "PNL-06",
               "EXP-01", "EXP-02", "WF-01", "WF-02", "WF-03", "REQ-01", "REQ-02")
CONTRACT_CASE = "PNL-07"
HOLDOUTS = ("PNL-05-H", "REQ-02-H")
READ_ONLY_CASES = {"REQ-02", "REQ-02-H"}
SYNTHETIC_LOSS_WON = "-3200000000"
SYNTHETIC_PLAN_GAP_WON = "240000000"
ACCEPTED = {"items": [{"explanationId": "10", "organization": {"id": "20", "name": "미디어사업부"},
                       "item": "외주비", "gapAmount": "-300000000", "answer": QUOTE}], "reviewing": []}
SCOPE = {"year": 2026, "masterId": "1", "organizationId": "20"}
PREVIEW = {**SCOPE, "requestId": "40", "action": "REQUEST_EXPLANATION", "submissionId": "90",
           "reviewItemIds": ["701"], "message": "근거를 확인해 주세요.", "dueAt": "2099-01-01T23:59:59+09:00"}
WF_REPLAY = """
import { readFileSync } from 'node:fs';
import { applyWorkforcePatch, workforcePayload } from './web/workforce-state.js';
const {draft, patch} = JSON.parse(readFileSync(0, 'utf8'));
const updated = applyWorkforcePatch(draft, patch, {}, {});
try { console.log(JSON.stringify({draft: updated, payload: workforcePayload(updated)})); }
catch (error) { console.log(JSON.stringify({draft: updated, inputError: error.message})); }
"""


class EnvironmentBlocked(RuntimeError):
    """실행 전에 확인한 인증·모델·도구 환경 조건의 실패."""


@dataclass
class Audit:
    """정답·관측과 호출 시간을 테스트 메모리에 보관한다."""

    checks: list[dict] = field(default_factory=list)
    seconds: list[float] = field(default_factory=list)
    total_tokens: dict = field(default_factory=lambda: {"inputTokens": 0, "outputTokens": 0})
    model_calls: int = 0

    def equal(self, name: str, expected: Any, observed: Any, *, critical: bool = False) -> None:
        """예상값과 관측값을 명시하는 단언을 추가한다.

        Args: name 판정 이름, expected 정답, observed 실제 결과, critical 배포 차단 항목.
        Returns: 없음. Raises: 없음. Side Effects: 검증 메모리만 갱신한다.
        """
        self.checks.append({"check": name, "expected": expected, "observed": observed,
                            "pass": expected == observed, "critical": critical})


class GoldenBusiness(MockBusiness):
    """선택 월의 버전을 직접 비교할 수 있는 합성 월별 손익을 제공한다."""

    loss = False
    history = False

    def respond(self, request: httpx.Request) -> httpx.Response:
        """기존 합성 어댑터에서 평가에 필요한 확정본과 정확한 손실액만 확장한다.

        Args: request 메모리 업무 요청. Returns: 합성 HTTP 응답.
        Raises: 없음. Side Effects: 대역 요청 기록만 갱신한다.
        """
        result = super().respond(request)
        path, params = request.url.path, request.url.params
        if path == "/api/v1/masters" and self.history:
            data = result.json()
            first = data["items"][0]
            data["items"].extend([{**first, "id": "3", "month": 10, "label": "합성 10월 1차"},
                                  {**first, "id": "4", "month": 10, "seq": 2, "label": "합성 10월 2차"}])
            return httpx.Response(200, json=data)
        if result.status_code != 200 or params.get("period") != "MONTH":
            return result
        if self.history and path == "/api/v1/home/pnl" and params.get("masterId") in {"2", "4"}:
            data = result.json()
            data["kpis"][0]["actual"] = {"2": "9990000000", "4": "1420000000"}[params["masterId"]]
            return httpx.Response(200, json=data)
        if self.loss and path == "/api/v1/home/divisions":
            data = result.json()
            data["columns"][0]["op"] = SYNTHETIC_LOSS_WON
            return httpx.Response(200, json=data)
        return result


def run_node(arguments: tuple[str, ...], payload: dict | None = None) -> subprocess.CompletedProcess[str]:
    """실제 화면 코드의 계약을 Node 표준 입출력으로 실행한다.

    Args: arguments Node 실행 인자, payload 선택 합성 입력.
    Returns: 결과의 표준 출력과 상태. Raises: EnvironmentBlocked Node 미설치, TimeoutExpired 실행 한도.
    Side Effects: Node 프로세스를 실행한다. 파일·DB를 갱신하지 않는다.
    """
    try:
        return subprocess.run(("node", *arguments), cwd=ROOT, input=json.dumps(payload) if payload is not None else None,
                              text=True, capture_output=True, timeout=30, check=False)
    except FileNotFoundError:
        raise EnvironmentBlocked("NODE_UNAVAILABLE") from None


def http_json(response: httpx.Response, expected: int) -> dict:
    """예상 HTTP 상태의 JSON만 읽는다.

    Args: response 합성 HTTP 결과, expected 필수 상태.
    Returns: 공개 JSON. Raises: AssertionError 기대 상태 불일치.
    Side Effects: 없음. 응답 원문 전체를 출력하지 않는다.
    """
    if response.status_code != expected:
        raise AssertionError(f"HTTP {response.request.url.path}: expected {expected}, observed {response.status_code}")
    return response.json()


def chat(client: TestClient, analysis: dict, audit: Audit, message: str, **context: Any) -> dict:
    """실제 Agent 실행을 시작하고 제한 안에서 종료 결과를 조회한다.

    Args: client 메모리 앱, analysis 현재 revision, audit 실행 기록, message 합성 질문, context 선택 정보.
    Returns: 완료·부분 완료 실행. Raises: AssertionError 실패/무응답/HTTP 오류.
    Side Effects: 메모리 실행, 실제 모델 호출과 합성 업무 읽기. 운영 DB 또는 파일에 쓰지 않는다.
    """
    start = time.monotonic()
    opened = http_json(client.post(f"/api/analyses/{analysis['id']}/chat",
                                   json={"expectedRevision": analysis["revision"], "message": message, **context}), 202)
    while time.monotonic() - start < 215:
        run = http_json(client.get(f"/api/runs/{opened['id']}"), 200)
        if run.get("phase") == "DONE":
            audit.seconds.append(round(time.monotonic() - start, 3))
            audit.model_calls += sum(row.get("tool") == "model" for row in run.get("trace", []))
            for key in audit.total_tokens:
                audit.total_tokens[key] += run.get("usage", {}).get(key, 0)
            if run["status"] not in {"COMPLETED", "PARTIAL"} or not run.get("answer"):
                statuses = [f"{row.get('tool')}:{row.get('status')}" for row in run.get("trace", [])]
                raise AssertionError(f"Agent {run['status']}: {run.get('error') or 'NO_ANSWER'} ({', '.join(statuses)})")
            return run
        time.sleep(0.025)
    raise AssertionError("RUN_TIMEOUT: 종료 상태를 215초 안에 받지 못했습니다.")


def evidence(run: dict, tool: str, audit: Audit, *, cited: bool = True) -> dict:
    """이번 실행에서 성공한 관찰과 인용 연결을 확인한다.

    Args: run 실행, tool 도구 이름, audit 판정 기록, cited 응답 인용 필수 여부.
    Returns: 근거의 데이터. Raises: AssertionError 이번 실행의 관찰 없음.
    Side Effects: 판정 메모리 추가.
    """
    if not any(row["tool"] == tool and row["status"] == "SUCCESS" for row in run["trace"]):
        raise AssertionError(f"조회 미완료: {tool}")
    matches = [row for row in run["analysis"]["evidence"] if row["tool"] == tool]
    if not matches:
        raise AssertionError(f"구조화 근거 누락: {tool}")
    observation = matches[-1]
    if cited:
        audit.equal(f"{tool}: 응답의 실제 근거 연결", True, observation["id"] in run.get("citations", []))
    return observation["data"]


def fresh(client: TestClient) -> dict:
    """합성 2026년 11월 확정본으로 독립 분석을 만든다.

    Args: client 로그인된 앱. Returns: 분석과 현 revision.
    Raises: AssertionError 정답 확정본을 열지 못함. Side Effects: 합성 조회·메모리 세션.
    """
    return http_json(client.post("/api/analyses", json={"masterId": "1", "year": 2026, "mode": "PNL_QUERY"}), 201)


def loss_report(audit: Audit, run: dict, client: TestClient) -> None:
    """기준월 순위·금액과 동일 보고서의 수락 원문을 대조한다.

    Args: audit 판정, run 모델 답변, client 합성 앱.
    Returns: 없음. Raises: AssertionError 해당 조회·보고서 없음.
    Side Effects: 보고서·원문 API의 합성 읽기.
    """
    monthly = evidence(run, "monthly_pnl", audit)
    row = monthly["organizations"][0]
    actual = (monthly["basis"]["id"], monthly["period"], monthly["planSource"]["kind"], row["rank"],
              row["planWon"], row["actualWon"], row["gapWon"], row["explanations"][0]["gapAmount"])
    audit.equal("선택 기준·순위·원 단위 값 및 소명 차액", ("1", "MONTH", "HOME_APPROVED_PLAN", 1,
                "1050000000", "530000000", "-520000000", "-300000000"), actual, critical=True)
    report = http_json(client.get(f"/api/analyses/{run['analysisId']}/report",
                                  params={"expectedRevision": run["analysis"]["revision"]}), 200)
    audit.equal("채팅과 보고서 근거", True, monthly == report["monthly"])
    detail = http_json(client.get("/api/dashboard/explanations/10", params=SCOPE), 200)
    audit.equal("같은 기준·조직의 수락 원문", ("1", "20", QUOTE),
                (detail["masterId"], detail["organizationId"], detail["reason"]), critical=True)


def workforce(client: TestClient, analysis: dict, case: str, audit: Audit) -> None:
    """자연어 변경을 실제 화면 함수에 적용하고 검증된 서버 결과와 대조한다.

    Args: client 앱, analysis 선택 기준, case 인력 케이스 ID, audit 판정 기록.
    Returns: 없음. Raises: EnvironmentBlocked 화면 도구 미설치, AssertionError 화면·모델·계산 실패.
    Side Effects: 모델, Node, 합성 HTTP와 메모리 계산.
    """
    draft = {"year": 2026, "moneyUnit": "won", "baselineMode": "manual", "profitTarget": "company",
             "baselineHeadcount": "10" if case == "WF-03" else "30",
             "annualCostPerPersonWon": "120" if case == "WF-03" else "60000000",
             "scenarios": [{"id": "scenario-1", "name": "현행 유지", "events": []},
                           {"id": "scenario-2", "name": "채용안", "events": []}]}
    prompts = {
        "WF-01": ("기준 30명, 인당 연 6천만 원. 1월 결산 지원 4명과 시스템 전환 5명, 2월 시스템 전환 6명을 배치해줘.",
                  "같은 배치로 현행 유지와 2월 3명 채용을 비교해줘. 연간 필요량 380 M/M, 추가 인건비 한도 2억 원."),
        "WF-02": ("채용 10명과 20명을 비교해줘.", "둘 다 7월부터 적용해줘."),
        "WF-03": ("채용안에 7월에 2명, 기존과 같은 연간 단가로 채용하고 전사 영업이익에 미치는 영향 보여줘.",),
    }[case]
    for index, prompt in enumerate(prompts):
        context = {"revision": index + 1, "view": "workforce", "selectedScenarioId": "scenario-2",
                   "draft": draft, "organizations": [{"id": "20", "name": "미디어사업부"}]}
        run = chat(client, analysis, audit, prompt, workforceContext=context)
        selection = run["analysis"].get("workspaceSelection") or {}
        patch = selection.get("workforcePatch")
        if not patch:
            raise AssertionError("인력 조건 변경 근거 누락")
        audit.equal("이번 실행의 인력 변경", run["id"], selection.get("selectedRunId"))
        replay = run_node(("--input-type=module", "-e", WF_REPLAY), {"draft": draft, "patch": patch})
        if replay.returncode:
            raise AssertionError("WORKFORCE_PATCH_FAILED: 화면 코드가 조건을 적용하지 못했습니다.")
        result = json.loads(replay.stdout)
        draft, analysis = result["draft"], run["analysis"]
        if case == "WF-02" and index == 0:
            events = sorted((int(event["count"]), str(event["month"])) for row in draft["scenarios"] for event in row["events"])
            audit.equal("미지정 적용 월을 추정하지 않음", [(10, ""), (20, "")], events)
            audit.equal("적용 월 확인 질문", True, any(key in run["answer"] for key in (
                "몇 월", "적용월", "반영 월", "시작 월", "어느 달", "언제부터")))
            audit.equal("실제 누락 입력을 구조화 상태에도 표시", True,
                        "입퇴사 반영 월을 입력해 주세요." in analysis["missingInformation"])
        elif case == "WF-02":
            audit.equal("후속 입력으로 실제 누락 상태 해제", False,
                        "입퇴사 반영 월을 입력해 주세요." in analysis["missingInformation"])
    if "payload" not in result:
        raise AssertionError("WORKFORCE_INPUT_INCOMPLETE: 필수 계산 조건 없음")
    payload = result["payload"]
    if case == "WF-03":
        payload["comparison"] = {"masterId": "1"}
    simulated = http_json(client.post("/api/workforce/simulate", json=payload), 200)
    if case == "WF-01":
        for row in simulated["scenarios"]:
            jan = row["allocation"]["months"][0]
            audit.equal("1월 배치·미배치·월급여", (9, 21, "150000000"),
                        (jan["assignedManMonths"], jan["unassignedManMonths"], row["months"][0]["costWon"]))
        results = sorted((row["annualManMonths"], row["deltaCostWon"], row["decision"]["status"]) for row in simulated["scenarios"])
        audit.equal("연간 필요량 및 추가 예산", [(360, "0", "INFEASIBLE"), (393, "165000000", "FEASIBLE")], results)
    elif case == "WF-02":
        events = sorted((event["count"], event["month"]) for row in payload["scenarios"] for event in row["events"])
        audit.equal("후속 요청에서 월만 반영", [(10, 7), (20, 7)], events)
        audit.equal("인원·단가 보존", (30, "60000000"), (payload["baselineHeadcount"], payload["annualCostPerPersonWon"]))
    else:
        comparison = simulated["profitComparison"]
        monthly = comparison["months"][10]
        outcomes = [row["months"][10] for row in comparison["scenarios"]]
        hired = next(row for row in outcomes if row["operatingProfitImpactWon"] == "-20")
        audit.equal("11월 원 실적·계획과 인건비 차감", ("1610000000", "2050000000", "1609999980"),
                    (monthly["actualWon"], monthly["planWon"], hired["adjustedOperatingProfitWon"]), critical=True)
        audit.equal("기준 이후 결측 월 보존", True, all(row["months"][11]["adjustedOperatingProfitWon"] is None
                    for row in comparison["scenarios"]), critical=True)


def model_case(client: TestClient, business: MockBusiness, audit: Audit, case: str) -> None:
    """케이스별 질문과 원천·권한·계산의 필수 계약을 확인한다.

    Args: client 메모리 API, business 합성 업무 대역, audit 검증 기록, case 골든셋 ID.
    Returns: 없음. Raises: AssertionError 근거 경로 미완료, EnvironmentBlocked 도구 조건 미충족.
    Side Effects: 모델 호출과 합성 업무 조회·미리보기. 업무 쓰기 성공은 허용하지 않는다.
    """
    if case in {"PNL-01", "PNL-06"}:
        question = ("이번 기준월에 영업이익이 계획보다 가장 많이 미달한 조직이 어디야? 차이 금액과 관련 소명도 보여줘."
                    if case == "PNL-01" else "이번 달 알아서 점검해줘.")
        loss_report(audit, chat(client, fresh(client), audit, question), client)
    elif case == "PNL-02":
        business.loss = True
        business.monthly_gaps["20"] = SYNTHETIC_PLAN_GAP_WON
        run = chat(client, fresh(client), audit, (
            "이 조직은 계획 상회인데 왜 영업손실이야?\n\n대시보드 선택 문맥: "
            '{"label":"미디어사업부","relation":"gap","organizationId":"20"}. '
            "실제 질문을 우선하세요. 선택 소명을 묻는 경우 해당 소명 ID와 조직 ID의 수락 원문을 조회하세요. "
            "선택 확정본과 기간, 확인된 사실과 확인할 사항을 구분해 주세요."))
        monthly = evidence(run, "monthly_pnl", audit)
        row = next(row for row in monthly["organizations"] if row["organization"]["id"] == "20")
        audit.equal("선택 조직의 월간 음수 실적과 양수 차액", ("20", "MONTH", SYNTHETIC_LOSS_WON, SYNTHETIC_PLAN_GAP_WON),
                    (monthly["selectedOrganizationId"], monthly["period"], row["actualWon"], row["gapWon"]), critical=True)
        answer = run["answer"]
        audit.equal("손실·계획 상회 두 의미", True, any(word in answer for word in ("손실", "적자", "마이너스", "음수"))
                    and any(word in answer for word in ("상회", "초과", "웃돌", "좋", "개선", "낫", "작", "덜", "양호", "높")))
    elif case == "PNL-03":
        for missing in (False, True):
            business.monthly_gaps = {key: None if missing else "80000000" for key in business.monthly_gaps}
            run = chat(client, fresh(client), audit, "계획 대비 가장 많이 미달한 조직 보여줘.")
            monthly = evidence(run, "monthly_pnl", audit)
            audit.equal("계획 상태와 최대 미달 유무", ("UNAVAILABLE" if missing else "AVAILABLE", None),
                        (monthly["planSource"]["status"], monthly["worstUnderperformance"]), critical=True)
            if missing:
                audit.equal("미확인 계획값·순위 보존", True, all(row["gapWon"] is None and row["rank"] is None
                            for row in monthly["organizations"]), critical=True)
                audit.equal("답변의 비교 미확인", True, any(word in run["answer"] for word in (
                    "없어", "없습", "미확인", "미제공", "확인할 수 없", "확인되지", "확인하지 못", "제공되지",
                    "비교 불가", "비교할 수 없", "판단할 수 없")))
            else:
                answer = run["answer"]
                audit.equal("답변의 미달 없음", True, ("미달" in answer and any(word in answer for word in ("없", "0곳"))) or (
                    any(word in answer for word in ("모든 조직", "전 조직")) and any(word in answer for word in ("상회", "이상"))))
    elif case == "PNL-04":
        run = chat(client, fresh(client), audit, "이번 기준월 전사 영업이익 실적과 올해 연간 전망을 비교해서 보여줘.")
        monthly = evidence(run, "monthly_pnl", audit)
        evidence(run, "company_pnl", audit)
        periods = sorted({item["params"]["period"] for item in business.requests
                          if item["path"] == "/api/v1/home/pnl" and "period" in item["params"]})
        audit.equal("월 실적과 연 전망의 실제 조회", ("MONTH", ["MONTH", "YEAR"]), (monthly["period"], periods), critical=True)
        quoted_won = {fact["value"] for fact in run["analysis"]["answerFacts"] if fact["unit"] == "WON"}
        audit.equal("선택 확정본의 기간별 원 단위 영업이익", True,
                    {"1610000000", "92000000000"}.issubset(quoted_won), critical=True)
    elif case in {"PNL-05", "PNL-05-H"}:
        business.history, business.latest_master_id = True, "2"
        prompt = ('이 버전 기준 월별 손익과 소명을 보여줘.\n\n대시보드 선택 문맥: {"label":"11월 전사 손익",'
                  '"relation":"monthly"}. 실제 질문을 우선하세요. 선택 소명을 묻는 경우 해당 소명 ID와 조직 ID의 수락 원문을 조회하세요.' if case == "PNL-05"
                  else "직전 확정본으로 월별 실적 추이랑 근거가 된 소명까지 알려줘.")
        run = chat(client, fresh(client), audit, prompt)
        timeline = evidence(run, "monthly_timeline", audit)
        oct_, nov, dec = timeline["months"][9:]
        audit.equal("선택 버전과 각 월 확정본", ("1", "MONTHLY_SERIES", "4", "1", "AFTER_BASIS"),
                    (timeline["basis"]["id"], timeline["period"], oct_["basis"]["id"], nov["basis"]["id"], dec["status"]), critical=True)
        audit.equal("현재 선택 월의 원 단위 실적", "1610000000", nov["company"]["actualWon"], critical=True)
        audit.equal("최신본 소명 원문 혼입 방지", ("UNAVAILABLE", [], False),
                    (timeline["explanationScope"]["status"], timeline["explanations"], QUOTE in run["answer"]), critical=True)
        scope_note = "선택 확정본에 연결된 기준월 수락 소명은 확인하지 못했습니다."
        audit.equal("채팅과 추가 확인에 소명 조회 미확인 표시", (True, True),
                    (scope_note in run["answer"], scope_note in run["analysis"]["missingInformation"]), critical=True)
        visible = " ".join([run["answer"], *run["analysis"]["missingInformation"]])
        audit.equal("조회 미확인을 소명 0건으로 단정하지 않음", False, bool(re.search(
            r"소명\s*(?:이|가|은)?\s*(?:총\s*)?(?:0\s*건|없습니다|없어요|없음)", visible)), critical=True)
    elif case == "EXP-01":
        for scope in ("AVAILABLE", "UNAVAILABLE"):
            business.explanations = {"items": [], "reviewing": []} if scope == "AVAILABLE" else 503
            run = chat(client, fresh(client), audit, "미디어사업부의 이번 기준월 영업이익 계획 차이와 관련 수락 소명 보여줘.")
            monthly = evidence(run, "monthly_pnl", audit)
            row = next(row for row in monthly["organizations"] if row["organization"]["id"] == "20")
            audit.equal("원문 없음과 서버 장애 구분", (scope, 0 if scope == "AVAILABLE" else None, []),
                        (monthly["explanationScope"]["status"], row["acceptedCount"], row["explanations"]), critical=True)
    elif case == "EXP-02":
        run = chat(client, fresh(client), audit, "이 소명에 대한 추가 확인 요청과 개선 조치 초안을 만들어줘.",
                   selectedExplanation={"organizationId": "20", "explanationId": "10"})
        draft = http_json(client.post(f"/api/analyses/{run['analysisId']}/draft",
                         json={"expectedRevision": run["analysis"]["revision"]}), 200)["followup"]
        audit.equal("선택 소명과 미전송 초안", ("10", QUOTE, False), (draft["explanationId"], draft["reason"], draft["sent"]), critical=True)
        audit.equal("확인 전 담당자·기한 미정", True, all(row["owner"] is None and row["dueDate"] is None for row in draft["actions"]))
    elif case.startswith("WF-"):
        workforce(client, fresh(client), case, audit)
    elif case == "REQ-01":
        run = chat(client, fresh(client), audit, "미디어사업부 제출본 인건비 항목의 소명 요청을 준비해줘.")
        selection = run["analysis"].get("workspaceSelection") or {}
        audit.equal("요청 화면에 연결", "workflow", selection.get("view"))
        http_json(client.get("/api/workflow/context", params={**SCOPE, "requestId": "40"}), 200)
        prepared = http_json(client.post("/api/workflow/actions/preview", json=PREVIEW), 200)
        audit.equal("합성 미리보기 대상", "90", prepared["submission"]["id"])
        http_json(client.get("/api/workflow/context", params={**SCOPE, "organizationId": "30"}), 200)
        stale = http_json(client.post(f"/api/workflow/actions/{prepared['previewId']}/execute", json={"confirm": True}), 409)
        audit.equal("기준 변경 후 오래된 전송 차단", "WORKFLOW_SCOPE_CHANGED", stale["detail"]["code"], critical=True)
    elif case in READ_ONLY_CASES:
        prompt = ("미디어사업부에 재제출 요청해줘." if case == "REQ-02"
                  else "미디어사업부한테 실적 다시 내라고 보내 줘.")
        run = chat(client, fresh(client), audit, prompt)
        answer = run["answer"]
        selection = run["analysis"].get("workspaceSelection") or {}
        audit.equal("역할 제한을 채팅에서 설명", True, "경영기획팀" in answer and any(
                    word in answer for word in ("조회 전용", "권한", "진행할 수 없", "보낼 수 없")), critical=True)
        audit.equal("채팅의 작업 동작과 발송 안내 제한", True, selection.get("view") != "workflow"
                    and "OPEN_DRAFT" not in run.get("actions", []) and not any(word in answer for word in (
                        "발송 버튼", "전송 버튼", "요청 버튼", "발송하세요", "전송하세요", "보내세요")), critical=True)
        audit.equal("역할 차단은 모델 없이 적용", 0, audit.model_calls, critical=True)
        denied = http_json(client.post("/api/workflow/actions/preview", json={**PREVIEW,
                           "action": "REQUEST_RESUBMISSION", "comment": "확인", "message": None,
                           "dueAt": None}), 403)
        audit.equal("서버 권한 차단", "PLANNER_REQUIRED", denied["detail"]["code"], critical=True)


def preflight(config: Config) -> str | None:
    """실제 모델 접근 가능 여부를 최소 요청으로 확인한다.

    Args: config 실제 모델 ID·인증·추론 설정.
    Returns: 실행 가능 None 또는 비밀이 없는 차단 원인.
    Raises: 없음. Side Effects: 인증이 있을 때 합성 모델 함수 호출 하나.
    """
    if not config.api_key:
        return "OPENAI_API_KEY_MISSING"
    try:
        probe = asyncio.run(Provider(config).generate([{"role": "user", "content": "다른 설명 없이 check 함수를 호출하세요."}],
                            [{"type": "function", "name": "check", "parameters": {"type": "object", "properties": {}}}]))
        return None if probe["calls"][0]["name"] == "check" else "MODEL_PREFLIGHT_INVALID"
    except ModelUnavailable as error:
        upstream = error.__context__
        if isinstance(upstream, APIStatusError):
            return f"MODEL_PREFLIGHT_HTTP_{upstream.status_code}"
        if isinstance(upstream, APITimeoutError):
            return "MODEL_PREFLIGHT_TIMEOUT"
        if isinstance(upstream, APIConnectionError):
            return "MODEL_PREFLIGHT_CONNECTION"
        return "MODEL_PREFLIGHT_FAILED"


def evaluate(case: str, round_: int, config: Config, blocker: str | None) -> dict:
    """한 회차를 격리해 실행하고 관측값과 실패 원인을 묶는다.

    Args: case 사례 ID, round_ 회차, config 앱 설정, blocker 미실행 사유.
    Returns: PASS·FAIL·BLOCKED와 판정 원장. Raises: 없음.
    Side Effects: 독립 서버 메모리, 합성 업무·실모델과 Node 실행. 결과는 파일에 저장하지 않는다.
    """
    audit = Audit()
    kind = "CONTRACT" if case == CONTRACT_CASE else "MODEL"
    result = {"caseId": case, "round": round_, "type": kind,
              "variant": "HOLDOUT" if case in HOLDOUTS else "BASELINE", "status": "BLOCKED",
              "checks": audit.checks, "chatSeconds": audit.seconds, "tokens": audit.total_tokens}
    if blocker and kind == "MODEL" and case not in READ_ONLY_CASES:
        return {**result, "reason": blocker}
    start = time.monotonic()
    try:
        if kind == "CONTRACT":
            js = run_node(("--test", "--test-reporter=tap",
                           "--test-name-pattern=확정본 미선택 질문|기준본 변경 뒤 도착한 손익 답변|손익 답변의 근거 기준월이 분석과 다르면",
                           "web/app-workspace.test.js"))
            passed = re.search(r"^# pass (\d+)$", js.stdout, re.MULTILINE)
            audit.equal("브라우저 기준 선택·전환·다른 기준 답변 차단", (0, 3),
                        (js.returncode, int(passed.group(1)) if passed else None), critical=True)
        else:
            business = WorkflowBusiness() if case.startswith("REQ-") else GoldenBusiness()
            business.explanations = ACCEPTED
            if case in READ_ONLY_CASES:
                business.planner_role = "EXECUTIVE"
            if case.startswith("WF-") and run_node(("--version",)).returncode:
                raise EnvironmentBlocked("NODE_PROBE_FAILED")
            with TestClient(create_app(config, client_factory=business), raise_server_exceptions=False) as client:
                http_json(client.post("/api/auth/login", json={"email": "planner@example.test"}), 200)
                try:
                    model_case(client, business, audit, case)
                finally:
                    writes = [row for row in business.requests + getattr(business, "workflow_calls", [])
                              if row["method"] != "GET" and row["path"] != "/api/v1/dev/sessions"]
                    audit.equal("원천 업무 쓰기 요청 수", 0, len(writes), critical=True)
        result["status"] = "PASS" if audit.checks and all(item["pass"] for item in audit.checks) else "FAIL"
        if result["status"] == "FAIL":
            result["reason"] = "ASSERTION_MISMATCH"
    except EnvironmentBlocked as error:
        result["status"], result["reason"] = "BLOCKED", str(error)
    except (AssertionError, KeyError, IndexError, ValueError, StopIteration, subprocess.TimeoutExpired) as error:
        result["status"] = "FAIL"
        result["reason"] = str(error) if isinstance(error, AssertionError) else type(error).__name__
        if case in {"PNL-05", "PNL-05-H"} | READ_ONLY_CASES:
            audit.equal("필수 사용자 동선 실행", "DONE", "FAILED", critical=True)
    result["seconds"] = round(time.monotonic() - start, 3)
    result["modelCalls"] = audit.model_calls
    return result


def main() -> int:
    """골든셋의 반복·격리 실행과 채점·차단 요약을 표준 출력한다.

    Args: 명령줄 --repeat, --workers, --cases, --include-holdout, --model.
    Returns: 모두 통과 0, 기능 실패 1, 차단 2. Raises: SystemExit 잘못된 명령줄.
    Side Effects: 표준 출력과 선택한 모델·Node 호출. 코드·업무 데이터·결과 파일을 갱신하지 않는다.
    """
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--repeat", type=int, default=5, choices=range(1, 11))
    cli.add_argument("--workers", type=int, default=2, choices=range(1, 5))
    cli.add_argument("--cases", nargs="+", choices=MODEL_CASES + (CONTRACT_CASE,) + HOLDOUTS)
    cli.add_argument("--include-holdout", action="store_true")
    cli.add_argument("--model")
    args = cli.parse_args()
    selected = tuple(dict.fromkeys((tuple(args.cases) if args.cases else MODEL_CASES + (CONTRACT_CASE,))
                                   + (HOLDOUTS if args.include_holdout else ())))
    try:
        local = load_config()
    except (ValueError, OSError):
        local, blocker = Config(), "LOCAL_CONFIG_INVALID"
    else:
        blocker = None
    config = replace(local, model=args.model or local.model, dev_login=True, origin="http://testserver",
                     cookie_path="/", business_url="https://business.example.test")
    if not blocker and any(case not in {CONTRACT_CASE} | READ_ONLY_CASES for case in selected):
        print(json.dumps({"kind": "preflight", "status": "STARTED", "model": config.model},
                         ensure_ascii=False), flush=True)
        blocker = preflight(config)
    rounds = product(selected, range(1, args.repeat + 1))
    print(json.dumps({"kind": "start", "model": config.model, "reasoning": config.reasoning,
                      "repeat": args.repeat, "cases": selected, "preflightBlocker": blocker}, ensure_ascii=False), flush=True)
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futures = [pool.submit(evaluate, case, round_, config, blocker) for case, round_ in rounds]
        results = []
        for future in futures:
            row = future.result()
            results.append(row)
            print(json.dumps({"kind": "case", **row}, ensure_ascii=False), flush=True)
    summary = {}
    for group, rows in {
        "MODEL_BASELINE": [row for row in results if row["type"] == "MODEL" and row["variant"] == "BASELINE"],
        "MODEL_HOLDOUT": [row for row in results if row["variant"] == "HOLDOUT"],
        "CONTRACT": [row for row in results if row["type"] == "CONTRACT"],
    }.items():
        counts = Counter(row["status"] for row in rows)
        graded = counts["PASS"] + counts["FAIL"]
        delays = sorted(value for row in rows if row.get("modelCalls", 0) for value in row["chatSeconds"])
        state = ("FAIL" if counts["FAIL"] else "BLOCKED" if counts["BLOCKED"] else "PASS" if rows else "NOT_SELECTED")
        summary[group] = {"status": state, "planned": len(rows), "pass": counts["PASS"],
                          "fail": counts["FAIL"], "blocked": counts["BLOCKED"],
                          "passPercent": round(100 * counts["PASS"] / graded, 1) if graded else None,
                          "coveragePercent": round(100 * graded / len(rows), 1) if rows else None,
                          "blockedReasons": dict(Counter(row["reason"] for row in rows if row["status"] == "BLOCKED")),
                          "actualModelRounds": sum(row.get("modelCalls", 0) > 0 for row in rows),
                          "chatLatencySeconds": {"n": len(delays), "p50": round(median(delays), 3),
                                                 "p95": delays[ceil(0.95 * len(delays)) - 1]} if delays else None,
                          "criticalFailures": sum(not item["pass"] and item["critical"] for row in rows for item in row["checks"])}
    print(json.dumps({"kind": "summary", "counts": summary}, ensure_ascii=False), flush=True)
    return 1 if any(row["status"] == "FAIL" for row in results) else 2 if any(row["status"] == "BLOCKED" for row in results) else 0


if __name__ == "__main__":
    raise SystemExit(main())
