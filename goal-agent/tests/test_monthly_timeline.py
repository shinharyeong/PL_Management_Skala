"""월별 확정본 선택·금액 보존·부분 장애·동시조회 경계를 메모리에서 검증한다."""
import asyncio
from copy import deepcopy
import unittest

from goal_agent.business import BusinessError
from goal_agent.monthly_timeline import dashboard_timeline


def master(identifier: str, month: int, seq: int = 1) -> dict:
    """월과 순번이 명시된 합성 확정본을 만든다.

    Args: identifier 기준 ID, month 월, seq 확정 순번.
    Returns: 확정본 조회 응답 형태의 사전.
    Raises: 없음. Side Effects: 메모리 객체 생성만 수행한다.
    """
    return {"id": identifier, "year": 2026, "month": month, "seq": seq, "label": f"검증 확정본 {month}.{seq}"}


def observation(basis: dict, actual: str | None = "100", gap: str | None = "-20") -> dict:
    """해당 월의 전사 KPI와 구분되는 조직 금액을 가진 월간 관찰을 만든다.

    Args: basis 합성 확정본, actual 전사 OP 실적, gap 전사 OP 계획 차이.
    Returns: monthly_pnl과 같은 출처·계획·소명 범위의 관찰.
    Raises: 없음. Side Effects: 메모리 객체만 생성한다.
    """
    params = {"masterId": basis["id"], "year": basis["year"], "month": basis["month"], "period": "MONTH"}
    return {"label": "월간 관찰", "source": {"path": "/api/v1/home/divisions", "params": params}, "warnings": [],
        "data": {"basis": deepcopy(basis), "period": "MONTH", "unit": "KRW", "comparison": "ACTUAL_VS_PLAN", "selectedOrganizationId": None,
            "company": {"dataStatus": "CONFIRMED", "kpis": [
                {"key": "OP", "actual": actual, "vsPlanAmount": gap},
                {"key": "REVENUE", "actual": "700", "vsPlanAmount": None},
                {"key": "COST", "actual": "600", "vsPlanAmount": None}]},
            "planSource": {"status": "AVAILABLE" if actual is not None and gap is not None else "UNAVAILABLE", "label": "기준월 승인 계획",
                "year": basis["year"], "fromMonth": basis["month"], "toMonth": basis["month"],
                "submissionId": None, "path": "/api/v1/home/divisions", "amountDerivation": "ACTUAL_MINUS_BACKEND_DIFFERENCE"},
            "explanationScope": {"status": "AVAILABLE", "scope": "THRESHOLD_EXCEEDED_ACCEPTED"},
            "rankingStatus": "PARTIAL", "total": {"op": "99999", "revenue": "88888", "vsPlanAmount": "77777"},
            "organizations": [{"organization": {"id": "20", "name": "합성 조직", "code": "F20"},
                "actualWon": "99999", "planWon": None, "gapWon": None, "rank": None,
                "acceptedCount": 0, "reviewingCount": 0, "explanationStatus": "NONE_IN_THRESHOLD_SCOPE",
                "explanations": [], "reviewing": [], "comparisonKey": f"{basis['id']}:{basis['year']}:{basis['month']:02d}:ACTUAL_VS_PLAN:20"}]}}


class TimelineBusiness:
    """월별 응답·장애와 동시에 진행한 조회 수를 기록하는 업무 대역."""

    def __init__(self, items: list[dict]) -> None:
        """독립적인 조회 목록과 응답 변경 조건을 준비한다.

        Args: items 연도별 확정본 목록.
        Returns: 없음. Raises: 없음. Side Effects: 테스트 메모리 초기화만.
        """
        self.items = items
        self.errors = {}
        self.values = {}
        self.mismatch = None
        self.calls = []
        self.active = 0
        self.maximum = 0

    async def bases(self, year: int) -> dict:
        """요청 연도와 같은 확정본 목록만 돌려준다.

        Args: year 조회 연도.
        Returns: items 목록.
        Raises: 없음. Side Effects: 없음. 외부 API를 호출하지 않는다.
        """
        return {"items": [deepcopy(item) for item in self.items if item["year"] == year]}

    async def query(self, tool: str, args: dict, basis: dict) -> dict:
        """월간 조회 계약을 확인하고 합성 월별 자료 또는 오류를 반환한다.

        Args: tool monthly_pnl, args 빈 인자, basis 해당 월의 실제 선택 기준.
        Returns: 합성 월간 관찰.
        Raises: BusinessError 선택된 장애. AssertionError 허용하지 않은 조회.
        Side Effects: 호출·동시조회 수 기록과 짧은 이벤트 루프 양보만 수행한다.
        """
        assert tool == "monthly_pnl" and args == {}
        self.calls.append(deepcopy(basis))
        self.active += 1
        self.maximum = max(self.maximum, self.active)
        try:
            await asyncio.sleep(0)
            if basis["month"] in self.errors:
                raise self.errors[basis["month"]]
            data = observation(basis, *self.values.get(basis["month"], ("100", "-20")))
            if basis["month"] == self.mismatch:
                data["data"]["planSource"]["fromMonth"] = basis["month"] + 1
            return data
        finally:
            self.active -= 1


class MonthlyTimelineTests(unittest.IsolatedAsyncioTestCase):
    """출처가 다른 월별 자료를 섞거나 없는 값을 만들어내지 않는지 검증한다."""

    async def test_latest_per_prior_month_keeps_selected_old_master(self) -> None:
        """이전 월은 최신 순번·ID, 기준월은 선택 구버전을 그대로 사용한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 확정본·조회 범위.
        Side Effects: 합성 업무 조회만 수행한다.
        """
        selected = master("30", 3, 1)
        business = TimelineBusiness([master("31", 3, 2), master("11", 1, 2), master("10", 1, 2), master("9", 1, 1), master("40", 4)])
        result = await dashboard_timeline(business, selected)
        self.assertEqual(len(result["months"]), 12)
        self.assertEqual([row["month"] for row in result["months"]], list(range(1, 13)))
        self.assertEqual(result["policy"], "LATEST_CONFIRMED_MASTER_PER_MONTH_THROUGH_BASIS")
        self.assertEqual(result["period"], "MONTHLY_SERIES")
        self.assertEqual(result["months"][0]["basis"]["id"], "11")
        self.assertEqual(result["months"][2]["basis"], selected)
        self.assertEqual(result["months"][1]["status"], "NO_CONFIRMED_MASTER")
        self.assertTrue(all(row["status"] == "AFTER_BASIS" for row in result["months"][3:]))
        self.assertTrue(all(row["company"] is None and row["monthly"] is None and row["basis"] is None
                            for row in result["months"] if row["status"] != "AVAILABLE"))
        self.assertEqual({row["id"] for row in business.calls}, {"11", "30"})
        result["basis"]["label"] = "변경"
        self.assertNotEqual(selected["label"], "변경")

    async def test_company_precision_negative_zero_and_missing_without_org_sum(self) -> None:
        """전사 KPI만 사용하며 음수·실제 영·결측과 큰 금액 정밀도를 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 금액 계산·결측 오류.
        Side Effects: 합성 업무 조회만 수행한다.
        """
        business = TimelineBusiness([master(str(i), i) for i in range(1, 5)])
        business.values = {1: ("-100.000001", "-20.000002"), 2: ("0", "0"), 3: ("9007199254740993.000001", "0.000001"), 4: (None, "-8")}
        result = await dashboard_timeline(business, master("4", 4))
        self.assertEqual(result["months"][0]["company"], {"actualWon": "-100.000001", "planWon": "-79.999999", "gapWon": "-20.000002", "revenueWon": "700", "costWon": "600"})
        self.assertEqual(result["months"][1]["company"]["planWon"], "0")
        self.assertEqual(result["months"][2]["company"]["planWon"], "9007199254740993.000000")
        self.assertIsNone(result["months"][3]["company"]["actualWon"])
        self.assertIsNone(result["months"][3]["company"]["planWon"])
        self.assertEqual(result["months"][3]["company"]["gapWon"], "-8")
        self.assertEqual(result["months"][0]["monthly"]["total"]["op"], "99999")
        self.assertEqual(result["months"][0]["monthly"]["planSource"]["path"], "/api/v1/home/divisions")
        self.assertEqual(result["months"][0]["monthly"]["planSource"]["fromMonth"], 1)

    async def test_month_error_and_wrong_plan_period_remain_local(self) -> None:
        """일부 월 장애·다른 기간의 계획을 해당 월 조회 불가로 제한한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 다른 월 오염 또는 오류 은폐.
        Side Effects: 합성 업무 조회만 수행한다.
        """
        business = TimelineBusiness([master(str(i), i) for i in range(1, 5)])
        business.errors[2] = BusinessError("UPSTREAM_TIMEOUT", "이 월 조회 지연", 504)
        business.mismatch = 3
        result = await dashboard_timeline(business, master("4", 4))
        self.assertEqual([row["status"] for row in result["months"][:4]], ["AVAILABLE", "UNAVAILABLE", "UNAVAILABLE", "AVAILABLE"])
        self.assertEqual(result["months"][1]["message"], "이 월 조회 지연")
        self.assertEqual(result["months"][1]["basis"]["id"], "2")
        self.assertIsNone(result["months"][1]["company"])
        self.assertIsNone(result["months"][2]["monthly"])

    async def test_auth_error_propagates_and_pending_queries_finish(self) -> None:
        """인증·권한 오류를 빈 월로 바꾸지 않고 미완료 작업을 남기지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 인증 오류 은폐·진행 작업 잔류.
        Side Effects: 합성 업무 조회와 취소만 수행한다.
        """
        for status, code in ((401, "AUTH_REQUIRED"), (403, "FORBIDDEN")):
            with self.subTest(status=status):
                business = TimelineBusiness([master(str(i), i) for i in range(1, 13)])
                business.errors[1] = BusinessError(code, "인증 확인 필요", status)
                with self.assertRaises(BusinessError) as raised:
                    await dashboard_timeline(business, master("12", 12))
                self.assertEqual(raised.exception.status, status)
                self.assertEqual(business.active, 0)

    async def test_concurrency_never_exceeds_three_and_future_is_unqueried(self) -> None:
        """연간 열두 칸을 반환하더라도 확정 과거 월만 세 개씩 조회한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 조회 한도·미래 조회 오류.
        Side Effects: 합성 업무 조회만 수행한다.
        """
        business = TimelineBusiness([master(str(i), i) for i in range(1, 13)])
        result = await dashboard_timeline(business, master("8", 8))
        self.assertEqual(business.maximum, 3)
        self.assertEqual(len(business.calls), 8)
        self.assertTrue(all(row["status"] == "AFTER_BASIS" for row in result["months"][8:]))
        self.assertEqual(business.active, 0)
