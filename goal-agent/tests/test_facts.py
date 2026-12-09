"""실제 경로·단위·조직에 연결된 숫자 및 소명 인용의 회귀 검증."""

import unittest

from goal_agent.facts import fact_catalog, quote_catalog, render_answer
from goal_agent.graph import model_observation
import json


def observation(identifier: str, data: dict, tool: str = "organization_pnl") -> dict:
    """원본 데이터와 도구 출처를 가진 합성 관찰을 만든다.

    Args: identifier 근거 ID, data 원본 관찰, tool 실제 도구명.
    Returns: facts 모듈의 관찰 계약.
    Raises: 없음. Side Effects: 없음.
    """
    return {"id": identifier, "tool": tool, "label": "손익 관찰", "data": data}


class TypedFactTests(unittest.TestCase):
    """일반 숫자와 재무 수치를 구분하고 원래 부호·조직·단위를 유지한다."""

    def test_year_identifier_and_count_cannot_become_money_facts(self) -> None:
        """연도·식별자·건수는 금액 근거가 아니며 임의 금액 문장도 허용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 메타데이터 금액 오인. Side Effects: 없음.
        """
        source = observation("ev-year", {"year": 2026, "id": "2026", "month": 11, "count": 2026})
        self.assertEqual(fact_catalog(source), [])
        with self.assertRaises(ValueError):
            render_answer("개선 효과는 2026억입니다.", [source], [source["id"]])
        with self.assertRaises(ValueError):
            render_answer("개선 효과는 [[fact-ev-year-0]]입니다.", [source], [source["id"]])

    def test_negative_money_and_ratio_preserve_sign_and_units(self) -> None:
        """음수 차액·비율을 절댓값으로 바꾸지 않고 명시 단위로 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 부호·단위 손실. Side Effects: 없음.
        """
        source = observation("ev-negative", {"organization": {"id": "20", "name": "미디어사업부"},
                                               "gapAmount": "-1800000000", "vsPlanRate": "-18"})
        facts = fact_catalog(source)
        by_path = {fact["path"]: fact for fact in facts}
        money, ratio = by_path["/gapAmount"], by_path["/vsPlanRate"]
        self.assertEqual((money["value"], money["unit"], money["display"]), ("-1800000000", "WON", "-18억 원"))
        self.assertEqual((ratio["unit"], ratio["display"]), ("PERCENT", "-18%"))
        answer, used = render_answer(f"차액은 [[{money['id']}]], 비율은 [[{ratio['id']}]]입니다.", [source], [source["id"]])
        self.assertIn("-18억 원 (미디어사업부 · 소명 대상 차액)", answer)
        self.assertIn("-18%", answer)
        self.assertEqual(used, facts)

    def test_unselected_observation_fact_cannot_be_cited(self) -> None:
        """같은 값이 있어도 선택하지 않은 관찰의 fact ID는 인용하지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 다른 근거 인용. Side Effects: 없음.
        """
        first = observation("ev-a", {"op": "1800000000"})
        second = observation("ev-b", {"op": "1800000000"})
        foreign = fact_catalog(second)[0]
        with self.assertRaises(ValueError):
            render_answer(f"이익은 [[{foreign['id']}]]입니다.", [first, second], [first["id"]])

    def test_actual_path_subject_and_repeated_fact_are_preserved(self) -> None:
        """같은 수치의 조직들이 있어도 실제 인용 경로의 조직을 표시하고 사용 목록은 중복하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 조직·경로 오연결. Side Effects: 없음.
        """
        source = observation("ev-orgs", {"columns": [
            {"organization": {"id": "20", "name": "미디어사업부"}, "op": "1800000000"},
            {"organization": {"id": "30", "name": "플랫폼사업부"}, "op": "1800000000"}]})
        fact = next(row for row in fact_catalog(source) if row["path"] == "/columns/1/op")
        answer, used = render_answer(f"관찰값은 [[{fact['id']}]]입니다. 같은 기준 [[{fact['id']}]]를 사용합니다.", [source], [source["id"]])
        self.assertIn("플랫폼사업부", answer)
        self.assertNotIn("미디어사업부", answer)
        self.assertEqual(used, [fact])

    def test_direct_numbers_are_rejected_even_when_equal_to_observation(self) -> None:
        """관찰과 같은 숫자라도 모델의 직접 기입 대신 typed fact 인용을 요구한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 직접 숫자 통과. Side Effects: 없음.
        """
        source = observation("ev-op", {"op": "1800000000"})
        for answer in ("이익은 18억입니다.", "이익은 -18억입니다.", "첫째 1번 방안입니다."):
            with self.subTest(answer=answer), self.assertRaises(ValueError):
                render_answer(answer, [source], [source["id"]])

    def test_eok_fields_require_calculation_tool_and_unknown_values_are_ignored(self) -> None:
        """억원 필드는 계산 도구 출처일 때만 인정하고 미확인·비유한 값은 수집하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 단위·비유한 값 오인. Side Effects: 없음.
        """
        data = {"currentEok": "920", "year": 2026, "op": "NaN", "revenue": True, "cost": None, "opDiff": "Infinity"}
        self.assertEqual(fact_catalog(observation("ev-api", data)), [])
        facts = fact_catalog(observation("ev-calc", data, "calculate_scenarios"))
        self.assertEqual(len(facts), 1)
        self.assertEqual((facts[0]["path"], facts[0]["unit"], facts[0]["display"]), ("/currentEok", "EOK", "920억 원"))

    def test_quote_catalog_keeps_each_organization_with_its_own_original_quote(self) -> None:
        """한 행에서 일치한 조직 ID·이름·실제 회신만 후보 근거로 인정한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 조직 교차 인용. Side Effects: 없음.
        """
        quote = "OTT 정산 일정이 다음 달로 이연되었습니다."
        data = {"items": [{"organization": {"id": "20", "name": "미디어사업부"}, "answer": quote},
                          {"organization": {"id": "30", "name": "플랫폼사업부"}, "answer": "광고 집행이 조정되었습니다."}]}
        quotes = quote_catalog(observation("ev-rows", data))
        self.assertEqual([(row["organizationId"], row["organizationName"], row["text"]) for row in quotes], [
            ("20", "미디어사업부", quote), ("30", "플랫폼사업부", "광고 집행이 조정되었습니다.")])
        self.assertEqual([row["path"] for row in quotes], ["/items/0/answer", "/items/1/answer"])

    def test_unscoped_or_short_text_does_not_create_a_selectable_quote(self) -> None:
        """조직이 없거나 식별할 수 없는 짧은 문장은 선택 가능한 원문으로 만들지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 중첩 사유 오연결. Side Effects: 없음.
        """
        data = {"items": [{"answer": "어느 조직의 회신인지 확인되지 않는 문장입니다."},
                          {"organization": {"id": "20", "name": "미디어사업부"}, "answer": "완료"},
                          {"organization": {"id": "30", "name": ""}, "answer": "조직 이름이 없는 미확인 문장입니다."},
                          {"organization": {"id": "40", "name": "AI사업부"}, "title": "메타데이터 문장은 실제 회신이 아닙니다."}]}
        self.assertEqual(quote_catalog(observation("ev-invalid", data)), [])

    def test_quote_catalog_pins_original_row_path_organization_and_text(self) -> None:
        """원문 선택 ID가 같은 행의 조직·원문·원천 경로에 안정적으로 연결된다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 원문 ID·경로 오연결. Side Effects: 없음.
        """
        text = "  OTT 정산 일정이 다음 달로 이연되었습니다.  "
        source = observation("ev-quotes", {"items": [{"organization": {"id": "20", "name": "미디어사업부"}, "answer": text}]})
        quotes = quote_catalog(source)
        self.assertEqual(quotes, [{"id": "quote-ev-quotes-0", "evidenceId": "ev-quotes", "organizationId": "20",
                                  "organizationName": "미디어사업부", "path": "/items/0/answer", "text": text}])
        self.assertEqual(quote_catalog(source), quotes)
        other = observation("ev-other", source["data"])
        self.assertNotEqual(quote_catalog(other)[0]["id"], quotes[0]["id"])

    def test_quote_catalog_does_not_inherit_parent_organization_for_nested_text(self) -> None:
        """조직 없는 중첩 원문은 제외하고 자체 조직이 있는 하위 행만 수집한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 부모 조직 상속 또는 메타데이터 오인. Side Effects: 없음.
        """
        source = observation("ev-nested", {"organization": {"id": "20", "name": "미디어사업부"},
            "title": "메타데이터 문장은 소명 원문이 아닙니다.",
            "detail": {"answer": "조직 정보가 없는 중첩 회신입니다."},
            "children": [{"organization": {"id": "30", "name": "플랫폼사업부"}, "reason": "하위 조직에서 직접 회신한 문장입니다."}]})
        quotes = quote_catalog(source)
        self.assertEqual(len(quotes), 1)
        self.assertEqual((quotes[0]["organizationId"], quotes[0]["path"]), ("30", "/children/0/reason"))

    def test_b2b_organization_name_is_allowed_without_allowing_literal_money(self) -> None:
        """선택 근거의 B2B 조직명은 허용하되 이름 밖 직접 적은 금액은 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 조직명 차단 또는 수치 우회. Side Effects: 없음.
        """
        source = observation("ev-b2b", {"organization": {"id": "40", "name": "B2B사업부"},
                                      "answer": "계약 일정 변경으로 다음 달 인식 예정입니다.", "op": "-1800000000"})
        fact = fact_catalog(source)[0]
        answer, used = render_answer(f"B2B사업부의 영업이익은 [[{fact['id']}]]입니다.", [source], [source["id"]])
        self.assertIn("B2B사업부", answer)
        self.assertIn("-18억 원", answer)
        self.assertEqual(used, [fact])
        with self.assertRaises(ValueError):
            render_answer("B2B사업부가 18억을 확보했습니다.", [source], [source["id"]])
        unrelated = observation("ev-unrelated", {"op": "1800000000"})
        with self.assertRaises(ValueError):
            render_answer("B2B사업부의 근거를 확인했습니다.", [source, unrelated], [unrelated["id"]])

    def test_selected_report_item_codes_keep_exact_names_and_require_typed_amounts(self) -> None:
        """실제 수락 보고 항목의 B2B·5G 코드만 허용하며 직접 금액과 fact 검증은 유지한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 오탐 또는 직접 숫자 우회.
        Side Effects: 합성 관찰만 사용한다.
        """
        card = {"explanationId": "4", "organization": {"id": "40", "name": "신사업부"},
                "item": "신사업/기타B2B", "answer": "계약 정산 일정에 차이가 있습니다.", "gapAmount": "-1800000000"}
        source = observation("ev-items", {"items": [card, {**card, "explanationId": "5", "item": "5G서비스"}]}, "explanations")
        fact = fact_catalog(source)[0]
        template = f"신사업/기타B2B의 수락 사유와 5G서비스를 확인했습니다. 차액은 [[{fact['id']}]]입니다."
        answer, used = render_answer(template, [source], [source["id"]], compact=True)
        self.assertIn("신사업/기타B2B의 수락 사유와 5G서비스를", answer)
        self.assertIn("-18억 원", answer)
        self.assertEqual(used, [fact])
        for invalid in ("신사업/기타B2B가 18억을 확보했습니다.", "5G서비스의 차액은 -1800000000원입니다.",
                        "신사업/기타B2B의 비율은 5%입니다.", "5G서비스 [[fact-not-observed]]입니다."):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                render_answer(invalid, [source], [source["id"]])

    def test_report_item_code_exceptions_follow_selected_observation_and_exact_name(self) -> None:
        """미인용 근거와 원문에 없는 접두·접미·변형 보고 항목은 코드 숫자 예외를 받지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 밖 이름 허용.
        Side Effects: 메모리의 합성 관찰만 사용한다.
        """
        source = observation("ev-item-boundary", {"items": [{"explanationId": "4", "item": "신사업/기타B2B",
            "organization": {"id": "40", "name": "신사업부"}, "answer": "고객 계약이 다음 달 인식됩니다."}]}, "explanations")
        other = observation("ev-other-item", {"op": "100000000"})
        with self.assertRaises(ValueError):
            render_answer("신사업/기타B2B를 확인했습니다.", [source, other], [other["id"]])
        for invalid in ("신사업/기타B3B를 확인했습니다.", "기타B2B를 확인했습니다.",
                        "신사업/기타B2B서비스를 확인했습니다.", "비신사업/기타B2B를 확인했습니다.",
                        "신사업/기타B2B/추가를 확인했습니다."):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                render_answer(invalid, [source], [source["id"]])
        for allowed in ("‘신사업/기타B2B’ 항목입니다.", "신사업/기타B2B입니다.", "신사업/기타B2B에서 확인했습니다."):
            rendered, used = render_answer(allowed, [source], [source["id"]])
            self.assertEqual(rendered, allowed)
            self.assertEqual(used, [])

    def test_only_known_structured_report_paths_allow_item_codes(self) -> None:
        """정해진 보고 경로만 코드 이름을 허용하고 자유 원문·임의 label·검토 중 항목은 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 자유 문자열의 숫자 예외 전파.
        Side Effects: 합성 JSON만 생성한다.
        """
        org = {"id": "40", "name": "신사업부"}
        card = {"explanationId": "4", "item": "신사업/기타B2B", "organization": org, "answer": "실제 수락 원문입니다."}
        monthly = observation("ev-month-item", {"organizations": [{"organization": org, "explanations": [card]}]}, "monthly_pnl")
        historical = observation("ev-history-item", {"items": [card]}, "historical_explanations")
        drivers = observation("ev-driver-item", {"items": [{"organization": org, "reportItemName": "5G서비스", "opDiff": "10"}]}, "profit_drivers")
        for source, name in ((monthly, card["item"]), (historical, card["item"]), (drivers, "5G서비스")):
            answer, _ = render_answer(f"{name}의 원천을 확인했습니다.", [source], [source["id"]])
            self.assertIn(name, answer)
        unsupported = [
            observation("ev-root-item", {"item": card["item"], "organization": org}, "explanations"),
            observation("ev-nested-item", {"notes": {"items": [card]}}, "explanations"),
            observation("ev-other-tool", {"items": [card]}, "company_pnl"),
            observation("ev-reviewing-item", {"items": [], "reviewing": [card]}, "explanations"),
            observation("ev-pending-item", {"items": [{**card, "verdict": "PENDING"}]}, "explanations"),
            observation("ev-unscoped-item", {"items": [{**card, "organization": None}]}, "explanations"),
            observation("ev-free-item", {"items": [{**card, "item": "용역", "answer": card["item"],
                         "reason": card["item"], "label": card["item"], "name": card["item"]}]}, "explanations"),
        ]
        for source in unsupported:
            with self.subTest(source=source["id"]), self.assertRaises(ValueError):
                render_answer("신사업/기타B2B의 근거입니다.", [source], [source["id"]])

    def test_report_item_markdown_and_compound_particles_preserve_numeric_guards(self) -> None:
        """정확한 항목의 강조·코드·복합 조사는 허용하되 변형 이름과 바깥 직접 금액은 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 정상 표기 오탐 또는 수치 검증 우회.
        Side Effects: 합성 관찰만 메모리에서 검사한다.
        """
        name = "신사업/기타B2B"
        source = observation("ev-formatted-item", {"items": [{"explanationId": "4", "organization": {"id": "40", "name": "신사업부"},
            "item": name, "answer": "계약 정산 시점이 다릅니다.", "gapAmount": "-1800000000"}]}, "explanations")
        allowed = [f"{marker}{name}{marker}의 소명입니다." for marker in ("**", "*", "***", "__", "_", "___", "`", "``")]
        allowed += [f"{name}{particle} 정산 시점을 확인합니다." for particle in ("에서는", "으로는", "에서만", "부터는", "까지도", "과는")]
        for answer in allowed:
            with self.subTest(answer=answer):
                rendered, facts = render_answer(answer, [source], [source["id"]])
                self.assertEqual(rendered, answer)
                self.assertEqual(facts, [])
        for answer in (f"**{name}**의 차이는 18억원입니다.", f"`{name}`의 비율은 5%입니다.",
                       f"**비{name}**의 소명입니다.", f"**{name}서비스**의 소명입니다.",
                       f"`{name}원`입니다.", f"**{name}*의 소명입니다.", f"`{name}``의 소명입니다."):
            with self.subTest(answer=answer), self.assertRaises(ValueError):
                render_answer(answer, [source], [source["id"]])
        other = observation("ev-formatted-other", {"op": "1"})
        with self.assertRaises(ValueError):
            render_answer(f"**{name}**의 소명입니다.", [source, other], [other["id"]])

    def test_numeric_and_financial_item_names_cannot_bypass_direct_number_validation(self) -> None:
        """항목 필드 자체가 숫자·금액 문장이어도 직접 수치 검사 예외로 사용하지 못한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 구조화 필드에 의한 숫자 우회.
        Side Effects: 합성 원문만 검사한다.
        """
        for name in ("18", "2026년 매출", "18억원 증가", "B2B 매출 18억원", "B2B18원", "5G 인력 100명", "B2B\n18억 원",
                     "B2B 매출 100USD 증가", "B2B 매출 USD100", "B2B 투입 100M/M"):
            source = observation("ev-unsafe-item", {"items": [{"explanationId": "4", "organization": {"id": "40", "name": "신사업부"},
                "item": name, "answer": "보고 항목에 적힌 문자열입니다.", "gapAmount": "1800000000"}]}, "explanations")
            with self.subTest(name=name), self.assertRaises(ValueError):
                render_answer(f"{name} 항목을 확인했습니다.", [source], [source["id"]])

    def test_tiny_money_renders_plain_decimal_without_scientific_notation(self) -> None:
        """작은 금액과 비율도 보고서에는 지수 표기 없이 실제 십진 문자열로 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 과학 표기 또는 정밀도 손실. Side Effects: 없음.
        """
        source = observation("ev-tiny", {"op": "0.00001", "opMarginRate": "0.000000000000001"})
        facts = fact_catalog(source)
        self.assertEqual(facts[0]["display"], "0.00001원")
        self.assertEqual(facts[1]["display"], "0.000000000000001%")
        answer, _ = render_answer(f"영업이익 [[{facts[0]['id']}]], 이익률 [[{facts[1]['id']}]]입니다.", [source], [source["id"]])
        self.assertNotRegex(answer, r"[0-9][eE][+-]?[0-9]")

    def test_money_display_truncates_to_two_decimals_with_thousands_separator(self) -> None:
        """답변 금액은 화면 규칙대로 억 원 둘째 자리까지 버리고 쉼표를 붙이며 원 금액은 그대로 둔다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 표시 규칙 위반·원 금액 변경. Side Effects: 없음.
        """
        source = observation("ev-big", {"op": "1048229075000", "vsPlanAmount": "-2569834999"})
        facts = fact_catalog(source)
        self.assertEqual((facts[0]["value"], facts[0]["display"]), ("1048229075000", "10,482.29억 원"))
        self.assertEqual(facts[1]["display"], "-25.69억 원")
        huge = fact_catalog(observation("ev-huge", {"op": "9" * 160}))
        self.assertEqual(huge[0]["display"], f"{int('9' * 152):,}.99억 원")

    def test_large_observation_preserves_selectable_quote_and_fact_ids(self) -> None:
        """큰 원문 응답에서도 모델이 실제 ID를 선택하고 생략 범위를 알 수 있게 한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 근거 ID 손실 또는 생략 은폐. Side Effects: 없음.
        """
        source = observation("ev-large", {"padding": "x" * 30000, "items": [{
            "organization": {"id": "20", "name": "미디어사업부"},
            "answer": "OTT 정산 일정이 다음 달로 이연되었습니다.", "gapAmount": "-1800000000"}]})
        source.update(facts=fact_catalog(source), quotes=quote_catalog(source))
        result = json.loads(model_observation(source))
        self.assertTrue(result["partial"])
        self.assertEqual(result["quotes"], source["quotes"])
        self.assertEqual(result["facts"], source["facts"])
        self.assertEqual(result["quotesTotal"], 1)
        self.assertLess(len(model_observation(source)), 26000)

    def test_insight_balance_keeps_plan_variance_scope_and_period(self) -> None:
        """인사이트 잔여 계획 차이를 거래 잔액으로 바꾸지 않고 원 단위·예정 월을 보존한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 단위·추적 범위 오인. Side Effects: 없음.
        """
        data = {"track": {"orgId": 20, "orgName": "미디어사업부",
            "claim": {"targetMonth": "2026-12"}, "balance": {"scope": "ITEM_PLAN_VARIANCE_REFERENCE", "remainingGapWon": "1200000000"},
            "months": [{"month": "2026-10", "actual": "10600000000", "plan": "10000000000", "diff": "600000000"}]}}
        e = observation("ev-track", data, "insight_signal")
        facts = {item["path"]: item for item in fact_catalog(e)}
        balance = facts["/track/balance/remainingGapWon"]
        self.assertEqual(balance["display"], "12억 원")
        self.assertIn("정산 잔액 아님", balance["label"])
        self.assertEqual(facts["/track/claim/targetMonth"]["unit"], "PERIOD")
        self.assertEqual(facts["/track/months/0/actual"]["label"], "항목 실적")
        self.assertIn("2026-10", facts["/track/months/0/diff"]["subject"])
        data["track"]["balance"]["scope"] = "UNSUPPORTED"
        self.assertNotIn("/track/balance/remainingGapWon", {item["path"] for item in fact_catalog(e)})

    def test_historical_period_is_metadata_and_monthly_actual_is_not_forecast(self) -> None:
        """과거 비교 월을 금액과 구분하고 월 실적을 연간 전망으로 표시하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 시점·금액 오인. Side Effects: 없음.
        """
        e = observation("ev-past", {"basis": {"year": 2025, "month": 10}, "period": "MONTH",
            "pnl": {"kpis": [{"key": "OP", "actual": "100000000"}]}}, "historical_pnl")
        facts = fact_catalog(e)
        period, amount = facts
        self.assertEqual((period["unit"], amount["label"]), ("PERIOD", "월 실적"))
        answer, used = render_answer(f"[[{period['id']}]] 이익은 [[{amount['id']}]]입니다.", [e], [e["id"]], compact=True)
        self.assertEqual(answer, "2025년 10월 이익은 1억 원입니다.")
        self.assertEqual(used, facts)

    def test_dashboard_dto_values_keep_money_percent_and_percentage_points(self) -> None:
        """실제 대시보드 계약의 워터폴·이익률·기여 항목을 올바른 단위로 연결한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 누락·단위 혼동. Side Effects: 없음.
        """
        waterfall = observation("ev-water", {"steps": [{"key": "COST", "name": "외주비", "amount": "300000000",
            "breakdown": [{"name": "계약비", "amount": "100000000"}]}]}, "waterfall")
        facts = fact_catalog(waterfall)
        self.assertEqual([row["display"] for row in facts], ["3억 원", "1억 원"])
        self.assertIn("외주비", facts[0]["subject"])
        margin = observation("ev-margin", {"opMargin": {"actualRate": "12.3", "planRate": "10", "vsPlanPoint": "2.3",
            "prevEstimateRate": "12.5", "vsPrevEstimatePoint": "-0.2"}}, "company_pnl")
        mapped = {row["path"]: row for row in fact_catalog(margin)}
        self.assertEqual(mapped["/opMargin/actualRate"]["display"], "12.3%")
        self.assertEqual(mapped["/opMargin/vsPlanPoint"]["display"], "2.3%p")
        self.assertEqual(mapped["/opMargin/vsPrevEstimatePoint"]["unit"], "PERCENT_POINT")
        drivers = observation("ev-drivers", {"total": "-1800000000", "items": [{"organization": {"id": "2", "name": "미디어사업부"},
            "reportItemName": "제휴상품", "opDiff": "-600000000"}]}, "profit_drivers")
        facts = fact_catalog(drivers)
        self.assertEqual(facts[0]["display"], "-18억 원")
        self.assertEqual(facts[1]["subject"], "미디어사업부 · 제휴상품")
        self.assertEqual(fact_catalog(observation("ev-other", {"amount": "100", "total": "100", "actualRate": "10"})), [])

    def test_report_uses_exact_won_and_ignores_rounded_and_missing_values(self) -> None:
        """보고서 표시 문자열 대신 정확한 원 금액만 인용하고 결측 셀은 제외한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 반올림·결측 값 오인. Side Effects: 없음.
        """
        e = observation("ev-report", {"report": {"blocks": [{"cards": [
            {"label": "영업이익", "value": "1.2", "actual": "1.2", "unit": "억원", "won": "123456789", "delta": "+2.0"},
            {"label": "미확인 매출", "value": "0", "won": "0", "missing": True}]}]}}, "report_template_preview")
        facts = fact_catalog(e)
        self.assertEqual(len(facts), 1)
        self.assertEqual((facts[0]["value"], facts[0]["display"]), ("123456789", "1.23억 원"))

    def test_orphan_numeric_references_keep_subject_and_metric_labels(self) -> None:
        """문장 끝에 나열된 인용은 의미 없는 금액 배열 대신 실제 조직·지표를 표시한다.

        Args: 없음. Returns: 없음. Raises: AssertionError: 금액의 의미 손실. Side Effects: 없음.
        """
        e = observation("ev-labels", {"organization": {"id": "20", "name": "미디어사업부"}, "op": "100000000", "revenue": "500000000"})
        facts = fact_catalog(e)
        ids = [f['id'] for f in facts]
        answer, used = render_answer(f"확인이 필요합니다 [[{ids[0]}]] [[{ids[1]}]].", [e], [e['id']], compact=True)
        self.assertIn("미디어사업부 · 영업이익: 1억 원", answer)
        self.assertIn("미디어사업부 · 매출: 5억 원", answer)
        self.assertNotIn("1억 원 5억 원", answer)
        self.assertEqual(used, facts)
        normal, _ = render_answer(f"영업이익은 [[{ids[0]}]]입니다.", [e], [e['id']], compact=True)
        self.assertEqual(normal, "영업이익은 1억 원입니다.")
        single, _ = render_answer(f"차이를 확인합니다 [[{ids[0]}]].", [e], [e['id']], compact=True)
        self.assertIn("영업이익: 1억 원", single)


if __name__ == "__main__":
    unittest.main()
