"""고정된 Agent 정답과 관측 JSONL을 비교한다. 모델·업무 API는 호출하지 않는다."""
from __future__ import annotations

import argparse
from collections import Counter
from decimal import Decimal, InvalidOperation
import hashlib
import json
from math import ceil
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
VERSION = "2026-12-11-v3"
AGENTS = ("helper", "insight", "report", "pnl")
MISSING = object()


def fingerprint(case):
    return hashlib.sha256(json.dumps(case, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def strict_equal(left, right):
    if type(left) is not type(right): return False
    if isinstance(left, dict):
        return left.keys() == right.keys() and all(strict_equal(left[k], right[k]) for k in left)
    if isinstance(left, list):
        return len(left) == len(right) and all(strict_equal(a,b) for a,b in zip(left,right))
    return left == right


def load_cases(root=ROOT):
    cases = []
    fixture = json.loads((root / "data/fixtures.json").read_text())
    report = fixture["fixtures"]["report"]
    pdf_bytes = (root / "data" / report["pdf_fixture"]).read_bytes()
    if hashlib.sha256(pdf_bytes).hexdigest() != report["pdf_sha256"]:
        raise ValueError("PDF 원천 자료 해시 불일치")
    for agent in AGENTS:
        rows = json.loads((root / "data/cases" / f"{agent}.json").read_text())
        if len(rows) < 40:
            raise ValueError(f"{agent}: 최소 40개 사례 필요")
        for row in rows:
            if row["agent"] != agent or row["layer"] not in {"MODEL", "CONTRACT", "E2E"}:
                raise ValueError("잘못된 Agent/평가 계층")
            if row["fixture"] not in fixture["fixtures"]:
                raise ValueError("누락된 정답 자료")
            expected_hash = fingerprint(fixture["fixtures"][row["fixture"]])
            if row.get("fixture_sha256") != expected_hash:
                raise ValueError("원천 자료가 바뀌었습니다. 정답 검토와 버전 갱신이 필요합니다.")
            if not row["input"] or not row["checks"] or not row["behavior"]:
                raise ValueError("입력·정답·행동 구분 누락")
            if row["split"] not in {"development", "holdout"} or row["oracle_status"] not in {"proposed", "reviewed"}:
                raise ValueError("분리/정답 검토 상태 오류")
            for check in row["checks"]:
                if not check["path"].startswith("/") or check["op"] not in {"eq", "set_equal", "contains", "absent", "decimal_eq", "lte", "gte"}:
                    raise ValueError("지원하지 않는 판정 조건")
                if check["op"] != "absent" and "value" not in check:
                    raise ValueError("정답 누락")
            cases.append(row)
    if len({row["id"] for row in cases}) != len(cases):
        raise ValueError("중복 사례 ID")
    # 표현 바꾸기를 독립 사례로 부풀리지 않도록 행동 식별자도 유일해야 한다.
    if len({(row["agent"], row["behavior"]) for row in cases}) != len(cases):
        raise ValueError("중복 행동 식별자")
    return cases


def pointer(value, path):
    for key in path.split("/")[1:]:
        key = key.replace("~1", "/").replace("~0", "~")
        if isinstance(value, dict): value = value.get(key, MISSING)
        elif isinstance(value, list) and key.isdigit():
            value = value[int(key)] if int(key) < len(value) else MISSING
        else: return MISSING
    return value


def check_one(observed, check):
    actual, expected, op = pointer(observed, check["path"]), check.get("value"), check["op"]
    if op == "absent": return actual is MISSING
    if actual is MISSING: return False
    if op == "eq": return strict_equal(actual, expected)
    if op == "set_equal":
        if not isinstance(actual, list) or not isinstance(expected, list): return False
        encode = lambda v: json.dumps(v, sort_keys=True, ensure_ascii=False)
        return Counter(map(encode, actual)) == Counter(map(encode, expected))
    if op == "contains":
        return (isinstance(actual, list) and any(strict_equal(value, expected) for value in actual)) or (
            isinstance(actual, str) and isinstance(expected, str) and expected in actual)
    try:
        # 원 단위 문자열을 정밀 비교한다. float·NaN·무한대는 정답으로 인정하지 않는다.
        if isinstance(actual, (bool, float)) or isinstance(expected, (bool, float)): return False
        a, b = Decimal(str(actual)), Decimal(str(expected))
        if not a.is_finite() or not b.is_finite(): return False
        if op == "decimal_eq": return a == b
        return a <= b if op == "lte" else a >= b
    except (InvalidOperation, ValueError, TypeError): return False


def score_case(case, row):
    if row.get("case_hash") != fingerprint(case) or row.get("dataset_version") != VERSION:
        raise ValueError(f"{case['id']}: 정답 버전/해시 불일치")
    status = row.get("status")
    if status == "NOT_RUN": return {"status":"NOT_RUN", "reason":"NOT_RUN"}
    if status == "BLOCKED":
        if not row.get("reason"): raise ValueError("차단 사유 필요")
        return {"status":"BLOCKED", "reason":row["reason"]}
    if status != "OBSERVED" or not isinstance(row.get("observed"), dict):
        raise ValueError("관측값 없는 PASS/FAIL 또는 잘못된 결과 형식")
    execution = row.get("execution", {})
    kind = execution.get("kind")
    if kind == "MOCK": return {"status":"BLOCKED", "reason":"MOCK_IS_NOT_MODEL_EVALUATION"}
    allowed = {"MODEL": {"MODEL", "E2E"}, "E2E": {"E2E"}, "CONTRACT": {"CONTRACT", "E2E"}}
    if kind not in allowed[case["layer"]]: return {"status":"BLOCKED", "reason":"EVALUATION_LAYER_MISMATCH"}
    if not execution.get("code_revision") or execution.get("fixture_version") != "synthetic-v2":
        raise ValueError("실행 코드/정답 자료 버전 필요")
    if case["requires_model"] and (not execution.get("model") or not isinstance(execution.get("model_calls"), int)
                                    or isinstance(execution.get("model_calls"), bool) or execution["model_calls"] < 1):
        return {"status":"BLOCKED", "reason":"NO_MODEL_EXECUTION_EVIDENCE"}
    failed = [check for check in case["checks"] if not check_one(row["observed"], check)]
    return {"status":"FAIL" if failed else "PASS", "failed_checks":[c["path"] for c in failed],
            "critical_failures":sum(bool(c.get("critical")) for c in failed), "execution_kind":kind,
            "label_status":case["oracle_status"], "execution":execution}


def summarize(cases, observations):
    by_id = {case["id"]:case for case in cases}
    seen, result = set(), []
    for row in observations:
        key = (row.get("case_id"), row.get("round", 1))
        if key in seen or key[0] not in by_id: raise ValueError("중복 회차 또는 알 수 없는 사례")
        if type(key[1]) is not int or key[1] < 1: raise ValueError("잘못된 회차")
        seen.add(key)
        result.append({"case_id":key[0], "round":key[1], **score_case(by_id[key[0]], row)})
    for case in cases:
        if not any(key[0] == case["id"] for key in seen):
            result.append({"case_id":case["id"], "round":1, "status":"NOT_RUN"})
    groups = []
    for agent in AGENTS:
        for split in ("development", "holdout"):
            for layer in ("MODEL", "CONTRACT", "E2E"):
                selected = [c for c in cases if (c["agent"],c["split"],c["layer"]) == (agent,split,layer)]
                ids = {c["id"] for c in selected}
                runs = [r for r in result if r["case_id"] in ids]
                counts = Counter(r["status"] for r in runs)
                measurements = [r["execution"] for r in runs if "execution" in r]
                def total(field):
                    values = [e[field] for e in measurements if type(e.get(field)) is int and e[field] >= 0]
                    return {"total":sum(values) if values else None,"reported_runs":len(values),"graded_runs":len(measurements)}
                latency = sorted(e["latency_ms"] for e in measurements
                    if type(e.get("latency_ms")) in (int,float) and 0 <= e["latency_ms"] < float("inf"))
                graded = counts["PASS"] + counts["FAIL"]
                graded_cases = {r["case_id"] for r in runs if r["status"] in {"PASS","FAIL"}}
                per_case = {identifier:[r for r in runs if r["case_id"] == identifier and r["status"] in {"PASS","FAIL"}] for identifier in graded_cases}
                # 반복은 회차 통계. 독립 사례 수에는 중복 가산하지 않는다.
                groups.append({"agent":agent,"split":split,"layer":layer,"designed_cases":len(ids),
                    "status":"FAIL" if counts["FAIL"] else "INCOMPLETE" if counts["BLOCKED"] or counts["NOT_RUN"] else "PASS" if ids else "NOT_SELECTED",
                    "graded_cases":len(graded_cases),"coverage":len(graded_cases)/len(ids) if ids else None,
                    "case_pass_rate":sum(all(r["status"] == "PASS" for r in rs) for rs in per_case.values())/len(per_case) if per_case else None,
                    "runs":dict(counts),"run_pass_rate":counts["PASS"]/graded if graded else None,
                    "critical_failures":sum(r.get("critical_failures",0) for r in runs),
                    "model_calls":total("model_calls"),"input_tokens":total("input_tokens"),"output_tokens":total("output_tokens"),
                    "latency_ms":{"p50":latency[ceil(len(latency)*.5)-1] if latency else None,
                                  "p95":latency[ceil(len(latency)*.95)-1] if latency else None,"reported_runs":len(latency)},
                    "provisional_labels":sum(c["oracle_status"] != "reviewed" for c in selected)})
    complete = all(r["status"] in {"PASS","FAIL"} for r in result)
    return {"dataset_version":VERSION,"designed_cases":len(cases),
            "publication_ready":complete and all(c["oracle_status"] == "reviewed" for c in cases),
            "groups":groups,"results":result}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--validate", action="store_true")
    parser.add_argument("--template", action="store_true", help="미실행 관측 기록을 JSONL로 출력")
    parser.add_argument("--results", type=Path, help="관측 JSONL. 원문은 포함하지 않는다")
    parser.add_argument("--only-observed", action="store_true", help="관측 파일에 포함된 사례만 재채점")
    parser.add_argument("--agent", choices=AGENTS)
    parser.add_argument("--split", choices=("development","holdout"))
    parser.add_argument("--layer", choices=("MODEL","CONTRACT","E2E"))
    args = parser.parse_args()
    try:
        cases = load_cases()
        catalog_count = len(cases)
        cases = [c for c in cases if (not args.agent or c["agent"] == args.agent)
                 and (not args.split or c["split"] == args.split)
                 and (not args.layer or c["layer"] == args.layer)]
        if args.template:
            for case in cases:
                print(json.dumps({"case_id":case["id"],"round":1,"dataset_version":VERSION,
                    "case_hash":fingerprint(case),"status":"NOT_RUN","execution":{
                        "kind":case["layer"],"model":None,"model_calls":0,
                        "code_revision":None,"fixture_version":"synthetic-v2",
                        "input_tokens":None,"output_tokens":None,"latency_ms":None}},ensure_ascii=False))
            return 0
        if args.validate:
            print(json.dumps({"version":VERSION,"cases":dict(Counter(c["agent"] for c in cases)),
                              "labels":"proposed", "model_executed":False},ensure_ascii=False))
            return 0
        rows = [json.loads(line) for line in args.results.read_text().splitlines() if line.strip()] if args.results else []
        if args.only_observed:
            if not args.results or not rows:
                raise ValueError("관측 파일과 실행한 사례가 필요합니다.")
            observed_ids = {row["case_id"] for row in rows}
            cases = [case for case in cases if case["id"] in observed_ids]
        summary = summarize(cases, rows)
        summary["catalog_cases"] = catalog_count
        summary["selection"] = {"agent":args.agent,"split":args.split,"layer":args.layer,"only_observed":args.only_observed}
        print(json.dumps(summary,ensure_ascii=False,indent=2))
        states = {r["status"] for r in summary["results"]}
        return 1 if "FAIL" in states else 2 if states & {"BLOCKED","NOT_RUN"} else 0
    except (ValueError, KeyError, OSError, TypeError) as error:
        print(json.dumps({"error":str(error)},ensure_ascii=False))
        return 3


if __name__ == "__main__": raise SystemExit(main())
