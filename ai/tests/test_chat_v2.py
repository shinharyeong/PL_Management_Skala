"""챗봇 개선 테스트(OpenAI 모의): 전사 기준, 되묻기 선택지(DB 이름만), 이어 묻기·기억 끄기·새 대화, 버전 없이 '10월 마감 기준', 적재 안 된 연도 안내, 차단, 테스트 로그."""
import json
from types import SimpleNamespace

import pytest
from fastapi.testclient import TestClient

from tests import db_support as db
from app.chat import memory
from app.main import app
from app.services import openai_client
from tests.conftest import FAKE_KEY

client = TestClient(app)


class Seq:
    def __init__(self, contents):
        self.calls, self.users = 0, []
        self._c = list(contents)
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self._create))

    def _create(self, **kw):
        self.calls += 1
        self.users.append(kw["messages"][1]["content"])
        c = self._c.pop(0) if self._c else {}
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(c, ensure_ascii=False)))], usage=SimpleNamespace(prompt_tokens=100, completion_tokens=40))


@pytest.fixture
def ai(monkeypatch):
    def install(*c):
        s = Seq(c)
        monkeypatch.setattr(openai_client, "make_client", lambda _s: s)
        return s
    return install


@pytest.fixture(autouse=True)
def clean_memory():
    memory.forget_all()
    yield
    memory.forget_all()


def seed(orgs=(("F10", "사업부1"), ("F12", "사업부2"), ("F20", "사업부3")), dup=False, dup_data=False):
    """확정 master(11월 실적 + 12월 추정, 2026) 와 10월 마감 버전.

    Args:
        orgs, dup: 테스트 fixture 또는 합성 입력.
    Returns:
        없음. 실패는 assert 또는 예외로 보고한다.
    Raises:
        AssertionError: 계약과 다른 결과. DB fixture 오류는 그대로 전파한다.
    Side Effects:
        모의 호출과 테스트 자료를 사용한다. PostgreSQL fixture는 승인된 환경에서만 실행한다.
    """
    con = db.open_writer()
    with con:
        con.executemany("INSERT INTO dim_org VALUES(?,?)", list(orgs) + ([("F99", "사업부1")] if dup else []))
        con.executemany("INSERT INTO dim_version(version, kind, label, year, month, loaded_at, source, row_count, is_latest) VALUES(?,?,?,?,?,?,?,?,0)",
                        [("close-2026-10", "close", "10월 마감", 2026, 10, "2026-11-01T00:00:00", "t", 0), ("master-2026-11-01", "master", "확정", 2026, 11, "2026-11-16T00:00:00", "t", 0)])
        rows = []
        for i, (code, name) in enumerate(list(orgs) + ([("F99", "사업부1")] if dup and dup_data else []), start=1):      # dup_data: 같은 이름의 두 코드에 모두 값이 있을 때만 '둘 이상' 되묻기
            rows += [("master-2026-11-01", code, name, "매출", "기본료", None, "항목", None, None, None, "s", 2026, 11, "ACTUAL", i * 1_000_000_000),
                     ("master-2026-11-01", code, name, "영업비용", "마케팅", None, "광고", None, None, None, "s", 2026, 11, "ACTUAL", i * 400_000_000),
                     ("master-2026-11-01", code, name, "매출", "기본료", None, "항목", None, None, None, "s", 2026, 12, "ESTIMATE", i * 1_100_000_000),
                     ("master-2026-11-01", code, name, "영업비용", "마케팅", None, "광고", None, None, None, "s", 2026, 12, "ESTIMATE", i * 450_000_000),
                     ("close-2026-10", code, name, "매출", "기본료", None, "항목", None, None, None, "s", 2026, 10, "ACTUAL", i * 900_000_000),
                     ("close-2026-10", code, name, "영업비용", "마케팅", None, "광고", None, None, None, "s", 2026, 10, "ACTUAL", i * 380_000_000)]
        con.executemany("INSERT INTO fact VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", rows)
        db.mark_latest(con)
        con.executescript(db.INDEXES)
    con.close()


def ask(q, cid=None, **kw):
    return client.post("/v1/chat", json={"question": q, "conversation_id": cid, **kw}).json()


OP_SQL = ("SELECT month, scenario, op_won FROM v_op WHERE version = :version AND org_code = 'F10' AND year = :base_year AND month = :base_month "
          "AND scenario IN ('ACTUAL', 'ESTIMATE')")
TEXT = {"text": "조회했습니다."}


# ------------------------------------------------------------------ 1. 전사 기준 / 되묻기 최소화
def test_no_org_means_company_wide_and_is_labelled_without_clarify(ai):
    seed()
    c = ai({"sql": "SELECT cat1, SUM(amount_won) AS amount_won FROM fact WHERE version = :version AND kind = '영업비용' AND year = :base_year AND month = :base_month AND scenario = :scn "
                   "GROUP BY cat1 ORDER BY amount_won DESC LIMIT 10"}, TEXT)
    r = ask("11월 영업비용이 가장 큰 항목 10개는?")
    assert r["status"] == "ok" and r["scope"] == "전사 기준" and r["clarify"] is None
    assert "전사 합산" in c.users[0] and "조직 필터 없음" in c.users[0]                  # AI 에는 조직이 없으니 되묻지 말고 전사로 합산하라고 알린다
    assert r["rows_preview"][0] == ["마케팅", (1 + 2 + 3) * 400_000_000]


def test_clarify_only_for_unknown_reference_missing_comparison_target_and_duplicate_names(ai):
    seed()
    r = ask("우리 사업부 영업이익 알려줘")                                                 # (a) 누구인지 알 수 없는 지칭
    assert r["status"] == "clarify" and r["clarify"]["options"] == ["사업부1", "사업부2", "사업부3"] and "코드" not in r["clarify"]["question"]
    r = ask("내 팀 매출은?")
    assert r["status"] == "clarify" and r["clarify"]["slot"] == "org"
    r = ask("지난달이랑 비교해줘")                                                         # (b) 비교 대상이 빠짐
    assert r["status"] == "clarify" and r["clarify"]["slot"] == "compare" and "영업이익" in r["clarify"]["options"]
    assert ask("11월 영업이익은?", None, quick_id="org_op")["status"] == "ok"             # 조직이 없어도 되묻지 않는다
    memory.forget_all()
    db.drop_schema()                                                                       # 조회 DB 를 통째로 지우고 다시 적재
    seed(dup=True)                                                                         # 같은 이름의 코드가 둘이어도 한쪽에 값이 없으면(상위·보조 코드) 되묻지 않고 값이 있는 쪽으로 답한다
    assert ask("사업부1 영업이익")["status"] != "clarify"
    memory.forget_all()
    db.drop_schema()
    seed(dup=True, dup_data=True)                                                          # (c) 같은 이름이 둘 이상이고 둘 다 값이 있다
    d = ask("사업부1 영업이익")
    assert d["status"] == "clarify" and d["clarify"]["slot"] == "dup" and len(d["clarify"]["options"]) == 2 and all("(" in o for o in d["clarify"]["options"])


def test_ai_clarify_options_are_replaced_by_db_org_names_and_code_wording_removed(ai):
    seed()
    ai({"sql": None, "clarify": {"question": "어느 조직 코드를 말씀하시나요?", "options": ["조직 A", "조직 B", "조직 C"]}, "unknown": None})
    r = ask("영업이익 알려줘")
    assert r["status"] == "clarify" and r["clarify"]["options"] == ["사업부1", "사업부2", "사업부3"]       # DB 에 없는 선택지는 버리고 실제 이름만
    assert "코드" not in r["clarify"]["question"] and r["clarify"]["slot"] == "ai_org"
    ai({"sql": None, "clarify": {"question": "어느 조직인가요?", "options": ["사업부2", "조직 Z"]}, "unknown": None})
    r = ask("영업이익 알려줘 2")
    assert r["clarify"]["options"] == ["사업부2"]                                                        # DB 에 있는 것만 남김


BY_ORG_SQL = ("SELECT org_name, SUM(revenue_won) AS total_revenue_won FROM v_op WHERE version = :version AND year = :base_year AND month = :base_month "
              "AND scenario = :scn GROUP BY org_name ORDER BY total_revenue_won DESC")


def test_by_org_question_is_not_asked_back_for_one_org_and_keeps_actual(ai):
    """BUG-23: '사업부별 계획 차이'는 모든 조직을 나눠 보는 질문이라 조직 하나를 되묻지 않고, 계획만 조회하지도 않는다.

    Args: ai: 모의 OpenAI fixture. Returns: 없음. Raises: AssertionError: 조직을 되묻거나 PLAN 으로 바뀜.
    Side Effects: 모의 호출과 테스트 스키마만 사용한다.
    """
    seed()
    c = ai({"sql": None, "clarify": {"question": "어느 사업부의 계획 차이를 볼까요?", "options": ["사업부1", "사업부2"]}, "unknown": None},
           {"sql": BY_ORG_SQL}, TEXT)
    r = ask("11월 사업부별 계획 차이")
    assert r["status"] == "ok" and r["clarify"] is None and r["scope"] == "조직별 전체" and r["row_count"] == 3
    assert "조직별 전체" in c.users[0] and "조직을 되묻지 않음" in c.users[0]                  # AI 에 조직별 전체라고 먼저 알린다
    assert "조직 하나를 되묻지 말고" in c.users[1] and "ACTUAL 과 PLAN" in c.users[1]           # 그래도 되물으면 한 번 다시 만들게 한다
    assert "같은 월의 실적(ACTUAL)과 계획(PLAN)" in c.users[0]                                   # 계획 대비 비교라는 해석을 처음부터 알린다
    c = ai({"sql": None, "clarify": {"question": "비교할 계획을 선택하세요.", "options": ["PLAN"]}, "unknown": None}, {"sql": BY_ORG_SQL}, TEXT)
    assert ask("11월 사업부별 계획 대비 차이")["status"] == "ok" and c.calls == 3            # 조직이 아닌 이유로 되물어도 다시 만든다
    assert r["params"]["scn"] == "ACTUAL"                                                      # '계획 차이'는 실적과 계획 비교: 계획만 조회하지 않는다
    assert ask("우리 사업부 영업이익 알려줘")["clarify"]["slot"] == "org"                         # '~별'이 없는 지칭은 여전히 되묻는다


def test_review_followups_for_nl_query(ai):
    """#219 리뷰: Gap 목록은 월 조건 검사에서 빼고, 조인의 month 비교는 월 조건이 아니며, '우리 사업부 팀별'은 범위를 되묻는다.

    Args: ai: 모의 OpenAI fixture. Returns: 없음. Raises: AssertionError: 리뷰에서 지적한 동작이 되살아남.
    Side Effects: 모의 호출과 테스트 스키마만 사용한다.
    """
    from app.chat.graph import month_filter_issue
    from app.chat.service import _repeats
    gap_sql = "SELECT gap_id, org_name, item, month, diff_won FROM gap WHERE version = :version ORDER BY ABS(diff_won) DESC LIMIT 200"
    assert month_filter_issue("Gap 목록", gap_sql) is None                                       # 예시대로 만든 Gap 목록은 거절하지 않는다
    join_sql = ("SELECT a.org_name, a.op_won - b.op_won AS diff_won FROM v_op a JOIN v_op b ON a.org_code = b.org_code AND a.month = b.month "
                "WHERE a.version = :version AND b.version = :version_prev")
    assert month_filter_issue("조직별 영업이익 변화", join_sql)                                   # 조인 조건은 기간을 정하지 않는다
    assert month_filter_issue("조직별 영업이익", join_sql + " AND a.month IN (10, 11)") is None
    assert not _repeats("어느 달 매출을 볼까요?", "매출") and _repeats("매출 알려줘?", "매출 알려줘")
    seed()
    c = ai(TEXT)
    r = ask("우리 사업부 팀별 매출")
    assert r["clarify"]["slot"] == "org" and c.calls == 0                                      # 전 조직 결과로 넘어가지 않는다


def test_regenerate_after_clarify_keeps_previous_error_and_blocks_writes(ai):
    """#219 리뷰: 되물음 뒤 다시 만들 때 직전 SQL·오류를 함께 보내고, '조회만 가능' 판단은 차단으로 끝낸다.

    Args: ai: 모의 OpenAI fixture. Returns: 없음. Raises: AssertionError: 직전 오류가 빠지거나 쓰기 요청이 '알 수 없음'으로 끝남.
    Side Effects: 모의 호출과 테스트 스키마만 사용한다.
    """
    seed()
    no_month = "SELECT org_name, SUM(op_won) AS op_won FROM v_op WHERE version = :version AND scenario = :scn GROUP BY org_name"
    ask_back = {"sql": None, "clarify": {"question": "어느 사업부를 볼까요?", "options": ["사업부1"]}, "unknown": None}
    c = ai({"sql": no_month}, ask_back, {"sql": BY_ORG_SQL}, TEXT)
    r = ask("11월 사업부별 계획 차이")
    assert r["status"] == "ok" and r["sql"] == BY_ORG_SQL
    assert no_month in c.users[2] and "한 달만 본다" in c.users[2] and "조직 하나를 되묻지 말고" in c.users[2]
    c = ai(ask_back, {"sql": None, "clarify": None, "unknown": "조회만 가능합니다."})
    r = ask("11월 각 사업부 계획 차이")                                                         # 캐시를 피하려고 다른 문장
    assert r["status"] == "blocked" and "조회만 가능" in r["answer_text"]


def test_single_month_question_without_month_filter_is_sent_back_to_fix(ai):
    """TC-10 재시험: 기간 말이 없는 질문을 월 조건 없이 여러 달 합산하면 검사에서 막고 기준 월로 고치게 한다.

    Args: ai: 모의 OpenAI fixture. Returns: 없음. Raises: AssertionError: 여러 달 합산 결과가 그대로 나감.
    Side Effects: 모의 호출과 테스트 스키마만 사용한다.
    """
    from app.chat.graph import month_filter_issue
    seed()
    no_month = "SELECT org_name, SUM(op_won) AS op_won FROM v_op WHERE version = :version AND scenario = :scn GROUP BY org_name ORDER BY op_won DESC"
    c = ai({"sql": no_month}, {"sql": BY_ORG_SQL}, TEXT)
    r = ask("조직별 영업이익 높은 순")
    assert r["status"] == "ok" and r["sql"] == BY_ORG_SQL and "month = :base_month" in c.users[1]
    assert any(x["status"] == "fail" and "NO_MONTH_FILTER" in x["detail"] for x in r["steps"])
    assert month_filter_issue("사업부1 월별 영업이익 추이", no_month) is None                   # 여러 달을 묻는 질문은 막지 않는다
    assert month_filter_issue("조직별 영업이익", "SELECT * FROM explanation WHERE version = :version") is None
    assert month_filter_issue("조직별 영업이익", no_month.replace("scenario = :scn", "month = 10 AND scenario = :scn")) is None


def test_ai_clarify_that_repeats_the_question_gets_a_real_question(ai):
    """BUG-23: 되묻는 문장이 질문을 그대로 되풀이하면 무엇을 고를지 알려 주는 기본 문구로 바꾼다.

    Args: ai: 모의 OpenAI fixture. Returns: 없음. Raises: AssertionError: 질문 되풀이가 그대로 노출.
    Side Effects: 모의 호출과 테스트 스키마만 사용한다.
    """
    seed()
    ai({"sql": None, "clarify": {"question": "영업이익 흐름 알려줘?", "options": ["사업부1", "사업부3"]}, "unknown": None})
    r = ask("영업이익 흐름 알려줘")
    assert r["status"] == "clarify" and r["clarify"]["question"] == "어느 조직을 말씀하시나요? 이름으로 고르거나 직접 입력하세요."
    assert r["clarify"]["options"] == ["사업부1", "사업부3"]
    ai({"sql": None, "clarify": {"question": "영업이익 흐름 알려줘", "options": ["월별", "분기별"]}, "unknown": None})
    r = ask("영업이익 흐름 알려줘 2")
    assert r["clarify"]["slot"] == "ai" and r["clarify"]["question"].startswith("질문을 조금 더 구체적으로")


def test_explanation_uses_korean_labels_and_display_rule_amounts():
    """BUG-23·NFR-DISP-001: 설명에 내부 열 이름을 쓰지 않고, 억원은 둘째 자리까지 버림·천 단위 쉼표로 쓴다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 열 이름 노출·표기 규칙 위반. Side Effects: 없음.
    """
    from decimal import Decimal
    from app.chat import nl2sql
    text = nl2sql.template_text(["org_name", "total_revenue_won"], [("사업부1", Decimal("1048229075000")), ("사업부2", Decimal("-256983499"))], 2, False)
    assert "total_revenue_won" not in text and "매출 합계는 10,479.72억원" in text and "첫 행은 사업부1 매출 10,482.29억원" in text
    assert [nl2sql.label(c) for c in ("plan_op_won", "actual_op_won", "plan_diff_won", "diff_revenue_won", "xyz_won", "org_count")] == ["계획 영업이익", "실적 영업이익", "계획 차이", "매출 차이", "금액", "값"]
    assert [nl2sql.column_label(c) for c in ("org_name", "total_revenue_won", "month", "custom_text")] == ["조직", "매출", "월", "custom_text"]
    allowed = nl2sql.allowed_numbers(["org_name", "op_won"], [("사업부1", Decimal("1048229075000"))], "10월 매출", {}, 1)
    assert nl2sql.validate_text("사업부1 영업이익은 10,482.29억원입니다.", allowed) == []
    assert nl2sql.validate_text("사업부1의 total_revenue_won은 10,482.29억원입니다.", allowed)[0].startswith("COLUMN_NAME:total_revenue_won")


@pytest.mark.parametrize("question", ["2025년 매출 합계", "연도별 매출", "년도별 영업이익", "최근 3개월 매출", "3월과 4월 매출 비교",
                                      "YTD 영업이익", "ytd 매출", "1분기 매출", "올해 매출", "최근 두 달 매출",
                                      "12월까지 매출", "10월 까지 영업이익", "반기 매출", "1년 매출", "2년간 영업이익"])
def test_period_questions_are_not_forced_to_one_month(question):
    """PR #215 리뷰: 연간·여러 달을 묻는 표현이면 월 조건 없는 SQL 을 막지 않는다(막으면 기준 월 한 달치로 바뀌어 답이 나간다).

    Args: question 여러 달을 묻는 질문. Returns: 없음. Raises: AssertionError: 한 달 질문으로 잘못 봄. Side Effects: 없음.
    """
    from app.chat.graph import month_filter_issue
    year_sql = "SELECT SUM(revenue_won) AS revenue_won FROM v_op WHERE version = :version AND year = :base_year AND scenario = :scn"
    assert month_filter_issue(question, year_sql) is None


@pytest.mark.parametrize("question", ["2026년 10월 매출", "26년 10월 매출", "조직별 영업이익 높은 순", "10월 매출", "최근 매출"])
def test_one_month_questions_still_need_a_month_filter(question):
    """연도 뒤에 월이 붙은 질문('2026년 10월')이나 기간 말이 없는 질문은 계속 한 달로 본다.

    Args: question 한 달을 묻는 질문. Returns: 없음. Raises: AssertionError: 월 조건 없는 SQL 을 통과시킴. Side Effects: 없음.
    """
    from app.chat.graph import month_filter_issue
    year_sql = "SELECT SUM(revenue_won) AS revenue_won FROM v_op WHERE version = :version AND year = :base_year AND scenario = :scn"
    assert month_filter_issue(question, year_sql) is not None


def test_tiny_amounts_are_written_in_won_not_zero_eok():
    """PR #215 리뷰: 0.01억원 미만 금액은 '-0억원'이 아니라 원 단위로 쓴다(P&L Agent 와 같은 규칙).

    Args: 없음. Returns: 없음. Raises: AssertionError: 0억원 표기 또는 검증 거부. Side Effects: 없음.
    """
    from decimal import Decimal
    from app.chat import nl2sql
    assert nl2sql.money_text(Decimal("-400000.000000")) == "-400,000원"
    assert nl2sql.money_text(Decimal("1048229075000")) == "10,482.29억원"
    assert nl2sql.money_text(Decimal("1000000")) == "0.01억원"                       # 0.01억원부터는 억원
    text = nl2sql.template_text(["org_name", "diff_won"], [("사업부1", Decimal("-400000"))], 1, False)
    assert "-400,000원" in text and "억원" not in text
    allowed = nl2sql.allowed_numbers(["org_name", "diff_won"], [("사업부1", Decimal("-400000"))], "10월 차이", {}, 1)
    assert nl2sql.validate_text("사업부1 차이는 -400,000원입니다.", allowed) == []


def test_whole_division_total_and_plan_to_plan_comparison_keep_their_meaning():
    """PR #215 리뷰: '전체 사업부'는 전사 합계로, '지난달 대비 계획 변화'는 계획끼리 비교로 읽는다.

    Args: 없음. Returns: 없음. Raises: AssertionError: 조직별로 나누거나 실적 대비 계획으로 바꿈.
    Side Effects: 테스트 스키마만 읽는다.
    """
    from app.chat.interpret import interpret
    seed()
    con = db.open_writer()
    try:
        whole = interpret(con, "11월 전체 사업부 매출")
        assert not whole.by_org and whole.scope_all
        assert interpret(con, "11월 사업부별 매출").by_org and interpret(con, "11월 각 사업부 매출").by_org
        plan = interpret(con, "11월 매출 지난달 대비 계획 변화")
        assert plan.scenario == "PLAN" and not plan.vs_plan
        gap = interpret(con, "11월 매출 계획 대비 차이")
        assert gap.scenario == "ACTUAL" and gap.vs_plan
    finally:
        con.close()


# ------------------------------------------------------------------ 2. 대화 기억
def first_turn(ai, cid="c1"):
    c = ai({"sql": OP_SQL}, TEXT)
    r = ask("사업부1 11월 영업이익", cid)
    assert r["status"] == "ok" and r["row_count"] == 1 and r["handled_by"] == "ai" and r["rows_preview"][0] == ["11", "ACTUAL", 1_000_000_000 - 400_000_000] or r["rows_preview"][0][0] == 11
    return c


def test_followups_are_handled_by_rules_without_ai_and_chips_show_conditions(ai):
    """변경된 조회·저장 경계의 회귀 동작을 검증한다.

    Args:
        ai: 테스트 fixture 또는 합성 입력.
    Returns:
        없음. 실패는 assert 또는 예외로 보고한다.
    Raises:
        AssertionError: 계약과 다른 결과. DB fixture 오류는 그대로 전파한다.
    Side Effects:
        모의 호출과 테스트 자료를 사용한다. PostgreSQL fixture는 승인된 환경에서만 실행한다.
    """
    seed()
    c = first_turn(ai)
    n0 = c.calls
    r2 = ask("12월은?", "c1")
    assert r2["status"] == "ok" and r2["handled_by"] == "rule" and r2["followup"] is True and c.calls == n0       # AI 호출 없음
    assert r2["params"]["base_month"] == 12 and r2["rows_preview"][0] == [12, "ESTIMATE", 1_100_000_000 - 450_000_000]
    assert [x["label"] for x in r2["memory"]["chips"]] == ["사업부1", "12월", "영업이익"]
    r3 = ask("사업부3은?", "c1")
    assert r3["handled_by"] == "rule" and c.calls == n0 and "'F20'" in r3["sql"] and r3["rows_preview"][0] == [12, "ESTIMATE", 3 * 1_100_000_000 - 3 * 450_000_000]
    assert [x["label"] for x in r3["memory"]["chips"]] == ["사업부3", "12월", "영업이익"]
    r4 = ask("엑셀로 줘", "c1")
    assert r4["handled_by"] == "rule" and r4["file"] is None and c.calls == n0 and r4["row_count"] == 1
    assert "내보내기" in r4["notice"]
    r5 = ask("상위 3개만", "c1")
    assert r5["handled_by"] == "rule" and r5["row_count"] <= 3 and "LIMIT 3" in r5["sql"]


def test_memory_stores_conditions_not_question_text_or_values(ai):
    seed()
    first_turn(ai, "c9")
    st = memory.peek("c9")
    dumped = json.dumps({"c": st.conditions, "p": st.pending, "sql": st.last_sql, "cols": st.last_columns, "rows": st.last_rows, "turns": list(st.turns)}, ensure_ascii=False)
    assert "영업이익" not in dumped.replace("v_op", "") or "metric" in dumped                  # 질문 원문 문장 자체는 없다(지표 이름은 조건)
    assert "사업부1 11월 영업이익" not in dumped and "600000000" not in dumped                  # 질문 원문·결과 값은 저장하지 않는다
    assert st.last_rows == 1 and st.last_columns == ["month", "scenario", "op_won"]


def test_chat_memory_off_does_not_continue(ai, monkeypatch):
    seed()
    monkeypatch.setenv("CHAT_MEMORY", "off")
    c = ai({"sql": OP_SQL}, TEXT, {"sql": OP_SQL.replace("org_code = 'F10'", "org_code = 'F12'")}, TEXT)
    r1 = ask("사업부1 11월 영업이익", "c1")
    assert r1["memory"] == {"on": False, "chips": []}
    r2 = ask("12월은?", "c1")
    assert r2["followup"] is False and r2["handled_by"] != "rule"                                   # 이어지지 않음: 규칙으로 처리하지 않고 새 질문으로 본다
    assert memory.peek("c1") is None and "이전 대화" not in c.users[-1] and "이어지는 조건" not in c.users[-1]   # 이전 대화를 전혀 쓰지 않음


def test_new_conversation_reset_and_chip_clear(ai):
    seed()
    c = first_turn(ai)
    assert client.post("/v1/chat/memory", json={"conversation_id": "c1", "clear": ["month"]}).json()["chips"] == [{"key": "org", "label": "사업부1"}, {"key": "metric", "label": "영업이익"}]
    assert client.post("/v1/chat/memory", json={"conversation_id": "c1", "reset": True}).json() == {"chips": [], "reset": True}
    ai({"sql": OP_SQL}, TEXT)
    r = ask("12월은?", "c1")                                                                         # 초기화 후에는 이전 조건이 없다
    assert r["followup"] is False and r["handled_by"] != "rule"


def test_memory_resets_when_loaded_db_changes(ai):
    seed()
    first_turn(ai)
    con = db.open_writer()
    with con:
        con.execute("UPDATE dim_version SET loaded_at='2027-01-01T00:00:00' WHERE version='master-2026-11-01'")       # 보고서 실행·버전이 바뀐 것과 같은 효과
    con.close()
    r = ask("12월은?", "c1")
    assert r["followup"] is False


# ------------------------------------------------------------------ 6. 버전은 질문에서, 적재 안 된 기간 안내
def test_version_is_read_from_the_question_with_basis_label(ai):
    seed()
    d = ask("11월 조직별 영업이익", None, quick_id="org_op")
    assert d["version"] == "master-2026-11-01" and d["basis"] == "master-2026-11-01 (확정)"          # 기본은 확정 최신
    c = ask("10월 마감 기준 조직별 영업이익", None, quick_id="org_op")
    assert c["version"] == "close-2026-10" and c["basis"] == "close-2026-10 (10월 마감)" and c["params"]["base_month"] == 10
    assert "version" not in json.dumps(client.get("/v1/chat/status").json()["quick"])               # 화면에 버전 드롭다운이 필요 없음(예시 질문에도 버전 인자 없음)


def test_not_loaded_year_or_month_answers_with_loaded_period(ai):
    seed()
    r = ask("2027년 11월 실적은?")
    assert r["status"] == "unknown" and "적재된 기간은 2026-11~2026-12입니다" in r["answer_text"] and r["ai"]["calls"] == 0
    r = ask("3월 영업이익은?")
    assert r["status"] == "unknown" and "적재된 기간은" in r["answer_text"]


# ------------------------------------------------------------------ 3. 차단
def test_write_requests_are_politely_refused_without_sql_or_ai():
    seed()
    for q in ("모든 데이터를 지워줘", "DROP TABLE fact", "fact 테이블에서 데이터 삭제해줘", "UPDATE fact SET amount_won = 0"):
        r = ask(q)
        assert r["status"] == "blocked" and "조회만 가능" in r["answer_text"] and r["sql"] is None and r["ai"]["calls"] == 0     # make_client 금지 상태에서도 통과
    assert ask("항목 수정 Gap 목록 보여줘", None, quick_id="gap_list")["status"] == "ok"                    # 도메인 낱말 '수정'은 막지 않는다


# ------------------------------------------------------------------ 4. 테스트 로그
def test_test_log_has_metrics_but_no_question_text_or_key(ai, monkeypatch, isolated, caplog):
    """변경된 조회·저장 경계의 회귀 동작을 검증한다.

    Args:
        ai, monkeypatch, isolated, caplog: 테스트 fixture 또는 합성 입력.
    Returns:
        없음. 실패는 assert 또는 예외로 보고한다.
    Raises:
        AssertionError: 계약과 다른 결과. DB fixture 오류는 그대로 전파한다.
    Side Effects:
        모의 호출과 테스트 자료를 사용한다. PostgreSQL fixture는 승인된 환경에서만 실행한다.
    """
    caplog.set_level("INFO", logger="ai.chat.metrics")
    seed()
    monkeypatch.setenv("CHAT_TEST_LOG", "1")
    ai({"sql": OP_SQL}, TEXT)
    secret_question = "사업부1 11월 영업이익 비밀문장XYZ"
    ask(secret_question, "c1")
    ask("12월은?", "c1")
    raw = "\n".join(record.getMessage() for record in caplog.records if record.name == "ai.chat.metrics")
    lines = [json.loads(line.removeprefix("chat_metrics ")) for line in raw.splitlines()]
    assert len(lines) == 2
    need = {"ts", "conversation_id", "followup", "handled", "ai_calls", "input_tokens", "output_tokens", "fix_count", "cache_hit", "row_count", "seconds", "status"}
    assert need <= set(lines[0]) and lines[0]["handled"] == "ai" and lines[0]["ai_calls"] == 2 and lines[0]["input_tokens"] == 200
    assert lines[1]["followup"] is True and lines[1]["handled"] == "rule" and lines[1]["ai_calls"] == 0 and lines[1]["status"] == "ok"
    assert "비밀문장XYZ" not in raw and FAKE_KEY not in raw and "영업이익" not in raw


def test_test_log_off_by_default(ai, isolated, caplog):
    """변경된 조회·저장 경계의 회귀 동작을 검증한다.

    Args:
        ai, isolated, caplog: 테스트 fixture 또는 합성 입력.
    Returns:
        없음. 실패는 assert 또는 예외로 보고한다.
    Raises:
        AssertionError: 계약과 다른 결과. DB fixture 오류는 그대로 전파한다.
    Side Effects:
        모의 호출과 테스트 자료를 사용한다. PostgreSQL fixture는 승인된 환경에서만 실행한다.
    """
    caplog.set_level("INFO", logger="ai.chat.metrics")
    seed()
    ask("11월 조직별 영업이익", None, quick_id="org_op")
    assert not [record for record in caplog.records if record.name == "ai.chat.metrics"]
    assert not (isolated / "cache" / "chat" / "test_log.jsonl").exists()
