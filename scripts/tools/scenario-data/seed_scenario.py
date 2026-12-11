"""승인된 2026 시나리오를 기존 이력 보존·실제 업무 API로 추가한다. --apply에서만 실행한다."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess
import tarfile
import io
import time
from urllib.parse import urlencode, urlsplit
import urllib.request
import urllib.error
import uuid

from dotenv import dotenv_values
import psycopg
from psycopg.rows import dict_row
import scenario_model as model
import evidence_workbook
from report_catalog import classification_payload

ROOT = Path(__file__).resolve().parents[3]
WORK = Path('/private/tmp/pl-agent-verification/scenario-2026')
BASE = 'http://127.0.0.1:18080/api/v1'
KUBE = ['kubectl', '--kubeconfig', str(Path.home() / '.kube/p1-2.yaml'), '-n', 'p1-2']


def call(method: str, path: str, token: str | None = None, body: dict | None = None,
         payload: bytes | None = None, content_type: str | None = None) -> dict | list | None:
    """단일 업무 API를 호출하며 변경 재시도는 자동 실행하지 않는다.

    Args: HTTP 메서드·경로·인증과 JSON 또는 원시 본문.
    Returns: 응답 JSON 또는 빈 값.
    Raises: RuntimeError: HTTP 실패. 인증값은 오류에 포함하지 않는다.
    Side Effects: method에 따른 승인된 API 조회·변경.
    """
    data = payload if payload is not None else json.dumps(body, ensure_ascii=False).encode() if body is not None else None
    req = urllib.request.Request(BASE + path, data=data, method=method)
    if token:
        req.add_header('Authorization', 'Bearer ' + token)
    if data is not None:
        req.add_header('Content-Type', content_type or 'application/json')
    if method != 'GET':
        req.add_header('Idempotency-Key', str(uuid.uuid4()))
    try:
        with urllib.request.urlopen(req, timeout=300) as response:
            raw = response.read()
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as error:
        raise RuntimeError(f'{method} {path} HTTP {error.code}: ' + error.read().decode(errors='replace')[:1200]) from None


def connect(readonly: bool = True) -> psycopg.Connection:
    """기존 SSL RDS 터널에만 연결한다.

    Args: readonly: 기본 읽기 전용, 명시된 기반 데이터 준비만 쓰기 허용.
    Returns: dict row PostgreSQL 연결.
    Raises: ValueError/psycopg.Error: 대상 또는 연결 오류.
    Side Effects: 기존 DB 연결. 비밀번호 출력·파일 생성 없음.
    """
    config = dotenv_values(ROOT / 'backend/.env')
    url = urlsplit(config['DB_URL'].removeprefix('jdbc:'))
    if (url.hostname, url.port, url.path) != ('127.0.0.1', 25432, '/p1_2'):
        raise ValueError('UNEXPECTED_DATABASE_TARGET')
    return psycopg.connect(host=url.hostname, port=url.port, dbname='p1_2', user=config['DB_USERNAME'],
        password=config['DB_PASSWORD'], sslmode='require', row_factory=dict_row, connect_timeout=10,
        options='-c statement_timeout=30000 -c lock_timeout=5000 -c default_transaction_read_only=' + ('on' if readonly else 'off'))


def checkpoint(key: str, value: object) -> None:
    """승인된 경로의 재개용 manifest에 비밀 없는 결과를 기록한다.

    Args: 항목명과 JSON 직렬화 가능한 값.
    Returns: 없음.
    Raises: OSError: 기록 실패.
    Side Effects: WORK/manifest.json 갱신. 기존 항목은 유지한다.
    """
    WORK.mkdir(parents=True, exist_ok=True)
    path = WORK / 'manifest.json'
    state = json.loads(path.read_text()) if path.exists() else {'label': model.LABEL}
    state[key] = value
    path.write_text(json.dumps(state, ensure_ascii=False, indent=2, default=str))
    os.chmod(path, 0o600)


def snapshot() -> dict:
    """기존 확정·원본 재무·소명 이력의 행 해시를 수집한다.

    Args: 없음.
    Returns: 테이블별 행 ID와 SHA256.
    Raises: psycopg.Error: 조회 오류.
    Side Effects: DB 읽기만.
    """
    result = {}
    with connect() as db:
        for table in ('financial_line', 'financial_value', 'master_version', 'master_source', 'annual_master', 'annual_master_source', 'review_explanation'):
            rows = db.execute(f'SELECT to_jsonb(t)::text AS value FROM {table} t ORDER BY to_jsonb(t)::text').fetchall()
            result[table] = {'count': len(rows), 'rowHashes': [hashlib.sha256(r['value'].encode()).hexdigest() for r in rows]}
    return result


def provision() -> None:
    """신규 8조직과 시나리오 요청대상을 추가한다. 기존 이름·코드는 수정하지 않는다.

    Args: 없음.
    Returns: 없음.
    Raises: RuntimeError/psycopg.Error: snapshot 선행조건·충돌 실패.
    Side Effects: 새 organization/app_user/request_target만 트랜잭션 추가.
    """
    state_path = WORK / 'manifest.json'
    state = json.loads(state_path.read_text()) if state_path.exists() else {}
    if 'before' not in state:
        checkpoint('before', snapshot())
    with connect(False) as db:
        db.execute("SELECT pg_advisory_xact_lock(hashtext(%s))", (model.LABEL,))
        if db.execute('SELECT count(*) AS n FROM master_source WHERE plan_submission_id IS NULL').fetchone()['n']:
            raise RuntimeError('PLAN_SNAPSHOT_REQUIRED')
        for code, name in model.ORGS:
            found = db.execute('SELECT id,name FROM organization WHERE code=%s', (code,)).fetchone()
            if found and found['name'] != name:
                raise RuntimeError('ORGANIZATION_NAME_COLLISION')
            if not found:
                db.execute('INSERT INTO organization(code,name) VALUES (%s,%s)', (code, name))
            oid = db.execute('SELECT id FROM organization WHERE code=%s', (code,)).fetchone()['id']
            if not db.execute("SELECT id FROM app_user WHERE organization_id=%s AND role='ORG_MANAGER' AND active", (oid,)).fetchone():
                db.execute("INSERT INTO app_user(email,name,role,organization_id) VALUES (%s,%s,'ORG_MANAGER',%s)",
                    (f'scn26-{code.lower()}@example.invalid', f'{name} 시나리오 담당', oid))
            db.execute("""INSERT INTO request_target(request_id,organization_id,selected,excluded)
                SELECT r.id,%s,true,false FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id
                WHERE p.year=2026 AND (r.type='ANNUAL_PLAN' OR r.month BETWEEN 8 AND 11)
                ON CONFLICT (request_id,organization_id) DO NOTHING""", (oid,))
    checkpoint('provisioned', True)


def session(email: str) -> str:
    """선택한 개발 계정으로 로컬 세션을 연다.

    Args: DB에서 검증한 계정 email.
    Returns: 메모리 전용 토큰.
    Raises: RuntimeError: 인증 실패.
    Side Effects: 인증 세션 생성. 외부 메일 발송 없음.
    """
    return call('POST', '/dev/sessions', body={'email': email})['token']


def context() -> tuple[str, dict, dict]:
    """기획팀 및 조직 계정과 조직 ID를 조회한다.

    Args: 없음.
    Returns: 기획팀토큰, 조직토큰, 조직ID 매핑.
    Raises: RuntimeError: 계정 누락·인증 실패.
    Side Effects: 조회·로컬 인증 세션 생성.
    """
    with connect() as db:
        planner = db.execute("SELECT email FROM app_user WHERE role='PLANNER' AND active ORDER BY id LIMIT 1").fetchone()['email']
        rows = db.execute("SELECT o.code,o.id,u.email FROM organization o JOIN app_user u ON u.organization_id=o.id WHERE u.active AND u.role='ORG_MANAGER' ORDER BY u.id").fetchall()
    wanted = dict(model.ORGS)
    rows = {r['code']: r for r in rows if r['code'] in wanted}
    return session(planner), {c: session(r['email']) for c, r in rows.items()}, {c: r['id'] for c, r in rows.items()}


def request_for(planner: str, orgs: dict, month: int) -> dict:
    """기존 2026 요청을 재사용하고 없는 12월 요청만 생성한다.

    Args: 기획팀토큰, 조직ID, 월(0=연간계획).
    Returns: 제출요청.
    Raises: RuntimeError: API 실패.
    Side Effects: 없는 요청 생성. 외부 메시지 전송 없음.
    """
    requests = call('GET', '/submission-requests?limit=100', planner)['items']
    kind = 'MONTHLY_ACTUAL' if month else 'ANNUAL_PLAN'
    found = next((r for r in requests if r['year'] == 2026 and r['type'] == kind and r.get('month') == (month or None)), None)
    if found:
        return found
    result = call('POST', '/submission-requests', planner, {'type': kind, 'year': 2026, 'month': month or None,
        'dueAt': '2027-01-08T09:00:00+09:00', 'message': f'[{model.LABEL}] 합성 업무 시나리오 제출 요청입니다. 실제 결산 자료가 아닙니다.', 'organizationIds': list(orgs.values())})
    return result.get('request', result)


def multipart(filename: str, payload: bytes, content_type: str) -> tuple[bytes, str]:
    """업무 API용 단일 파일 multipart를 만든다.

    Args: 파일명·원시값·MIME.
    Returns: 본문·multipart MIME.
    Raises: ValueError: 파일명 제어문자.
    Side Effects: 없음.
    """
    if any(c in filename for c in '\r\n"'):
        raise ValueError('INVALID_FILENAME')
    boundary = 'scn26-' + uuid.uuid4().hex
    raw = (f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: {content_type}\r\n\r\n').encode() + payload + f'\r\n--{boundary}--\r\n'.encode()
    return raw, 'multipart/form-data; boundary=' + boundary


def sync_storage() -> None:
    """로컬 새 객체만 운영 PVC로 복사한 후 SHA256을 대조한다.

    Args: 없음.
    Returns: 없음.
    Raises: RuntimeError/CalledProcessError: 기존객체충돌·복사·검증 실패.
    Side Effects: 운영 /data/storage에 신규 객체 추가. 기존 다른 객체 삭제 없음.
    """
    storage = WORK / 'storage'
    files = sorted(p for p in storage.rglob('*') if p.is_file())
    if not files:
        return
    state_file = WORK / 'manifest.json'
    verified = json.loads(state_file.read_text()).get('storageObjects', {}) if state_file.exists() else {}
    hashes = {str(p.relative_to(storage)): hashlib.sha256(p.read_bytes()).hexdigest() for p in files}
    if any(key in verified and verified[key] != digest for key, digest in hashes.items()):
        raise RuntimeError('IMMUTABLE_LOCAL_STORAGE_CHANGED')
    added = [p for p in files if str(p.relative_to(storage)) not in verified]
    buffer = io.BytesIO()
    with tarfile.open(fileobj=buffer, mode='w') as archive:
        for path in added:
            archive.add(path, arcname=str(path.relative_to(storage)), recursive=False)
    if added:
        subprocess.run(KUBE + ['exec', '-i', 'deployment/backend', '--', 'tar', '-xk', '-C', '/data/storage'],
            input=buffer.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
    checks = ''.join(digest + '  ' + key + '\n' for key, digest in hashes.items())
    result = subprocess.run(KUBE + ['exec', '-i', 'deployment/backend', '--', 'sh', '-c', 'cd /data/storage && sha256sum -c -'],
        input=checks.encode(), stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError('PRODUCTION_STORAGE_CHECK_FAILED')
    checkpoint('storageObjects', hashes)
    checkpoint('storageFilesVerified', len(files))


def org_items(data: dict) -> list[dict]:
    """검토 API의 월 그룹을 평탄화한다.

    Args: 조직 검토목록 응답.
    Returns: 월·구분을 가진 항목목록.
    Raises: KeyError: 잘못된 응답.
    Side Effects: 없음.
    """
    if 'items' in data:
        return data['items']
    return [{**item, 'month': month['month'], 'scenario': month['scenario']} for group in data['groups'] for month in group['months'] for item in month['items']]


def reconcile_classifications(sid: str, planner: str, code: str, revised: bool) -> None:
    """승인 뒤 중단된 경우에도 이 합성 제출본의 분류만 누락 복구한다.

    Args: 승인본ID, 기획 인증, 조직, 수정 여부.
    Returns: 없음.
    Raises: RuntimeError/psycopg.Error: 조회·분류 API 오류.
    Side Effects: 현재 합성 소명에 없는 분류만 실제 API로 저장한다.
    """
    category_response = call('GET', '/report/explanation-categories', planner)
    categories = category_response if isinstance(category_response, list) else category_response['items']
    with connect() as db:
        rows = db.execute("""SELECT e.id,i.month,i.scenario,r.name,c.category_id FROM review_item i
            JOIN report_item r ON r.id=i.report_item_id
            JOIN review_explanation e ON e.review_item_id=i.id AND e.round=i.current_round
            LEFT JOIN explanation_classification c ON c.review_explanation_id=e.id
            WHERE i.submission_id=%s AND i.active AND e.verdict='ACCEPTED' AND e.answer LIKE %s""",
            (sid, '%' + model.LABEL + '%')).fetchall()
    for row in rows:
        _, key = model.explanation(code, row['name'], row['month'], row['scenario'], revised)
        payload = classification_payload(key, categories)
        if payload and str(row['category_id']) != str(payload['categoryId']):
            call('PUT', f"/report/explanations/{row['id']}/classification", planner, payload)


def validate_pending_replacements(pending: list[dict], request_id: str | int,
                                  organization_id: int, month: int) -> list[str]:
    """사전 원본 영수증과 일치하는 11월 기존 대기 제출 두 건만 대체 대상으로 허용한다.

    Args: pending 이번 조직·요청의 다른 PENDING 목록, request_id 요청 ID,
        organization_id 조직 ID, month 시나리오 마감월.
    Returns: 전체 사전 검증을 통과한 제출 ID 목록. 대상이 없으면 빈 목록.
    Raises: RuntimeError: 미허용 제출·기간·영수증·원천 해시·상태·조직·요청 불일치.
        psycopg.Error: 읽기 조회 실패.
    Side Effects: 승인된 원본 영수증과 읽기 전용 DB만 조회한다. 하나라도 다르면 반려 API 전에 중단한다.
    """
    if not pending:
        return []
    identifiers = [str(item['id']) for item in pending]
    if month != 11 or len(set(identifiers)) != len(identifiers) \
            or not set(identifiers).issubset({'57', '58'}) \
            or any(item.get('status') != 'PENDING' for item in pending):
        raise RuntimeError('UNAUTHORIZED_PENDING_REPLACEMENT')
    try:
        receipt = json.loads((WORK / 'original-submissions.json').read_text())
        originals = {str(row['id']): row for row in receipt['rows']}
        if receipt.get('maxId') != 58 or receipt.get('count') != 58 or len(receipt['rows']) != 58 \
                or set(originals) != {str(identifier) for identifier in range(1, 59)}:
            raise ValueError('INVALID_ORIGINAL_RECEIPT')
        for identifier in identifiers:
            original = originals[identifier]
            digest = original.get('source_sha256')
            if original.get('status') != 'PENDING' or not isinstance(digest, str) or len(digest) != 64 \
                    or any(character not in '0123456789abcdef' for character in digest) \
                    or not isinstance(original.get('source_object_key'), str) or not original['source_object_key']:
                raise ValueError('INVALID_ORIGINAL_RECEIPT')
    except (OSError, ValueError, TypeError, KeyError):
        raise RuntimeError('ORIGINAL_PENDING_RECEIPT_REQUIRED') from None
    with connect() as db:
        rows = db.execute("""SELECT s.id,s.status,s.source_sha256,s.source_object_key,
                                    s.request_id,s.organization_id,p.year,r.month,r.type
                               FROM submission s JOIN submission_request r ON r.id=s.request_id
                               JOIN annual_plan p ON p.id=r.annual_plan_id
                              WHERE s.id=ANY(%s)""", ([int(identifier) for identifier in identifiers],)).fetchall()
    if len(rows) != len(identifiers) or {str(row['id']) for row in rows} != set(identifiers):
        raise RuntimeError('ORIGINAL_PENDING_SOURCE_CHANGED')
    for row in rows:
        original = originals[str(row['id'])]
        if row['status'] != 'PENDING' or row['year'] != 2026 or row['month'] != 11 \
                or row['type'] != 'MONTHLY_ACTUAL' or str(row['request_id']) != str(request_id) \
                or row['organization_id'] != organization_id \
                or any(row[key] != original[key] for key in ('source_sha256', 'source_object_key')):
            raise RuntimeError('ORIGINAL_PENDING_SOURCE_CHANGED')
    return identifiers


def complete_submission(planner: str, token: str, request: dict, code: str, oid: int, month: int, revised: bool) -> str:
    """새 파일을 검증·소명·제출·수락·확정하며 이전 제출본은 보존한다.

    Args: 기획/조직 인증, 요청·조직·월·수정여부.
    Returns: 승인된 submission ID.
    Raises: RuntimeError: 파싱·검증·상태전이 실패.
    Side Effects: 실제 업무 API·승인된 임시파일·PVC 신규파일 추가.
    """
    local_filename = f'{model.LABEL}_{code}_{month:02d}_v{2 if revised else 1}.xlsx'
    filename = f'{code}_2026-{month:02d}.xlsx' if month else f'{code}_2026-PLAN.xlsx'
    content = model.workbook_bytes(code, month, revised)
    source_sha256 = hashlib.sha256(content).hexdigest()
    query = urlencode({'requestId': request['id'], 'organizationId': oid, 'limit': 100})
    existing = call('GET', '/submissions?' + query, planner)['items']
    with connect() as db:
        found = db.execute('SELECT id,status FROM submission WHERE request_id=%s AND organization_id=%s AND source_sha256=%s ORDER BY id DESC LIMIT 1', (request['id'], oid, source_sha256)).fetchone()
    if found and found['status'] == 'APPROVED':
        reconcile_classifications(str(found['id']), planner, code, revised)
        return str(found['id'])
    if found and found['status'] == 'REJECTED':
        raise RuntimeError('IDENTICAL_SCENARIO_SOURCE_WAS_REJECTED')
    pending = [old for old in existing if old['status'] == 'PENDING'
               and (not found or str(old['id']) != str(found['id']))]
    for old_id in validate_pending_replacements(pending, request['id'], oid, month):
        detail = call('GET', f'/submissions/{old_id}', planner)
        if detail['status'] != 'PENDING':
            raise RuntimeError('ORIGINAL_PENDING_STATE_CHANGED')
        call('POST', f'/submissions/{old_id}/decisions', planner, {'expectedStateToken': detail['stateToken'], 'decision': 'REJECT', 'comment': f'[{model.LABEL}] 합성 시나리오 새 제출본으로 검토를 이어갑니다. 기존 원본·회신은 이력으로 보존합니다.'})
    if found:
        sid = str(found['id'])
    else:
        path = WORK / 'workbooks' / local_filename
        path.parent.mkdir(exist_ok=True)
        path.write_bytes(content)
        raw, mime = multipart(filename, content, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
        sid = str(call('POST', f"/submission-requests/{request['id']}/submissions", token, payload=raw, content_type=mime)['id'])
    for _ in range(120):
        detail = call('GET', f'/submissions/{sid}', token)
        status = (detail.get('parsingJob') or {}).get('status')
        if status not in ('QUEUED', 'RUNNING'):
            break
        time.sleep(.5)
    if status != 'SUCCEEDED':
        raise RuntimeError('PARSING_FAILED ' + sid + ' ' + json.dumps(detail.get('parsingJob'), ensure_ascii=False))
    if detail['status'] == 'DRAFT':
        call('POST', f'/submissions/{sid}/validation', token, {'expectedStateToken': detail['stateToken']})
        items = org_items(call('GET', f'/review-items?view=ORG&submissionId={sid}', token))
        for item in items:
            answer, _ = model.explanation(code, item['name'], item['month'], item['scenario'], revised)
            if item.get('answerState') == 'EMPTY':
                current = call('GET', f"/review-items/{item['reviewItemId']}", token)
                call('PUT', f"/review-items/{item['reviewItemId']}/answer", token, {'expectedStateToken': current['stateToken'], 'answer': answer})
            if item['scenario'] == 'ACTUAL' and item['month'] == month and (
                    (code == 'F1000' and item['name'] == '제휴상품' and month >= 9)
                    or (code, item['name'], month) in model.CASES):
                current = call('GET', f"/review-items/{item['reviewItemId']}", token)
                attachments = call('GET', f"/review-items/{item['reviewItemId']}/attachments", token)['items']
                if attachments:
                    continue
                evidence = evidence_workbook.build(code, item['name'], month, revised)
                raw, mime = multipart(f'{code}-2026-{month:02d}-evidence.xlsx', evidence,
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                path = f"/review-items/{item['reviewItemId']}/attachments?" + urlencode({'expectedStateToken': current['stateToken']})
                call('POST', path, token, payload=raw, content_type=mime)
        detail = call('GET', f'/submissions/{sid}', token)
        call('POST', f'/submissions/{sid}/submit', token, {'expectedStateToken': detail['stateToken'], 'replyMessage': f'[{model.LABEL}] 합성 시나리오 · 원본 계약/정산 내역과 계획 단위를 대조했습니다.'})
    detail = call('GET', f'/submissions/{sid}', planner)
    with connect() as db:
        rows = db.execute("""SELECT i.id,i.month,i.scenario,r.name FROM review_item i
            JOIN report_item r ON r.id=i.report_item_id
            WHERE i.submission_id=%s AND i.active AND EXISTS (
                SELECT 1 FROM review_explanation e WHERE e.review_item_id=i.id
                AND e.round=i.current_round AND e.verdict='PENDING' AND e.answer IS NOT NULL)
            ORDER BY i.id""", (sid,)).fetchall()
    classifications = []
    categories_raw = call('GET', '/report/explanation-categories', planner)
    categories = categories_raw if isinstance(categories_raw, list) else categories_raw['items']
    for row in rows:
        item_id = row['id']
        current = call('GET', f'/review-items/{item_id}', planner)
        answers = current.get('explanations', [])
        latest = answers[-1] if answers else None
        if latest and latest.get('verdict') == 'PENDING' and latest.get('answer'):
            note = model.review_note(code, row['name'], row['month'], row['scenario'], revised)
            call('POST', f'/review-items/{item_id}/decisions', planner, {'expectedStateToken': current['stateToken'], 'verdict': 'ACCEPT', 'note': note})
            _, category = model.explanation(code, row['name'], row['month'], row['scenario'], revised)
            classifications.append((latest['id'], category))
    detail = call('GET', f'/submissions/{sid}', planner)
    sync_storage()
    call('POST', f'/submissions/{sid}/decisions', planner, {'expectedStateToken': detail['stateToken'], 'decision': 'APPROVE', 'comment': f'[{model.LABEL}] 합성 금액·소명·계획 비교 검토 완료. 이전 승인본은 보존합니다.'})
    for eid, key in classifications:
        payload = classification_payload(key, categories)
        if payload:
            call('PUT', f'/report/explanations/{eid}/classification', planner, payload)
    checkpoint(local_filename, sid)
    print(json.dumps({'code': code, 'month': month, 'revision': 2 if revised else 1, 'submission': sid, 'accepted': len(classifications)}, ensure_ascii=False), flush=True)
    return sid


def freeze_new_plans(plans: dict) -> None:
    """앞으로 생성될 2026년 8~11월 master의 계획 FK만 새 승인본으로 선택한다.

    Args: 조직별 새 연간 승인본 ID.
    Returns: 없음.
    Raises: RuntimeError/psycopg.Error: 계획 승인·snapshot 조건 실패.
    Side Effects: request_target.plan FK 갱신. 기존 master_source snapshot은 변경하지 않는다.
    """
    with connect(False) as db:
        db.execute('SELECT pg_advisory_xact_lock(hashtext(%s))', (model.LABEL,))
        for code, sid in plans.items():
            row = db.execute("SELECT s.organization_id FROM submission s JOIN submission_request r ON r.id=s.request_id JOIN annual_plan p ON p.id=r.annual_plan_id WHERE s.id=%s AND s.status='APPROVED' AND r.type='ANNUAL_PLAN' AND p.year=2026", (sid,)).fetchone()
            if not row:
                raise RuntimeError('UNAPPROVED_PLAN')
            db.execute("UPDATE request_target t SET confirmed_plan_submission_id=%s FROM submission_request r JOIN annual_plan p ON p.id=r.annual_plan_id WHERE t.request_id=r.id AND p.year=2026 AND r.month BETWEEN 8 AND 11 AND t.organization_id=%s", (sid, row['organization_id']))


def main() -> None:
    """명시 apply와 단계 선택으로 재개 가능한 합성 데이터 적재를 진행한다.

    Args: CLI --apply와 --phase(plan/8/9/10/11/10r/12).
    Returns: 없음.
    Raises: RuntimeError: 선행조건·API·검증 실패.
    Side Effects: 승인한 추가 데이터·파일·manifest 생성. 기존 원본 데이터 삭제 없음.
    """
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--apply', action='store_true')
    parser.add_argument('--phase', choices=['plan', '8', '9', '10', '11', '10r', '12'], required=True)
    args = parser.parse_args()
    if not args.apply:
        print({'label': model.LABEL, 'organizations': len(model.ORGS), 'phase': args.phase, 'writes': 0})
        return
    provision()
    planner, tokens, orgs = context()
    month = 0 if args.phase == 'plan' else 10 if args.phase == '10r' else int(args.phase)
    revised = args.phase in ('10r', '12')
    request = request_for(planner, orgs, month)
    codes = ['F1000'] if args.phase == '10r' else [code for code, _ in model.ORGS]
    results = {code: complete_submission(planner, tokens[code], request, code, orgs[code], month, revised) for code in codes}
    if month == 0:
        freeze_new_plans(results)
    else:
        with connect() as db:
            master = db.execute('SELECT id,seq FROM master_version WHERE request_id=%s ORDER BY seq DESC LIMIT 1', (request['id'],)).fetchone()
        checkpoint('master-' + args.phase, master)
        print({'phase': args.phase, 'master': master}, flush=True)


if __name__ == '__main__':
    main()
