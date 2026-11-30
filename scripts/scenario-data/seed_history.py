"""2024·2025년 합성 제출본을 기존 원본 보존과 실제 업무 API로 추가한다. --apply 전에는 쓰지 않는다."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
from pathlib import Path
import subprocess
import tarfile
import time

import history_model as model
import seed_scenario as api
from report_catalog import classification_payload

WORK = Path("/private/tmp/pl-agent-verification/history-2024-2025")
DEFAULT_STORAGE = Path("/private/tmp/pl-agent-verification/scenario-2026/storage")
MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PRESERVED = ("submission", "financial_line", "financial_value", "review_item", "review_explanation",
             "master_version", "master_source", "annual_master", "annual_master_source")


def state() -> dict:
    """현재 실행 영수증을 읽고 다른 작업의 파일을 거부한다.

    Args: 없음. Returns: 영수증 사전. Raises: ValueError/OSError: 다른 표식 또는 읽기 오류. Side Effects: 기존 JSON 읽기만.
    """
    path = WORK / "manifest.json"
    result = json.loads(path.read_text()) if path.exists() else {"label": model.LABEL}
    if result.get("label") != model.LABEL:
        raise ValueError("HISTORY_RECEIPT_LABEL_MISMATCH")
    return result


def checkpoint(key: str, value: object) -> None:
    """승인된 실행의 비밀 없는 영수증을 원자적으로 갱신한다.

    Args: key 항목, value JSON 값. Returns: 없음. Raises: OSError: 파일 쓰기 실패.
    Side Effects: 승인된 WORK의 manifest.json 및 치환용 .json.tmp만 생성·변경.
    """
    receipt = state()
    receipt[key] = value
    WORK.mkdir(parents=True, exist_ok=True, mode=0o700)
    temporary = WORK / "manifest.json.tmp"
    temporary.write_text(json.dumps(receipt, ensure_ascii=False, indent=2, default=str))
    temporary.chmod(0o600)
    temporary.replace(WORK / "manifest.json")


def preserved_snapshot(*, exclude_review_reflected: bool = False) -> dict:
    """기존 업무 원본의 ID별 행 해시를 메모리에서 수집한다.

    Args: exclude_review_reflected: 검증기가 정확한 1500 이행 감사로 허용한 경우만 새 열 하나를 제외한다.
    Returns: 테이블별 원본 행 해시와 실제 비교 열 목록.
    Raises: DB 오류.
    Side Effects: 읽기 전용 SELECT만. 기본 새 적재 snapshot은 reflected_at을 포함한 모든 열을 보호한다.
    """
    result = {}
    with api.connect() as db:
        db.execute('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ')
        for table in PRESERVED:
            expression = "(to_jsonb(t)-'reflected_at')" if table == 'review_item' and exclude_review_reflected else 'to_jsonb(t)'
            rows = db.execute(f"SELECT {expression}::text AS value FROM {table} t ORDER BY {expression}::text").fetchall()
            columns = [r['column_name'] for r in db.execute("SELECT column_name FROM information_schema.columns "
                "WHERE table_schema='public' AND table_name=%s ORDER BY ordinal_position", (table,)).fetchall()
                if not (table == 'review_item' and exclude_review_reflected and r['column_name'] == 'reflected_at')]
            result[table] = {"count": len(rows), "hashes": [hashlib.sha256(r["value"].encode()).hexdigest() for r in rows],
                             "columns": columns}
    return result


def preflight() -> dict:
    """소유 조직·기존 요청·미완료 제출 상태를 확인하고 운영 전제조건을 반환한다.

    Args: 없음. Returns: 콘솔용 범위·충돌 정보. Raises: RuntimeError: 매핑·계획 snapshot 누락.
    Side Effects: 읽기 전용 DB 조회와 메모리 계산만.
    """
    with api.connect() as db:
        rows = db.execute("SELECT id,code,name FROM organization WHERE active AND code=ANY(%s)", ([c for c, _ in model.ORGS],)).fetchall()
        if {r["code"]: r["name"] for r in rows} != dict(model.ORGS):
            raise RuntimeError("HISTORY_ORGANIZATION_SCOPE_MISMATCH")
        if db.execute("SELECT count(*) AS n FROM master_source WHERE plan_submission_id IS NULL").fetchone()["n"]:
            raise RuntimeError("PLAN_SNAPSHOT_REQUIRED")
        pending = db.execute("""SELECT s.id,p.year,r.month,s.status,o.code,s.source_sha256 FROM submission s
            JOIN submission_request r ON r.id=s.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
            JOIN organization o ON o.id=s.organization_id
            WHERE p.year=ANY(%s) AND s.status='PENDING' ORDER BY s.id""", (list(model.YEARS),)).fetchall()
        conflicts = [row for row in pending if row["code"] not in dict(model.ORGS)
                     or row["source_sha256"] != hashlib.sha256(model.workbook_bytes(row["year"], row["code"], row["month"] or 0)).hexdigest()]
        requests = db.execute("""SELECT r.id,p.year,r.month,r.type,r.status FROM submission_request r
            JOIN annual_plan p ON p.id=r.annual_plan_id WHERE p.year=ANY(%s) ORDER BY p.year,r.month NULLS FIRST""", (list(model.YEARS),)).fetchall()
    return {"label": model.LABEL, "organizations": 10, "years": list(model.YEARS), "newSubmissions": 260,
            "existingRequests": requests, "conflicts": conflicts,
            "annualTotals": {str(y): model.annual_summary(y) for y in model.YEARS}}


def prepare() -> None:
    """원본을 보존하고 기존 2025 요청에 빠진 조직 대상만 추가한다.

    Args: 없음. Returns: 없음. Raises: RuntimeError: 범위·미완료 제출·대상 상태 충돌.
    Side Effects: 최초 manifest snapshot, 2024/2025 request_target 신규 행만 추가. 기존 행·원본 불변.
    """
    checked = preflight()
    if checked["conflicts"]:
        raise RuntimeError("UNRELATED_PENDING_HISTORY_SUBMISSION")
    if any(r["status"] != "OPEN" for r in checked["existingRequests"]):
        raise RuntimeError("HISTORY_REQUEST_NOT_OPEN")
    if "before" not in state():
        checkpoint("before", preserved_snapshot())
    with api.connect(False) as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (model.LABEL,))
        incompatible = db.execute("""SELECT t.request_id,t.organization_id FROM request_target t
            JOIN submission_request r ON r.id=t.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
            JOIN organization o ON o.id=t.organization_id
            WHERE p.year=ANY(%s) AND o.code=ANY(%s) AND (NOT t.selected OR t.excluded)""",
            (list(model.YEARS), [c for c, _ in model.ORGS])).fetchall()
        if incompatible:
            raise RuntimeError("EXISTING_HISTORY_TARGET_REQUIRES_REVIEW")
        db.execute("""INSERT INTO request_target(request_id,organization_id,selected,excluded)
            SELECT r.id,o.id,true,false FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id
            CROSS JOIN organization o WHERE p.year=ANY(%s) AND o.code=ANY(%s)
            ON CONFLICT(request_id,organization_id) DO NOTHING""", (list(model.YEARS), [c for c, _ in model.ORGS]))
    checkpoint("prepared", True)


def request_for(planner: str, orgs: dict, year: int, month: int) -> dict:
    """연월별 기존 요청을 재사용하거나 없는 요청을 업무 API로 생성한다.

    Args: planner 인증, orgs 코드→ID, year/month(0=연간).
    Returns: 요청 ID 포함 사전. Raises: RuntimeError: 상태·요청 오류.
    Side Effects: 없는 요청만 API 생성. 기존 요청의 메시지·기간·원본은 바꾸지 않는다.
    """
    kind = "MONTHLY_ACTUAL" if month else "ANNUAL_PLAN"
    with api.connect() as db:
        row = db.execute("""SELECT r.id,r.status FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id
            WHERE p.year=%s AND r.type=%s AND r.month IS NOT DISTINCT FROM %s""", (year, kind, month or None)).fetchone()
    if row:
        if row["status"] != "OPEN":
            raise RuntimeError("HISTORY_REQUEST_NOT_OPEN")
        return row
    return api.call("POST", "/submission-requests", planner, {"type": kind, "year": year, "month": month or None,
        "dueAt": "2027-01-15T09:00:00+09:00", "message": f"[{model.LABEL}] {year}년 합성 업무 이력입니다. 실제 결산 자료가 아닙니다.",
        "organizationIds": list(orgs.values())})


def freeze_plan_targets(year: int) -> None:
    """신규 월간 제출에 쓸 계획 FK를 이 시나리오의 승인 연간 계획으로 고정한다.

    Args: year 연도. Returns: 없음. Raises: RuntimeError: 연간계획 10건·해시·승인 불일치.
    Side Effects: 해당 연도 월간 request_target 계획 FK만 변경. 과거 master_source의 고정 계획은 변경하지 않는다.
    """
    receipt = state()
    plans = {code: receipt.get(f"submission-{year}-00-{code}") for code, _ in model.ORGS}
    if any(not row for row in plans.values()):
        raise RuntimeError("HISTORY_PLANS_NOT_COMPLETED")
    with api.connect(False) as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (model.LABEL,))
        for code, saved in plans.items():
            row = db.execute("""SELECT s.organization_id,s.source_sha256 FROM submission s
                JOIN submission_request r ON r.id=s.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
                JOIN organization o ON o.id=s.organization_id
                WHERE s.id=%s AND s.status='APPROVED' AND p.year=%s AND r.type='ANNUAL_PLAN' AND o.code=%s""", (saved["id"], year, code)).fetchone()
            if not row or row["source_sha256"] != saved["sha256"]:
                raise RuntimeError("HISTORY_PLAN_RECEIPT_MISMATCH")
            db.execute("""UPDATE request_target t SET confirmed_plan_submission_id=%s
                FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id
                WHERE t.request_id=r.id AND p.year=%s AND r.type='MONTHLY_ACTUAL' AND t.organization_id=%s""",
                (saved["id"], year, row["organization_id"]))
    checkpoint(f"plans-fixed-{year}", True)


def sync_storage(storage: Path) -> None:
    """승인된 로컬 저장소의 신규 객체만 운영 PVC에 복사하고 해시를 검증한다.

    Args: storage 로컬 런타임 저장소. Returns: 없음. Raises: RuntimeError: 승인경로·객체불변·복사 오류.
    Side Effects: 운영 /data/storage 신규 파일과 WORK 영수증 추가. 기존 다른 객체 삭제·덮어쓰기 없음.
    """
    resolved = storage.resolve()
    if not resolved.is_relative_to(Path("/private/tmp/pl-agent-verification")) or not resolved.is_dir():
        raise RuntimeError("UNAUTHORIZED_STORAGE_ROOT")
    files = sorted(p for p in resolved.rglob("*") if p.is_file())
    if any(p.is_symlink() or not p.resolve().is_relative_to(resolved) or "\n" in str(p.relative_to(resolved)) for p in files):
        raise RuntimeError("INVALID_HISTORY_STORAGE_OBJECT")
    hashes = {str(p.relative_to(resolved)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    old = state().get("storageObjects", {})
    prior_receipt = api.WORK / "manifest.json"
    if not old and resolved == DEFAULT_STORAGE.resolve() and prior_receipt.exists():
        prior = json.loads(prior_receipt.read_text())
        if prior.get("label") == api.model.LABEL:
            old = prior.get("storageObjects", {})
    if any(key in old and old[key] != digest for key, digest in hashes.items()):
        raise RuntimeError("HISTORY_IMMUTABLE_STORAGE_CHANGED")
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w") as tar:
        for path in files:
            if str(path.relative_to(resolved)) not in old:
                tar.add(path, arcname=str(path.relative_to(resolved)), recursive=False)
    if any(key not in old for key in hashes):
        subprocess.run(api.KUBE + ["exec", "-i", "deployment/backend", "--", "tar", "-xk", "-C", "/data/storage"],
            input=archive.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    checks = "".join(value + "  " + key + "\n" for key, value in hashes.items())
    verified = subprocess.run(api.KUBE + ["exec", "-i", "deployment/backend", "--", "sh", "-c", "cd /data/storage && sha256sum -c -"],
        input=checks.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    if verified.returncode:
        raise RuntimeError("HISTORY_PRODUCTION_STORAGE_UNVERIFIED")
    checkpoint("storageObjects", hashes)


def classify_submission(planner: str, sid: int, year: int, code: str, close: int) -> int:
    """이번 합성 제출의 승인된 실적 Gap 소명에만 분류를 연결한다.

    Args: planner 인증, sid/year/code/close 제출 범위. Returns: 분류 대상 수.
    Raises: RuntimeError: API 오류. Side Effects: 같은 합성 소명의 누락된 분류만 API 저장.
    """
    categories = api.call("GET", "/report/explanation-categories", planner)
    categories = categories if isinstance(categories, list) else categories["items"]
    with api.connect() as db:
        rows = db.execute("""SELECT e.id,i.month,i.scenario,r.name,c.category_id FROM review_item i
            JOIN report_item r ON r.id=i.report_item_id
            JOIN review_explanation e ON e.review_item_id=i.id AND e.round=i.current_round
            LEFT JOIN explanation_classification c ON c.review_explanation_id=e.id
            WHERE i.submission_id=%s AND i.active AND i.scenario='ACTUAL' AND e.verdict='ACCEPTED'
              AND e.answer LIKE %s AND EXISTS(SELECT 1 FROM gap_comparison g WHERE g.review_item_id=i.id AND g.exceeded)""",
            (sid, "%" + model.LABEL + "%")).fetchall()
    for row in rows:
        _, key = model.explanation(year, code, row["name"], row["month"], row["scenario"], close)
        payload = classification_payload(key, categories)
        if payload and str(row["category_id"]) != str(payload["categoryId"]):
            api.call("PUT", f"/report/explanations/{row['id']}/classification", planner, payload)
    return len(rows)


def ensure_followup_replies(planner: str, token: str, sid: int, year: int, code: str, close: int) -> None:
    """차액이 없는 대기·정상화 월도 실제 기획 요청·회신 API로 같은 사건을 연결한다.

    Args: planner/token 인증, sid/year/code/close 합성 PENDING 제출 범위.
    Returns: 없음. Raises: RuntimeError: 소명대상·상태·API 오류.
    Side Effects: 현재 합성 제출의 답변이 없는 사건 항목에 요청·회신·업무 알림 이력을 추가한다. 외부 메일은 실행 런타임에서 비활성화한다.
    """
    if close == 0:
        return
    with api.connect() as db:
        rows = db.execute("""SELECT i.id,r.name,e.answer,e.verdict,e.requested_at FROM review_item i
            JOIN report_item r ON r.id=i.report_item_id
            LEFT JOIN review_explanation e ON e.review_item_id=i.id AND e.round=i.current_round
            WHERE i.submission_id=%s AND i.active AND i.year=%s AND i.month=%s AND i.scenario='ACTUAL' ORDER BY i.id""",
            (sid, year, close)).fetchall()
    for row in rows:
        causes = model.events(year, code, row["name"], close)
        if not causes or row["answer"]:
            continue
        current = api.call("GET", f"/review-items/{row['id']}", planner)
        if row["requested_at"] is None:
            ids = ", ".join(cause["id"] for cause in causes)
            api.call("POST", "/review-items/actions", planner, {"action": "REQUEST_EXPLANATION",
                "items": [{"reviewItemId": row["id"], "expectedStateToken": current["stateToken"]}],
                "dueAt": "2027-01-15T09:00:00+09:00",
                "message": f"[{model.LABEL}] {ids}: 당월 차이가 없더라도 이전 약속의 반영·대기·정상화 여부를 확인해 주세요. 합성 검토 요청입니다."})
        current = api.call("GET", f"/review-items/{row['id']}", token)
        answer, _ = model.explanation(year, code, row["name"], close, "ACTUAL", close)
        api.call("PUT", f"/review-items/{row['id']}/answer", token, {"expectedStateToken": current["stateToken"], "answer": answer})


def complete_submission(planner: str, token: str, request: dict, year: int, month: int, code: str,
                        organization_id: int, storage: Path) -> int:
    """동일 원본 해시를 재사용하며 한 제출의 파싱·소명·검토·승인을 완료한다.

    Args: 인증·요청·연월·조직·운영 동기화용 storage.
    Returns: 승인된 submission ID. Raises: RuntimeError: 외부 대기 제출·해시·상태 충돌 또는 API 실패.
    Side Effects: 새 XLSX·API 업무 이력·신규 저장 객체·영수증. 기존 원본이나 대기 제출을 임의 반려하지 않는다.
    """
    content = model.workbook_bytes(year, code, month)
    digest = hashlib.sha256(content).hexdigest()
    filename = f"{model.LABEL}_{code}_{year}-{month:02d}.xlsx"
    upload_filename = source_filename(year, code, month)
    with api.connect() as db:
        found = db.execute("SELECT id,status FROM submission WHERE request_id=%s AND organization_id=%s AND source_sha256=%s ORDER BY id DESC LIMIT 1", (request["id"], organization_id, digest)).fetchone()
        conflict = db.execute("SELECT id FROM submission WHERE request_id=%s AND organization_id=%s AND status='PENDING' AND source_sha256<>%s", (request["id"], organization_id, digest)).fetchall()
    if conflict:
        raise RuntimeError("UNRELATED_PENDING_HISTORY_SUBMISSION")
    if found and found["status"] == "REJECTED":
        raise RuntimeError("HISTORY_SOURCE_REJECTED")
    if found:
        sid = int(found["id"])
    else:
        path = WORK / "workbooks" / filename
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        if path.exists() and hashlib.sha256(path.read_bytes()).hexdigest() != digest:
            raise RuntimeError("HISTORY_LOCAL_SOURCE_HASH_CHANGED")
        path.write_bytes(content)
        raw, mime = api.multipart(upload_filename, content, MIME)
        sid = int(api.call("POST", f"/submission-requests/{request['id']}/submissions", token, payload=raw, content_type=mime)["id"])
    if not found or found["status"] != "APPROVED":
        status = None
        for _ in range(120):
            detail = api.call("GET", f"/submissions/{sid}", token)
            status = (detail.get("parsingJob") or {}).get("status")
            if status not in ("QUEUED", "RUNNING"):
                break
            time.sleep(.5)
        if status != "SUCCEEDED":
            raise RuntimeError("HISTORY_PARSING_FAILED:" + str(sid))
        if detail["status"] == "DRAFT":
            api.call("POST", f"/submissions/{sid}/validation", token, {"expectedStateToken": detail["stateToken"]})
            items = api.org_items(api.call("GET", f"/review-items?view=ORG&submissionId={sid}", token))
            for item in items:
                if item.get("answerState") == "EMPTY":
                    current = api.call("GET", f"/review-items/{item['reviewItemId']}", token)
                    answer, _ = model.explanation(year, code, item["name"], item["month"], item["scenario"], month)
                    api.call("PUT", f"/review-items/{item['reviewItemId']}/answer", token, {"expectedStateToken": current["stateToken"], "answer": answer})
            detail = api.call("GET", f"/submissions/{sid}", token)
            api.call("POST", f"/submissions/{sid}/submit", token, {"expectedStateToken": detail["stateToken"], "replyMessage": f"[{model.LABEL}] 합성 원본의 기간·단위·계약 가정을 대조했습니다. 실제 회계 실적이 아닙니다."})
        ensure_followup_replies(planner, token, sid, year, code, month)
        with api.connect() as db:
            rows = db.execute("""SELECT i.id,i.month,i.scenario,r.name FROM review_item i JOIN report_item r ON r.id=i.report_item_id
                JOIN review_explanation e ON e.review_item_id=i.id AND e.round=i.current_round
                WHERE i.submission_id=%s AND i.active AND e.verdict='PENDING' AND e.answer IS NOT NULL ORDER BY i.id""", (sid,)).fetchall()
        for row in rows:
            current = api.call("GET", f"/review-items/{row['id']}", planner)
            note = model.review_note(year, code, row["name"], row["month"], row["scenario"], month)
            api.call("POST", f"/review-items/{row['id']}/decisions", planner, {"expectedStateToken": current["stateToken"], "verdict": "ACCEPT", "note": note})
        sync_storage(storage)
        detail = api.call("GET", f"/submissions/{sid}", planner)
        api.call("POST", f"/submissions/{sid}/decisions", planner, {"expectedStateToken": detail["stateToken"], "decision": "APPROVE", "comment": f"[{model.LABEL}] 합성 계획·금액·회신 검토 완료. 기존 확정 이력은 보존합니다."})
    classified = classify_submission(planner, sid, year, code, month)
    checkpoint(f"submission-{year}-{month:02d}-{code}", {"id": sid, "sha256": digest, "filename": filename})
    print(json.dumps({"year": year, "month": month, "code": code, "submission": sid, "classified": classified}, ensure_ascii=False), flush=True)
    return sid


def source_filename(year: int, code: str, month: int) -> str:
    """업무 API의 조직·연월 파일명 계약을 따르고 합성 표식은 원본 본문·영수증에 보존한다.

    Args: year/code 및 month(0=연간계획). Returns: 업로드 파일명.
    Raises: ValueError: 허용 범위 밖. Side Effects: 없음.
    """
    model.validate_scope(year, code, 1, month)
    return f"{code}_{year}-{month:02d}.xlsx" if month else f"{code}_{year}-PLAN.xlsx"


def run_phase(year: int, month: int, storage: Path) -> None:
    """한 연도의 한 월 또는 연간계획 열 조직을 순차 처리한다.

    Args: year, month(0=계획), storage 실행 저장소. Returns: 없음.
    Raises: RuntimeError: 선행계획·API·마스터 불일치. Side Effects: 승인 범위 API 및 영수증만 변경, 세션은 종료한다.
    """
    if year not in model.YEARS or not 0 <= month <= 12:
        raise ValueError("INVALID_HISTORY_PHASE")
    prepare()
    planner, tokens, orgs = api.context()
    try:
        if month:
            freeze_plan_targets(year)
        request = request_for(planner, orgs, year, month)
        if month:
            freeze_plan_targets(year)
        results = {code: complete_submission(planner, tokens[code], request, year, month, code, orgs[code], storage) for code, _ in model.ORGS}
        if not month:
            freeze_plan_targets(year)
        with api.connect() as db:
            table = "master_version" if month else "annual_master"
            master = db.execute(f"SELECT id,seq FROM {table} WHERE request_id=%s ORDER BY seq DESC LIMIT 1", (request["id"],)).fetchone()
            if not master:
                raise RuntimeError("HISTORY_MASTER_NOT_PUBLISHED")
            source = "master_source" if month else "annual_master_source"
            actual = {row["code"]: row["submission_id"] for row in db.execute(f"SELECT o.code,s.submission_id FROM {source} s JOIN organization o ON o.id=s.organization_id WHERE s.master_id=%s", (master["id"],)).fetchall()}
            if actual != results:
                raise RuntimeError("HISTORY_MASTER_SOURCE_MISMATCH")
        sync_storage(storage)
        checkpoint(f"master-{year}-{month:02d}", {"requestId": request["id"], **master, "submissions": results})
        print(json.dumps({"year": year, "month": month, "master": master}, ensure_ascii=False), flush=True)
    finally:
        for token in [planner, *tokens.values()]:
            api.call("DELETE", "/auth/session", token)


def main() -> None:
    """명시 apply일 때만 선택 연도·단계의 합성 이력을 적재한다.

    Args: CLI --apply, --year 2024|2025, --phase plan|1..12|all, --storage-root.
    Returns: 없음. Raises: 구현 오류를 종료 코드로 전달한다.
    Side Effects: 기본은 읽기 사전 점검만. apply이면 승인된 원본·DB·업무 API·운영 신규 파일·영수증을 생성한다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--year", type=int, choices=model.YEARS)
    parser.add_argument("--phase", choices=["plan", "all", *map(str, range(1, 13))], default="all")
    parser.add_argument("--storage-root", type=Path, default=DEFAULT_STORAGE)
    args = parser.parse_args()
    if not args.apply:
        print(json.dumps(preflight(), ensure_ascii=False, default=str))
        return
    if args.year is None:
        parser.error("--apply에는 --year가 필요합니다")
    phases = range(13) if args.phase == "all" else [0 if args.phase == "plan" else int(args.phase)]
    for phase in phases:
        run_phase(args.year, phase, args.storage_root)


if __name__ == "__main__":
    main()
