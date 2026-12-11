"""고정 기준월의 조직별 지표를 Decimal로 비교한다. 연간 전망과 섞지 않는다."""
from decimal import Decimal, localcontext

from .business import BusinessError, _identifier, _integer, _money, _object, _objects


async def monthly_metric_observation(client, basis: dict, args: dict) -> dict:
    """기존 월간 API의 실적·계획·전월 추정을 읽고 조건부 이익 영향을 계산한다."""
    if not isinstance(args, dict) or set(args) - {"organizationId", "comparison"} or "organizationId" not in args:
        raise BusinessError("INVALID_ARGUMENT", "월간 지표를 조회할 조직을 지정하세요.", 400)
    organization_id = _identifier(args["organizationId"])
    comparison = args.get("comparison", "PLAN")
    if comparison not in ("PLAN", "PREVIOUS_ESTIMATE"):
        raise BusinessError("INVALID_ARGUMENT", "계획 또는 이전 추정 비교만 지원합니다.", 400)
    params = {"masterId": _identifier(basis.get("id")), "year": _integer(basis.get("year"), 2000, 9999),
              "month": _integer(basis.get("month"), 1, 12)}
    divisions = _object(await client._request("GET", "/home/divisions", params={**params, "period": "MONTH"}))
    organizations = [row.get("organization") for row in _objects(divisions.get("columns"))
                     if str(_object(row.get("organization")).get("id")) == organization_id]
    if divisions.get("dataStatus") != "CONFIRMED":
        raise BusinessError("INCOMPLETE_BASIS", "선택 확정본의 기준월 조직을 확인하지 못했습니다.")
    if len(organizations) != 1:
        raise BusinessError("INVALID_ARGUMENT", "선택 확정본에 포함된 조직이 아닙니다.", 400)
    params["organizationId"] = organization_id
    data = _object(await client._request("GET", "/home/division-pnl", params=params))
    if data.get("dataStatus") != "CONFIRMED" or data.get("included") is not True:
        raise BusinessError("INCOMPLETE_BASIS", "선택 확정본의 조직별 월간 지표를 확인하지 못했습니다.")
    rows = _objects(data.get("values"))
    if len(rows) != 3 or {row.get("key") for row in rows} != {"REVENUE", "COST", "OP"}:
        raise BusinessError("UPSTREAM_CONTRACT", "조직별 월간 손익 항목을 확인하지 못했습니다.")
    values = []
    with localcontext() as context:
        context.prec = 220
        for row in rows:
            current, plan, previous = (_money(row.get(key)) for key in ("actual", "plan", "previousEstimate"))
            baseline = plan if comparison == "PLAN" else previous
            difference = current - baseline if current is not None and baseline is not None else None
            values.append({"key": row["key"], "actual": row.get("actual"), "plan": row.get("plan"),
                           "previousEstimate": row.get("previousEstimate"),
                           "vsPlanAmount": format(current - plan, "f") if current is not None and plan is not None else None,
                           "vsPrevEstimateAmount": format(current - previous, "f") if current is not None and previous is not None else None,
                           "profitImpactWon": format(-difference, "f") if row["key"] == "COST" and difference is not None else None})
    return {"label": "조직별 기준월 매출·영업비용·영업이익 비교", "data": {"basis": dict(basis), "period": "MONTH",
                "unit": "KRW", "organization": organizations[0], "comparison": comparison, "values": values},
            "source": {"path": "/api/v1/home/division-pnl", "params": params},
            "warnings": ["이전 추정은 전월 최신 승인 출처가 예측한 이번 기준월 값입니다. 전월 실적이나 연간 전망이 아닙니다.",
                         "영업비용의 이익 영향은 다른 매출·비용이 같다는 조건의 계산이며 실제 영업이익 차이 전체를 뜻하지 않습니다.",
                         "비교값을 제공하지 않는 서버 또는 자료에서는 차액을 미확인으로 유지합니다."]}
