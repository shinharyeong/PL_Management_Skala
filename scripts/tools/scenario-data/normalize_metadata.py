"""동결된 합성 원본의 급여 비용구분 표기 오류만 감사 기록과 함께 정규화한다. 실제 쓰기는 --apply 전용이다."""
from __future__ import annotations

import argparse
from copy import deepcopy
import hashlib
import json
import os
from pathlib import Path
from typing import Any

import scenario_model as model
from seed_scenario import WORK, connect
from verify_dataset import manifest_submission, read_receipts, require

RULE = "SCN26-PAYROLL-COST-TYPE/1"
BEFORE_PATH = WORK / "metadata-normalization-before.json"
AFTER_PATH = WORK / "metadata-normalization-after.json"
OLD_TYPE = "사업비성"
NEW_TYPE = "인건비성"


def expected_submissions(state: dict) -> list[dict]:
    """최종 manifest의 정확한 61개 시점·조직과 현재 동결 원본의 SHA256을 구성한다.

    Args: state 기존 시나리오 manifest.
    Returns: ID·조직·월·수정 여부·원천 해시 목록.
    Raises: ValueError: 누락·추가 제출·중복 ID·기존 제출 ID 포함.
    Side Effects: XLSX는 메모리에서만 생성한다. 파일·DB를 변경하지 않는다.
    """
    result, keys = [], set()
    for close, revised in ((0, False), (8, False), (9, False), (10, False), (11, False), (10, True), (12, True)):
        codes = ["F1000"] if close == 10 and revised else [code for code, _ in model.ORGS]
        for code in codes:
            sid = manifest_submission(state, code, close, revised)
            keys.add(f"{model.LABEL}_{code}_{close:02d}_v{2 if revised else 1}.xlsx")
            result.append({"id": sid, "code": code, "month": close or None,
                           "source_sha256": hashlib.sha256(model.workbook_bytes(code, close, revised)).hexdigest()})
    actual_keys = {key for key in state if key.startswith(model.LABEL + "_") and key.endswith(".xlsx")}
    require(actual_keys == keys, "NORMALIZATION_MANIFEST_SUBMISSIONS")
    require(len(result) == 61 and len({row["id"] for row in result}) == 61
            and all(row["id"] > 58 for row in result), "NORMALIZATION_EXACT_NEW_61")
    return sorted(result, key=lambda row: row["id"])


def encoded(value: object) -> bytes:
    """감사 객체를 안정된 UTF-8 JSON으로 직렬화한다.

    Args: value JSON 호환 값.
    Returns: 정렬된 JSON bytes.
    Raises: TypeError: 직렬화할 수 없는 값.
    Side Effects: 없음.
    """
    return (json.dumps(value, ensure_ascii=False, sort_keys=True, indent=2) + "\n").encode()


def write_once(path: Path, value: dict) -> None:
    """감사 파일을 mode600으로 최초 생성하고 기존 파일은 완전 일치할 때만 인정한다.

    Args: path 승인 경로, value 감사 스냅샷.
    Returns: 없음.
    Raises: ValueError/OSError: 기존 감사 충돌 또는 저장 실패.
    Side Effects: 승인된 단일 JSON 생성·fsync. 기존 내용은 덮어쓰지 않는다.
    """
    payload = encoded(value)
    try:
        descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        require(path.read_bytes() == payload, "NORMALIZATION_AUDIT_CONFLICT", path.name)
        return
    with os.fdopen(descriptor, "wb") as output:
        output.write(payload)
        output.flush()
        os.fsync(output.fileno())


def fingerprint(rows: list[dict]) -> dict:
    """정렬된 DB JSON 문자열 전체의 개수와 경계가 명확한 SHA256을 계산한다.

    Args: rows value 문자열을 가진 정렬된 행 목록.
    Returns: 행 개수와 해시.
    Raises: KeyError/TypeError: 내부 조회 계약 오류.
    Side Effects: 없음. 원문 전체를 감사 파일에 복사하지 않는다.
    """
    digest = hashlib.sha256()
    for row in rows:
        value = row["value"].encode()
        digest.update(len(value).to_bytes(8, "big"))
        digest.update(value)
    return {"count": len(rows), "sha256": digest.hexdigest()}


def snapshot(db: Any, expected: list[dict]) -> dict:
    """대상 61행·원천 해시와 비대상 행·전체 재무 금액의 변경 감시 지문을 읽는다.

    Args: db 현재 트랜잭션, expected 동결 모델과 manifest로 검증할 제출 목록.
    Returns: 정규화 대상 원문 행 및 변경 금지 값의 스냅샷.
    Raises: ValueError/DB 오류: 제출·계정·원천·범위 불일치.
    Side Effects: SELECT만 수행하며 비대상 업무 원문은 해시로만 보관한다.
    """
    ids = [item["id"] for item in expected]
    sources = db.execute("""SELECT s.id,s.source_sha256,s.source_object_key,s.status,o.code,p.year,r.month,r.type,
                                    obj.sha256 AS object_sha256
        FROM submission s JOIN organization o ON o.id=s.organization_id
        JOIN submission_request r ON r.id=s.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
        JOIN stored_object obj ON obj.object_key=s.source_object_key WHERE s.id=ANY(%s) ORDER BY s.id""", (ids,)).fetchall()
    require(len(sources) == 61, "NORMALIZATION_SOURCE_COUNT")
    for source, wanted in zip(sources, expected):
        require(all(source[key] == wanted[key] for key in ("id", "code", "month", "source_sha256"))
                and source["status"] == "APPROVED" and source["year"] == 2026
                and source["type"] == ("ANNUAL_PLAN" if wanted["month"] is None else "MONTHLY_ACTUAL")
                and source["object_sha256"] == wanted["source_sha256"], "NORMALIZATION_SOURCE_MISMATCH", wanted["id"])
    targets = db.execute("""SELECT to_jsonb(l) AS line FROM financial_line l
        JOIN account_item a ON a.id=l.account_item_id JOIN report_item r ON r.id=l.report_item_id
        WHERE l.submission_id=ANY(%s) AND a.source_code='60020' AND a.source_name='급여'
          AND a.source_type='EXPENSE_BUDGET'
          AND r.name='급여' AND r.kind='COST' AND r.is_leaf AND l.source_sheet='OpEx_세부'
          AND l.actual_basis='급여' ORDER BY l.id FOR UPDATE OF l""", (ids,)).fetchall()
    lines = [row["line"] for row in targets]
    require(len(lines) == 61 and {line["submission_id"] for line in lines} == set(ids), "NORMALIZATION_EXACT_SALARY_ROWS")
    require(all(line["cost_type"] in (OLD_TYPE, NEW_TYPE) for line in lines), "NORMALIZATION_UNKNOWN_COST_TYPE")
    target_ids = [line["id"] for line in lines]
    other_lines = db.execute("SELECT to_jsonb(l)::text AS value FROM financial_line l WHERE NOT(l.id=ANY(%s)) ORDER BY l.id", (target_ids,)).fetchall()
    values = db.execute("SELECT to_jsonb(v)::text AS value FROM financial_value v ORDER BY v.id").fetchall()
    submissions = db.execute("SELECT to_jsonb(s)::text AS value FROM submission s ORDER BY s.id").fetchall()
    return {"sources": sources, "targetLines": lines, "otherLines": fingerprint(other_lines),
            "financialValues": fingerprint(values), "allSubmissions": fingerprint(submissions)}


def normalized(before: dict) -> dict:
    """급여 비용구분 한 필드만 다른 예상 완료 스냅샷을 만든다.

    Args: before 감사 파일의 변경 전 스냅샷.
    Returns: 원본을 유지한 예상 완료 사본.
    Raises: ValueError: 사전 기록이 61개의 잘못된 원문 표기가 아닌 경우.
    Side Effects: 없음.
    """
    require(len(before["targetLines"]) == 61 and all(line["cost_type"] == OLD_TYPE for line in before["targetLines"]),
            "NORMALIZATION_INVALID_BEFORE")
    result = deepcopy(before)
    for line in result["targetLines"]:
        line["cost_type"] = NEW_TYPE
    return result


def apply() -> dict:
    """명시 승인 실행에서 감사 기록과 잠금으로 신규 합성 급여 61행만 정규화한다.

    Args: 없음.
    Returns: 실제 변경 또는 검증된 noop 결과.
    Raises: ValueError/DB/OSError: 범위·감사·해시·금액·재실행 불일치. commit 전 실패는 rollback한다.
    Side Effects: DB cost_type 최대 61행과 승인 경로 전후 감사 JSON만 기록한다. 원본·금액·기존58건은 변경하지 않는다.
    """
    state, _ = read_receipts()
    expected = expected_submissions(state)
    previous = json.loads(BEFORE_PATH.read_text()) if BEFORE_PATH.exists() else None
    with connect(False) as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (model.LABEL,))
        current = snapshot(db, expected)
        if previous is None:
            require(not AFTER_PATH.exists(), "NORMALIZATION_ORPHAN_AFTER_AUDIT")
            normalized(current)
            previous = {"rule": RULE, "label": model.LABEL, "expectedSubmissions": expected, "snapshot": current,
                        "exception": "합성 v1 원본의 급여 비용구분 표기는 보존하고 DB 메타데이터만 정규화한다. 금액과 원천 해시는 바꾸지 않는다."}
            write_once(BEFORE_PATH, previous)
        require(previous.get("rule") == RULE and previous.get("label") == model.LABEL
                and previous.get("expectedSubmissions") == expected, "NORMALIZATION_AUDIT_SCOPE")
        before = previous["snapshot"]
        after = normalized(before)
        require(current == before or current == after, "NORMALIZATION_DATABASE_DRIFT")
        changed = current == before
        if changed:
            require(not AFTER_PATH.exists(), "NORMALIZATION_REVERTED_AFTER_COMPLETION")
            ids = [line["id"] for line in before["targetLines"]]
            changed_rows = db.execute("""UPDATE financial_line SET cost_type=%s
                WHERE id=ANY(%s) AND submission_id=ANY(%s) AND cost_type=%s
                  AND source_sheet='OpEx_세부' AND actual_basis='급여' RETURNING id""",
                (NEW_TYPE, ids, [item["id"] for item in expected], OLD_TYPE)).fetchall()
            require({row["id"] for row in changed_rows} == set(ids), "NORMALIZATION_UPDATE_COUNT")
            require(snapshot(db, expected) == after, "NORMALIZATION_CHANGED_PROTECTED_DATA")
        completed = {"rule": RULE, "label": model.LABEL, "beforeSha256": hashlib.sha256(encoded(previous)).hexdigest(),
                     "snapshot": after, "normalizedRows": 61}
        if AFTER_PATH.exists():
            require(AFTER_PATH.read_bytes() == encoded(completed), "NORMALIZATION_AFTER_AUDIT_CONFLICT")
    # commit 뒤 감사 파일을 기록한다. 여기서 실패해도 전후 스냅샷이 일치하는 재실행만 복구한다.
    write_once(AFTER_PATH, completed)
    return {"rule": RULE, "changedRows": 61 if changed else 0, "verifiedRows": 61,
            "beforeAudit": str(BEFORE_PATH), "afterAudit": str(AFTER_PATH), "sourceAndAmountsUnchanged": True}


def main() -> None:
    """기본은 무접속 안내만 출력하고 --apply일 때만 정규화를 실행한다.

    Args: CLI --apply.
    Returns: 없음.
    Raises: 실행·검증 오류를 종료 코드로 전달한다.
    Side Effects: --apply에서만 apply의 명시된 DB·감사 파일 변경을 수행한다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    args = parser.parse_args()
    print(json.dumps(apply() if args.apply else {"rule": RULE, "targetRows": 61, "writes": 0, "databaseConnections": 0}, ensure_ascii=False))


if __name__ == "__main__":
    main()
