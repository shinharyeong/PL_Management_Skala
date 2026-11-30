"""완료된 2026 시나리오의 이력 보존·고정 출처·원 단위 합계를 읽기 전용으로 검증한다.

기본 실행은 접속하지 않는다. --run으로만 조회하고 --write-result를 함께 지정해야
승인 경로 verify.json을 쓴다. 업무 API·모델·DB 쓰기와 자동 데이터 보정은 하지 않는다.
"""
from __future__ import annotations

import argparse
from collections import Counter
from datetime import datetime, timezone
from decimal import Decimal
import hashlib
import json
import os
from pathlib import Path
from typing import Any

import scenario_model as model
from seed_scenario import WORK, connect

TABLES = ("financial_line", "financial_value", "master_version", "master_source",
          "annual_master", "annual_master_source", "review_explanation")
PHASES = (("8", 8, False), ("9", 9, False), ("10", 10, False),
          ("11", 11, False), ("10r", 10, True), ("12", 12, True))
SCENARIOS = {"PLAN": "계획", "ACTUAL": "실적", "ESTIMATE": "추정"}
MONTHLY_MEDIA_EOK = {"8": 100, "9": 82, "10": 106, "11": 100, "10r": 112, "12": 106}


def require(condition: bool, code: str, context: object = None) -> None:
    """불일치를 값 누락이나 반올림으로 우회하지 않고 중단한다.

    Args: condition 충족 여부, code 오류 식별자, context 비밀 없는 대사 문맥.
    Returns: 없음. Raises: ValueError: 조건 불충족. Side Effects: 없음.
    """
    if not condition:
        raise ValueError(f"{code}: {context}")


def read_receipts() -> tuple[dict[str, Any], dict[str, Any]]:
    """시나리오 manifest와 적재 전 원본 제출 영수증을 읽는다.

    Args: 없음. Returns: manifest·원본 58건 영수증.
    Raises: OSError/ValueError: 파일 누락·잘못된 식별자·개수. Side Effects: 승인 경로 읽기만.
    """
    state = json.loads((WORK / "manifest.json").read_text())
    originals = json.loads((WORK / "original-submissions.json").read_text())
    require(state.get("label") == model.LABEL, "MANIFEST_LABEL")
    require(set(state.get("before", {})) == set(TABLES), "BEFORE_TABLES")
    require(originals.get("count") == 58 and len(originals.get("rows", [])) == 58, "ORIGINAL_RECEIPT_COUNT")
    require({row["id"] for row in originals["rows"]} == set(range(1, 59)), "ORIGINAL_RECEIPT_IDS")
    return state, originals


def verify_preservation(db: Any, state: dict[str, Any], originals: dict[str, Any]) -> dict[str, Any]:
    """기존 일곱 테이블 전체 행과 제출 원천을 신규 추가분과 구분해 대조한다.

    Args: db 읽기 전용 연결, state 적재 전 해시, originals 적재 전 제출 영수증.
    Returns: 테이블별 보존 개수와 허용된 기존 제출 상태 변경.
    Raises: ValueError/DB 오류: 행 유실·변경·허용하지 않은 상태 변경. Side Effects: SELECT만.
    """
    result = {}
    for table in TABLES:
        before = state["before"][table]
        require(before["count"] == len(before["rowHashes"]), "BEFORE_HASH_COUNT", table)
        rows = db.execute(f"SELECT to_jsonb(t)::text AS value FROM {table} t").fetchall()
        hashes = Counter(hashlib.sha256(row["value"].encode()).hexdigest() for row in rows)
        missing = Counter(before["rowHashes"]) - hashes
        require(not missing, "ORIGINAL_ROW_CHANGED_OR_MISSING", {"table": table, "count": sum(missing.values())})
        result[table] = {"before": before["count"], "current": len(rows), "preserved": before["count"]}
    current = db.execute("""SELECT s.id,s.status,s.source_sha256,s.source_object_key,s.reject_reason,
                                   p.year,r.month
                              FROM submission s JOIN submission_request r ON r.id=s.request_id
                              JOIN annual_plan p ON p.id=r.annual_plan_id WHERE s.id <= 58""").fetchall()
    rows_by_id = {row["id"]: row for row in current}
    require(set(rows_by_id) == set(range(1, 59)), "ORIGINAL_SUBMISSION_MISSING")
    changes = []
    for old in originals["rows"]:
        row = rows_by_id[old["id"]]
        require(all(row[key] == old[key] for key in ("source_sha256", "source_object_key")), "ORIGINAL_SOURCE_CHANGED", old["id"])
        if row["status"] != old["status"]:
            require(old["id"] in (57, 58) and old["status"] == "PENDING" and row["status"] == "REJECTED"
                    and row["year"] == 2026 and row["month"] == 11
                    and model.LABEL in (row["reject_reason"] or ""), "UNEXPECTED_ORIGINAL_STATUS", old["id"])
            changes.append({"id": old["id"], "from": old["status"], "to": row["status"]})
    return {"tables": result, "originalSubmissions": 58, "allowedStatusChanges": changes}


def manifest_submission(state: dict[str, Any], code: str, close: int, revised: bool = False) -> int:
    """단계가 기록한 실제 승인 제출 ID를 필수 항목으로 읽는다.

    Args: state manifest, code 조직, close 마감월, revised 수정본 여부.
    Returns: submission ID. Raises: ValueError: 미완료 단계. Side Effects: 없음.
    """
    key = f"{model.LABEL}_{code}_{close:02d}_v{2 if revised else 1}.xlsx"
    require(key in state, "SUBMISSION_CHECKPOINT_MISSING", key)
    return int(state[key])


def expected_cells(code: str, close: int, revised: bool) -> dict[tuple[str, str, int], Decimal]:
    """독립 시나리오 원천의 천원을 원 단위 비교표로 변환한다.

    Args: code 조직, close 마감월(0=연간), revised 수정본 여부.
    Returns: (항목,구분,월)별 정확한 원 금액.
    Raises: 모델의 알 수 없는 조직·항목 오류. Side Effects: 없음.
    """
    cells = {}
    for item in model.ITEMS:
        for month in range(1, 13):
            scenarios = ["PLAN"] + (["ACTUAL" if month <= close else "ESTIMATE"] if close else [])
            for scenario in scenarios:
                cells[(item, scenario, month)] = Decimal(model.amount(code, item, month, SCENARIOS[scenario], revised)) * 1000
    return cells


def submission_cells(db: Any, sid: int) -> dict[tuple[str, str, int], Decimal]:
    """제출 원천의 말단 행만 집계하며 예상 밖 항목·연도·중복 ID를 거부한다.

    Args: db 읽기 전용 연결, sid 제출 ID. Returns: (항목,구분,월)별 원 금액.
    Raises: ValueError/DB 오류: 말단이 아닌 항목·이름 충돌·다른 연도. Side Effects: SELECT만.
    """
    rows = db.execute("""SELECT r.name AS item,r.kind,r.is_leaf,v.year,v.month,v.scenario,
                                sum(v.amount) AS amount,count(DISTINCT r.id) AS item_ids
                           FROM financial_line l JOIN financial_value v ON v.line_id=l.id
                           JOIN report_item r ON r.id=l.report_item_id WHERE l.submission_id=%s
                          GROUP BY r.name,r.kind,r.is_leaf,v.year,v.month,v.scenario""", (sid,)).fetchall()
    cells = {}
    for row in rows:
        item = row["item"]
        require(row["year"] == 2026 and item in model.ITEMS and row["is_leaf"] and row["item_ids"] == 1,
                "UNEXPECTED_FINANCIAL_LEAF", {"submission": sid, "item": item})
        require(row["kind"] == ("REVENUE" if item in model.ITEMS[:4] else "COST"), "FINANCIAL_KIND", item)
        key = (item, row["scenario"], row["month"])
        require(key not in cells, "DUPLICATE_FINANCIAL_CELL", key)
        cells[key] = row["amount"]
    return cells


def compare_cells(actual: dict, expected: dict, scope: str) -> None:
    """전체 키와 십진 원 금액을 전수 대조한다.

    Args: actual DB/뷰 집계, expected 원천값, scope 오류 위치.
    Returns: 없음. Raises: ValueError: 누락·초과·금액 불일치. Side Effects: 없음.
    """
    require(set(actual) == set(expected), "CELL_COVERAGE", {"scope": scope,
            "missing": list(set(expected) - set(actual))[:5], "extra": list(set(actual) - set(expected))[:5]})
    for key, amount in expected.items():
        require(actual[key] == amount, "CELL_AMOUNT", {"scope": scope, "key": key,
                "expectedWon": str(amount), "actualWon": str(actual[key])})


def verify_submission(db: Any, sid: int, code: str, close: int, revised: bool,
                      cache: dict[int, dict]) -> dict:
    """승인 원천 해시·조직·기간·모든 금액을 검증하고 같은 제출의 재검사를 줄인다.

    Args: db 읽기 연결, sid/code/close/revised 원천 식별, cache 검증된 셀 사전.
    Returns: 검증한 원 단위 셀. Raises: ValueError/DB 오류: 계약·해시·금액 불일치.
    Side Effects: SELECT와 메모리 XLSX 생성·cache 갱신만. 파일 생성 없음.
    """
    if sid in cache:
        return cache[sid]
    row = db.execute("""SELECT s.status,s.source_sha256,o.code,p.year,r.month,r.type
                          FROM submission s JOIN organization o ON o.id=s.organization_id
                          JOIN submission_request r ON r.id=s.request_id
                          JOIN annual_plan p ON p.id=r.annual_plan_id WHERE s.id=%s""", (sid,)).fetchone()
    require(row and row["status"] == "APPROVED" and row["code"] == code and row["year"] == 2026
            and row["month"] == (close or None)
            and row["type"] == ("MONTHLY_ACTUAL" if close else "ANNUAL_PLAN"), "SUBMISSION_SCOPE", sid)
    expected_hash = hashlib.sha256(model.workbook_bytes(code, close, revised)).hexdigest()
    require(row["source_sha256"] == expected_hash, "SCENARIO_SOURCE_HASH", sid)
    cells = submission_cells(db, sid)
    compare_cells(cells, expected_cells(code, close, revised), f"submission:{sid}")
    cache[sid] = cells
    return cells


def verify_plans(db: Any, state: dict, cache: dict[int, dict]) -> dict:
    """열 조직의 새 연간 계획이 조직별 8항목×12월의 고정 원 금액인지 확인한다.

    Args: db 읽기 연결, state 완료 manifest, cache 제출 검증 캐시.
    Returns: 계획 ID·커버리지. Raises: ValueError/DB 오류: 불일치. Side Effects: 조회·메모리만.
    """
    plans = {}
    for code, _ in model.ORGS:
        sid = manifest_submission(state, code, 0)
        verify_submission(db, sid, code, 0, False, cache)
        plans[code] = sid
    require(len(set(plans.values())) == 10, "PLAN_SOURCE_COUNT")
    require(cache[plans["F1000"]][("제휴상품", "PLAN", 9)] == Decimal(10000000000), "MEDIA_PLAN_ANCHOR")
    return {"submissionIds": plans, "organizations": 10, "months": 12, "items": 8, "cells": 960}


def verify_master(db: Any, state: dict, plans: dict, cache: dict[int, dict],
                  phase: str, close: int, revised: bool) -> dict:
    """각 단계 확정본의 실적·추정 원천과 당시 고정 계획을 전수 대조한다.

    Args: db 읽기 연결, state manifest, plans 계획 ID, cache 제출 셀, phase/close/revised 단계.
    Returns: master·조직별 출처·미디어 금액·전망 손익 합계.
    Raises: ValueError/DB 오류: 미완료·출처·계획·금액 불일치. Side Effects: 조회·메모리만.
    """
    checkpoint = state.get("master-" + phase)
    require(checkpoint and checkpoint.get("id"), "MASTER_CHECKPOINT_MISSING", phase)
    mid = int(checkpoint["id"])
    master = db.execute("""SELECT m.id,m.seq,p.year,r.month FROM master_version m
                             JOIN submission_request r ON r.id=m.request_id
                             JOIN annual_plan p ON p.id=r.annual_plan_id WHERE m.id=%s""", (mid,)).fetchone()
    require(master and master["year"] == 2026 and master["month"] == close
            and master["seq"] == checkpoint["seq"], "MASTER_SCOPE", phase)
    rows = db.execute("""SELECT o.code,s.submission_id,s.plan_submission_id FROM master_source s
                           JOIN organization o ON o.id=s.organization_id WHERE s.master_id=%s""", (mid,)).fetchall()
    require(len(rows) == 10 and {row["code"] for row in rows} == set(plans), "MASTER_ORGANIZATIONS", phase)
    sources, forecast_op = {}, Decimal(0)
    for row in rows:
        code = row["code"]
        use_revision = revised and (phase != "10r" or code == "F1000")
        sid = manifest_submission(state, code, close, use_revision)
        require(row["submission_id"] == sid and row["plan_submission_id"] == plans[code], "MASTER_FIXED_SOURCE", {"phase": phase, "organization": code})
        cells = verify_submission(db, sid, code, close, use_revision, cache)
        sources[code] = {"submissionId": sid, "planSubmissionId": plans[code]}
        forecast_op += sum(value if item in model.ITEMS[:4] else -value
                           for (item, scenario, _), value in cells.items() if scenario != "PLAN")
    media = cache[sources["F1000"]["submissionId"]][("제휴상품", "ACTUAL", close)]
    require(media == Decimal(MONTHLY_MEDIA_EOK[phase]) * 100000000, "MEDIA_ACTUAL_ANCHOR", phase)
    return {"masterId": mid, "seq": master["seq"], "sources": sources, "organizations": 10,
            "months": 12, "items": 8, "mediaCurrentWon": str(media), "annualForecastOpWon": str(forecast_op)}


def verify_report_views(db: Any, plans: dict, masters: dict, cache: dict[int, dict]) -> dict:
    """연간 및 월별 최신 report 뷰를 확정 원천과 대조해 합계 중복·누락을 검사한다.

    Args: db 읽기 연결, plans 계획 ID, masters 단계별 검증 결과, cache 제출 셀.
    Returns: 버전별 10조직·12월·8항목 커버리지와 fact/v_op 대사 개수.
    Raises: ValueError/DB 오류: 현재 출처·leaf 집계·손익 합계 불일치. Side Effects: SELECT만.
    """
    versions = {"annual-2026": {code: {"submissionId": sid, "planSubmissionId": None} for code, sid in plans.items()}}
    for phase in ("8", "9", "10r", "11", "12"):
        close = 10 if phase == "10r" else int(phase)
        versions[f"master-2026-{close:02d}"] = masters[phase]["sources"]
    result = {}
    for version, sources in versions.items():
        rows = db.execute("""SELECT o.code,s.submission_id,s.plan_submission_id FROM report.report_source s
                               JOIN organization o ON o.id=s.organization_id WHERE s.version=%s""", (version,)).fetchall()
        current = {row["code"]: {"submissionId": row["submission_id"], "planSubmissionId": row["plan_submission_id"]} for row in rows}
        require(len(rows) == 10 and current == sources, "REPORT_SOURCE_SCOPE", version)
        expected = {}
        for code, source in sources.items():
            for key, amount in cache[source["submissionId"]].items():
                if version.startswith("annual") or key[1] != "PLAN":
                    expected[(code, *key)] = amount
            if source["planSubmissionId"] is not None:
                expected.update({(code, *key): amount for key, amount in cache[source["planSubmissionId"]].items()})
        rows = db.execute("""SELECT org_code,item,kind,year,month,scenario,sum(amount_won) AS amount
                               FROM report.fact WHERE version=%s
                              GROUP BY org_code,item,kind,year,month,scenario""", (version,)).fetchall()
        actual = {}
        for row in rows:
            require(row["year"] == 2026 and row["item"] in model.ITEMS
                    and row["kind"] == ("매출" if row["item"] in model.ITEMS[:4] else "영업비용"), "REPORT_FACT_LEAF", version)
            key = (row["org_code"], row["item"], row["scenario"], row["month"])
            require(key not in actual, "REPORT_FACT_DUPLICATE", {"version": version, "cell": key})
            actual[key] = row["amount"]
        compare_cells(actual, expected, version)
        expected_op = {}
        for (code, item, scenario, month), value in expected.items():
            key = (code, scenario, month)
            revenue, cost = expected_op.get(key, (Decimal(0), Decimal(0)))
            expected_op[key] = (revenue + value, cost) if item in model.ITEMS[:4] else (revenue, cost + value)
        op_rows = db.execute("SELECT org_code,year,month,scenario,revenue_won,cost_won,op_won FROM report.v_op WHERE version=%s", (version,)).fetchall()
        require(len(op_rows) == len(expected_op), "REPORT_OP_COVERAGE", version)
        seen = set()
        for row in op_rows:
            key = (row["org_code"], row["scenario"], row["month"])
            require(row["year"] == 2026 and key in expected_op and key not in seen, "REPORT_OP_SCOPE", version)
            revenue, cost = expected_op[key]
            require((row["revenue_won"], row["cost_won"], row["op_won"]) == (revenue, cost, revenue - cost), "REPORT_OP_AMOUNT", {"version": version, "cell": key})
            seen.add(key)
        result[version] = {"organizations": 10, "months": 12, "items": 8, "factCells": len(actual), "opRows": len(op_rows)}
    latest = db.execute("SELECT version FROM report.dim_version WHERE is_latest=1").fetchall()
    require([row["version"] for row in latest] == ["master-2026-12"], "REPORT_LATEST_VERSION")
    return result


def verify_dataset(state: dict, originals: dict) -> dict:
    """단일 읽기 전용 snapshot에서 보존·새 계획·모든 단계·최신 보고서 뷰를 검사한다.

    Args: state 완료 manifest, originals 원본 제출 영수증. Returns: 검증 결과 영수증.
    Raises: ValueError/DB 오류: 어떤 대사라도 실패. Side Effects: 읽기 전용 DB 연결·메모리만.
    """
    with connect() as db:
        db.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        readonly = db.execute("SHOW transaction_read_only").fetchone()
        require(readonly["transaction_read_only"] == "on", "READ_ONLY_REQUIRED")
        preservation = verify_preservation(db, state, originals)
        cache = {}
        plans = verify_plans(db, state, cache)
        masters = {phase: verify_master(db, state, plans["submissionIds"], cache, phase, close, revised)
                   for phase, close, revised in PHASES}
        views = verify_report_views(db, plans["submissionIds"], masters, cache)
    return {"label": model.LABEL, "status": "PASSED", "checkedAt": datetime.now(timezone.utc).isoformat(),
            "preservation": preservation, "plans": plans, "masters": masters, "reportViews": views,
            "verifiedSubmissions": len(cache), "limitations": ["API 응답·XLSX 셀·브라우저 화면·모델 판단은 이 DB 검증 범위 밖입니다."]}


def write_result(result: dict) -> Path:
    """명시 허용된 임시 verify.json 한 곳에 비밀 없는 실제 검증 결과만 기록한다.

    Args: result 검증 결과. Returns: 저장 경로.
    Raises: OSError/ValueError: 심볼릭 링크·쓰기 실패. Side Effects: 승인 경로 verify.json 갱신.
    """
    target = WORK / "verify.json"
    require(not WORK.is_symlink() and not target.is_symlink(), "OUTPUT_SYMLINK")
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    os.chmod(target, 0o600)
    return target


def main() -> None:
    """명시 --run 뒤에만 검증하고 선택한 경우 승인 영수증을 저장한다.

    Args: CLI --run, --write-result. Returns: 없음, 결과 JSON stdout.
    Raises: SystemExit: 검증 실패 또는 조회 없는 저장 요청. Side Effects: run은 조회, 저장 옵션은 verify.json만.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true")
    parser.add_argument("--write-result", action="store_true")
    args = parser.parse_args()
    if not args.run:
        require(not args.write_result, "RUN_REQUIRED_FOR_RESULT")
        print(json.dumps({"label": model.LABEL, "writes": 0, "databaseQueries": 0, "phases": [p[0] for p in PHASES]}))
        return
    state, originals = read_receipts()
    try:
        result = verify_dataset(state, originals)
    except Exception as error:
        result = {"label": model.LABEL, "status": "FAILED", "error": str(error), "checkedAt": datetime.now(timezone.utc).isoformat()}
        if args.write_result:
            write_result(result)
        print(json.dumps(result, ensure_ascii=False))
        raise SystemExit(1) from None
    if args.write_result:
        write_result(result)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
