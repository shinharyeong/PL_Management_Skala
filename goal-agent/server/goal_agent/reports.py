"""검증된 분석 스냅샷만 사용하는 검토서와 요청 초안."""
from html import escape
from datetime import datetime, timezone
from decimal import Decimal
import json


def decision_requests(analysis: dict) -> list[str]:
    """현재 분석에서 다음 검토 항목을 만든다.

    Args: analysis 서버 계산 분석.
    Returns: 검토 요청 문장 목록.
    Raises: KeyError: 계산 결과 누락.
    Side Effects: 없음. 승인·발송을 실행하지 않는다.
    """
    m = analysis["metrics"]
    requests = [f"잔여 영업이익 Gap {m['residualEok']}억의 해소 가능성과 반영 기간을 검토합니다." if Decimal(m["residualEok"]) > 0
                else "목표를 충족하는 전망의 유지 조건과 후보 실현 위험을 점검합니다."]
    requests.append("후보별 금액·계약/납품 조건·추가 비용·기준 전망의 기존 반영 여부를 확인합니다." if analysis.get("candidates")
                    else "소명 원문을 바탕으로 추가 매출·비용 개선 과제와 담당 조직을 검토합니다.")
    requests.extend(analysis.get("missingInformation", []))
    if analysis["goal"]["protectPeople"]:
        requests.append("인력 감축 효과는 검토 대상에서 제외합니다.")
    if analysis["goal"]["protectRD"]:
        requests.append("R&D 예산 축소 효과는 검토 대상에서 제외합니다.")
    return list(dict.fromkeys(requests))


def evidence_details(analysis: dict) -> str:
    """다운로드 문서에도 인용 수치·조회 조건·소명 원문을 함께 보존한다.

    Args: analysis 공개 분석의 실제 관찰과 사용한 facts.
    Returns: 실행 가능한 태그를 만들지 않는 접힌 HTML 근거 부록.
    Raises: KeyError: 필수 관찰 식별자 누락.
    Side Effects: 없음. 외부 링크나 스크립트를 실행하지 않는다.
    """
    facts = "".join(f"<tr><td>{escape(f['subject'])}</td><td>{escape(f['label'])}</td><td>{escape(f['display'])}</td><td>{escape(f['evidenceId'])} · {escape(f['path'])}</td></tr>" for f in analysis.get("answerFacts", []))
    sections = []
    for source in analysis.get("evidence", []):
        quotes = "".join(f"<blockquote><b>{escape(q['organizationName'])}</b><p>{escape(q['text'])}</p><small>{escape(q['path'])}</small></blockquote>" for q in source.get("quotes", []))
        metadata = json.dumps(source.get("source", {}), ensure_ascii=False)
        sections.append(f"<section><h3>{escape(source['label'])}</h3><p class='meta'>{escape(source['id'])} · {escape(source['capturedAt'])}</p><pre>{escape(metadata)}</pre>{quotes}</section>")
    return f"<details class='evidence-appendix'><summary>인용 수치·조회 조건·조직 소명 원문 보기</summary><table><thead><tr><th>대상</th><th>지표</th><th>인용 값</th><th>근거 경로</th></tr></thead><tbody>{facts or '<tr><td colspan=\"4\">수치 인용 전입니다.</td></tr>'}</tbody></table>{''.join(sections)}</details>"


def report_data(analysis: dict) -> dict:
    """동일 revision의 계산·근거와 문서 메타데이터를 묶는다.

    Args: analysis 공개 분석.
    Returns: 보고서 JSON.
    Raises: KeyError: 계산 누락.
    Side Effects: 시각 읽기만 수행한다.
    """
    return {"analysis": analysis, "generatedAt": datetime.now(timezone.utc).isoformat(),
            "decisionRequests": decision_requests(analysis),
            "limitations": list(dict.fromkeys(analysis.get("warnings", []) + [
                "후보 효과는 사용자가 입력한 미검증 가정이며 승인·실현 실적이 아닙니다.",
                "검토안은 이 서버의 세션 메모리에만 보관됩니다. 업무 시스템 저장·발송은 하지 않았습니다."]))}


def render_report(analysis: dict) -> str:
    """인쇄·HTML 다운로드용 검토서와 펼쳐 읽는 근거 부록을 안전하게 렌더링한다.

    Args: analysis 같은 revision의 공개 분석.
    Returns: 사용자/모델 문자열을 escape한 HTML.
    Raises: KeyError: 필수 계산 누락.
    Side Effects: 없음. 파일을 생성하지 않는다.
    """
    data, m, goal, basis = report_data(analysis), analysis["metrics"], analysis["goal"], analysis["basis"]
    rows = "".join(f"<tr><td>{escape(c['organizationName'])}</td><td>{escape(c['title'])}<br>{'추가 매출' if c['kind'] == 'SALES' else '순절감'}</td><td>{escape(str(c['amountEok']) if c.get('amountEok') is not None else '미확인')}</td><td>{'가정 반영' if c.get('included') else '미반영'}<br>{escape(c.get('exclusionReason') or '')}</td><td>{escape(c.get('condition', ''))}</td></tr>" for c in analysis["candidates"])
    selected = [e for e in analysis["evidence"] if e["id"] in analysis.get("answerEvidenceIds", [])] or analysis["evidence"][:3]
    evidence = "".join(f"<li>{escape(e['label'])} · {escape(e['id'])}</li>" for e in selected[:6])
    decisions = "".join(f"<li>{escape(s)}</li>" for s in data["decisionRequests"])
    limits = "".join(f"<li>{escape(s)}</li>" for s in data["limitations"])
    scenarios = "".join(f"<tr><td>{escape(s['name'])}</td><td>{escape(s['salesEok'])}</td><td>{escape(s['costEok'])}</td><td>매출 {escape(s['missingSalesEok'])} · 절감 {escape(s['missingCostEok'])}</td></tr>" for s in analysis["scenarios"])
    missing = "".join(f"<li>{escape(s)}</li>" for s in analysis.get("missingInformation", []))
    conditions = f"<aside><b>아직 확인할 내용</b><ul>{missing}</ul></aside>" if missing else ""
    appendix = evidence_details(analysis)
    cards = "".join(f"<div><small>{label}</small><b>{escape(str(value))}<em>억</em></b></div>" for label, value in [
        ("현재 연간 전망", m["currentEok"]), ("경영 목표", goal["targetProfitEok"]), ("후보 가정 반영", m["projectedEok"]), ("잔여 Gap", m["residualEok"])])
    return f"""<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>목표 의사결정 검토서</title><style>
body{{font-family:system-ui,'Malgun Gothic',sans-serif;color:#24252b;margin:0;background:#f6f6f9;line-height:1.6}}
article{{max-width:960px;margin:24px auto;background:white;padding:40px}}header{{border-bottom:2px solid #ea002c}}
h1{{font-size:30px}}h2{{font-size:18px;margin-top:24px}}h3{{font-size:14px}}.eyebrow{{color:#ea002c;font-size:11px;letter-spacing:.15em}}
.meta,small{{color:#72747f;font-size:12px}}.metrics{{display:grid;grid-template-columns:repeat(4,1fr);gap:18px;margin:28px 0}}
.metrics b{{display:block;font-size:30px}}em{{font-size:13px;font-style:normal;margin-left:4px}}
table{{width:100%;border-collapse:collapse;font-size:12px}}td,th{{border-bottom:1px solid #ddd;padding:8px;text-align:left}}th{{background:#f6f6f9}}
.answer{{white-space:pre-wrap;font-size:16px}}li{{font-size:12px;margin:5px 0}}aside{{padding:14px;background:#fff6ec;border-left:3px solid #c77c2b}}
pre,blockquote{{white-space:pre-wrap;overflow-wrap:anywhere;font-size:12px}}blockquote{{margin:16px 0;padding-left:15px;border-left:2px solid #ddd}}
.evidence-appendix{{margin-top:25px;border-top:1px solid #ddd;padding-top:15px}}summary{{cursor:pointer;font-weight:600}}
@page{{size:A4;margin:12mm}}@media print{{body{{background:white}}article{{margin:0;padding:0}}h1{{font-size:25px}}h2{{font-size:15px;margin-top:16px}}.metrics{{margin:18px 0}}.metrics b{{font-size:25px}}.answer{{font-size:13px}}tr{{break-inside:avoid}}.evidence-appendix{{display:none}}}}
@media(max-width:650px){{article{{padding:20px}}.metrics{{grid-template-columns:repeat(2,1fr)}}}}
</style></head><body><article>
<header><p class="eyebrow">P&amp;L AGENT / EXECUTIVE DECISION NOTE</p><h1>영업이익 {escape(goal['targetProfitEok'])}억 목표 검토</h1><p class="meta">{escape(basis['label'])} · {basis['year']}년 {basis['month']}월 기준 · revision {analysis['revision']}</p></header>
<div class="metrics">{cards}</div>
<section><h2>핵심 판단</h2><p class="answer">{escape(analysis.get('answer') or 'Agent의 근거 검토가 아직 완료되지 않았습니다.')}</p>{conditions}</section>
<section><h2>목표 달성에 필요한 조건</h2><p class="meta">금액 단위: 억 원 · 실행 가능성이 확인된 계획이 아닌 수학적 대안입니다.</p><table><thead><tr><th>경로</th><th>필요 매출</th><th>필요 순절감</th><th>추가 근거가 필요한 금액</th></tr></thead><tbody>{scenarios}</tbody></table></section>
<section><h2>후보와 실행 조건</h2><table><thead><tr><th>조직</th><th>검토 후보</th><th>가정액 · 억</th><th>반영 여부</th><th>확인할 조건</th></tr></thead><tbody>{rows or '<tr><td colspan="5">금액과 근거를 확인한 개선 후보가 아직 없습니다.</td></tr>'}</tbody></table></section>
<section><h2>요청할 판단</h2><ol>{decisions}</ol></section>
<section><h2>핵심 근거와 범위</h2><ul>{evidence}</ul><p class="meta">핵심 출처 최대 6건 표시 · 전체 {len(analysis['evidence'])}건의 조회 조건과 소명 원문은 HTML 근거 부록에서 확인합니다.</p></section>
<footer><h2>계산·검토 조건</h2><p class="meta">{escape(m['currentEok'])} + 매출 가정 {escape(m['salesEok'])} × {escape(goal['marginPercent'])}% + 순절감 가정 {escape(m['costEok'])} = {escape(m['projectedEok'])}억</p><ul>{limits}</ul></footer>
{appendix}</article></body></html>"""


def request_draft(analysis: dict, audience: str) -> str:
    """현재 기준을 인용하는 사용자 검토용 요청 초안을 작성한다.

    Args: analysis 공개 분석, audience 사용자가 선택한 검토 대상.
    Returns: 발송 전 초안 텍스트.
    Raises: KeyError: 필수 기준 누락.
    Side Effects: 없음. 발송·업무 저장을 수행하지 않는다.
    """
    return "\n".join([f"[검토 요청 초안] {audience}", f"기준: {analysis['basis']['label']} · revision {analysis['revision']}",
        f"영업이익 목표 {analysis['goal']['targetProfitEok']}억 / 현재 전망 {analysis['metrics']['currentEok']}억", "",
        *decision_requests(analysis), "", "확인할 후보:",
        *[f"- {c['organizationName']} · {c['title']}: {c.get('condition', '금액·반영 시점·증빙 확인')}" for c in analysis["candidates"]],
        "", "금액·반영 시점·증빙과 현재 전망에 이미 반영됐는지를 회신해 주세요.", "이 문서는 초안이며 아직 발송되지 않았습니다."])
