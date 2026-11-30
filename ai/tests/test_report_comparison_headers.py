"""실제 PDF 머리 구조의 계획 원값과 계획 대비 차이를 DB·모델 없이 구별한다."""
from copy import deepcopy
from decimal import Decimal
import unittest
from unittest.mock import Mock, patch

from app import contract
from app.pdf_structure import data_select as subject


class ReportComparisonHeaderTests(unittest.TestCase):
    """추출 표→공개 데이터 계약의 비교 열과 원 금액을 검증한다."""

    def test_explicit_comparison_wins_over_current_column_heuristic(self) -> None:
        """실적 열 존재와 관계없이 대비 표현은 차이이고 단독 계획은 원값이다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 분류 오류.
        Side Effects: 순수 머리 분류만 호출하며 파일·DB·네트워크 없음.
        """
        self.assertEqual(subject._classify("계획", True, True), {"t": "cmpval", "name": "계획"})
        self.assertEqual(subject._classify("합성 실적", True, True), {"t": "current"})
        for header, name in (("계획 대비", "계획"), ("계획比", "계획"), ("전월 대비", "직전 월"),
                             ("전년 대비 차이", "전년 동월"), ("추정 대비", "직전 추정")):
            for explicit in (False, True):
                with self.subTest(header=header, explicit=explicit):
                    self.assertEqual(subject._classify(header, True, explicit), {"t": "cmp", "name": name})
        for header in ("계획 대비 (%)", "계획대비율", "전월 대비 증가률"):
            self.assertEqual(subject._classify(header, True, True)["t"], "unknown")

    def pdf_block(self) -> dict:
        """실제 추출 PDF와 같은 중첩 table 봉투를 메모리에서 구성한다.

        Args: 없음. Returns: 계획·합성 실적·계획 대비 머리와 3개 지표 행.
        Raises: 없음. Side Effects: 새 메모리 사전만 생성한다.
        """
        return {"id": "b7", "kind": "table", "needs_review": [], "table": {"header_rows": 1, "rows": [
            [{"type": "text", "text": value} for value in ("12월 항목", "계획", "합성 실적", "계획 대비")],
            *[[{"type": "text", "text": label}, {"type": "number"}, {"type": "number"}, {"type": "number"}]
              for label in ("매출", "영업비용", "영업이익")],
        ]}}

    def fill(self, missing_plan: bool = False) -> tuple[dict, dict]:
        """실제 계약·표 분류·Decimal 계산을 실행하고 조회만 메모리 대역으로 제공한다.

        Args: missing_plan 매출 계획 결측 여부. Returns: 실제 데이터 응답과 변경 없는 원본 블록.
        Raises: AssertionError 원본 변경. Side Effects: 메모리 mock만 사용하며 DB·모델·파일 없음.
        """
        block = self.pdf_block()
        before = deepcopy(block)
        info = {"db_ready": True, "months": [{"year": 2026, "month": 12, "state": "확정", "version": "master-2026-12"}],
                "metrics": ["매출", "영업비용", "영업이익"], "orgs": []}
        bases = []
        for current, plan in (("86200000000", "85200000000"), ("75700000000", "75700000000"), ("10500000000", "9500000000")):
            bases.append({"현재": Decimal(current), "계획": Decimal(plan), "직전 월": None, "전년 동월": None, "직전 추정": None})
        if missing_plan:
            bases[0]["계획"] = None
        with patch.object(subject, "months", return_value=info), patch.object(subject, "_con", return_value=Mock()), patch.object(
                subject, "gaps", return_value={"groups": []}), patch.object(subject, "_bases", side_effect=bases):
            result = contract.data({"year": 2026, "month": 12}, [block])
        self.assertEqual(block, before)
        return result, block

    def test_pdf_contract_returns_actual_minus_plan_not_plan_again(self) -> None:
        """실제 PDF 표의 마지막 열을 +10억·0·+10억 원금액으로 채운다.

        Args: 없음. Returns: 없음. Raises: AssertionError 출처·차이 금액 불일치.
        Side Effects: DB 대역과 메모리 계약 호출만 사용한다.
        """
        result, _ = self.fill()
        self.assertEqual(result["dataStatus"], "CONFIRMED")
        rows = result["blocks"][0]["rows"]
        self.assertEqual([cell["text"] for cell in rows[0]], ["12월 항목", "계획", "합성 실적", "계획 대비"])
        self.assertEqual([[cell["won"] for cell in row[1:]] for row in rows[1:]], [
            ["85200000000", "86200000000", "1000000000"],
            ["75700000000", "75700000000", "0"],
            ["9500000000", "10500000000", "1000000000"],
        ])
        self.assertFalse(result["blocks"][0]["missing"])

    def test_missing_comparison_does_not_fabricate_zero_or_use_actual(self) -> None:
        """계획이 없으면 원값·차이 모두 결측으로 남기고 실적은 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 결측 대체·원금액 손실.
        Side Effects: DB 대역과 메모리 계약 호출만 사용한다.
        """
        result, _ = self.fill(missing_plan=True)
        row = result["blocks"][0]["rows"][1]
        self.assertTrue(row[1]["missing"])
        self.assertTrue(row[3]["missing"])
        self.assertNotIn("won", row[3])
        self.assertEqual(row[2]["won"], "86200000000")


if __name__ == "__main__":
    unittest.main()
