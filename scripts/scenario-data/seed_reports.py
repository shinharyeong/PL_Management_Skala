#!/usr/bin/env python3
"""승인된 시나리오 보고서 틀·지표를 공개 API로 등록하고 실제 채우기·XLSX를 검증한다.

--apply 없이 네트워크·출력 파일·DB 작업을 하지 않는다. 기존 업무 틀을 수정하지 않으며
동일 SCN26 이름의 틀과 지표는 재사용한다. PDF는 --pdf로 기존 파일을 명시할 때만 실제 분석한다.
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import time
from typing import Any
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen
import uuid
import zipfile

from report_catalog import metric_payloads, monthly_version_payload, template_payloads


PREFIX = "SCN26-OTT-20261130"
API_BASE = "http://127.0.0.1:18080/api/v1"
OUTPUT = Path("/private/tmp/pl-agent-verification/scenario-2026/reports")


def encoded(value: Any) -> bytes:
    """JSON 값을 안정적인 UTF-8 바이트로 만든다.

    Args: value 직렬화 대상. Returns: 정렬된 JSON 바이트.
    Raises: TypeError 비직렬화 값. Side Effects: 없음.
    """
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode()


class Api:
    """고정 루프백 백엔드에만 접속하며 인증 토큰은 메모리에 둔다."""

    def __init__(self) -> None:
        """인증 없는 API 인스턴스를 초기화한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 없음.
        """
        self.token: str | None = None

    def call(self, method: str, path: str, body: Any = None, *, binary: bool = False,
             raw: bytes | None = None, content_type: str | None = None, request_scope: str | None = None) -> Any:
        """실제 API를 호출하며 변경 요청에는 요청별 안정적인 멱등 키를 부여한다.

        Args: method/path API 요청, body JSON, binary 바이너리 응답, raw/content_type 업로드,
            request_scope 명시 재시도의 원문 없는 별도 멱등 범위. 생략 시 기존 키를 유지한다.
        Returns: 실제 JSON 또는 바이트. Raises: HTTP·연결 오류(비밀 본문은 출력하지 않음).
        Side Effects: 선택한 API의 읽기·등록·내보내기·PDF 분석. 인증 값은 저장하지 않는다.
        """
        if not path.startswith("/") or path.startswith("//"):
            raise ValueError("INVALID_API_PATH")
        if request_scope is not None and (method in {"GET", "HEAD"} or not isinstance(request_scope, str)
                                         or re.fullmatch(r"[A-Za-z0-9:._-]{1,160}", request_scope) is None):
            raise ValueError("INVALID_REQUEST_SCOPE")
        data = raw if raw is not None else encoded(body) if body is not None else None
        request = Request(API_BASE + path, data=data, method=method)
        if self.token:
            request.add_header("Authorization", "Bearer " + self.token)
        if path == "/dev/sessions" and os.environ.get("SCENARIO_DEV_OPERATOR_ID"):
            request.add_header("X-Dev-Operator-Id", os.environ["SCENARIO_DEV_OPERATOR_ID"])
            request.add_header("X-Dev-Operator-Password", os.environ.get("SCENARIO_DEV_OPERATOR_PASSWORD", ""))
        if data is not None:
            request.add_header("Content-Type", content_type or "application/json")
        if method not in {"GET", "HEAD"}:
            source = method.encode() + path.encode() + (data or b"")
            if request_scope is not None:
                source += b"\0scope\0" + request_scope.encode()
            digest = hashlib.sha256(source).hexdigest()[:32]
            request.add_header("Idempotency-Key", PREFIX + ":" + digest)
        try:
            with urlopen(request, timeout=240) as response:
                value = response.read()
        except HTTPError as error:
            raise RuntimeError(f"HTTP_{error.code}_{path.split('?')[0]}") from None
        return value if binary else json.loads(value) if value else None

    def pages(self, path: str) -> list[dict[str, Any]]:
        """등록된 자료를 커서 끝까지 읽는다.

        Args: path 목록 API. Returns: 실제 항목 목록.
        Raises: 응답 형식·커서 반복·API 오류. Side Effects: HTTP GET만.
        """
        items, seen, cursor = [], set(), None
        for _ in range(100):
            query = {"limit": 100}
            if cursor:
                query["cursor"] = cursor
            page = self.call("GET", path + "?" + urlencode(query))
            if not isinstance(page.get("items"), list):
                raise ValueError("INVALID_LIST_RESPONSE")
            items.extend(page["items"])
            cursor = page.get("nextCursor")
            if not cursor:
                return items
            if cursor in seen:
                raise ValueError("REPEATED_CURSOR")
            seen.add(cursor)
        raise ValueError("LIST_LIMIT_REACHED")


def save_result(name: str, content: bytes, suffix: str) -> str:
    """승인된 출력 경로에 내용 해시별 결과를 생성하고 같은 내용은 재사용한다.

    Args: name 안전한 결과명, content 실제 응답, suffix 확장자.
    Returns: 저장된 절대 경로. Raises: 경로·기존 내용 불일치·파일 오류.
    Side Effects: reports 안에만 새 파일 생성. 원본·기존 결과를 덮어쓰지 않는다.
    """
    if re.fullmatch(r"[A-Za-z0-9_-]+", name) is None or suffix not in {"json", "xlsx"}:
        raise ValueError("INVALID_OUTPUT_NAME")
    if OUTPUT.is_symlink() or OUTPUT.parent.is_symlink():
        raise ValueError("OUTPUT_SYMLINK")
    OUTPUT.mkdir(mode=0o700, parents=True, exist_ok=True)
    digest = hashlib.sha256(content).hexdigest()[:16]
    target = OUTPUT / f"{name}-{digest}.{suffix}"
    if target.is_symlink():
        raise ValueError("OUTPUT_SYMLINK")
    if target.exists():
        if target.read_bytes() != content:
            raise ValueError("OUTPUT_CONTENT_MISMATCH")
    else:
        with target.open("xb") as stream:
            stream.write(content)
    return str(target)


def definition_matches(actual: dict[str, Any], expected: dict[str, Any]) -> bool:
    """서버가 부여한 틀 ID만 제외하고 저장 정의의 동일성을 검사한다.

    Args: actual 실제 정의, expected 요청 정의. Returns: 내용 일치 여부.
    Raises: 없음. Side Effects: 없음.
    """
    return {key: value for key, value in actual.items() if key != "id"} == expected


def ensure_templates(api: Api) -> dict[str, dict[str, Any]]:
    """시나리오 틀 3개와 월간 틀의 추가 버전 1개를 생성하거나 그대로 재사용한다.

    Args: api 인증된 연결. Returns: 각 틀 최신 응답.
    Raises: 이름 중복·기존 정의 불일치·API 오류. Side Effects: 부족한 시나리오 틀·버전만 등록.
    """
    existing, result = api.pages("/report/templates"), {}
    for key, payload in template_payloads(PREFIX).items():
        found = [item for item in existing if item["name"] == payload["name"]]
        if len(found) > 1:
            raise ValueError("DUPLICATE_SCENARIO_TEMPLATE")
        item = api.call("GET", f"/report/templates/{found[0]['id']}?version=1") if found else api.call("POST", "/report/templates", payload)
        if not definition_matches(item["definition"], payload["definition"]):
            raise ValueError("EXISTING_TEMPLATE_CHANGED")
        if key == "monthly_pnl":
            addition = monthly_version_payload(1, PREFIX)
            if item["latestVersion"] == 1:
                item = api.call("POST", f"/report/templates/{item['id']}/versions", addition)
            elif item["latestVersion"] == 2:
                item = api.call("GET", f"/report/templates/{item['id']}?version=2")
            else:
                raise ValueError("EXISTING_TEMPLATE_VERSION_CHANGED")
            if not definition_matches(item["definition"], addition["definition"]):
                raise ValueError("EXISTING_TEMPLATE_VERSION_CHANGED")
        elif item["latestVersion"] != 1:
            raise ValueError("EXISTING_TEMPLATE_VERSION_CHANGED")
        result[key] = item
    return result


def ensure_metrics(api: Api) -> dict[str, dict[str, Any]]:
    """시나리오 SQL 지표 2개를 기존 코드와 대조하여 등록한다.

    Args: api 인증된 연결. Returns: 지표별 실제 API 응답.
    Raises: 코드 중복·설명 불일치·SQL 검증 실패. Side Effects: 없는 지표만 API 등록.
    """
    existing, result = api.pages("/report/metrics"), {}
    for key, payload in metric_payloads(PREFIX.replace("-", "_")).items():
        payload["name"] = PREFIX + " · " + payload["name"]
        found = [item for item in existing if item["code"] == payload["code"]]
        if len(found) > 1:
            raise ValueError("DUPLICATE_SCENARIO_METRIC")
        item = found[0] if found else api.call("POST", "/report/metrics", payload)
        if item["name"] != payload["name"] or item.get("description") != payload.get("description"):
            raise ValueError("EXISTING_METRIC_CHANGED")
        result[key] = item
    return result


def validate_data(data: dict[str, Any], blocks: list[dict[str, Any]], base: dict[str, int]) -> None:
    """실제 AI 데이터 응답의 확정 출처·기간·블록 순서를 확인한다.

    Args: data 실제 API 응답, blocks 요청 블록, base 요청 연월. Returns: 없음.
    Raises: 출처·순서 불일치 또는 블록 오류. Side Effects: 없음; 빈 행을 임의 값으로 채우지 않는다.
    """
    source = data.get("source") or {}
    if data.get("dataStatus") != "CONFIRMED" or source.get("year") != base["year"] or source.get("month") != base["month"]:
        raise ValueError("UNCONFIRMED_OR_DIFFERENT_REPORT_SOURCE")
    if source.get("version") != f"master-{base['year']}-{base['month']:02d}":
        raise ValueError("DIFFERENT_REPORT_VERSION")
    returned = data.get("blocks")
    if not isinstance(returned, list) or [item.get("id") for item in returned] != [item["id"] for item in blocks]:
        raise ValueError("REPORT_BLOCK_MISMATCH")
    if any(item.get("error") for item in returned):
        raise ValueError("REPORT_BLOCK_ERROR")
    for requested, item in zip(blocks, returned):
        if requested.get("metricId") and not isinstance(item.get("table"), dict):
            raise ValueError("METRIC_SQL_NOT_EXECUTED")


def verify_reports(api: Api, templates: dict[str, Any], metrics: dict[str, Any], base: dict[str, int]) -> dict[str, Any]:
    """실제 백엔드→AI 채우기와 XLSX 다운로드 결과를 확인하고 저장한다.

    Args: api 인증 연결, templates/metrics 실제 등록 결과, base 확정 연월.
    Returns: 실제 출력 파일 경로·검증 범위. Raises: 출처·ZIP·HTTP 오류.
    Side Effects: 읽기 API POST와 승인 출력 경로에 실제 응답만 저장. 모델 답변·금액을 위조하지 않는다.
    """
    outputs = {}
    for key, template in templates.items():
        blocks = template["definition"]["blocks"]
        filled = api.call("POST", "/report/data", {"base": base, "blocks": blocks})
        data_path = save_result(key + "-data", encoded(filled), "json")
        validate_data(filled, blocks, base)
        workbook = api.call("POST", "/report/export", {"templateId": template["id"], "version": template["version"], "period": base, "format": "XLSX"}, binary=True)
        with zipfile.ZipFile(io.BytesIO(workbook)) as archive:
            names = archive.namelist()
            if "xl/workbook.xml" not in names or not any(name.startswith("xl/worksheets/sheet") for name in names) or archive.testzip() is not None:
                raise ValueError("INVALID_XLSX")
        outputs[key] = {"data": data_path, "xlsx": save_result(key, workbook, "xlsx"), "source": filled["source"],
                        "validation": "실제 확정 출처·블록 순서·XLSX 구조 확인. 셀별 전수 대사는 별도 필요"}
    if metrics:
        metric_blocks = [{"id": key, "kind": "table", "metricId": item["id"]} for key, item in metrics.items()]
        metric_data = api.call("POST", "/report/data", {"base": base, "blocks": metric_blocks})
        outputs["metrics"] = {"data": save_result("metric-data", encoded(metric_data), "json")}
        validate_data(metric_data, metric_blocks, base)
    return outputs


def verify_pdf(api: Api, path: Path) -> dict[str, Any]:
    """사용자가 명시한 기존 PDF를 실제 추출 API로 보내고 완료 결과만 보관한다.

    Args: api 인증 연결, path 기존 PDF. Returns: 실제 PDF 작업 응답.
    Raises: 파일·크기·HTTP·분석 실패 또는 시간 초과. Side Effects: 실제 PDF 업로드·분석 작업 생성·결과 파일 저장.
    """
    content = path.read_bytes()
    if not content.startswith(b"%PDF-") or not 0 < len(content) <= 30 * 1024 * 1024:
        raise ValueError("INVALID_PDF")
    digest = hashlib.sha256(content).hexdigest()
    prior = list(OUTPUT.glob("pdf-" + digest[:16] + "-*.json")) if OUTPUT.exists() else []
    if prior:
        if len(prior) != 1:
            raise ValueError("PDF_JOB_RECEIPT_AMBIGUOUS")
        job = api.call("GET", "/report/pdf-jobs/" + str(json.loads(prior[0].read_bytes())["id"]))
    else:
        boundary = "scenario" + uuid.uuid4().hex
        raw = (f'--{boundary}\r\nContent-Disposition: form-data; name="maskNumbers"\r\n\r\ntrue\r\n'
               f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{PREFIX}.pdf"\r\nContent-Type: application/pdf\r\n\r\n').encode() + content + f"\r\n--{boundary}--\r\n".encode()
        job = api.call("POST", "/report/pdf-jobs", raw=raw, content_type="multipart/form-data; boundary=" + boundary)
        save_result("pdf-" + digest[:16], encoded({"id": job["id"], "sha256": digest}), "json")
    for _ in range(60):
        if job["status"] in {"SUCCEEDED", "FAILED"}:
            break
        time.sleep(2)
        job = api.call("GET", "/report/pdf-jobs/" + str(job["id"]))
    save_result("pdf-result-" + digest[:16], encoded(job), "json")
    if job["status"] != "SUCCEEDED" or not isinstance(job.get("definition"), dict):
        raise ValueError("PDF_EXTRACTION_NOT_SUCCEEDED")
    return job


def validate_pdf_definition(job: dict[str, Any]) -> dict[str, Any]:
    """완료된 실제 추출 정의가 현재 채우기·내보내기 지원 범위인지 확인한다.

    Args: job 실제 SUCCEEDED 작업. Returns: 수정하지 않은 원본 definition.
    Raises: 실패 작업·빈/중복 ID·미지원 블록·형식 오류. Side Effects: 없음; needs_review를 삭제하지 않는다.
    """
    definition = job.get("definition")
    if job.get("status") != "SUCCEEDED" or not isinstance(definition, dict):
        raise ValueError("PDF_EXTRACTION_NOT_SUCCEEDED")
    version, name, blocks = definition.get("schema_version"), definition.get("name"), definition.get("blocks")
    if (type(version) is not int or version < 1 or not isinstance(name, str) or not 1 <= len(name.strip()) <= 120
            or not isinstance(blocks, list) or not 1 <= len(blocks) <= 500 or len(encoded(definition)) > 1_000_000):
        raise ValueError("PDF_DEFINITION_INVALID")
    # fill_report에 처리 분기가 없는 list 등은 내용을 없애거나 paragraph로 바꿔 저장하지 않는다.
    supported = {"title", "paragraph", "footnote", "table", "spec_table", "chart", "numbercard",
                 "explist", "query", "breakdown", "metric_table"}
    seen = set()
    for block in blocks:
        if not isinstance(block, dict) or not isinstance(block.get("id"), str) or not 1 <= len(block["id"].strip()) <= 64:
            raise ValueError("PDF_BLOCK_ID_INVALID")
        if block["id"] in seen:
            raise ValueError("PDF_BLOCK_ID_DUPLICATE")
        seen.add(block["id"])
        if block.get("kind") not in supported:
            raise ValueError("PDF_BLOCK_KIND_NOT_SUPPORTED_BY_FILL")
    return definition


def ensure_pdf_template(api: Api, job: dict[str, Any], base: dict[str, int]) -> dict[str, Any]:
    """원본 AI 정의를 보존하고 실제 PDF 작업에 연결된 네 번째 보고서 틀을 등록한다.

    Args: api 인증 연결, job 실제 추출 작업, base 채우기 검증할 확정 연월.
    Returns: 등록/재사용 틀·출처 연결·확인 필요 항목·실제 데이터 검증 영수증.
    Raises: 미지원/실패 블록·기존 이름/내용/버전/연결 증거 충돌·API 오류.
    Side Effects: 실제 조회 후 부족한 틀 한 건만 sourcePdfJobId로 등록하고 승인 reports에 원본·영수증 저장.
    """
    definition = validate_pdf_definition(job)
    job_id = str(job["id"])
    if not job_id.isdigit():
        raise ValueError("PDF_JOB_ID_INVALID")
    original_path = save_result("pdf-definition-" + job_id, encoded(definition), "json")
    filled = api.call("POST", "/report/data", {"base": base, "blocks": definition["blocks"]})
    data_path = save_result("pdf-preflight-data-" + job_id, encoded(filled), "json")
    validate_data(filled, definition["blocks"], base)
    if any(not any(key in block for key in ("text", "rows", "table", "cards")) for block in filled["blocks"]):
        raise ValueError("PDF_BLOCK_FILL_OUTPUT_MISSING")
    name = PREFIX + " PDF 추출 손익 검토"
    payload = {"name": name, "definition": definition, "sourcePdfJobId": job_id}
    existing = [item for item in api.pages("/report/templates") if item["name"] == name]
    if len(existing) > 1:
        raise ValueError("DUPLICATE_PDF_SCENARIO_TEMPLATE")
    expected_hash = hashlib.sha256(encoded(definition)).hexdigest()
    if existing:
        template = api.call("GET", "/report/templates/" + str(existing[0]["id"]) + "?version=1")
        proofs = list(OUTPUT.glob("pdf-template-link-" + job_id + "-*.json"))
        if len(proofs) != 1:
            raise ValueError("EXISTING_PDF_TEMPLATE_LINK_UNVERIFIABLE")
        proof = json.loads(proofs[0].read_bytes())
        if (str(proof.get("templateId")) != str(template["id"]) or proof.get("sourcePdfJobId") != job_id
                or proof.get("originalDefinitionSha256") != expected_hash):
            raise ValueError("EXISTING_PDF_TEMPLATE_LINK_MISMATCH")
    else:
        template = api.call("POST", "/report/templates", payload)
    saved_definition = template.get("definition") or {}
    # 저장 서비스의 id/name 정규화만 허용하고 원문·배치·needs_review를 포함한 나머지는 전부 대조한다.
    stripped_original = {key: value for key, value in definition.items() if key not in {"id", "name"}}
    stripped_saved = {key: value for key, value in saved_definition.items() if key not in {"id", "name"}}
    if (template.get("name") != name or template.get("version") != 1 or template.get("latestVersion") != 1
            or saved_definition.get("name") != name or stripped_original != stripped_saved):
        raise ValueError("PDF_TEMPLATE_DEFINITION_CHANGED")
    proof = {"templateId": str(template["id"]), "version": 1, "sourcePdfJobId": job_id,
             "originalDefinitionSha256": expected_hash,
             "linkVerification": "생성 API의 sourcePdfJobId 입력 및 성공 응답. 조회 DTO가 연결 ID를 반환하지 않아 재실행은 이 영수증과 동일 정의를 대조함"}
    proof_path = save_result("pdf-template-link-" + job_id, encoded(proof), "json")
    review = [{"id": block["id"], "needs_review": block["needs_review"]}
              for block in definition["blocks"] if block.get("needs_review")]
    missing = [{"id": block["id"], "why": block.get("why")} for block in filled["blocks"] if block.get("missing")]
    return {"template": template, "sourcePdfJobId": job_id, "originalDefinition": original_path,
            "linkReceipt": proof_path, "preflightData": data_path, "needsReview": review,
            "missingData": missing, "status": "REGISTERED_REVIEW_REQUIRED" if review or missing else "REGISTERED"}


def main() -> int:
    """명시된 승인 실행에서만 보고서 등록·실조회·다운로드 검증을 수행한다.

    Args: --apply 필수, --planner-email/--year/--month, 선택 --pdf/--register-pdf-template/--pdf-only.
    Returns: 성공 0, 실패 1. Raises: CLI 형식 오류. Side Effects: API 등록과 reports 출력만; 직접 DB 연결 없음.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true", required=True)
    parser.add_argument("--planner-email", default="kim.plan@sk.com")
    parser.add_argument("--year", type=int, default=2026)
    parser.add_argument("--month", type=int, default=12)
    parser.add_argument("--pdf", type=Path)
    parser.add_argument("--register-pdf-template", action="store_true")
    parser.add_argument("--pdf-only", action="store_true")
    args = parser.parse_args()
    if not 2000 <= args.year <= 9999 or not 1 <= args.month <= 12:
        parser.error("유효한 연월이 필요합니다.")
    if (args.register_pdf_template or args.pdf_only) and not args.pdf:
        parser.error("PDF 등록/단독 검증에는 --pdf 경로가 필요합니다.")
    api, receipt = Api(), {"prefix": PREFIX, "base": {"year": args.year, "month": args.month}}
    try:
        session = api.call("POST", "/dev/sessions", {"email": args.planner_email})
        api.token = session["token"]
        if not args.pdf_only:
            receipt["templates"] = ensure_templates(api)
            receipt["metrics"] = ensure_metrics(api)
            save_result("registration", encoded(receipt), "json")
            receipt["verification"] = verify_reports(api, receipt["templates"], receipt["metrics"], receipt["base"])
        if args.pdf:
            receipt["pdf"] = verify_pdf(api, args.pdf)
            if args.register_pdf_template:
                receipt["pdfTemplate"] = ensure_pdf_template(api, receipt["pdf"], receipt["base"])
                receipt["pdfVerification"] = verify_reports(api, {"pdf_extracted": receipt["pdfTemplate"]["template"]}, {}, receipt["base"])
        needs_review = receipt.get("pdfTemplate", {}).get("status") == "REGISTERED_REVIEW_REQUIRED"
        receipt["status"] = "VERIFIED_REVIEW_REQUIRED" if needs_review else "VERIFIED"
        manual_count, pdf_count = (0 if args.pdf_only else 3), (1 if args.register_pdf_template else 0)
        print(f"SCENARIO_REPORT verified manual_templates={manual_count} actual_pdf_templates={pdf_count} review_required={needs_review}")
        return 0
    except Exception as error:
        receipt["status"] = "FAILED"
        receipt["error"] = str(error) if isinstance(error, (ValueError, RuntimeError)) else type(error).__name__
        print("SCENARIO_REPORT failed=" + receipt["error"])
        return 1
    finally:
        if api.token:
            save_result("receipt", encoded(receipt), "json")
            try:
                api.call("DELETE", "/auth/session")
            except Exception:
                pass


if __name__ == "__main__":
    raise SystemExit(main())
