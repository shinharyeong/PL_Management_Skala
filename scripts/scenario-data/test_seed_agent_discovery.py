"""실패 조사 재시도의 명시 선택·원본 보존·단계별 완료 검사를 네트워크 없이 확인한다."""
import unittest
from unittest.mock import Mock, patch

import seed_agent
import seed_reports


def research(mode: str = "MODEL") -> dict:
    """모의 조사 응답을 구성한다.

    Args: mode 실행 종류.
    Returns: 합성 조사 응답. Raises: 없음. Side Effects: 없음.
    """
    return {"analysisId": "1", "revision": 1, "evidence": [{}], "discovery": {"mode": mode, "hypotheses": [{}],
        "steps": [{"key": key, "status": "COMPLETED" if mode == "MODEL" else "TEMPLATE"}
                  for key in ("reference_plan", "evidence_read", "hypothesis_proposal")]}}


class DiscoveryRetryTests(unittest.TestCase):
    """저장 실패 결과를 보존하며 성공 상태를 만들어 내지 않는 호출 경계를 검사한다."""

    def test_default_does_not_retry_saved_failure(self) -> None:
        """명시 옵션이 없으면 저장 실패 결과를 읽기만 하고 중단한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 자동 재시도. Side Effects: 대역만 호출.
        """
        api = Mock(); api.call.return_value = research("TEMPLATE")
        with patch.object(seed_agent, "save_result"), self.assertRaisesRegex(ValueError, "RESEARCH_MODEL_NOT_COMPLETED"):
            seed_agent.ensure_research(api, {"id": "1", "revision": 1})
        self.assertEqual(api.call.call_count, 1)

    def test_explicit_retry_preserves_before_post_and_requires_complete_model(self) -> None:
        """명시 재시도는 원문 감사 저장 뒤 한 번 호출하고 모든 단계 성공을 확인한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 보존·호출·완료 계약 이탈. Side Effects: 대역만 호출.
        """
        api = Mock(); api.call.side_effect = [research("TEMPLATE"), research()]
        timeline = Mock(); timeline.attach_mock(api.call, "api")
        with patch.object(seed_agent, "save_result") as save:
            timeline.attach_mock(save, "save")
            result, called = seed_agent.ensure_research(api, {"id": "1", "revision": 1}, True)
        self.assertTrue(called)
        self.assertEqual(result["discovery"]["mode"], "MODEL")
        self.assertEqual([entry[0] for entry in timeline.mock_calls], ["api", "save", "api", "save"])
        self.assertEqual(save.call_args_list[0].args[0], "agent-research-before-retry")
        self.assertIn("analysis-1-revision-1:research-1:", api.call.call_args.kwargs["request_scope"])
        self.assertEqual(api.call.call_args.args[2], {"expectedRevision": 1})

    def test_partial_steps_never_become_model_completion(self) -> None:
        """mode만 MODEL인 이전 응답도 조회 계획이 실패하면 완료로 보지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 거짓 성공. Side Effects: 대역만 호출.
        """
        value = research(); value["discovery"]["steps"][0]["status"] = "TEMPLATE"
        api = Mock(); api.call.return_value = value
        with patch.object(seed_agent, "save_result"), self.assertRaisesRegex(ValueError, "RESEARCH_MODEL_NOT_COMPLETED"):
            seed_agent.ensure_research(api, {"id": "1", "revision": 1})

    def test_success_is_not_retried_even_with_flag(self) -> None:
        """이미 완료된 실제 조사에는 재시도 옵션이 있어도 모델을 다시 부르지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 불필요한 재시도. Side Effects: 대역만 호출.
        """
        api = Mock(); api.call.return_value = research()
        with patch.object(seed_agent, "save_result"):
            _, called = seed_agent.ensure_research(api, {"id": "1", "revision": 1}, True)
        self.assertFalse(called)
        api.call.assert_called_once()

    def test_same_body_needs_scope_to_avoid_replaying_initial_failure(self) -> None:
        """동일 분석 revision의 재시도는 별도 범위 키를 쓰며 같은 재전송 키는 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 초기 캐시 응답 재생·중복 요청.
        Side Effects: urllib 응답을 대역으로 교체하며 실제 HTTP·파일은 사용하지 않는다.
        """
        response = Mock()
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        response.read.return_value = b'{}'
        api = seed_reports.Api()
        with patch.object(seed_reports, "urlopen", return_value=response) as request:
            for scope in (None, None, "retry:analysis-1:research-1:result-a", "retry:analysis-1:research-1:result-a",
                          "retry:analysis-1:research-1:result-b"):
                api.call("POST", "/decision-agent/analyses/1/discover", {"expectedRevision": 1}, request_scope=scope)
        keys = [call.args[0].get_header("Idempotency-key") for call in request.call_args_list]
        self.assertEqual(keys[0], keys[1])
        self.assertNotEqual(keys[0], keys[2])
        self.assertEqual(keys[2], keys[3])
        self.assertNotEqual(keys[3], keys[4])


if __name__ == "__main__":
    unittest.main()
