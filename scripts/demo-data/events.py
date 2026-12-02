"""여러 달에 걸친 사건으로 소명 원인을 만든다(시연용 합성). 금액 단위는 억원 정수, 계획은 천원.

사건 유형(보고서 소명 분류와 연결):
- deferral: 인식 시점이 밀렸다가 나중에 반영된다 → 이연 효과
- temporary: 일시적으로 발생하고 정상화된다(또는 정상화가 늦어진다) → 일시적 효과
- recurring: 단가·전환율처럼 매달 이어지는 차이, 알게 된 뒤로 잔여 추정에도 반영한다 → 월정액 추정 Gap
- other: 한 달짜리 확인 건 → 기타 과추정 등
2026년은 10월까지만 사건을 만든다. 11월은 seed.py의 기존 11월 표(extra.py가 쓰는 화면 상태)를 그대로 쓴다.
"""
import hashlib
import model as M

EOK = 100_000  # 천원 → 억원
CATEGORY = {"deferral": "이연 효과", "temporary": "일시적 효과", "recurring": "월정액 추정 Gap", "other": "기타 과추정 등"}
YEARS = (2024, 2025, 2026)
LAST = {2024: 12, 2025: 12, 2026: 10}


def josa(word, pair):
    """받침에 맞는 조사. pair 예: '은는', '이가', '을를', '과와'."""
    ch = word.rstrip()[-1]
    if "가" <= ch <= "힣":
        has = (ord(ch) - 0xAC00) % 28 != 0
    else:  # 영문·숫자는 읽는 소리 기준으로 대략 맞춘다
        has = ch.lower() in "lmnr0136789"
    return word + (pair[0] if has else pair[1])


def eok(code, year, item, month, frac):
    """계획의 frac 비율을 억원 정수로(최소 2억)."""
    v = M.plan(code, year)[item][month] * frac / EOK
    return max(2, round(abs(v))) * (1 if frac >= 0 else -1)


def _avg(code, year, item):
    p = M.plan(code, year)[item]
    return sum(p.values()) / 12


class Book:
    def __init__(self):
        self.actual = {}    # (year, code, item, month) → dict(delta, kind, id, text)
        self.forecast = []  # dict(year, code, item, closes, months, delta, id, text)

    def act(self, year, code, item, month, delta, kind, eid, text):
        key = (year, code, item, month)
        assert key not in self.actual, f"사건 중복 정의: {key}"
        assert M.SHARE[(code, item)] > 0, f"{code}에 없는 항목: {item}"
        if month <= LAST[year]:
            self.actual[key] = dict(delta=delta, kind=kind, id=eid, text=text)

    def fc(self, year, code, item, closes, months, delta, eid, text):
        self.forecast.append(dict(year=year, code=code, item=item, closes=set(closes), months=set(months), delta=delta, id=eid, text=text))


def build():
    b = Book()
    for y in YEARS:
        # 1) 이연 → 분할 반영: 미디어사업부 OTT 결합 정산
        c, it = "F12", "제휴상품"
        a = eok(c, y, it, 5, 0.15); first = max(1, round(a / 3)); rest = a - first; eid = f"OTT-{y}-05"
        b.act(y, c, it, 5, -a, "deferral", eid, f"OTT 결합 정산 {a}억원이 6월로 넘어가 5월에는 인식하지 않았습니다. 6월 정산명세로 반영 여부를 확인하겠습니다.")
        b.act(y, c, it, 6, first, "deferral", eid, f"5월에 넘어간 {a}억원 중 {first}억원만 6월에 반영했습니다. 남은 {rest}억원은 8월 정산 예정입니다.")
        b.act(y, c, it, 7, 0, "deferral", eid, f"7월 추가 반영은 없습니다. 남은 {rest}억원은 8월 정산 일정 그대로입니다.")
        b.act(y, c, it, 8, rest, "deferral", eid, f"남은 {rest}억원을 8월에 반영해 정산을 마쳤습니다. 5~8월 이 건의 누적 차이는 0원입니다.")
        b.fc(y, c, it, [5], [6], a, eid, f"5월에 넘어간 OTT 정산 {a}억원을 6월 추정에 넣었습니다.")
        b.fc(y, c, it, [6, 7], [8], rest, eid, f"OTT 정산 잔여 {rest}억원을 8월 추정에 넣었습니다.")
        # 2) 이연 → 전액 반영: B2B사업부 공공 SI 검수
        c, it = "F13", "솔루션/수주"
        a = eok(c, y, it, 4, 0.08); eid = f"B2B-{y}-04-검수"
        b.act(y, c, it, 4, -a, "deferral", eid, f"공공 SI 검수 {a}억원이 6월로 밀렸습니다. 검수서를 받기 전에는 매출로 인식하지 않습니다.")
        b.act(y, c, it, 6, a, "deferral", eid, f"4월에 밀린 공공 SI 검수 {a}억원을 6월 검수 완료 뒤 반영했습니다. 같은 계약의 후속 회신입니다.")
        b.fc(y, c, it, [4, 5], [6], a, eid, f"4월에 밀린 검수 {a}억원을 6월 추정에 넣었습니다.")
        # 3) 일시적 → 정상화: 네트워크인프라부문 집중호우 복구
        c, it = "F36", "통신시설수선비"
        a = eok(c, y, it, 7, 0.08); eid = f"망복구-{y}-07"
        b.act(y, c, it, 7, a, "temporary", eid, f"집중호우 피해 기지국 긴급 복구로 수선비 {a}억원이 일시적으로 늘었습니다. 8월부터 계획 수준으로 돌아갑니다.")
        b.act(y, c, it, 8, 0, "temporary", eid, "7월 복구 작업을 마쳐 8월 추가 복구비는 0원입니다. 수선비가 계획 수준으로 정상화됐습니다.")
        # 4) 일시적인데 정상화가 늦어짐: 마케팅부문 봄 캠페인
        c, it = "F37", "일반광고비"
        a = eok(c, y, it, 3, 0.12); eid = f"광고-{y}-03-캠페인"
        b.act(y, c, it, 3, a, "temporary", eid, f"신규 단말 봄 캠페인으로 광고비 {a}억원을 더 썼습니다. 4월에는 계획 수준으로 돌아갈 예정입니다.")
        b.act(y, c, it, 4, a, "temporary", eid, f"캠페인이 한 달 연장돼 4월에도 {a}억원을 더 집행했습니다. 지난달 정상화 예상은 지키지 못했고 5월 종료 여부를 확인합니다.")
        b.act(y, c, it, 5, 0, "temporary", eid, "캠페인이 끝나 5월 추가 광고비는 0원입니다. 3~4월 초과 집행분은 실제 비용으로 남습니다.")
        # 5) 일시적 → 정상화: 경영지원부문 결산 시스템 전환 자문
        c, it = "F39", "기타외주용역비"
        a = eok(c, y, it, 10, 0.15); eid = f"결산전환-{y}-10"
        b.act(y, c, it, 10, a, "temporary", eid, f"결산 시스템 전환 자문비 {a}억원이 일회성으로 발생했습니다. 11월부터 추가 자문비는 없습니다.")
        b.act(y, c, it, 11, 0, "temporary", eid, "전환 자문 계약을 종료해 11월 추가 집행은 0원입니다. 당월 비용은 계획 수준입니다.")
        # 6~9) 반복 차이: 알게 된 달부터 매달 이어지고 잔여 추정에도 반영
        for c, it, start, frac, eid, why in (
            ("F10", "Data통화료", 7, -0.06, f"MNO-{y}-07-요금제", "무제한 요금제 전환이 늘어 종량 데이터 매출이"),
            ("F16", "솔루션/수주", 4, 0.07, f"기업-{y}-04-유지보수", "유지보수 고객 확대 계약이 시작돼 매출이"),
            ("F20", "제휴상품", 3, 0.06, f"플랫폼-{y}-03-채널", "신규 제휴 채널이 자리 잡아 가입자 기반 매출이"),
            ("F25", "신사업/기타B2B", 6, -0.08, f"AI-{y}-06-전환율", "AI 구독의 유료 전환율이 계획에 못 미쳐 매출이"),
            ("F38", "위탁수납수수료", 9, -0.06, f"고객-{y}-09-자동이체", "자동이체 전환이 늘어 수납 대행 수수료가"),
        ):
            a = max(2, round(abs(_avg(c, y, it) * frac) / EOK)) * (1 if frac > 0 else -1)
            word = "늘었습니다" if a > 0 else "줄었습니다"
            for m in range(start, 13):
                if m == start:
                    text = f"{why} 월 {abs(a)}억원 {word}. 일시적 이연이 아니라 이어지는 차이라서 {m + 1}월 이후 추정에도 반영했습니다." if m < 12 else f"{why} 월 {abs(a)}억원 {word}."
                else:
                    text = f"{start}월부터 이어진 차이로 이번 달도 {abs(a)}억원 {word}. 추정에 이미 반영한 금액이라 추가 개선이나 악화로 보지 않습니다."
                b.act(y, c, it, m, a, "recurring", eid, text)
            b.fc(y, c, it, range(start, 13), range(start + 1, 13), a, eid, f"{start}월부터 이어지는 월 {abs(a)}억원 차이를 추정에 반영했습니다.")
    # 해를 넘긴 이연: 2024년 12월 OTT 연말 정산 → 2025년 1월
    a = eok("F12", 2024, "제휴상품", 12, 0.07)
    b.act(2024, "F12", "제휴상품", 12, -a, "deferral", "OTT-2024-12-이월", f"연말 제휴 정산 {a}억원이 2025년 1월로 넘어가 2024년에는 매출로 잡지 않았습니다.")
    b.act(2025, "F12", "제휴상품", 1, a, "deferral", "OTT-2024-12-이월", f"2024년 12월에 넘어간 {a}억원을 1월에 모두 반영했습니다. 같은 정산 건이라 새 매출 효과로 따로 세지 않습니다.")
    # 한 달짜리 사건(예전 표에서 옮김). (연, 조직, 월, 항목, 계획 대비 비율, 유형, 원인)
    for y, c, m, it, frac, kind, why in (
        (2024, "F10", 8, "로밍", 0.10, "temporary", "여름 성수기 해외 출국자가 늘어 데이터 로밍 이용이 늘었습니다."),
        (2024, "F13", 9, "솔루션/수주", 0.10, "temporary", "분기 말 공공 SI 검수가 앞당겨져 매출을 먼저 인식했습니다."),
        (2024, "F38", 3, "고객센터 O/S용역비", 0.07, "temporary", "요금제 개편 문의가 몰려 상담 인력을 한시적으로 늘렸습니다."),
        (2025, "F10", 2, "로밍", -0.10, "other", "해외 출국 수요가 예상보다 줄어 로밍 매출이 줄었습니다."),
        (2025, "F10", 7, "로밍", 0.12, "temporary", "여름 성수기 해외 출국자가 늘어 데이터 로밍 이용이 늘었습니다."),
        (2025, "F36", 5, "통신시설수선비", 0.15, "temporary", "노후 광케이블 긴급 교체로 수선비가 늘었습니다."),
        (2025, "F38", 8, "고객센터 O/S용역비", 0.07, "temporary", "신규 요금제 출시로 상담 콜이 늘어 운영 인력을 증원했습니다."),
        (2025, "F12", 10, "제휴상품", -0.10, "other", "제휴 OTT 요금 인상 뒤 결합 가입이 줄었습니다."),
        (2025, "F37", 12, "판매촉진비", 0.18, "temporary", "연말 매장 프로모션을 확대 집행했습니다."),
        (2026, "F10", 2, "위탁판매장려금", 0.08, "temporary", "신규 플래그십 단말 출시로 대리점 판매장려금이 늘었습니다."),
        (2026, "F13", 3, "솔루션/수주", 0.12, "temporary", "분기 말 공공 SI 검수가 앞당겨져 매출을 먼저 인식했습니다."),
        (2026, "F36", 6, "기지국임차료", 0.06, "other", "5G 기지국 증설 부지 임차가 늘었습니다."),
        (2026, "F38", 7, "고객센터 O/S용역비", -0.07, "other", "AI 상담 전환율이 올라 위탁 상담 인력을 줄였습니다."),
        (2026, "F37", 9, "일반광고비", 0.15, "temporary", "신규 단말 출시 캠페인을 앞당겨 집행했습니다. 연간 예산 안에서 다음 분기에 조정합니다."),
        (2026, "F12", 9, "제휴상품", 0.09, "other", "OTT 결합상품 신규 가입이 늘었습니다."),
        (2026, "F10", 10, "로밍", 0.08, "temporary", "추석 연휴 해외 출국이 늘어 로밍 이용이 늘었습니다."),
    ):
        a = eok(c, y, it, m, frac)
        b.act(y, c, it, m, a, kind, f"{c}-{y}-{m:02d}-{it}", f"{why} 계획 대비 {'+' if a > 0 else '-'}{abs(a)}억원입니다.")
    return b


BOOK = build()


def actual_event(year, code, item, month):
    return BOOK.actual.get((year, code, item, month))


def forecast(year, code, item, month, close):
    """마감 시점(close)에 알려진 사건으로 month 추정에 더할 억원과 설명."""
    hits = [f for f in BOOK.forecast if f["year"] == year and f["code"] == code and f["item"] == item and close in f["closes"] and month in f["months"]]
    return sum(f["delta"] for f in hits), hits


def category(year, code, item, month):
    e = actual_event(year, code, item, month)
    return CATEGORY[e["kind"]] if e else None


def pick(pool, *key):
    h = int(hashlib.sha256("|".join(map(str, key)).encode()).hexdigest()[:8], 16)
    return pool[h % len(pool)]


if __name__ == "__main__":
    from collections import Counter
    print("실적 사건", len(BOOK.actual), Counter(e["kind"] for e in BOOK.actual.values()))
    print("추정 반영", len(BOOK.forecast))
