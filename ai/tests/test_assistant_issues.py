"""핵심 논점의 사실·기획 검토 초안·실제 소명 연결을 외부 호출 없이 검증한다."""
from __future__ import annotations

from copy import deepcopy
import unittest

from test_assistant_guards import observation_fixture, plan_arguments, selection_arguments
from app.decision_agent.assistant_brief import apply_prose_repair, numeric_repair_fields, resolve_brief
from app.decision_agent.assistant_core import FinishValidationError, exact_json, pointer_scalar, tool_schemas
from app.decision_agent.assistant_presentation import citation_catalog, explanation_options, model_observation


def issue_fixture(tool: str = "approved_explanations") -> tuple[list[dict], dict]:
    """금융 차이와 담당자 회신·실제 검토 의견을 연결한 합성 논점을 만든다.

    Args: tool 지원하는 소명 도구 종류.
    Returns: 실제 원장 계약의 합성 관찰들과 모델 종료 제안.
    Raises: StopIteration: 예상 원문 인용 후보가 없는 경우.
    Side Effects: 메모리만 사용하며 업무 자료·모델·DB에 접근하지 않는다.
    """
    finance = observation_fixture()
    explanation = observation_fixture(tool, 2)
    if tool == "approved_explanations":
        explanation["data"] = {"year": 2026, "baseMonth": 11, "total": 1, "returned": 1, "offset": 0,
            "hasMore": False, "nextOffset": None, "totalScope": "FIXED_SUBMISSIONS", "sourceTotalKnown": True,
            "items": [{"kind": "APPROVED_EXPLANATION", "organizationId": "7", "label": "합성 조직 · 외주비",
                       "text": "외주 계약 조건 조정으로 비용이 증가했다고 회신했습니다.",
                       "facts": {"explanationId": "91", "reportItemId": "9", "year": 2026, "month": 11,
                                 "scenario": "ACTUAL", "reviewNote": "계약 조건과 적용 기간을 재확인해야 합니다.",
                                 "reviewerName": "합성 검토자", "reviewerRole": "PLANNER"}}]}
        answer_path, review_path = "/data/items/0/text", "/data/items/0/facts/reviewNote"
    elif tool == "explanation_overview":
        explanation["data"] = {"items": [{"explanationId": "91", "organization": {"id": "7", "name": "합성 조직"},
            "answer": "외주 계약 조건 조정으로 비용이 증가했다고 회신했습니다.",
            "reviewNote": "계약 조건과 적용 기간을 재확인해야 합니다."}]}
        answer_path, review_path = "/data/items/0/answer", "/data/items/0/reviewNote"
    else:
        explanation["data"] = {"selectedExplanation": {"id": "91", "verdict": "ACCEPTED",
            "answer": "외주 계약 조건 조정으로 비용이 증가했다고 회신했습니다.",
            "reviewNote": "계약 조건과 적용 기간을 재확인해야 합니다."}}
        answer_path, review_path = "/data/selectedExplanation/answer", "/data/selectedExplanation/reviewNote"
    observations = [finance, explanation]
    catalog = citation_catalog(observations)
    answer = next(item["id"] for item in catalog if item["observationId"] == "obs-2" and item["path"] == answer_path)
    review = next(item["id"] for item in catalog if item["observationId"] == "obs-2" and item["path"] == review_path)
    proposal = selection_arguments()
    proposal["findings"][0]["citationIds"].append(answer)
    proposal["findings"].append({"id": "f2", "kind": "INTERPRETATION",
        "text": "AI 기획 검토 초안으로 계약 조건과 적용 기간을 우선 확인할 것을 제안합니다.",
        "citationIds": [answer, review], "uncertainty": "담당자 회신이 연간 차이의 원인을 입증하지는 않습니다."})
    proposal["issues"] = [{"id": "issue-a", "title": "외주 비용 차이와 계약 조건 확인",
        "factFindingIds": ["f1"], "opinionFindingId": "f2", "explanationIds": ["91"]}]
    return observations, proposal


class AssistantIssueTests(unittest.TestCase):
    """논점 구성의 근거 연결과 기존 계약 호환을 검사한다."""

    def test_issues_connect_verified_facts_opinion_and_supported_explanation_sources(self) -> None:
        """지원하는 소명 원문의 인용과 연결한 논점만 동일 ID로 반환한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 논점·인용·원장 변조.
        Side Effects: 합성 입력만 메모리에서 검증한다.
        """
        for tool in ("approved_explanations", "explanation_overview", "explanation_detail"):
            with self.subTest(tool=tool):
                observations, proposal = issue_fixture(tool)
                before = deepcopy(observations)
                result = resolve_brief(proposal, observations, plan_arguments()["requirements"])
                self.assertEqual(result["brief"]["issues"], proposal["issues"])
                self.assertEqual(result["status"], "COMPLETED")
                self.assertEqual(len(result["citations"]), 3)
                self.assertEqual(observations, before)

    def test_missing_issues_keep_legacy_finish_contract(self) -> None:
        """이전 종료 입력에 논점 필드가 없어도 새 사실을 합성하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 기존 계약 파손.
        Side Effects: 메모리 검증만 수행한다.
        """
        result = resolve_brief(selection_arguments(), [observation_fixture()], plan_arguments()["requirements"])
        self.assertEqual(result["brief"]["issues"], [])

    def test_unknown_or_unlinked_explanation_and_wrong_finding_kind_are_rejected(self) -> None:
        """다른 소명·메타데이터만 인용·잘못된 의견 종류·중복 논점을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 불법 논점 연결 수락.
        Side Effects: 합성 사본만 변경한다.
        """
        observations, proposal = issue_fixture()
        variants = []
        for key, value in (("explanationIds", ["missing"]), ("factFindingIds", ["f2"]),
                           ("opinionFindingId", "f1"), ("factFindingIds", ["f1", "f1"]),
                           ("explanationIds", ["91", "91"])):
            candidate = deepcopy(proposal)
            candidate["issues"][0][key] = value
            variants.append(candidate)
        duplicate = deepcopy(proposal)
        duplicate["issues"].append({**duplicate["issues"][0], "id": "issue-b", "title": " " + duplicate["issues"][0]["title"] + " "})
        variants.append(duplicate)
        metadata = deepcopy(proposal)
        identifier = next(item["id"] for item in citation_catalog(observations) if item["path"] == "/data/items/0/facts/explanationId")
        metadata["findings"][0]["citationIds"] = [metadata["findings"][0]["citationIds"][0], identifier]
        metadata["issues"][0]["opinionFindingId"] = None
        variants.append(metadata)
        for candidate in variants:
            with self.subTest(issue=candidate["issues"]), self.assertRaises(FinishValidationError):
                resolve_brief(candidate, observations, plan_arguments()["requirements"])

    def test_detail_must_be_accepted_and_failed_observation_cannot_supply_an_issue(self) -> None:
        """미수락 회신과 실패 관찰의 소명은 논점에 연결할 수 없다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 미수락·실패 원문 수락.
        Side Effects: 합성 원장 사본만 변경한다.
        """
        observations, proposal = issue_fixture("explanation_detail")
        observations[1]["data"]["selectedExplanation"]["verdict"] = "REVIEWING"
        with self.assertRaises(FinishValidationError):
            resolve_brief(proposal, observations, plan_arguments()["requirements"])
        observations, proposal = issue_fixture()
        observations[1]["status"] = "ERROR"
        with self.assertRaises(FinishValidationError):
            resolve_brief(proposal, observations, plan_arguments()["requirements"])

    def test_numeric_title_repair_cannot_change_linked_evidence(self) -> None:
        """숫자 제목의 수정은 제목 문자열에만 한정하고 소명·의견 연결은 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 숫자 허용·연결 필드 변조.
        Side Effects: 제안 사본을 메모리에서 수정한다.
        """
        observations, proposal = issue_fixture()
        proposal["issues"][0]["title"] = "외주비 30억 미달"
        with self.assertRaises(FinishValidationError) as caught:
            resolve_brief(proposal, observations, plan_arguments()["requirements"])
        fields = numeric_repair_fields(proposal, caught.exception)
        self.assertEqual(fields, ["issues.0.title"])
        patched = apply_prose_repair(proposal, {"updates": [{"path": fields[0], "text": "외주 비용 차이 확인"}]}, fields)
        self.assertEqual(patched["issues"][0]["explanationIds"], ["91"])
        self.assertEqual(resolve_brief(patched, observations, plan_arguments()["requirements"])["status"], "COMPLETED")

    def test_model_options_keep_real_review_notes_and_available_explanation_ids(self) -> None:
        """모델 문맥은 원문 의견·역할과 실제 제공한 인용 선택지만 12KB 안에 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문 누락·가짜 선택지·예산 초과.
        Side Effects: 합성 모델용 문맥만 생성한다.
        """
        observations, _ = issue_fixture()
        view = model_observation(observations[1], citation_catalog(observations))
        row = view["context"]["items"][0]
        self.assertEqual(row["facts"]["reviewerRole"], "PLANNER")
        self.assertIn("재확인", row["facts"]["reviewNote"])
        self.assertEqual(view["explanationOptions"][0]["explanationId"], "91")
        available = {item["id"] for item in view["citationOptions"]}
        for option in view["explanationOptions"]:
            self.assertTrue(set(option["answerCitationIds"] + option["reviewCitationIds"]) <= available)
        self.assertLessEqual(len(exact_json(view).encode()), 12 * 1024)
        for item in view["citationOptions"]:
            value = pointer_scalar(observations[1], item["sourceField"])
            self.assertEqual(item["value"], value[:480] if isinstance(value, str) else exact_json(value))
        finish = next(item for item in tool_schemas([], plan_arguments()["requirements"]) if item["function"]["name"] == "finish_answer")
        self.assertIn("issues", finish["function"]["parameters"]["properties"])

    def test_review_note_without_nonblank_reply_is_not_an_explanation_link(self) -> None:
        """검토 의견만 있고 회신이 비어 있으면 모델 선택지와 논점 연결에서 모두 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 빈 회신을 소명으로 인정한 경우.
        Side Effects: 합성 소명과 모델 인용 사본만 메모리에서 검증한다.
        """
        for tool in ("approved_explanations", "explanation_overview", "explanation_detail"):
            for answer in (None, "", "  \n"):
                with self.subTest(tool=tool, answer=answer):
                    observations, proposal = issue_fixture(tool)
                    data = observations[1]["data"]
                    row = data["selectedExplanation"] if tool == "explanation_detail" else data["items"][0]
                    row["text" if tool == "approved_explanations" else "answer"] = answer
                    catalog = citation_catalog(observations)
                    review = next(item["id"] for item in catalog if item["path"].endswith("/reviewNote"))
                    proposal["findings"][0]["citationIds"] = [proposal["findings"][0]["citationIds"][0], review]
                    proposal["findings"][1]["citationIds"] = [review]
                    self.assertEqual(model_observation(observations[1], catalog)["explanationOptions"], [])
                    with self.assertRaises(FinishValidationError) as caught:
                        resolve_brief(proposal, observations, plan_arguments()["requirements"])
                    self.assertEqual(caught.exception.field_issues, ["issues.0.explanationIds"])

    def test_review_state_distinguishes_empty_from_not_provided_for_all_sources(self) -> None:
        """원문 검토 필드의 null·공백과 조회에서 미제공한 상태를 구분한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 기록 존재 상태 오인.
        Side Effects: 세 도구의 합성 원문 사본만 메모리에서 변경한다.
        """
        for tool in ("approved_explanations", "explanation_overview", "explanation_detail"):
            for note, expected in ((None, "EMPTY"), ("  ", "EMPTY"), ("missing", "NOT_PROVIDED")):
                with self.subTest(tool=tool, note=note):
                    observations, _ = issue_fixture(tool)
                    data = observations[1]["data"]
                    row = data["selectedExplanation"] if tool == "explanation_detail" else data["items"][0]
                    source = row["facts"] if tool == "approved_explanations" else row
                    if note == "missing":
                        source.pop("reviewNote")
                    else:
                        source["reviewNote"] = note
                    option = model_observation(observations[1], citation_catalog(observations))["explanationOptions"][0]
                    self.assertEqual(option["reviewNoteState"], expected)
                    self.assertIsNone(option["reviewNoteExcerpt"])
                    self.assertEqual(option["explanationId"], "91")

    def test_current_reply_and_acknowledgment_stay_with_the_same_explanation_id(self) -> None:
        """급여 회신과 확인 문구를 다른 소명의 사유·미기록 상태와 섞지 않고 전달한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 소명 ID별 원문 혼합.
        Side Effects: 실제 자료를 읽지 않고 오류 사례를 닮은 합성 원장만 구성한다.
        """
        observations, _ = issue_fixture()
        first = observations[1]["data"]["items"][0]
        first["label"] = "합성 네트워크 조직 · 급여 · 월간 수락 소명"
        first["text"] = "월간 급여 실적이 확정되었으며 계획 범위 안입니다."
        first["facts"].update(explanationId="2433", reviewNote="확인했습니다.")
        second = deepcopy(first)
        second["label"] = "합성 미디어 조직 · 광고비 · 월간 수락 소명"
        second["text"] = "광고 캠페인 집행 시점이 앞당겨졌습니다."
        second["facts"].update(explanationId="2434", reviewNote=None)
        observations[1]["data"]["items"].append(second)
        before = deepcopy(observations)
        view = model_observation(observations[1], citation_catalog(observations))
        options = {item["explanationId"]: item for item in view["explanationOptions"]}
        self.assertEqual(options["2433"]["answerExcerpt"], first["text"])
        self.assertEqual(options["2433"]["sourceLabel"], first["label"])
        self.assertEqual(options["2433"]["reviewNoteExcerpt"], "확인했습니다.")
        self.assertEqual(options["2433"]["reviewNoteState"], "PRESENT")
        self.assertTrue(options["2433"]["reviewNoteCitationAvailable"])
        self.assertEqual(options["2434"]["answerExcerpt"], second["text"])
        self.assertEqual(options["2434"]["reviewNoteState"], "EMPTY")
        paths = {item["id"]: item["sourceField"] for item in view["citationOptions"]}
        for identifier, index in (("2433", 0), ("2434", 1)):
            for citation in options[identifier]["answerCitationIds"] + options[identifier]["reviewCitationIds"]:
                self.assertTrue(paths[citation].startswith(f"/data/items/{index}/"))
        self.assertLessEqual(len(exact_json(view).encode()), 12 * 1024)
        self.assertEqual(observations, before)

    def test_long_note_or_missing_citation_does_not_become_an_absent_record(self) -> None:
        """긴 의견의 발췌와 인용 생략은 실제 기록 부재로 바뀌지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 잘림·인용 누락을 부재로 오인하거나 예산 초과.
        Side Effects: 합성 입력과 인용 목록 사본만 메모리에서 처리한다.
        """
        observations, _ = issue_fixture()
        note = "계약 조건과 적용 기간의 추가 검토가 필요합니다. " * 100
        observations[1]["data"]["items"][0]["facts"]["reviewNote"] = note
        before = deepcopy(observations)
        view = model_observation(observations[1], citation_catalog(observations))
        option = view["explanationOptions"][0]
        self.assertEqual(option["reviewNoteState"], "PRESENT")
        self.assertTrue(option["reviewNoteExcerptTruncated"])
        self.assertTrue(note.startswith(option["reviewNoteExcerpt"]))
        self.assertLessEqual(len(exact_json(view).encode()), 12 * 1024)
        answer_only = [item for item in view["citationOptions"] if item["sourceField"].endswith("/text")]
        without_review = explanation_options(observations[1], answer_only)[0]
        self.assertEqual(without_review["reviewNoteState"], "PRESENT")
        self.assertFalse(without_review["reviewNoteCitationAvailable"])
        self.assertEqual(without_review["reviewCitationIds"], [])
        self.assertEqual(without_review["reviewNoteExcerpt"], option["reviewNoteExcerpt"])
        self.assertEqual(observations, before)


if __name__ == "__main__":
    unittest.main()
