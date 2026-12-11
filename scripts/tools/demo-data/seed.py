"""조직 10개 실데이터형 시연 데이터(로컬 전용). 실제 API 흐름: 업로드→검증→조직 소명→제출→기획 수락·승인.
사용: python3 seed.py [phase...]  phase = setup y2024 y2025 y2026 nov y2027  (기본: 전부). 보통은 run.sh로 실행한다.
로그인은 /dev 계정 선택(개발 도구)을 쓴다. 대상 API는 DEMO_API_BASE(기본 http://localhost:8080/api/v1).
단계마다 상태를 보고 이미 된 것은 건너뛴다."""
import json, os, sys, time, uuid, threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from urllib.parse import urlencode
import urllib.request, urllib.error
import model as M, workbook as wb, events as E

BASE = os.environ.get("DEMO_API_BASE", "http://localhost:8080/api/v1")
# API로 넣은 데이터는 지울 방법이 없다. 로컬이 아닌 주소는 DEMO_ALLOW_REMOTE=1을 줄 때만 쓴다.
if not BASE.startswith(("http://localhost", "http://127.0.0.1")) and os.environ.get("DEMO_ALLOW_REMOTE") != "1":
    raise SystemExit(f"로컬이 아닌 API({BASE})에는 넣지 않습니다. 정말 넣으려면 DEMO_ALLOW_REMOTE=1을 함께 주세요.")
MARK = "시연용 합성 데이터입니다."
LOG = threading.Lock()
def log(*a):
    with LOG: print(*a, flush=True)

def call(method, path, token=None, body=None, raw=None, ctype=None, ok=(200, 201, 202, 204), tries=3):
    data = raw if raw is not None else (json.dumps(body, ensure_ascii=False).encode() if body is not None else None)
    for attempt in range(tries):
        req = urllib.request.Request(BASE + path, data=data, method=method)
        if data is not None: req.add_header("Content-Type", ctype or "application/json")
        if token: req.add_header("Authorization", "Bearer " + token)
        if method != "GET": req.add_header("Idempotency-Key", str(uuid.uuid4()))
        if path.startswith("/dev/"):  # /dev 계정 선택 로그인은 운영자 아이디·비밀번호가 필요하다
            req.add_header("X-Dev-Operator-Id", os.environ.get("DEV_OPERATOR_ID", "admin"))
            req.add_header("X-Dev-Operator-Password", os.environ.get("DEV_OPERATOR_PASSWORD", "admin"))
        try:
            with urllib.request.urlopen(req, timeout=300) as r: b, st = r.read(), r.status
        except urllib.error.HTTPError as e: b, st = e.read(), e.code
        if st in ok: return json.loads(b) if b else None
        if st in (409, 500, 503) and attempt < tries - 1 and method == "GET": time.sleep(1); continue
        raise RuntimeError(f"FAIL {method} {path} -> {st} {b[:600].decode(errors='replace')}")

def login(email): return call("POST", "/dev/sessions", body={"email": email})["token"]

# ---------- 시나리오 표 ----------
# 2026년 11월만 예전 표를 그대로 쓴다(extra.py가 11월 화면 상태를 이 값에 맞춰 만든다). 그 밖의 달은 events.py의 사건으로 만든다.
ACTUAL = {  # (연, 조직, 마감월) → {항목: 계획 대비 배율}
    (2026, "F10", 11): {"Data통화료": 0.94, "고객기변지원금": 1.07}, (2026, "F12", 11): {"제휴상품": 1.16, "신사업/기타B2B": 0.92, "기타외주용역비": 1.08},
    (2026, "F13", 11): {"솔루션/수주": 0.87}, (2026, "F16", 11): {"Biz Data": 1.06}, (2026, "F37", 11): {"일반광고비": 1.10, "판매촉진비": 1.09},
    (2026, "F36", 11): {"통신시설수선비": 1.07}, (2026, "F38", 11): {"위탁수납수수료": 0.94}, (2026, "F39", 11): {"IT O/S용역비": 1.06},
    (2026, "F20", 11): {"제휴상품": 1.07}, (2026, "F25", 11): {"신사업/기타B2B": 0.9},
}
REVISE = {  # (연, 조직, 마감월) → {(항목, 대상월): 배율}
    (2026, "F25", 9): {("신사업/기타B2B", 10): 0.9, ("신사업/기타B2B", 11): 0.9, ("신사업/기타B2B", 12): 0.92},
    (2026, "F10", 10): {("로밍", 12): 1.10}, (2026, "F37", 10): {("일반광고비", 12): 1.12},
    (2026, "F12", 11): {("제휴상품", 12): 1.07}, (2026, "F13", 11): {("솔루션/수주", 12): 1.20},
}
# 재제출 v.02는 v.01과만 비교되므로 사건이 없는 달에 둔다(사건 달이면 보고서에서 사건 소명이 빠진다).
RESUBMIT = {(2025, "F13", 9): {"솔루션/수주": 1.03}, (2026, "F10", 5): {"로밍": 1.02}, (2026, "F38", 8): {"고객센터 O/S용역비": 0.98}}
CAUSE = {
    "로밍": ("여름 성수기 해외 출국자가 늘어 데이터 로밍 이용이 증가했습니다.", "해외 출국 수요가 예상보다 줄어 로밍 매출이 감소했습니다."),
    "일반광고비": ("신규 단말 출시 캠페인을 앞당겨 집행했습니다. 연간 예산 안에서 다음 분기에 조정합니다.", "캠페인 일부를 다음 분기로 이연했습니다."),
    "판매촉진비": ("연말 매장 프로모션을 확대 집행했습니다.", "프로모션 일정을 다음 달로 미뤘습니다."),
    "솔루션/수주": ("분기 말 공공 SI 수주 검수가 앞당겨져 매출을 먼저 인식했습니다(일회성).", "공공 SI 프로젝트 검수가 다음 달로 밀려 매출 인식이 늦어졌습니다(일회성)."),
    "통신시설수선비": ("집중호우 피해 기지국 복구로 수선비가 늘었습니다(일회성).", "유지보수 계약 재협상으로 단가가 내려갔습니다."),
    "고객센터 O/S용역비": ("신규 요금제 출시로 상담 콜이 늘어 운영 인력을 증원했습니다.", "AI 상담 전환율이 올라 위탁 상담 인력을 줄였습니다."),
    "제휴상품": ("OTT 결합상품 신규 가입이 늘었습니다.", "제휴 OTT 요금 인상 뒤 결합 가입이 줄었습니다."),
    "위탁판매장려금": ("신규 플래그십 단말 출시로 대리점 판매장려금이 늘었습니다.", "단말 판매가 둔화되어 장려금이 줄었습니다."),
    "신사업/기타B2B": ("AI 구독 B2B 계약이 앞당겨졌습니다.", "AI 구독 상품 출시가 한 달 늦어져 매출이 계획보다 적습니다."),
    "기지국임차료": ("5G 기지국 증설 부지 임차가 늘었습니다.", "기지국 통폐합으로 임차 부지가 줄었습니다."),
    "기타외주용역비": ("차세대 시스템 컨설팅 착수로 외주비가 늘었습니다(일회성).", "외주 개발 범위를 줄였습니다."),
    "Data통화료": ("데이터 쿠폰 판매가 늘었습니다.", "무제한 요금제 전환이 늘어 종량 데이터 매출이 줄었습니다."),
    "고객기변지원금": ("신규 단말 출시로 기기변경 지원 대상이 늘었습니다.", "기기변경 수요가 줄었습니다."),
    "Biz Data": ("IoT 회선 대량 개통으로 기업 데이터 매출이 늘었습니다.", "기업 전용 데이터 계약 갱신이 늦어졌습니다."),
    "위탁수납수수료": ("수납 대행 건수가 늘었습니다.", "자동이체 전환이 늘어 수납 대행 수수료가 줄었습니다."),
    "IT O/S용역비": ("클라우드 전환 과도기로 운영 위탁비가 일시적으로 늘었습니다.", "운영 자동화로 위탁 범위를 줄였습니다."),
}

class State:
    """base: 사건 영향을 빼고 매달 다시 보는 추정(계획 ±1.5%). estimate = base + 마감 시점에 알려진 사건 영향."""
    def __init__(self, plan, actual=None, base=None, close=0):
        self.plan, self.close = plan, close
        self.actual = actual or {n: {} for n in M.ITEMS}
        self.base = base or {n: dict(plan[n]) for n in M.ITEMS}
        self.estimate = {n: dict(v) for n, v in self.base.items()}
    def copy(self):
        t = State(self.plan, {n: dict(v) for n, v in self.actual.items()}, {n: dict(v) for n, v in self.base.items()}, self.close)
        t.estimate = {n: dict(v) for n, v in self.estimate.items()}
        return t

def advance(prev, year, code, close):
    s = prev.copy(); s.close = close
    ev = ACTUAL.get((year, code, close), {})
    for n in M.ITEMS:
        e = E.actual_event(year, code, n, close)
        if n in ev:   # 2026년 11월 화면용 차이(계획 대비 배율)
            s.actual[n][close] = round(s.plan[n][close] * ev[n])
        elif e:       # 사건이 있는 달은 계획 + 사건 금액(억원)
            s.actual[n][close] = s.plan[n][close] + e["delta"] * E.EOK
        else:         # 전월에 적어 둔 이번 달 추정에서 조금 벗어난다(사건 영향은 빼고 본다)
            s.actual[n][close] = round(prev.base[n].get(close, s.plan[n][close]) * M.noise(year, code, close, n, spread=0.008))
        s.base[n].pop(close, None); s.estimate[n].pop(close, None)
        if close < 12:  # 다음 달 추정은 매달 다시 본다(계획 대비 ±1.5%)
            s.base[n][close + 1] = round(s.plan[n][close + 1] * M.noise(year, code, close, n, "est", spread=0.015))
        for m in range(close + 1, 13):  # 지금까지 알려진 사건(이연 예정·반복 차이)을 추정에 반영
            s.estimate[n][m] = s.base[n][m] + E.forecast(year, code, n, m, close)[0] * E.EOK
    for (n, m), f in REVISE.get((year, code, close), {}).items():
        s.estimate[n][m] = round(s.plan[n][m] * f)
    return s

def resubmitted(s, year, code, close):
    t = s.copy()
    for n, f in RESUBMIT[(year, code, close)].items():
        t.actual[n][close] = round(t.actual[n][close] * f)
    return t

def workbook(code, year, s=None, plan_only=None):
    if plan_only is not None:
        periods = [(year, "계획", m) for m in range(1, 13)]
        vals = {n: {i: plan_only[n][m] for i, (_, _, m) in enumerate(periods)} for n in M.ITEMS}
    else:
        periods = [(year, "계획", m) for m in range(1, 13)] + [(year, "실적", m) for m in range(1, s.close + 1)] + [(year, "추정", m) for m in range(s.close + 1, 13)]
        src = {"계획": s.plan, "실적": s.actual, "추정": s.estimate}
        vals = {n: {i: src[sc][n][m] for i, (_, sc, m) in enumerate(periods)} for n in M.ITEMS}
    return wb.build(code, periods, vals)

# ---------- API 흐름 ----------
def upload(token, request_id, filename, payload):
    b = "seed-" + uuid.uuid4().hex
    body = (f"--{b}\r\nContent-Disposition: form-data; name=\"file\"; filename=\"{filename}\"\r\nContent-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet\r\n\r\n").encode() + payload + f"\r\n--{b}--\r\n".encode()
    sid = call("POST", f"/submission-requests/{request_id}/submissions", token, raw=body, ctype="multipart/form-data; boundary=" + b)["id"]
    for _ in range(600):
        d = call("GET", f"/submissions/{sid}", token)
        job = d.get("parsingJob") or {}
        if job.get("status") not in ("QUEUED", "RUNNING"): break
        time.sleep(1)
    if job.get("status") != "SUCCEEDED" or job.get("errorCode"):
        diag = call("GET", f"/submissions/{sid}/diagnostics", token)
        raise RuntimeError(f"FAIL parse {filename}: {job} {json.dumps(diag, ensure_ascii=False)[:1200]}")
    return sid

def org_items(data):
    if "items" in data: return data["items"]
    return [{**i, "month": mo["month"], "scenario": mo["scenario"]} for g in data["groups"] for mo in g["months"] for i in mo["items"]]

def pct_of(cur, ref): return (cur - ref) / ref * 100 if ref else 0

def eok_txt(v): return f"{'+' if v > 0 else '-' if v < 0 else ''}{abs(v):,.0f}억원"

PERSON = ("기본급", "상여금", "일반복리비")
FIXED = ("유형자산상각비", "사무실임차료", "수입임대료", "전파사용료")

def routine_actual(info, name, m, pct, vs_est):
    j = E.josa(name, "은는")
    if name in PERSON: pool = [f"{m}월 {name} 실적은 인원 변동 없이 계획 수준으로 집행했습니다(계획 대비 {pct:+.1f}%).",
                               f"{m}월 {j} 인건비 대장과 대조해 확정했습니다. 계획 대비 {pct:+.1f}%로 특이사항 없습니다."]
    elif name in FIXED: pool = [f"{m}월 {j} 계약·상각 일정대로 반영해 계획 대비 {pct:+.1f}%입니다.",
                                f"{m}월 {name} 실적은 고정비 성격이라 계획과 거의 같습니다({pct:+.1f}%)."]
    else: pool = [f"{m}월 {name} 실적 확정. 계획 대비 {pct:+.1f}%로 계획 범위 안입니다.",
                  f"{m}월 {j} 전월 추정과 같은 흐름으로 마감했습니다(추정 대비 {vs_est:+.1f}%, 계획 대비 {pct:+.1f}%).",
                  f"단가·물량을 정산 자료와 대조해 {m}월 {name} 실적을 확정했습니다. 계획 대비 {pct:+.1f}%입니다.",
                  f"{m}월 {j} 계절 요인 말고는 특이사항이 없습니다. 계획 대비 {pct:+.1f}%입니다.",
                  f"{m}월 {name} 실적이 추정보다 {abs(vs_est):.1f}% {'높게' if vs_est > 0 else '낮게'} 마감했지만 계획 범위 안입니다."]
    return E.pick(pool, info["year"], info["code"], name, m)

def routine_estimate(info, name, m, pct, vs_prev):
    j = E.josa(name, "은는")
    pool = [f"{m}월 {name} 추정을 계획 대비 {pct:+.1f}%로 다시 봤습니다.",
            f"최근 실적 흐름을 반영해 {m}월 {name} 추정을 조정했습니다(직전 추정 대비 {vs_prev:+.1f}%).",
            f"변동 요인이 없어 {m}월 {j} 계획 대비 {pct:+.1f}% 수준으로 둡니다.",
            f"{info['close']}월 마감 실적을 보고 {m}월 {name} 추정을 소폭 고쳤습니다(계획 대비 {pct:+.1f}%)."]
    return E.pick(pool, info["year"], info["code"], name, m, info["close"])

def reason(item, info):
    """조직 소명. info: year, code, close, plan(천원), resub(재제출 여부)."""
    year, code, close, plan = info["year"], info["code"], info["close"], info["plan"]
    name, m, sc, cur = item["name"], item["month"], item["scenario"], item.get("current")
    if sc == "ESTIMATE" and cur is None:
        return E.pick([f"{m}월 실적이 확정되어 {m}월 추정치를 실적으로 대체했습니다.", f"{m}월은 마감돼 추정 대신 실적으로 바꿨습니다."], year, code, name, m)
    if cur is None: return f"{m}월 {name} 값을 정리했습니다."
    cur, p = int(cur) / 1000, plan.get(name, {}).get(m, 0)   # 천원
    base = int(item["baseline"]) / 1000 if item.get("baseline") is not None else None
    pct = pct_of(cur, p)
    if sc == "ACTUAL" and (info.get("resub") or m < close):   # 같은 달 다시 제출 또는 지난달 실적 수정
        e = E.actual_event(year, code, name, m)
        return (f"{e['id']}: " if e else "") + f"정산 자료를 반영해 {m}월 {name} 실적을 다시 냈습니다(종전 대비 {eok_txt((cur - (base or cur)) / E.EOK)})."
    if sc == "ACTUAL":
        legacy = ACTUAL.get((year, code, close), {})
        if name in legacy:   # 2026년 11월 화면용(예전 문구 유지)
            cause = CAUSE.get(name, ("", ""))[0 if pct > 0 else 1]
            return f"{m}월 {name} 실적 계획 대비 {pct:+.1f}%. " + (cause or "세부 원인을 확인해 반영했습니다.")
        e = E.actual_event(year, code, name, m)
        if e: return f"{e['id']}: {e['text']}"
        return routine_actual(info, name, m, pct, pct_of(cur, base) if base else 0)
    # 추정
    delta, hits = E.forecast(year, code, name, m, close)
    vs_prev = pct_of(cur, base) if base else 0
    if hits and abs(vs_prev) >= 0.5:
        return " ".join(f"{h['id']}: {h['text']}" for h in hits) + f" {m}월 추정은 계획 대비 {pct:+.1f}%입니다."
    if abs(pct) >= 5:
        cause = CAUSE.get(name, ("", ""))[0 if pct > 0 else 1]
        if cause: return f"{m}월 {name} 추정을 계획 대비 {pct:+.1f}%로 조정했습니다. {cause}"
    return routine_estimate(info, name, m, pct, vs_prev)

def prepare(sid, token, info):
    d = call("GET", f"/submissions/{sid}", token)
    call("POST", f"/submissions/{sid}/validation", token, body={"expectedStateToken": d["stateToken"]})
    n = 0
    for it in org_items(call("GET", f"/review-items?view=ORG&submissionId={sid}", token)):
        if it.get("answerState") != "EMPTY": continue
        cur = call("GET", f"/review-items/{it['reviewItemId']}", token)
        call("PUT", f"/review-items/{it['reviewItemId']}/answer", token, body={"expectedStateToken": cur["stateToken"], "answer": reason(it, info)})
        n += 1
    return n

def submit(sid, token, msg="제출합니다."):
    d = call("GET", f"/submissions/{sid}", token)
    ready = d.get("validation", d.get("readiness", {}))
    if not ready.get("canSubmit"): raise RuntimeError(f"FAIL not ready {sid}: {json.dumps(ready, ensure_ascii=False)[:600]}")
    call("POST", f"/submissions/{sid}/submit", token, body={"expectedStateToken": d["stateToken"], "replyMessage": msg})

def note(a, e, info):
    """경영기획 검토 메모. 사건 유형·항목 성격·실적/추정에 따라 고르고 항목명·달·금액을 넣는다."""
    name, m, sc = a.get("item") or "", a.get("month"), a.get("scenario")
    i_ = E.josa(name, "이가")
    amt = f"{abs(e['delta'])}억원" if e else ""
    if e: pool = {
        "deferral": [f"이연 일정 확인했습니다. 반영 예정 월 실적이 들어오면 {name} 누적 차이를 다시 보겠습니다.",
                     f"{amt} 이연으로 이해했습니다. 예정액은 {m}월 실적에 더하지 않고, 반영 월에 같은 건으로 확인하겠습니다.",
                     f"{name} 정산 일정표를 다음 달 회신에 함께 붙여 주세요. 이연분 {amt}이 언제 들어오는지 보겠습니다.",
                     f"{m}월 {name} 차이는 시점 차이로 보고 수락합니다. 연간 합계에는 영향이 없는 것으로 정리합니다.",
                     f"이연 확인했습니다. 다만 두 달 넘게 넘어가면 원인을 따로 받겠습니다."],
        "temporary": [f"{m}월 {name} {amt}은 일회성으로 분류합니다. 다음 달 실적에서 정상화를 확인하겠습니다.",
                      f"일회성 비용과 정상화 이후 월 비용을 구분해 보겠습니다.",
                      f"정상화 시점 확인했습니다. {m + 1 if m and m < 12 else 1}월 실적으로 다시 확인하겠습니다.",
                      f"{name} 증가분 {amt} 집행 근거 확인했습니다. 같은 사유가 다음 달에도 나오면 지속 요인으로 다시 보겠습니다.",
                      f"일시적 효과로 수락합니다. 전사 보고서에는 일시적 효과로 분류합니다."],
        "recurring": [f"반복 요인의 연간 영향을 검토하겠습니다. 추정에 이미 넣은 금액은 추가 효과로 중복 계산하지 않습니다.",
                      f"{name} 지속 차이로 보고 연간 전망에 반영하겠습니다.",
                      f"월 {amt} 수준이 이어지는 것으로 확인했습니다. 남은 달 추정에도 같은 금액이 들어갔는지 봐 주세요.",
                      f"{m}월 {name} 차이 확인했습니다. 요금·단가 변경 효과라 월정액 추정 Gap으로 분류합니다.",
                      f"지난달과 같은 사유로 확인했습니다. 다음 계획 수립 때 {name} 기준 금액을 고치는 것을 검토하겠습니다.",
                      f"반복 차이 수락합니다. 분기 말에 {name} 누적 영향을 한 번 정리해 주세요."],
        "other": [f"근거 자료 확인했습니다.", f"단가·수량과 제출본을 대조해 확인했습니다.",
                  f"{m}월 {name} {amt} 차이 원인 확인했습니다. 일회성으로 보고 수락합니다.",
                  f"{name} 관련 계약서 사본 확인했습니다. 다음 달 재발 여부만 봐 주세요.",
                  f"설명 충분합니다. 기타 요인으로 분류합니다."],
    }[e["kind"]]
    elif sc == "ESTIMATE": pool = [
        "추정 조정 근거 확인했습니다.", f"{m}월 {name} 추정 수정 폭이 작아 그대로 수락합니다.",
        f"{m}월 {name} 추정 확인했습니다. 실적이 들어오면 추정 정확도를 같이 보겠습니다.",
        f"직전 추정과 비교해 방향이 같아 수락합니다.", f"{name} 추정 근거 확인했습니다. 다음 달 실적과 비교하겠습니다.",
        "확인했습니다. 다음 달 실적으로 다시 보겠습니다.", f"{m}월 {name} 추정은 계획 범위 안으로 확인했습니다."]
    elif name in PERSON: pool = [
        "확인했습니다.", f"{m}월 {name} 인건비 대장 금액과 맞습니다.", f"인원 변동 없음 확인했습니다.",
        f"{m}월 {name} 확인했습니다. 다음 달 인사 발령 반영 여부만 봐 주세요.", f"{name} 지급 기준대로 집행된 것 확인했습니다.",
        f"{m}월 {name} 계획 범위 안으로 확인했습니다."]
    elif name in FIXED: pool = [
        "확인했습니다.", f"{name} 계약·상각 일정과 맞습니다.", f"{m}월 {name} 고정비 반영 확인했습니다.",
        f"{name} 계약 변경이 없는 것 확인했습니다."]
    else: pool = [
        "확인했습니다.", "계획 범위 안으로 확인했습니다.", f"{m}월 {name} 실적 확인했습니다.",
        f"{m}월 {name} 정산 자료와 제출값이 맞습니다.", f"{name} 차이 작아 수락합니다. 추세만 계속 봐 주세요.",
        f"{m}월 {name} 실적 확인했습니다. 계절 요인 말고 특이사항 없는 것으로 정리합니다.",
        f"전월 추정과 실적 차이가 작아 수락합니다.", f"{i_} 계획 범위 안이라 별도 의견 없습니다."]
    return E.pick(pool, info["year"], info["code"], name, m, sc)

def accept_and_approve(sid, planner, info):
    d = call("GET", f"/submissions/{sid}", planner)
    for a in d.get("explanations", []):
        rid = a.get("reviewItemId")
        if rid is None: continue
        it = call("GET", f"/review-items/{rid}", planner)
        cur = it.get("explanations", [])[-1:]
        if cur and cur[0].get("verdict") == "PENDING":
            e = E.actual_event(info["year"], info["code"], a.get("item"), a.get("month")) if a.get("scenario") == "ACTUAL" else None
            n = note(a, e, info)
            call("POST", f"/review-items/{rid}/decisions", planner, body={"expectedStateToken": it["stateToken"], "verdict": "ACCEPT", "note": n})
    d = call("GET", f"/submissions/{sid}", planner)
    call("POST", f"/submissions/{sid}/decisions", planner, body={"expectedStateToken": d["stateToken"], "decision": "APPROVE", "comment": "승인합니다."})

def subs(planner, rid, oid):
    return sorted(call("GET", "/submissions?" + urlencode({"requestId": rid, "organizationId": oid, "limit": 100}), planner)["items"], key=lambda s: int(s["id"]))

MESSAGES = {"F10": "11월 마감 실적과 12월 추정입니다. Data통화료 감소는 무제한 요금제 전환 영향입니다.", "F36": "집중 유지보수 반영했습니다.",
            "F12": "제휴상품 가입 증가분 반영했습니다. 확인 부탁드립니다.", "F13": "솔루션 수주 일정 변경 반영했습니다."}

def ensure(ctx, req, code, filename, payload, version, info, mode="approve"):
    """mode: approve | pending | draft. info: reason()에 넘길 연·조직·마감월·계획"""
    planner, tokens, orgs = ctx
    found = subs(planner, req["id"], orgs[code])
    done = [s for s in found if s["status"] in ("PENDING", "APPROVED")]
    if len(done) >= version: return f"{code} {filename} v{version} 이미 {done[version-1]['status']}"
    drafts = [s for s in found if s["status"] == "DRAFT"]
    sid = drafts[-1]["id"] if drafts else upload(tokens[code], req["id"], filename, payload)
    if mode == "draft": return f"{code} {filename} 업로드만(작성 중)"
    n = prepare(sid, tokens[code], info)
    submit(sid, tokens[code], MESSAGES.get(code, "제출합니다.") if req.get("month") == 11 else "제출합니다.")
    if mode == "approve": accept_and_approve(sid, planner, info)
    st = call("GET", f"/submissions/{sid}", planner)
    return f"{code} {filename} v{version}: 소명 {n}건 → {st['status']} {st.get('label', '')}"

def request_for(planner, orgs, kind, year, month=None, due=None, message=None):
    reqs = call("GET", "/submission-requests?limit=100", planner)["items"]
    r = next((r for r in reqs if r["type"] == kind and r["year"] == year and r.get("month") == month), None)
    if r: return r
    due = due or (datetime.now(timezone.utc) + timedelta(days=7)).isoformat()
    msg = message or ((f"{year}년 연간 계획을 작성해 제출해 주세요." if kind == "ANNUAL_PLAN" else f"{year}년 {month}월 실적과 추정을 월간 시트 양식에 작성해 회신해 주세요.") + f" ({MARK})")
    r = call("POST", "/submission-requests", planner, body={"type": kind, "year": year, "month": month, "dueAt": due, "message": msg, "organizationIds": list(orgs.values())})
    return r.get("request", r)

def per_org(fn):
    with ThreadPoolExecutor(max_workers=len(M.CODES)) as ex:
        list(ex.map(fn, M.CODES))

NOV_MODE = {"F10": "approve", "F36": "approve", "F38": "approve", "F39": "approve", "F12": "pending", "F13": "pending",
            "F37": "pending", "F16": "pending", "F20": "draft", "F25": None}

def main(phases):
    planner = login("kim.plan@sk.com")
    tokens = {c: login(e) for c, _, e, _ in M.ORGS}
    orgs = {o["code"]: o["id"] for o in call("GET", "/organizations?active=true&limit=100", planner)["items"]}
    ctx = (planner, tokens, orgs)
    if "setup" in phases:
        cur = call("GET", "/gap-thresholds/current", planner)
        for comp in ("ACTUAL_VS_PLAN", "ESTIMATE_VS_PREVIOUS", "ESTIMATE_VS_PLAN"):
            item = next(i for i in cur["items"] if i["comparison"] == comp)
            if item["percentEnabled"]: continue
            call("POST", "/gap-thresholds", planner, body={"comparison": comp, "percentEnabled": True, "percent": "5", "amountEnabled": True, "amount": "100000000", "expectedStateToken": cur["stateToken"]})
            cur = call("GET", "/gap-thresholds/current", planner)
        log("Gap 기준: 5% 그리고 1억원 이상")
    states = {}
    for year in (2024, 2025, 2026):
        if f"y{year}" not in phases and not (year == 2026 and "nov" in phases): continue
        req = request_for(planner, orgs, "ANNUAL_PLAN", year)
        per_org(lambda c: log("  " + ensure(ctx, req, c, f"{c}_{year}-PLAN.xlsx", workbook(c, year, plan_only=M.plan(c, year)), 1, dict(year=year, code=c, close=0, plan=M.plan(c, year)))))
        log(f"== {year} 연간 계획 확정")
        last = 12 if year < 2026 else 10
        reqs = {m: request_for(planner, orgs, "MONTHLY_ACTUAL", year, m) for m in range(1, last + 1)}
        def run_org(c, year=year, last=last, reqs=reqs):
            s = State(M.plan(c, year))
            for m in range(1, last + 1):
                s = advance(s, year, c, m)
                log("  " + ensure(ctx, reqs[m], c, f"{c}_{year}-{m:02d}.xlsx", workbook(c, year, s), 1, dict(year=year, code=c, close=m, plan=s.plan)))
                if (year, c, m) in RESUBMIT:
                    s = resubmitted(s, year, c, m)
                    log("  " + ensure(ctx, reqs[m], c, f"{c}_{year}-{m:02d}.xlsx", workbook(c, year, s), 2, dict(year=year, code=c, close=m, plan=s.plan, resub=True)))
            states[c] = s
        if f"y{year}" in phases or year == 2026:
            per_org(run_org)
        log(f"== {year} 1~{last}월 완료")
    if "nov" in phases:
        req = request_for(planner, orgs, "MONTHLY_ACTUAL", 2026, 11, due=(datetime.now(timezone.utc) + timedelta(days=5)).isoformat(),
                          message="11월 실적과 12월 추정을 월간 시트 양식에 작성해 12월 3일까지 회신해 주세요. 계획 대비 5%·1억원 이상 차이는 소명을 함께 적어 주세요.")
        def nov(c):
            mode = NOV_MODE[c]
            if mode is None: return log(f"  {c} 11월 미제출(회신 대기)")
            s = advance(states[c], 2026, c, 11)
            log("  " + ensure(ctx, req, c, f"{c}_2026-11.xlsx", workbook(c, 2026, s), 1, dict(year=2026, code=c, close=11, plan=s.plan), mode))
        per_org(nov)
        log("== 2026 11월 상태 반영")
    if "y2027" in phases:
        req = request_for(planner, orgs, "ANNUAL_PLAN", 2027, due=(datetime.now(timezone.utc) + timedelta(minutes=4)).isoformat(),
                          message="2027년 연간 계획을 작성해 제출해 주세요. 사업부별 매출·OpEx 계획과 산출 근거를 함께 적어 주세요.")
        mode27 = {"F10": "approve", "F36": "approve", "F12": "pending", "F13": "pending", "F38": "pending"}
        def y27(c):
            if c not in mode27: return log(f"  {c} 2027 연간 미제출")
            p = M.plan(c, 2027)
            log("  " + ensure(ctx, req, c, f"{c}_2027-PLAN.xlsx", workbook(c, 2027, plan_only=p), 1, dict(year=2027, code=c, close=0, plan=p), mode27[c]))
        per_org(y27)
        log("== 2027 연간 계획 요청 반영 (기한 4분 뒤)")
    for t in [planner, *tokens.values()]:
        try: call("DELETE", "/auth/session", t)
        except Exception: pass

if __name__ == "__main__":
    main(sys.argv[1:] or ["setup", "y2024", "y2025", "y2026", "nov", "y2027"])
