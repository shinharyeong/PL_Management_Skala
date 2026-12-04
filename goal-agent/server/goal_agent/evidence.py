"""분석에 보관한 실제 관찰을 재조회 없이 페이지 단위로 읽는다."""
from typing import Any
import json


def child_paths(value: Any, path: str = "") -> list[str]:
    """JSON 자료의 바로 아래 경로를 모델이 선택할 수 있도록 표시한다.

    Args: value 실제 관찰의 JSON, path 현재 JSON pointer.
    Returns: 최대 40개 자식 pointer. 문자열·단일 값은 빈 목록.
    Raises: 없음.
    Side Effects: 없음.
    """
    keys = list(value)[:40] if isinstance(value, dict) else range(min(len(value), 40)) if isinstance(value, list) else []
    return [path + "/" + str(key).replace("~", "~0").replace("/", "~1") for key in keys]


def at_pointer(value: Any, path: str) -> Any:
    """현재 관찰 안에서만 JSON pointer를 따라 읽는다.

    Args: value 원문 JSON, path 빈 문자열 또는 슬래시로 시작하는 pointer.
    Returns: 해당 원문 값.
    Raises: ValueError: 형식 오류·없는 경로·배열 범위 초과.
    Side Effects: 없음. 파일이나 외부 주소로 해석하지 않는다.
    """
    if not isinstance(path, str) or len(path) > 500 or (path and not path.startswith("/")):
        raise ValueError("원문 경로는 관찰 안의 JSON pointer여야 합니다.")
    try:
        for encoded in path.split("/")[1:] if path else []:
            key = encoded.replace("~1", "/").replace("~0", "~")
            if isinstance(value, dict):
                value = value[key]
            elif isinstance(value, list) and key.isdigit():
                value = value[int(key)]
            else:
                raise KeyError(key)
        return value
    except (KeyError, IndexError, ValueError):
        raise ValueError("해당 관찰에 존재하는 원문 경로만 읽을 수 있습니다.") from None


def evidence_page(evidence: list[dict], args: dict) -> dict:
    """같은 분석의 수치·원문·자료를 생략 범위와 다음 페이지를 포함해 반환한다.

    Args: evidence 분석의 실제 관찰, args evidenceId·section·path·offset·limit.
    Returns: 기존 근거 ID·원천·조회 페이지·전체 건수·nextOffset.
    Raises: ValueError: 다른 분석 ID·잘못된 페이지·없는 JSON 경로.
    Side Effects: 없음. 새 근거·업무 API 요청·파일을 생성하지 않는다.
    """
    if set(args) - {"evidenceId", "section", "path", "offset", "limit"}:
        raise ValueError("지원하지 않는 관찰 읽기 인자입니다.")
    source = next((item for item in evidence if item["id"] == args.get("evidenceId")), None)
    if source is None:
        raise ValueError("현재 분석에 존재하는 evidenceId를 선택해 주세요.")
    section, path = args.get("section", "facts"), args.get("path", "")
    offset, limit = args.get("offset", 0), args.get("limit", 20)
    if section not in {"facts", "quotes", "data"} or type(offset) is not int or type(limit) is not int or offset < 0 or not 1 <= limit <= 30:
        raise ValueError("관찰 section과 페이지 범위를 확인해 주세요.")
    if section != "data" and path:
        raise ValueError("수치·원문 목록에는 path를 지정하지 않습니다.")
    value = at_pointer(source.get(section, []), path)
    rows = value
    if isinstance(value, dict) and section == "data":
        rows = [{"path": path + "/" + str(key).replace("~", "~0").replace("/", "~1"), "value": item} for key, item in value.items()]
    scalar_text = isinstance(rows, str)
    if scalar_text:
        total = len(rows)
        items: Any = rows[offset:offset + 8000]
        next_offset = offset + len(items)
    else:
        if not isinstance(rows, list):
            rows = [rows]
        total, items, size = len(rows), [], 0
        for index, item in enumerate(rows[offset:offset + limit], offset):
            encoded = json.dumps(item, ensure_ascii=False)
            item_path = item.get("path") if isinstance(item, dict) and section == "data" and isinstance(value, dict) else f"{path}/{index}"
            if len(encoded) > 14000 and section == "data":
                nested = item["value"] if isinstance(value, dict) else item
                item = {"path": item_path, "omitted": True, "message": "큰 항목입니다. path로 세부 원문을 읽으세요.", "availablePaths": child_paths(nested, item_path)}
                encoded = json.dumps(item, ensure_ascii=False)
            if size + len(encoded) > 24000:
                break
            items.append(item)
            size += len(encoded)
        if not items and offset < total:
            raise ValueError("원문 항목이 너무 큽니다. data section의 세부 path로 나눠 읽어 주세요.")
        next_offset = offset + len(items)
    return {"id": source["id"], "tool": "read_evidence", "label": source["label"], "source": source.get("source"),
            "section": section, "path": path, "items": items, "offset": offset, "total": total,
            "offsetUnit": "characters" if scalar_text else "items", "nextOffset": next_offset if next_offset < total else None,
            "partial": offset > 0 or next_offset < total or (isinstance(items, list) and any(isinstance(item, dict) and item.get("omitted") for item in items)),
            "warnings": source.get("warnings", [])}
