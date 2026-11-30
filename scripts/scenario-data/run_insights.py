"""명시 --apply에서만 실제 인사이트 실행을 요청하고 합성 OTT 추적의 시점별 결과를 검증한다."""
from __future__ import annotations

import argparse
import json
import os
import time

from seed_scenario import WORK, call, checkpoint, connect, session

PHASES = ("9", "10", "11", "10r", "12")
EXPECTED = {"9": ("WAITING", "1800000000"), "10": ("PARTIAL", "1200000000"),
            "11": ("WAITING", "1200000000"), "10r": ("PARTIAL", "600000000"), "12": ("REFLECTED", "0")}
CASE_ID = "OTT-2026-09-A"


def manifest() -> dict:
    """기존 적재 manifest를 읽고 시나리오 선행조건을 확인한다.

    Args: 없음. Returns: manifest 객체. Raises: RuntimeError/OSError: 선행 적재·파일 누락.
    Side Effects: 승인된 manifest만 읽는다.
    """
    path = WORK / "manifest.json"
    if not path.is_file():
        raise RuntimeError("SCENARIO_MANIFEST_REQUIRED")
    return json.loads(path.read_text())


def wait_run(run_id: int, token: str, timeout: int) -> dict:
    """이미 등록된 실제 분석이 완료·실패할 때까지 읽기 API로 상태를 확인한다.

    Args: run_id 실행 ID, token 메모리 세션, timeout 초 단위 제한.
    Returns: DONE 실행 메타데이터.
    Raises: RuntimeError/TimeoutError: 실패·알 수 없는 상태·기한 초과.
    Side Effects: GET 호출과 최대 2초 간격 대기만 한다. 재요청·모델 재시도는 하지 않는다.
    """
    deadline = time.monotonic() + timeout
    while True:
        result = call("GET", f"/insight/runs/{run_id}", token)
        if result["status"] == "DONE":
            return result
        if result["status"] == "FAILED":
            raise RuntimeError(f"INSIGHT_RUN_FAILED:{run_id}")
        if result["status"] not in ("QUEUED", "RUNNING"):
            raise RuntimeError(f"UNKNOWN_RUN_STATE:{run_id}")
        if time.monotonic() >= deadline:
            raise TimeoutError(f"INSIGHT_RUN_PENDING:{run_id}")
        time.sleep(2)


def selected_tracks(run_id: int, token: str) -> list[dict]:
    """정확한 실행에서 합성 미디어 OTT 원소명에 연결된 신호만 공개 상세 API로 읽는다.

    Args: run_id 실행 ID, token 메모리 세션.
    Returns: 현재 실행의 실제 상세 응답 목록. 비슷한 이름이나 최신 신호로 대체하지 않는다.
    Raises: DB/API 조회 오류.
    Side Effects: 읽기 전용 DB 연결과 GET만 사용한다. 다른 실제 업무 소명은 파일에 담지 않는다.
    """
    with connect() as db:
        rows = db.execute("""SELECT s.id FROM insight_signal s
            JOIN review_explanation re ON re.id=(s.track_json->>'originExplanationId')::bigint
            JOIN review_item ri ON ri.id=re.review_item_id
            JOIN submission sub ON sub.id=ri.submission_id JOIN organization o ON o.id=sub.organization_id
            WHERE s.run_id=%s AND s.window_key='track' AND o.code='F1000' AND re.answer LIKE %s
            ORDER BY s.id""", (run_id, "%" + CASE_ID + "%")).fetchall()
    return [call("GET", f"/insight/signals/{row['id']}", token) for row in rows]


def save_observation(phase: str, run_id: int, master_id: int, details: list[dict]) -> str:
    """실제 선택된 합성 추적 결과를 변경 없이 승인된 임시 경로에 저장한다.

    Args: phase 시점, run_id 실행, master_id 기준본, details 실제 API 상세들.
    Returns: 저장한 JSON 경로.
    Raises: OSError: 저장 실패.
    Side Effects: WORK 아래 비밀값·토큰 없는 JSON 한 개를 mode600으로 생성한다.
    """
    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / f"insight-{phase}-run-{run_id}.json"
    path.write_text(json.dumps({"phase": phase, "runId": run_id, "masterId": master_id,
                               "caseId": CASE_ID, "selectedTracks": details}, ensure_ascii=False, indent=2, default=str))
    os.chmod(path, 0o600)
    return str(path)


def validate_result(phase: str, master_id: int, details: list[dict], state: dict) -> dict:
    """실제 모델·수치 결과를 기대 시점과 대조하며 불일치를 정답으로 바꾸지 않는다.

    Args: phase 시점, master_id 기준, details 실제 API 응답, state 이전 검증 manifest.
    Returns: 비밀 없는 검증 요약.
    Raises: AssertionError: 중복 추적·상태·금액·근거·기준 이탈.
    Side Effects: 없음. 모델 판단을 수정하거나 DB에 저장하지 않는다.
    """
    assert len(details) == 1, f"OTT_TRACK_COUNT:{len(details)}"
    detail = details[0]
    track = detail["track"]
    expected_status, expected_remaining = EXPECTED[phase]
    assert track["status"] == expected_status, f"TRACK_STATUS:{track['status']}!= {expected_status}"
    assert detail["card"]["status"] == expected_status
    balance = track.get("balance") or {}
    assert balance.get("remainingGapWon") == expected_remaining, f"REMAINING_GAP:{balance.get('remainingGapWon')}!={expected_remaining}"
    assert balance.get("scope") == "ITEM_PLAN_VARIANCE_REFERENCE" and balance.get("transactionAmountVerified") is False
    assert track["claim"]["baseMonth"] == "2026-09"
    assert track["claim"]["comparedTo"] == "PLAN"
    assert track["claim"]["targetMonth"] == ("2026-10" if phase == "9" else "2026-12")
    assert any(v["masterId"] == master_id for v in track["versions"]), "RUN_MASTER_NOT_USED"
    original = state.get("insight-9") or {}
    if phase != "9":
        assert original.get("verified"), "PREVIOUS_ORIGIN_VERIFICATION_REQUIRED"
        assert track["trackKey"] == original["trackKey"], "ORIGIN_TRACK_CHANGED"
        assert track.get("originExplanationId") == original["originExplanationId"]
        assert track.get("targetMonthChanges"), "TARGET_CHANGE_EVIDENCE_MISSING"
        assert any(f.get("result") == "same" and f.get("verified") for f in track.get("followups", [])), "MATCHED_FOLLOWUP_MISSING"
    if phase == "11":
        assert balance["progress"] == "PARTIAL"
    if phase == "12":
        assert track["cumulative"] == "0" and balance["progress"] == "REFLECTED"
    return {"verified": True, "phase": phase, "masterId": master_id, "runId": detail["runId"],
            "signalId": detail["card"]["id"], "trackKey": track["trackKey"], "originExplanationId": track["originExplanationId"],
            "status": track["status"], "remainingGapWon": balance["remainingGapWon"], "targetMonth": track["claim"]["targetMonth"]}


def main() -> None:
    """승인된 실행자가 실제 모델 분석을 단계별 요청하고 실패 시 원문 결과를 남긴다.

    Args: CLI --apply, --phase(all/9/10/11/10r/12), --rerun, --timeout.
    Returns: 없음.
    Raises: API·DB·검증 오류를 그대로 종료 오류로 전달한다.
    Side Effects: --apply일 때 세션·실제 인사이트 실행 API와 승인 경로 JSON·manifest 기록.
    DB 직접 쓰기는 없고 실패 실행을 자동으로 다시 요청하지 않는다. 미적용 실행은 계획만 stdout에 표시한다.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--phase", choices=("all", *PHASES), default="all")
    parser.add_argument("--rerun", action="store_true")
    parser.add_argument("--timeout", type=int, default=1200)
    args = parser.parse_args()
    phases = PHASES if args.phase == "all" else (args.phase,)
    if not args.apply:
        print({"phases": phases, "caseId": CASE_ID, "writes": 0, "modelCalls": 0})
        return
    state = manifest()
    for phase in phases:
        assert state.get("master-" + phase, {}).get("id"), f"MASTER_REQUIRED:{phase}"
    with connect() as db:
        email = db.execute("SELECT email FROM app_user WHERE role='PLANNER' AND active ORDER BY id LIMIT 1").fetchone()["email"]
    token = session(email)
    for phase in phases:
        state = manifest()
        previous = PHASES.index(phase) - 1
        if previous >= 0:
            assert state.get("insight-" + PHASES[previous], {}).get("verified"), "PREVIOUS_PHASE_NOT_VERIFIED"
        master_id = int(state["master-" + phase]["id"])
        saved = state.get("insight-" + phase) or {}
        if saved.get("masterId") == master_id and saved.get("runId") and not args.rerun:
            run_id = int(saved["runId"])
        else:
            created = call("POST", f"/insight/runs?masterId={master_id}", token)
            run_id = int(created["id"])
            checkpoint("insight-" + phase, {"phase": phase, "masterId": master_id, "runId": run_id, "verified": False})
        wait_run(run_id, token, args.timeout)
        details = selected_tracks(run_id, token)
        path = save_observation(phase, run_id, master_id, details)
        try:
            verified = validate_result(phase, master_id, details, state)
        except AssertionError as error:
            checkpoint("insight-" + phase, {"phase": phase, "masterId": master_id, "runId": run_id,
                                          "verified": False, "resultPath": path, "mismatch": str(error)})
            raise
        checkpoint("insight-" + phase, {**verified, "resultPath": path})
        print(json.dumps(verified, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
