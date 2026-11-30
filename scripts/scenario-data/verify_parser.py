"""합성 workbook를 실제 파서 CLI에 stdin으로 전달해 항목·원 단위 값·통제합계를 검사한다."""
from __future__ import annotations

import argparse
from collections import defaultdict
from decimal import Decimal
import json
import os
from pathlib import Path
import subprocess
import sys

from scenario_model import ITEMS, ORGS, amount, workbook_bytes

ROOT = Path(__file__).resolve().parents[2]
VARIANTS = (("PLAN", 0, False), ("SEP", 9, False), ("OCT", 10, False),
            ("OCT_V2", 10, True), ("NOV", 11, False), ("DEC", 12, True))
EXPECTED_PATHS = {
    "음성기본료": ["매출", "기본료", "음성기본료"], "Data기본료": ["매출", "기본료", "Data기본료"],
    "솔루션/수주": ["매출", "기업 B2B", "솔루션/수주"], "제휴상품": ["매출", "기타", "제휴상품"],
    "고객모집수수료": ["영업비용", "마케팅비용", "고객모집수수료"], "일반광고비": ["영업비용", "마케팅비용", "일반광고비"],
    "급여": ["영업비용", "인건비", "급여"], "지급수수료": ["영업비용", "기타비용", "지급수수료"],
}
EXPECTED_COST_CODES = {"고객모집수수료": "60110", "일반광고비": "63010", "급여": "60020", "지급수수료": "64010"}
SCENARIO_LABEL = {"PLAN": "계획", "ACTUAL": "실적", "ESTIMATE": "추정"}


def verify_one(code: str, label: str, close: int, revised: bool) -> dict:
    """실제 파서 자식 프로세스 출력과 합성 원천·기존 항목 계약을 대조한다.

    Args: code 조직, label 검증 시점명, close 마감 월, revised 수정본 여부.
    Returns: 원문·비밀값이 없는 콘솔용 검증 요약.
    Raises: AssertionError: 파서 상태·매핑·금액 불일치. subprocess 오류: 파서 실행 실패.
    Side Effects: 파일·DB·모델 호출 없이 workbook와 파서 JSON을 메모리에서만 처리한다.
    """
    payload = workbook_bytes(code, close, revised)
    environment = {**os.environ, "PYTHONPATH": str(ROOT / "parser/src"), "PYTHONDONTWRITEBYTECODE": "1"}
    parsed = subprocess.run([sys.executable, "-B", "-m", "excel_parser.service_bridge", "--filename", f"SCN26-{code}-{label}.xlsx"],
                            input=payload, capture_output=True, env=environment, timeout=60, check=False)
    result = json.loads(parsed.stdout)
    assert parsed.returncode == 0 and result["status"] == "SUCCEEDED", (code, label, result.get("errorCode"))
    assert not result["diagnostics"], (code, label, "PARSER_DIAGNOSTICS")
    data = result["submissionData"]
    assert not data["diagnostics"] and data["owner"]["code"] == code
    items = {item["key"]: item for item in data["reportItems"]}
    assert {item["name"]: item["path"] for item in items.values()} == EXPECTED_PATHS
    assert all(item["status"] == "RESOLVED" for item in items.values())
    assert len({line["detailId"] for line in data["lines"]}) == len(data["lines"])
    totals = defaultdict(Decimal)
    value_count = 0
    settlement = {}
    for line in data["lines"]:
        assert line["reportMappingStatus"] == "RESOLVED"
        assert line["businessValidation"]["status"] == "valid"
        item = items[line["reportItemKey"]]["name"]
        if item in EXPECTED_COST_CODES:
            assert line["account"]["code"] == EXPECTED_COST_CODES[item]
        for value in line["values"]:
            assert value["valueStatus"] == "AVAILABLE" and value["sourceUnit"] == "천원" and Decimal(value["multiplier"]) == 1000
            key = (item, value["scenario"], value["month"])
            totals[key] += Decimal(value["amount"])
            value_count += 1
            if line["account"]["name"] == "OTT-2026-09-A 정산":
                settlement[(value["scenario"], value["month"])] = Decimal(value["amount"])
    expected_keys = {(item, "PLAN", month) for item in ITEMS for month in range(1, 13)}
    if close:
        expected_keys |= {(item, "ACTUAL" if month <= close else "ESTIMATE", month) for item in ITEMS for month in range(1, 13)}
    assert set(totals) == expected_keys
    for (item, scenario, month), value in totals.items():
        assert value == amount(code, item, month, SCENARIO_LABEL[scenario], revised) * 1000, (code, label, item, scenario, month)
    for control in data["controlValues"]:
        scenario, month = control["scenario"], control["month"]
        if "reportItemKey" in control:
            expected = totals[(items[control["reportItemKey"]]["name"], scenario, month)]
        else:
            revenue = sum(totals[(item, scenario, month)] for item in ITEMS[:4])
            cost = sum(totals[(item, scenario, month)] for item in ITEMS[4:])
            expected = {"REVENUE_TOTAL": revenue, "COST_TOTAL": cost, "OP": revenue - cost}[control["calculationCode"]]
        assert Decimal(control["amount"]) == expected, (code, label, "CONTROL_MISMATCH")
    if code == "F1000":
        assert all(totals[("제휴상품", "PLAN", month)] == 100 * 100000000 for month in range(1, 13))
        assert settlement[("PLAN", 9)] == 18 * 100000000
        assert all(settlement[("PLAN", month)] == 0 for month in range(1, 13) if month != 9)
        if close:
            expected_current = {"SEP": 82, "OCT": 106, "OCT_V2": 112, "NOV": 100, "DEC": 106}[label]
            assert totals[("제휴상품", "ACTUAL", close)] == expected_current * 100000000
            expected_settlement = {"SEP": 0, "OCT": 6, "OCT_V2": 12, "NOV": 0, "DEC": 6}[label]
            assert settlement[("ACTUAL", close)] == expected_settlement * 100000000
    return {"organization": code, "variant": label, "status": result["status"], "items": len(items),
            "sourceLines": len(data["lines"]), "values": value_count, "controlValues": len(data["controlValues"])}


def main() -> None:
    """미디어 여섯 시점 또는 지정한 전체 조직을 파일 생성 없이 검사한다.

    Args: CLI --all-organizations 선택 시 열 조직 검사.
    Returns: 없음. 검증 요약만 stdout에 표시한다.
    Raises: 검증 실패를 종료 오류로 전달한다.
    Side Effects: 생산 파서 CLI 자식 프로세스만 실행하며 DB·파일·모델은 사용하지 않는다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--all-organizations", action="store_true")
    arguments = parser.parse_args()
    codes = [code for code, _ in ORGS] if arguments.all_organizations else ["F1000"]
    reports = [verify_one(code, label, close, revised) for code in codes for label, close, revised in VARIANTS]
    print(json.dumps({"verified": len(reports), "reports": reports}, ensure_ascii=False))


if __name__ == "__main__":
    main()
