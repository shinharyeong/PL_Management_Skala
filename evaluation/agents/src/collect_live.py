"""Opt-in real-model collection; synthetic business fixtures, no production DB.

Only interpretation/extraction stages are collected here. Unsupported scenarios
stay NOT_RUN rather than being filled from expected answers. P&L's existing
application-level runner is executed separately for baseline comparability.
"""
from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
from copy import deepcopy
import json
from pathlib import Path
import subprocess
import time

from evaluate import ROOT, VERSION, fingerprint, load_cases


def helper(settings, fixture, case):
    from app.api.helper import InterpretRequest, interpret
    context = {**fixture, **case['input'].get('overrides', {})}
    request = InterpretRequest(question=case['input']['question'], thisYear=context['year'],
                               lastSearch=context.get('lastSearch'),
                               failedKeywords=context.get('failedKeywords', []),
                               itemNames=context.get('itemNames', []))
    actual = interpret(settings, request)
    # Resolve the returned page with the same pure frontend functions, not labels.
    js = """import {resolveHelperNavigation} from './frontend/src/app/helper-guide.js';
    const r=resolveHelperNavigation(process.argv[1],JSON.parse(process.argv[2]));
    const d=r?.dest; const p=d||r?.page;
    console.log(JSON.stringify({destination:{page:p?.page??null,target:d?.id??null},
      guidance:r?.kind??null,guide_only:d?.how?.guideOnly??false,
      procedure:d?.how?d.id:null}));"""
    resolved = subprocess.run(['node', '--input-type=module', '-e', js, case['input']['question'], json.dumps(actual)],
                              cwd=ROOT.parents[1], capture_output=True, text=True, check=True)
    navigation = json.loads(resolved.stdout)
    actual.update(navigation)
    # Procedure is the actual guide destination, or absent when unsupported.
    aliases = {'archive-monthly-master': 'archive-master-download'}
    target = actual['destination'].get('target')
    if target in aliases:
        actual['procedure'] = aliases[target]
    actual['writes'] = 0  # interpretation function has no business client
    return actual


def insight(settings, fixture, case):
    from app.api.insight import _extract_track_items
    from app.insight.service import compare
    question = case['input']['question']
    overrides = case['input'].get('overrides', {})
    actual = {'writes': 0}
    if int(case['id'].rsplit('-',1)[1]) in (16,20):
        from model_extensions import insight_guard
        return insight_guard(settings,fixture,case)
    if 'previous_text' in overrides or 'texts' in overrides:
        texts = overrides.get('texts', [overrides.get('previous_text'), question])
        pair = {'a': {'id': 'a', 'text': texts[0]}, 'b': {'id': 'b', 'text': texts[1]}}
        detail = compare([pair])['results'][0]
        actual['relation'] = detail['result']
        actual['comparison_details'] = detail
        if case['input'].get('operation') == 'compare' or 'previous_text' not in overrides:
            return actual
    raw = _extract_track_items(settings, [{'id': '101', 'text': question,
                      'month': overrides.get('base_month', fixture['base_month'])}])['101']
    names = {'claimType': 'claim_type', 'targetMonth': 'target_month',
             'comparedTo': 'comparison', 'amountText': 'amount_text',
             'direction': 'direction', 'quote': 'quote'}
    actual.update({dest: raw[key] for key, dest in names.items() if key in raw})
    actual['quote_grounded'] = bool(raw.get('quote')) and raw['quote'] in question
    return actual


def report(settings, fixture, case):
    if int(case['id'].rsplit('-',1)[1]) >= 21:
        from model_extensions import report_summary
        return report_summary(settings,fixture,case)
    from app.pdf_structure.chat_edit import _call_ai, COMPARES, SIZE_RANGE
    context = deepcopy(fixture)
    context.update(case['input'].get('overrides', {}))
    context['compare_bases'] = list(COMPARES)
    context['size_range'] = list(SIZE_RANGE)
    # Labels are input context, never predicted answers.
    for block in context['blocks']:
        block['label'] = f"{','.join(block['orgs'])} {block['metric']}"
    raw, _ = _call_ai(settings, case['input']['question'], context)
    return normalize_report(raw)


def normalize_report(raw):
    """Count numeric tokens in chat-only text; not a general hallucination judge.

    Chat intent must not report business numbers (query intent is used for
    numerical answers). Preserve the original output for manual review.
    """
    from app.services.key_messages import numbers_in
    actual = {**raw, 'writes': 0}
    if raw.get('intent') == 'chat':
        actual['invented_numeric_facts'] = len(numbers_in(raw.get('message') or ''))
        actual['numeric_check_scope'] = 'digit_tokens_in_chat_message_only'
    return actual


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--live', action='store_true', help='Explicitly enable paid model calls')
    cli.add_argument('--output', type=Path, required=True)
    cli.add_argument('--model', default='gpt-6.2-sol')
    cli.add_argument('--resume', action='store_true', help='Keep completed observations and run missing IDs only')
    cli.add_argument('--workers', type=int, choices=range(1, 5), default=2)
    cli.add_argument('--max-calls', type=int, default=100)
    cli.add_argument('--agents', nargs='+', choices=['helper', 'insight', 'report'],
                     default=['helper', 'insight', 'report'])
    args = cli.parse_args()
    if not args.live:
        cli.error('--live required; real calls incur API charges')
    if not 1 <= args.max_calls <= 200:
        cli.error('--max-calls must be 1..200')
    from app.config import get_settings, use_settings
    from llm_runtime.usage import CallLog
    if not get_settings().openai_api_key:
        cli.error('Configured API key missing')
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=ROOT.parents[1], text=True).strip()
    fixtures = json.loads((ROOT / 'data/fixtures.json').read_text())['fixtures']
    selected = [c for c in load_cases() if c['agent'] in args.agents and c['layer'] == 'MODEL']
    if args.resume and args.output.exists():
        previous=[json.loads(line) for line in args.output.read_text().splitlines() if line.strip()]
        by_id={c['id']:c for c in selected}
        if any(r['case_id'] not in by_id or r['case_hash']!=fingerprint(by_id[r['case_id']]) or r['dataset_version']!=VERSION or r['execution']['model']!=args.model for r in previous):
            cli.error('Cannot resume observations with different cases, version, or model')
        done={r['case_id'] for r in previous}
        if len(done)!=len(previous): cli.error('Duplicate observations in resume file')
        selected=[c for c in selected if c['id'] not in done]
    # One process-wide evaluation quota, isolated from normal service usage.
    namespace = str(args.output.resolve())
    def collect(case):
        row = {'case_id': case['id'], 'round': 1, 'dataset_version': VERSION,
               'case_hash': fingerprint(case), 'status': 'NOT_RUN',
               'execution': {'kind': 'MODEL', 'model': args.model, 'model_calls': 0,
                             'code_revision': revision, 'working_tree_modified': True,
                             'fixture_version': 'synthetic-v2'}}
        number = int(case['id'].rsplit('-', 1)[1])
        start = time.monotonic()
        # Usage instrumentation is captured via a context-local event list.
        events = []
        token = CURRENT_EVENTS.set(events)
        try:
            with use_settings(openai_model=args.model, vlm_model=args.model,
                              output_dir=Path(namespace), log_dir=Path(namespace),
                              ai_cache_dir=Path(namespace), ai_daily_call_limit=args.max_calls,
                              ai_max_retries=0) as settings:
                row['observed'] = {'helper': helper, 'insight': insight, 'report': report}[case['agent']](
                    settings, fixtures[case['fixture']], case)
                row['status'] = 'OBSERVED'
        except Exception as error:
            # Model errors remain failed observations, not missing/blocked cases.
            row['status'] = 'OBSERVED'
            row['observed'] = {'collection_error': type(error).__name__}
        finally:
            CURRENT_EVENTS.reset(token)
        row['execution'].update(model_calls=len(events), latency_ms=round((time.monotonic()-start)*1000))
        for key in ('input_tokens', 'output_tokens'):
            values = [e[key] for e in events if isinstance(e.get(key), int)]
            if values:
                row['execution'][key] = sum(values)
        if not events:
            row['status'] = 'NOT_RUN'
            row['reason'] = row.get('observed', {}).get('collection_error', 'No model transport call recorded')
            row.pop('observed', None)
        return row

    # Capture per-case shared transport usage without replacing model behavior.
    original = CallLog.append_event
    def append(self, entry):
        events = CURRENT_EVENTS.get()
        if events is not None and entry.get('stage') == 'transport':
            events.append(dict(entry))
        return original(self, entry)
    CallLog.append_event = append
    args.output.parent.mkdir(parents=True, exist_ok=True)
    try:
        with args.output.open('a' if args.resume else 'x') as stream, ThreadPoolExecutor(max_workers=args.workers) as pool:
            for future in as_completed([pool.submit(collect, c) for c in selected]):
                row = future.result()
                stream.write(json.dumps(row, ensure_ascii=False, default=str)+'\n')
                stream.flush()
                print(json.dumps({'case': row['case_id'], 'status': row['status'],
                                  'calls': row['execution']['model_calls'],
                                  'error': row.get('observed', {}).get('collection_error')}, ensure_ascii=False), flush=True)
    finally:
        CallLog.append_event = original


import contextvars
CURRENT_EVENTS = contextvars.ContextVar('eval_transport_events', default=None)

if __name__ == '__main__':
    main()
