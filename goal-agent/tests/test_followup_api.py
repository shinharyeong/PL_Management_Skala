"""관제 선택 소명부터 실제 LangGraph·요청 초안 API까지 메모리에서 확인한다."""
import json
import time
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.config import Config
from goal_agent.provider import ModelUnavailable
from test_app import MockBusiness


class FollowupProvider:
    """원문 조회·후속조치 준비·답변을 선택하는 외부 호출 없는 모델 대역."""

    def __init__(self) -> None:
        """실행 기록과 장애 조건을 준비한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 초기화.
        """
        self.fail = False
        self.selected = None

    async def generate(self, messages: list[dict], tools: list[dict]) -> dict:
        """실제 도구 반환 근거 ID로 다음 호출을 만든다.

        Args: messages 실행 문맥·관찰, tools 허용 도구.
        Returns: 모델 함수 호출 계약. Raises: ModelUnavailable 합성 장애.
        Side Effects: 선택 소명 메모리 기록만. 외부 모델 호출 없음.
        """
        if self.fail:
            raise ModelUnavailable("합성 후속 실행 장애")
        context = json.loads(next(item["content"] for item in messages if item.get("role") == "user"))["context"]
        self.selected = context.get("selectedExplanation")
        observations = [json.loads(item["output"]) for item in messages if item.get("type") == "function_call_output"]
        if not observations:
            name, args = "explanations", {"organizationId": "20", "explanationId": "711", "comparison": "ACTUAL_VS_PLAN"}
        elif len(observations) == 1:
            name, args = "prepare_followup", {"evidenceId": observations[0]["id"], "organizationId": "20", "explanationId": "711",
                "questions": ["일회성 비용의 계약 종료 증빙과 전망 반영 여부를 확인해 주세요."],
                "actions": ["계약 종료 증빙을 확인하고 다음 월 발생 여부를 검토합니다."]}
        else:
            name, args = "finish_answer", {"answer": "선택한 수락 소명에 근거한 확인 요청과 조치 초안을 준비했습니다. 담당자와 기한은 미지정입니다.",
                "evidenceIds": [observations[-1]["id"]], "actions": ["OPEN_DRAFT"], "missingInformation": ["담당자와 완료 예정일"]}
        call_id = "followup-" + str(len(observations))
        return {"items": [{"type": "function_call", "id": call_id, "call_id": call_id, "name": name, "arguments": json.dumps(args)}],
                "calls": [{"id": call_id, "name": name, "args": args}], "usage": {"inputTokens": 0, "outputTokens": 0}}


class FollowupApiTests(unittest.TestCase):
    """소명·초안 API의 소유권, 버전, 미발송, 후속 실패 경계를 확인한다."""

    def test_selected_case_to_draft_and_failed_followup(self) -> None:
        """선택 소명 전달·조회·초안 생성 후 실패 시 이전 초안 재노출을 막는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 연결·범위·상태 오류.
        Side Effects: 합성 HTTP와 앱 메모리만 사용한다.
        """
        business, provider = MockBusiness(), FollowupProvider()
        business.explanations = {"items": [{"explanationId": "711", "organization": {"id": "20", "name": "검증사업부"},
            "item": "검증용 자문비", "gapAmount": "1300000", "answer": "검증용 일회성 계약이 종료되었습니다."}], "reviewing": []}
        app = create_app(Config(origin="http://testserver", business_url="https://business.example.test"), client_factory=business, provider=provider)
        with TestClient(app) as client:
            self.assertEqual(client.post("/api/auth/login", json={"email": "planner@example.test"}).status_code, 200)
            analysis = client.post("/api/analyses", json={"mode": "PNL_QUERY", "masterId": "1", "year": 2026}).json()
            path = f"/api/analyses/{analysis['id']}"
            self.assertEqual(client.post(path + "/draft", json={"expectedRevision": 1}).status_code, 422)
            selected = {"organizationId": "20", "explanationId": "711"}
            payload = {"expectedRevision": 1, "message": "이 소명에 대한 추가 확인 요청과 개선 조치 초안을 만들어줘.", "selectedExplanation": selected}
            self.assertEqual(client.post(path + "/chat", json={**payload, "selectedExplanation": {**selected, "year": 2025}}).status_code, 422)
            response = client.post(path + "/chat", json=payload)
            self.assertEqual(response.status_code, 202, response.text)
            run = self.wait_run(client, response.json()["id"])
            self.assertEqual(run["status"], "PARTIAL", run)
            self.assertEqual(provider.selected, selected)
            self.assertEqual([item["tool"] for item in run["trace"] if item["tool"] != "model"], ["explanations", "prepare_followup", "finish_answer"])
            self.assertTrue(all(item["status"] == "SUCCESS" for item in run["trace"]))
            revision = run["analysis"]["revision"]
            self.assertEqual(client.post(path + "/draft", json={"expectedRevision": 1}).status_code, 409)
            draft = client.post(path + "/draft", json={"expectedRevision": revision})
            self.assertEqual(draft.status_code, 200, draft.text)
            data = draft.json()
            self.assertEqual(data["followup"]["explanationId"], "711")
            self.assertEqual(data["followup"]["reason"], business.explanations["items"][0]["answer"])
            self.assertIsNone(data["followup"]["actions"][0]["owner"])
            self.assertIsNone(data["followup"]["actions"][0]["dueDate"])
            self.assertFalse(data["followup"]["sent"])
            self.assertIn("발송되지 않았습니다", data["text"])
            self.assertTrue(all(item["method"] == "GET" for item in business.requests if item["path"] != "/api/v1/dev/sessions"))
            provider.fail = True
            response = client.post(path + "/chat", json={**payload, "expectedRevision": revision})
            failed = self.wait_run(client, response.json()["id"])
            self.assertEqual(failed["status"], "FAILED")
            self.assertEqual(client.post(path + "/draft", json={"expectedRevision": failed["analysis"]["revision"]}).status_code, 422)

    def wait_run(self, client: TestClient, identifier: str) -> dict:
        """파일·포트 없이 실행 결과를 제한 시간 안에 확인한다.

        Args: client 메모리 HTTP 클라이언트, identifier 실행 ID.
        Returns: 완료 실행. Raises: AssertionError 시간 초과.
        Side Effects: 최대 3초의 짧은 메모리 상태 조회.
        """
        deadline = time.monotonic() + 3
        while time.monotonic() < deadline:
            result = client.get("/api/runs/" + identifier).json()
            if result.get("phase") == "DONE":
                return result
            time.sleep(0.005)
        self.fail("후속조치 실행이 완료되지 않았습니다.")
