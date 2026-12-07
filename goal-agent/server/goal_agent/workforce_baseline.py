"""승인된 목업 JSON에서 고정 인력 기준을 읽고 선택 범위를 검증한다."""
from copy import deepcopy
from datetime import date
from decimal import Decimal, localcontext
import json
from pathlib import Path
import re

from .business import BusinessError
from .workforce import MAX_HEADCOUNT, _cost, _integer

DATASET_ID = "workforce-demo-2026-v1"
DATASET_YEAR = 2026
DATASET_PATH = Path(__file__).resolve().parents[2] / "config" / "workforce-baseline-2026.json"


def _validate_item(item: dict, seen: set[str | None]) -> None:
    """목업 행의 조직 식별자와 인원·단가·총액을 검사한다.

    Args: item 전사 또는 조직 기준 행, seen 이미 검사한 조직 ID 집합.
    Returns: 없음.
    Raises: ValueError 누락·추가 필드, 잘못된 조직·수치, 중복 조직 또는 비용 불일치.
    Side Effects: seen에 확인한 조직 ID만 추가한다. 파일·행은 변경하지 않는다.
    """
    required = {"organizationId", "organizationName", "organizationCode", "headcount", "annualCostPerPersonWon", "annualCostWon"}
    if not isinstance(item, dict) or set(item) != required:
        raise ValueError("인력 기준 행의 필드를 확인해 주세요.")
    identifier, code, name = item["organizationId"], item["organizationCode"], item["organizationName"]
    if identifier is not None and (not isinstance(identifier, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", identifier)):
        raise ValueError("인력 기준의 조직 식별자가 올바르지 않습니다.")
    if identifier in seen:
        raise ValueError("인력 기준의 조직 식별자가 중복되었습니다.")
    if (identifier is None and code is not None) or (identifier is not None and
            (not isinstance(code, str) or not re.fullmatch(r"[A-Z0-9]{1,20}", code))):
        raise ValueError("인력 기준의 조직 코드를 확인해 주세요.")
    if not isinstance(name, str) or not name.strip() or len(name) > 80 or re.search(r"[\x00-\x1f\x7f]", name):
        raise ValueError("인력 기준의 조직명을 확인해 주세요.")
    count = _integer(item["headcount"], "인력 기준 인원", 1, MAX_HEADCOUNT)
    cost = _cost(item["annualCostPerPersonWon"], "인력 기준 연간 일인당 비용")
    total = item["annualCostWon"]
    if not isinstance(total, str) or not re.fullmatch(r"[0-9]{1,24}(?:\.[0-9]{1,6})?", total) \
            or Decimal(total) != cost * count:
        raise ValueError("인력 기준의 인원·단가와 연간 총인건비가 일치하지 않습니다.")
    seen.add(identifier)


def _validate_dataset(dataset: dict) -> None:
    """목업 출처와 연도·기준일 및 조직 합계의 전사 일치를 검사한다.

    Args: dataset JSON에서 읽은 인력 기준 객체.
    Returns: 없음.
    Raises: ValueError 출처·연도·형식 또는 전사 합계 불일치.
    Side Effects: 없음. 목업 파일이나 응답을 보정하지 않는다.
    """
    fields = {"kind", "source", "datasetId", "label", "year", "asOf", "items"}
    if not isinstance(dataset, dict) or set(dataset) != fields \
            or dataset.get("kind") != "WORKFORCE_BASELINES" or dataset.get("source") != "MOCK" \
            or dataset.get("datasetId") != DATASET_ID or type(dataset.get("year")) is not int \
            or dataset["year"] != DATASET_YEAR or dataset.get("label") != "2026 인력 기준 (목업)":
        raise ValueError("목업 인력 기준의 출처·버전·연도를 확인해 주세요.")
    if not isinstance(dataset.get("asOf"), str) or date.fromisoformat(dataset["asOf"]).isoformat() != dataset["asOf"] \
            or date.fromisoformat(dataset["asOf"]).year != DATASET_YEAR:
        raise ValueError("목업 인력 기준의 기준일을 확인해 주세요.")
    items = dataset.get("items")
    if not isinstance(items, list) or len(items) < 2:
        raise ValueError("목업 인력 기준의 전사·조직 목록을 확인해 주세요.")
    with localcontext() as context:
        context.prec = 80
        seen = set()
        for item in items:
            _validate_item(item, seen)
        if None not in seen:
            raise ValueError("목업 인력 기준에 전사 합계가 없습니다.")
        company = next(item for item in items if item["organizationId"] is None)
        organizations = [item for item in items if item["organizationId"] is not None]
        if company["headcount"] != sum(item["headcount"] for item in organizations) \
                or Decimal(company["annualCostWon"]) != sum((Decimal(item["annualCostWon"]) for item in organizations), Decimal(0)):
            raise ValueError("목업 인력 기준의 전사 인원·비용이 조직 합계와 다릅니다.")


def load_workforce_baselines(year: int) -> dict:
    """명시된 연도의 승인된 목업 기준 파일만 읽는다.

    Args: year 조회 연도.
    Returns: 출처·기준일과 전사·조직별 인원·단가·총액을 가진 독립 객체.
    Raises: BusinessError 해당 연도 기준 또는 파일 없음(404). ValueError 잘못된 연도·목업 계약.
    Side Effects: 고정 설정 JSON 읽기만 수행한다. 파일 생성·캐시·ERP·모델 접근 없음.
    """
    if type(year) is not int or not 2000 <= year <= 2100:
        raise ValueError("인력 기준 연도는 2000~2100으로 선택해 주세요.")
    if year != DATASET_YEAR or not DATASET_PATH.is_file():
        raise BusinessError("WORKFORCE_BASELINE_NOT_FOUND", "해당 연도의 인력 기준이 없습니다. 제공된 기준 연도를 선택해 주세요.", 404)
    dataset = json.loads(DATASET_PATH.read_text(encoding="utf-8"))
    _validate_dataset(dataset)
    return dataset


def resolve_workforce_baseline(payload: dict, comparison: dict | None = None) -> tuple[dict, dict | None]:
    """고정 기준 참조를 서버의 인원·단가로 해석하고 덮어쓰기·조직 혼합을 차단한다.

    Args: payload 인력 계산 입력과 선택적 연간 필요량·한도, comparison 검증된 손익 연결 또는 None.
    Returns: 순수 계산용 입력과 선택한 목업 출처. 수동 입력에는 출처 None. 조건 검증은 순수 계산기가 수행한다.
    Raises: ValueError 기준 덮어쓰기·연도/조직 불일치·잘못된 참조. BusinessError 없는 버전·조직(404).
    Side Effects: 기준 참조가 있을 때 목업 JSON만 읽는다. 입력·ERP·파일·모델을 변경하지 않는다.
    """
    if "baselineRef" not in payload:
        return {key: deepcopy(value) for key, value in payload.items() if key != "comparison"}, None
    allowed = {"year", "scenarios", "baselineRef", "comparison", "constraints"}
    if set(payload) - allowed or not {"year", "scenarios", "baselineRef"}.issubset(payload):
        raise ValueError("고정 인력 기준 사용 시 현재 인원과 기준 단가는 변경할 수 없습니다. 시나리오 조건만 입력해 주세요.")
    reference = payload["baselineRef"]
    if not isinstance(reference, dict) or set(reference) != {"datasetId", "organizationId"} \
            or not isinstance(reference.get("datasetId"), str):
        raise ValueError("인력 기준의 데이터셋과 조직 식별자를 확인해 주세요.")
    organization_id = reference["organizationId"]
    if organization_id is not None and (not isinstance(organization_id, str) or not re.fullmatch(r"[1-9][0-9]{0,18}", organization_id)):
        raise ValueError("인력 기준의 조직 식별자를 확인해 주세요.")
    if reference["datasetId"] != DATASET_ID:
        raise BusinessError("WORKFORCE_BASELINE_NOT_FOUND", "선택한 인력 기준 버전을 찾지 못했습니다.", 404)
    if type(payload["year"]) is not int or payload["year"] != DATASET_YEAR:
        raise ValueError("선택한 목업 인력 기준과 시뮬레이션의 연도가 다릅니다.")
    if comparison is not None and comparison["organizationId"] != organization_id:
        raise ValueError("인력 기준의 조직과 연결할 손익 조직을 같게 선택해 주세요.")
    dataset = load_workforce_baselines(payload["year"])
    selected = next((item for item in dataset["items"] if item["organizationId"] == organization_id), None)
    if selected is None:
        raise BusinessError("WORKFORCE_BASELINE_NOT_FOUND", "선택한 조직의 인력 기준이 없습니다.", 404)
    source = {key: deepcopy(dataset[key]) for key in ("source", "datasetId", "label", "year", "asOf")}
    source.update(deepcopy(selected))
    resolved = {"year": payload["year"], "scenarios": deepcopy(payload["scenarios"]),
                "baselineHeadcount": selected["headcount"], "annualCostPerPersonWon": selected["annualCostPerPersonWon"]}
    if "constraints" in payload:
        resolved["constraints"] = deepcopy(payload["constraints"])
    return resolved, source


def attach_workforce_baseline(result: dict, source: dict | None) -> dict:
    """고정 목업 기준을 사용한 계산 결과에 실제 인력과 구분되는 출처를 붙인다.

    Args: result 순수 계산 결과, source 서버가 선택한 목업 인력 기준 또는 None.
    Returns: 출처를 붙인 독립 계산 결과. 수동 입력은 원본 결과 그대로 반환한다.
    Raises: 없음.
    Side Effects: 없음. 원본 결과나 기준 객체를 변경하지 않는다.
    """
    if source is None:
        return result
    updated = deepcopy(result)
    updated["baselineSource"] = deepcopy(source)
    updated["source"] = "MOCK_BASELINE"
    updated["label"] = "목업 인력 기준 · 미확정 인력 시뮬레이션"
    updated["assumptions"][0] = "기준 인원과 연간 일인당 비용은 고정된 목업 데이터이며 실제 ERP 인력·인건비가 아닙니다. 기준안은 같은 인원·단가가 연중 유지된다고 가정합니다."
    return updated
