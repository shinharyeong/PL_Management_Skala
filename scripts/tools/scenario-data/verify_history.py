"""합성 2024·2025 제출·확정본·원본 보존을 실제 RDS와 대조한다. DB·파일에 쓰지 않는다."""
from __future__ import annotations

import argparse
from collections import Counter
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys

import history_model as model
import migrate_history_runtime as migration
import seed_history as seed
import seed_scenario as api

ROOT = Path(__file__).resolve().parents[3]


def require(condition: bool, code: str, context: object = None) -> None:
    """명시적 검증 실패를 최적화 옵션에 관계없이 보고한다.

    Args: condition 조건, code 실패 코드, context 비밀 없는 위치. Returns: 없음.
    Raises: ValueError: 조건 불일치. Side Effects: 없음.
    """
    if not condition:
        raise ValueError(code + ": " + str(context))


def expected_cells(year: int, code: str, close: int) -> dict:
    """고정 원천 모델에서 비교할 조직·항목·월별 원 금액을 계산한다.

    Args: year/code/close. Returns: (항목,구분,월)→원 Decimal. Raises: 모델 범위 오류. Side Effects: 없음.
    """
    return {(item, scenario, month): Decimal(model.amount(year, code, item, month, scenario, close)) * 1000
            for item in model.ITEMS for month in range(1, 13)
            for scenario in ["PLAN", *(["ACTUAL" if month <= close else "ESTIMATE"] if close else [])]}


def verify_parser(year: int, code: str, close: int) -> dict:
    """합성 파일을 실제 파서에 메모리 전달해 모든 셀과 원천 분류를 대조한다.

    Args: year/code/close. Returns: 파싱 검증 요약. Raises: ValueError/파서 오류: 계약 불일치.
    Side Effects: 캐시 없는 파서 자식 프로세스만 실행한다. 파일·DB·모델 호출 없음.
    """
    payload = model.workbook_bytes(year, code, close)
    child = subprocess.run([sys.executable, "-B", "-m", "excel_parser.service_bridge", "--filename", f"{code}_{year}-{close:02d}.xlsx"],
        input=payload, capture_output=True, timeout=60, env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1", "PYTHONPATH": str(ROOT / "parser/src")})
    result = json.loads(child.stdout)
    require(child.returncode == 0 and result["status"] == "SUCCEEDED" and not result["diagnostics"], "PARSER_FAILED", (year, code, close))
    data = result["submissionData"]
    require(not data["diagnostics"] and data["owner"]["code"] == code, "PARSER_SCOPE")
    items = {item["key"]: item for item in data["reportItems"]}
    require(set(item["name"] for item in items.values()) == set(model.ITEMS), "PARSER_ITEMS")
    actual = {}
    for line in data["lines"]:
        item = items[line["reportItemKey"]]["name"]
        require(line["reportMappingStatus"] == "RESOLVED" and line["businessValidation"]["status"] == "valid", "LINE_INVALID", item)
        if item == "급여":
            require(line["costType"] == "인건비성", "SALARY_COST_TYPE")
        for cell in line["values"]:
            require(cell["year"] == year and cell["valueStatus"] == "AVAILABLE", "CELL_SCOPE")
            key = (item, cell["scenario"], cell["month"])
            actual[key] = actual.get(key, Decimal(0)) + Decimal(cell["amount"])
    require(actual == expected_cells(year, code, close), "PARSER_FINANCIAL_CELLS", (year, code, close))
    for control in data["controlValues"]:
        scenario, month = control["scenario"], control["month"]
        if "reportItemKey" in control:
            expected = actual[(items[control["reportItemKey"]]["name"], scenario, month)]
        else:
            revenue = sum(actual[(item, scenario, month)] for item in model.ITEMS[:4])
            cost = sum(actual[(item, scenario, month)] for item in model.ITEMS[4:])
            expected = {"REVENUE_TOTAL": revenue, "COST_TOTAL": cost, "OP": revenue - cost}[control["calculationCode"]]
        require(Decimal(control["amount"]) == expected, "PARSER_CONTROL_TOTAL")
    return {"year": year, "code": code, "close": close, "cells": len(actual), "sha256": hashlib.sha256(payload).hexdigest()}


def validate_reflection_projection(original: dict, before: dict, after: dict, current: dict, directory: Path) -> None:
    """정확한 1500 적용 감사가 있을 때만 옛 review_item 해시의 새 열 제외를 허용한다.

    Args: original 옛 manifest의 review_item metadata, before/after migration 감사, current 현재 DB 감사, directory 고정 SQL.
    Returns: 없음.
    Raises: ValueError: 감사·스키마·checksum·기존 값 또는 새 열 값 불일치.
    Side Effects: SQL 파일 읽기만. 원래 manifest와 DB를 변경하지 않으며 임의 열 제외를 허용하지 않는다.
    """
    require('reflected_at' not in original.get('columns', []), 'ORIGINAL_SNAPSHOT_INCLUDED_REFLECTED_AT')
    require(before['reviewColumns'] == [] and before['actualReflections'] is None,
            'MIGRATION_AUDIT_NOT_PRE_REFLECTION')
    require(migration.migration_plan(before, directory)['pending'] == [migration.ANSWER_CELLS, migration.REFLECTED],
            'MIGRATION_AUDIT_NOT_REVIEWED_19_STATE')
    migration.verify_result(before, after, directory)
    require(migration.migration_plan(current, directory) == {'rename': False, 'pending': []},
            'CURRENT_MIGRATION_NOT_VALIDATED')
    require(current['totals']['review_item_without_reflected_at'] == before['totals']['review_item_without_reflected_at'],
            'REVIEW_ORIGINAL_COLUMNS_CHANGED_AFTER_MIGRATION')
    require(current['actualReflections'] == after['actualReflections'], 'REFLECTED_VALUES_CHANGED_AFTER_MIGRATION')


def preservation_snapshot(receipt: dict) -> tuple[dict, dict]:
    """기본 전체 행 해시를 유지하고 검토된 새 열 이행에서만 감사 기반 비교 사본을 만든다.

    Args: receipt: 같은 합성 작업의 기존 영수증.
    Returns: 현재 비교 snapshot과 적용한 한 열 projection 근거 요약.
    Raises: ValueError/OSError/DB 오류: 원본 불일치 또는 이행 증거 부재.
    Side Effects: 기존 감사 JSON·DB SELECT만 읽고 원 영수증을 수정하지 않는다.
    """
    current = seed.preserved_snapshot()
    old_review = receipt['before']['review_item']
    if not Counter(old_review['hashes']) - Counter(current['review_item']['hashes']):
        return current, {}
    before = json.loads((seed.WORK / 'migration-integration-before.json').read_text())
    after = json.loads((seed.WORK / 'migration-integration-after.json').read_text())
    validate_reflection_projection(old_review, before, after, migration.inspect(), migration.catalog())
    projected = seed.preserved_snapshot(exclude_review_reflected=True)
    require(not Counter(old_review['hashes']) - Counter(projected['review_item']['hashes']),
            'ORIGINAL_REVIEW_ROWS_CHANGED_BEYOND_REFLECTED_AT')
    current['review_item'] = projected['review_item']
    return current, {'review_item': {'excludedNewColumn': 'reflected_at', 'migration': '20261130.1500',
                                    'evidence': 'validated before/after audit and unchanged current reflection values'}}


def verify_database(years: tuple[int, ...]) -> dict:
    """완료 영수증의 제출본·모든 금액·계획 snapshot·소명 및 기존 행 보존을 검증한다.

    Args: years 검증할 완료 연도. Returns: 금액·보존·조직 커버리지 요약.
    Raises: ValueError/DB 오류: 미완료·금액·해시·상태·원본 보존 실패.
    Side Effects: 기존 manifest 읽기와 SELECT·메모리 XLSX 재생성만. 저장·모델 실행 없음.
    """
    receipt = seed.state()
    require("before" in receipt, "MISSING_BEFORE_SNAPSHOT")
    current, projection = preservation_snapshot(receipt)
    for table, before in receipt["before"].items():
        missing = Counter(before["hashes"]) - Counter(current[table]["hashes"])
        require(not missing, "ORIGINAL_ROW_CHANGED", {"table": table, "missing": sum(missing.values())})
    verified = []
    explanation_counts = {}
    with api.connect() as db:
        for year in years:
            plans = {}
            for close in range(13):
                submitted = {}
                for code, _ in model.ORGS:
                    saved = receipt.get(f"submission-{year}-{close:02d}-{code}")
                    require(saved is not None, "PHASE_INCOMPLETE", (year, close, code))
                    sid = int(saved["id"])
                    metadata = db.execute("""SELECT s.status,s.source_sha256,p.year,r.month,r.type,o.code
                        FROM submission s JOIN submission_request r ON r.id=s.request_id
                        JOIN annual_plan p ON p.id=r.annual_plan_id JOIN organization o ON o.id=s.organization_id WHERE s.id=%s""", (sid,)).fetchone()
                    require(metadata and metadata["status"] == "APPROVED" and metadata["year"] == year
                            and metadata["month"] == (close or None) and metadata["code"] == code, "SUBMISSION_SCOPE", sid)
                    digest = hashlib.sha256(model.workbook_bytes(year, code, close)).hexdigest()
                    require(saved["sha256"] == digest == metadata["source_sha256"], "SOURCE_HASH", sid)
                    rows = db.execute("""SELECT r.name,v.scenario,v.month,v.year,sum(v.amount) AS amount
                        FROM financial_line l JOIN financial_value v ON v.line_id=l.id JOIN report_item r ON r.id=l.report_item_id
                        WHERE l.submission_id=%s GROUP BY r.name,v.scenario,v.month,v.year""", (sid,)).fetchall()
                    require(all(row["year"] == year for row in rows), "CELL_YEAR", sid)
                    actual = {(row["name"], row["scenario"], row["month"]): row["amount"] for row in rows}
                    require(actual == expected_cells(year, code, close), "DATABASE_FINANCIAL_CELLS", sid)
                    submitted[code] = sid
                    verified.append({"year": year, "close": close, "code": code, "id": sid, "cells": len(actual)})
                if not close:
                    plans = submitted
                master = receipt.get(f"master-{year}-{close:02d}")
                require(master is not None, "MASTER_RECEIPT_MISSING", (year, close))
                source = "master_source" if close else "annual_master_source"
                rows = db.execute(f"SELECT o.code,s.submission_id" + (",s.plan_submission_id" if close else "") + f" FROM {source} s JOIN organization o ON o.id=s.organization_id WHERE s.master_id=%s", (master["id"],)).fetchall()
                require({row["code"]: row["submission_id"] for row in rows} == submitted, "MASTER_SOURCES", (year, close))
                if close:
                    require({row["code"]: row["plan_submission_id"] for row in rows} == plans, "MASTER_PLAN_SNAPSHOTS", (year, close))
            explanation_counts[str(year)] = db.execute("""SELECT count(*) AS accepted,count(DISTINCT s.organization_id) AS organizations,
                count(*) FILTER(WHERE e.review_note LIKE %s) AS planning_notes FROM review_explanation e
                JOIN review_item i ON i.id=e.review_item_id JOIN submission s ON s.id=i.submission_id
                JOIN submission_request r ON r.id=s.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
                WHERE p.year=%s AND e.answer LIKE %s AND e.verdict='ACCEPTED'""", ("%" + model.LABEL + "%", year, "%" + model.LABEL + "%")).fetchone()
            require(explanation_counts[str(year)]["organizations"] == 10, "EXPLANATION_ORGANIZATION_COVERAGE", year)
        latest = db.execute("""SELECT m.id,p.year,r.month FROM master_version m JOIN submission_request r ON r.id=m.request_id
            JOIN annual_plan p ON p.id=r.annual_plan_id ORDER BY p.year DESC,r.month DESC,m.seq DESC LIMIT 1""").fetchone()
        require(latest["year"] == 2026 and latest["month"] == 12, "LATEST_2026_BASIS_CHANGED", latest)
    return {"status": "PASSED", "years": list(years), "submissions": len(verified), "financialCells": sum(r["cells"] for r in verified),
            "explanations": explanation_counts, "latestFinancialBasis": latest, "originalRowsPreserved": {k: v["count"] for k, v in receipt["before"].items()},
            "originalRowsProjection": projection,
            "annualTotals": {str(y): model.annual_summary(y) for y in years},
            "limits": ["AI가 모든 소명을 읽었는지와 화면 결과는 별도 API·모델 검증 대상입니다.", "합성 데이터이며 실제 ERP 전표·계약 증빙이 아닙니다."]}


def main() -> None:
    """파서 전수 검사 또는 완료된 운영 적재의 읽기 검증을 수행한다.

    Args: CLI --parser-only, --all-organizations, --all-months, --year 선택.
    Returns: 없음. Raises: 검증 실패를 종료 오류로 전달한다.
    Side Effects: 콘솔만 출력, 파일·캐시·DB 쓰기 없음.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--parser-only", action="store_true")
    parser.add_argument("--all-organizations", action="store_true")
    parser.add_argument("--all-months", action="store_true")
    parser.add_argument("--year", type=int, choices=model.YEARS)
    args = parser.parse_args()
    years = (args.year,) if args.year else model.YEARS
    if args.parser_only:
        codes = [code for code, _ in model.ORGS] if args.all_organizations else ["F1000", "F37"]
        closes = range(13) if args.all_months else (0, 1, 5, 6, 8, 12)
        summaries = [verify_parser(year, code, close) for year in years for code in codes for close in closes]
        print(json.dumps({"status": "PASSED", "workbooks": len(summaries), "cells": sum(row["cells"] for row in summaries)}, ensure_ascii=False))
    else:
        print(json.dumps(verify_database(years), ensure_ascii=False, default=str))


if __name__ == "__main__":
    main()
