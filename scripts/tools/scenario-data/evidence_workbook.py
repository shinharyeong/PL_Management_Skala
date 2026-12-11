"""소명 한 건의 합성 정산·변동 증빙을 결정적인 XLSX 바이트로 만든다.

실제 계약·ERP 증빙을 가장하지 않으며 파일·네트워크·DB를 사용하지 않는다.
"""
from __future__ import annotations

from io import BytesIO
from xml.etree.ElementTree import Element, SubElement, tostring
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

import scenario_model as model

NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
CONTENT_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"


def cell(reference: str, value: str | int, style: int = 3) -> Element:
    """텍스트를 수식으로 해석하지 않는 OOXML 셀을 생성한다.

    Args: reference 셀 주소, value 문자열 또는 원 단위 정수, style 스타일 번호.
    Returns: 단일 셀 XML 요소. Raises: 없음. Side Effects: 메모리만 사용.
    """
    result = Element("c", {"r": reference, "s": str(style)})
    if isinstance(value, int):
        SubElement(result, "v").text = str(value)
    else:
        result.set("t", "inlineStr")
        text = SubElement(SubElement(result, "is"), "t")
        text.set("{http://www.w3.org/XML/1998/namespace}space", "preserve")
        text.text = value
    return result


def worksheet(code: str, item: str, month: int, revised: bool) -> bytes:
    """한 건의 소명 원문·기획 의견·원인 금액을 단일 시트에 배치한다.

    Args: code 조직 코드, item 보고항목, month 2026년 월, revised 수정본 여부.
    Returns: UTF-8 worksheet XML. Raises: KeyError/ValueError: 지원하지 않는 원천 입력.
    Side Effects: 모델의 순수 금액·문자열 조회만. 실제 검토·승인·파일 생성 없음.
    """
    if code not in dict(model.ORGS) or item not in model.ITEMS or not 1 <= month <= 12:
        raise ValueError("UNKNOWN_EVIDENCE_SCOPE")
    answer, _ = model.explanation(code, item, month, "ACTUAL", revised)
    note = model.review_note(code, item, month, "ACTUAL", revised)
    narrative = answer.split("] ", 1)[-1]
    case_id = narrative.split(":", 1)[0] if ":" in narrative else f"{code}-2026-{month:02d}-{model.ITEMS.index(item) + 1:02d}"
    plan = model.amount(code, item, month, "계획", revised) * 1000
    actual = model.amount(code, item, month, "실적", revised) * 1000
    difference = actual - plan
    is_ott = code == "F1000" and item == "제휴상품" and month >= 9
    cause_amount = actual - (82 if month == 9 else 100) * 100000000 if is_ott else difference
    cause_label = "OTT-2026-09-A 정산" if is_ott else case_id
    cause_basis = ("제출 원천의 일반 제휴 매출과 분리한 OTT 정산 행의 당월 반영액. 9월 미인식 18억원은 당월 반영액에 더하지 않음."
                   if is_ott else "단일 원인 가정으로 설명하는 해당 항목의 실적−계획 차이. 별도 거래 전표의 실재를 뜻하지 않음.")
    rows = {
        1: [("A", f"{model.LABEL} · 단일 소명 합성 증빙", 1)],
        2: [("A", "합성 시연 자료입니다. 실제 ERP 거래·계약서·정산서 또는 실제 승인 결과가 아닙니다.", 3)],
        4: [(column, title, 2) for column, title in zip("ABCDEFGHI", ["Case ID", "기간", "조직 / 코드", "항목", "계획 (원)", "실적 (원)", "차이 (원)", "조직 확인 원문", "기획 검토 의견 (합성)"])],
        5: [(column, value, 4 if isinstance(value, int) else 3) for column, value in zip("ABCDEFGHI", [case_id, f"2026-{month:02d}", f"{dict(model.ORGS)[code]} / {code}", item, plan, actual, difference, answer, note])],
        7: [("A", "위 계획·실적·차이는 조직·항목 전체 금액입니다. 아래 원인 명세와 범위를 구분하며 미실현 예정액을 실현 효과로 합산하지 않습니다.", 3)],
        9: [(column, title, 2) for column, title in zip("ABCD", ["정산 / 원인 식별자", "기간", "당월 반영·변동 (원)", "산출 근거와 범위"])],
        10: [("A", cause_label, 3), ("B", f"2026-{month:02d}", 3), ("C", cause_amount, 4), ("D", cause_basis, 3)],
        12: [("A", "이 첨부는 합성 시나리오의 단일 원인 설명 자료이며, 파일만으로 실제 거래 정산 잔액·회계 인식 적정성·추진 승인을 입증하지 않습니다.", 3)],
        14: [("A", f"원천: scenario_model · {'수정 제출 v2' if revised else '최초 제출 v1'} · 금액 단위: 원 · 차이: 실적 − 계획", 3)],
    }
    sheet = Element("worksheet", {"xmlns": NS})
    SubElement(sheet, "dimension", {"ref": "A1:I14"})
    views = SubElement(sheet, "sheetViews")
    view = SubElement(views, "sheetView", {"workbookViewId": "0"})
    SubElement(view, "pane", {"ySplit": "4", "topLeftCell": "A5", "activePane": "bottomLeft", "state": "frozen"})
    cols = SubElement(sheet, "cols")
    for index, width in enumerate((25, 13, 28, 33, 19, 19, 19, 65, 65), 1):
        SubElement(cols, "col", {"min": str(index), "max": str(index), "width": str(width), "customWidth": "1"})
    data = SubElement(sheet, "sheetData")
    for number, values in rows.items():
        row = SubElement(data, "row", {"r": str(number), "ht": str(165 if number == 5 else 100 if number == 10 else 32), "customHeight": "1"})
        for column, value, style in values:
            row.append(cell(f"{column}{number}", value, style))
    merges = SubElement(sheet, "mergeCells", {"count": "5"})
    for number in (1, 2, 7, 12, 14):
        SubElement(merges, "mergeCell", {"ref": f"A{number}:I{number}"})
    SubElement(sheet, "pageMargins", {"left": "0.3", "right": "0.3", "top": "0.4", "bottom": "0.4", "header": "0.1", "footer": "0.1"})
    SubElement(sheet, "pageSetup", {"orientation": "landscape", "paperSize": "9", "fitToWidth": "1", "fitToHeight": "1"})
    return tostring(sheet, encoding="utf-8", xml_declaration=True)


def build(code: str, item: str, month: int, revised: bool = False) -> bytes:
    """소명 첨부용 단일 사례 XLSX를 파일 없이 생성하고 동일 입력 해시를 유지한다.

    Args: code 조직, item 보고항목, month 2026년 월, revised 수정 제출 여부.
    Returns: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet의 XLSX bytes.
    Raises: KeyError/ValueError: 지원하지 않는 원천 입력. Side Effects: 메모리만 사용, API·DB·파일 없음.
    """
    entries = {
        "[Content_Types].xml": f'<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>',
        "_rels/.rels": f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="book" Type="{REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>',
        "xl/workbook.xml": f'<workbook xmlns="{NS}" xmlns:r="{REL}"><sheets><sheet name="단일 소명 합성 증빙" sheetId="1" r:id="r1"/></sheets></workbook>',
        "xl/_rels/workbook.xml.rels": f'<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="r1" Type="{REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="styles" Type="{REL}/styles" Target="styles.xml"/></Relationships>',
        "xl/styles.xml": f'<styleSheet xmlns="{NS}"><fonts count="3"><font><sz val="11"/><name val="Arial"/></font><font><b/><sz val="15"/><color rgb="FFFFFFFF"/><name val="Arial"/></font><font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Arial"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF19324B"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf><xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>',
        "xl/worksheets/sheet1.xml": worksheet(code, item, month, revised),
    }
    output = BytesIO()
    with ZipFile(output, "w") as archive:
        for path, content in entries.items():
            info = ZipInfo(path, date_time=(2026, 1, 1, 0, 0, 0))
            info.compress_type = ZIP_DEFLATED
            info.external_attr = 0o600 << 16
            archive.writestr(info, content)
    return output.getvalue()
