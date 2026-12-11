"""Ambiguous follow-ups must not move a promise or close it using unrelated totals."""
from decimal import Decimal

import pytest

from app.insight import service, tracking
from app.services import llm
from test_insight_tracking import E, FakeStore, exp


@pytest.mark.parametrize('follow_text,next_target', [
    ('A계약 검수가 12월에서 1월로 연기됐습니다.', '2027-01'),
    ('A계약은 미반영이며 12월에는 B계약만 반영됐습니다.', None),
])
def test_ambiguous_followup_preserves_diagnostics_without_confirming_completion(monkeypatch, follow_text, next_target):
    origin = '계획 대비 A계약 검수 매출 10억원이 12월로 이연됐습니다.'
    store = FakeStore(
        {1: (2026, 11, 1), 2: (2026, 12, 1)},
        {(1, 'ACTUAL', '2026-11'): Decimal(90 * E), (2, 'ACTUAL', '2026-12'): Decimal(110 * E)},
        {'2026-11': Decimal(100 * E), '2026-12': Decimal(100 * E), '2027-01': Decimal(100 * E)},
        {1: [exp(11, '2026-11', origin)], 2: [exp(21, '2026-12', follow_text)]},
    )

    def extract(items):
        return {item['id']: {
            'claimType': 'DEFERRAL' if item['id'] == '11' or next_target else 'NONE',
            'targetMonth': '2026-12' if item['id'] == '11' else next_target,
            'quote': item['text'], 'comparedTo': 'PLAN', 'direction': '계획보다 적음',
        } for item in items}

    # The numerical aggregate cancels out, but the business link is unconfirmed.
    monkeypatch.setattr(llm, 'ask_json', lambda *a, **k: llm.JsonReply({
        'result': 'unsure', 'quoteA': origin, 'quoteB': follow_text,
        'reason': '해당 계약의 회계 반영 연결 근거가 부족합니다.', 'missingInfo': '계약별 매출 반영 근거',
    }, 1, 1))
    ai = tracking.Ai(extract=extract, embed=lambda texts: ('synthetic', [[1.0, 0.0] for _ in texts]),
                     compare=lambda pairs: service.compare(pairs)['results'], explain=lambda f, e: {'source': 'rule'})
    initial = tracking.run(1, {}, [], store, ai)['tracks'][0]
    result = tracking.run(2, {}, [initial], store, ai)
    original_track = next(t for t in result['tracks'] if t['trackKey'] == initial['trackKey'])
    assert original_track['claim']['targetMonth'] == '2026-12'
    assert original_track['status'] == 'OPPOSITE_OBSERVED'
    assert original_track['balance']['progress'] != 'REFLECTED'
    assert original_track['targetMonthChanges'] == []
    assert original_track['confirmedMonth'] is None
    assert 21 not in original_track['evidenceIds']
    candidate = next(f for f in original_track['followups'] if f['explanationId'] == 21)
    assert candidate['result'] == candidate['modelResult'] == 'unsure'
    assert candidate['verified'] is True and candidate['validationChanged'] is False
    assert candidate['missingInfo'] == '계약별 매출 반영 근거'
