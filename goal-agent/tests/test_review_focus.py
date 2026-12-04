"""명시적으로 선택한 소명 사건의 조회·판단 범위를 실제 그래프에서 검증한다."""
from copy import deepcopy
import json
import unittest

from fastapi.testclient import TestClient

from goal_agent.app import create_app
from goal_agent.business import BusinessError
from goal_agent.calculation import calculate
from goal_agent.config import Config
from goal_agent.graph import Agent, focus_signal_context
from test_app import MockBusiness
from test_review_notes import fixture


def scenario() -> tuple[dict, dict, dict]:
    """선택하지 않은 다른 상세가 이미 저장된 두 사건 분석을 만든다.

    Args: 없음. Returns: 분석·실행·선택 상세. Raises: 없음. Side Effects: 메모리만 생성.
    """
    basis, selected, _ = fixture()
    other = deepcopy(selected)
    other['id'], other['data']['card']['id'] = 'ev-other', 102
    listing = {'id': 'ev-list', 'tool': 'insight_signals', 'label': '사건 목록', 'source': {}, 'capturedAt': '2026-12-02T00:00:00Z',
        'data': {'basis': basis, 'run': {'id': '67', 'masterId': '31', 'status': 'DONE'}, 'items': [{'id': 101}, {'id': 102}]}}
    goal = {'targetProfitEok': '1000', 'marginPercent': '25', 'protectPeople': True, 'protectRD': True}
    analysis = {'basis': basis, 'goal': goal, 'scenario': 'mix', 'evidence': [listing, other], 'revision': 1, 'history': [],
        'currentProfitWon': '92000000000', **calculate('92000000000', goal, [], 'mix', [])}
    run = {'id': 'run-focus', 'trace': [], 'usage': {'inputTokens': 0, 'outputTokens': 0}, **focus_signal_context(analysis['evidence'], basis, '101')}
    return analysis, run, selected


class FocusBusiness:
    """선택 상세만 반환하거나 실제 API 오류를 재현하는 읽기 대역."""

    def __init__(self, detail: dict, fail: bool = False):
        """응답과 호출 기록을 초기화한다.

        Args: detail 선택 상세, fail 오류 여부. Returns: 없음. Raises: 없음. Side Effects: 메모리 초기화.
        """
        self.detail, self.fail, self.calls = detail, fail, []

    async def query(self, name: str, args: dict, basis: dict) -> dict:
        """실제 도구가 선택 사건을 조회했는지 기록한다.

        Args: name 도구, args 조회 인자, basis 기준. Returns: 상세 관찰. Raises: BusinessError 오류 시나리오. Side Effects: 메모리 호출 기록.
        """
        self.calls.append((name, args))
        if self.fail:
            raise BusinessError('UPSTREAM_UNAVAILABLE', '업무 상세 API에 연결하지 못했습니다.', 502)
        return {key: value for key, value in self.detail.items() if key not in {'id', 'tool'}}


class FocusProvider:
    """제공된 제한 도구로 선택 상세를 읽고 실제 관찰을 인용한다."""

    def __init__(self):
        """도구 노출과 문맥 기록을 초기화한다.

        Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 초기화.
        """
        self.available, self.inputs = [], []

    async def generate(self, messages: list, tools: list) -> dict:
        """첫 호출은 고정 사건 조회, 다음 호출은 확인한 범위의 종료를 반환한다.

        Args: messages 그래프 문맥, tools 제한 스키마. Returns: 모델 함수 호출 대역. Raises: AssertionError 범위 불일치. Side Effects: 메모리 기록.
        """
        self.available.append(deepcopy(tools))
        self.inputs.append(deepcopy(messages))
        if len(self.available) == 1:
            name, args = 'insight_signal', {'signalId': '101'}
        else:
            observed = json.loads(next(item['output'] for item in reversed(messages) if item.get('type') == 'function_call_output'))
            name, args = 'finish_answer', {'answer': '선택한 소명의 확인 범위를 정리했습니다.',
                'evidenceIds': [observed.get('id', 'ev-list')], 'actions': ['OPEN_EVIDENCE'], 'missingInformation': []}
        call_id = 'focus-' + str(len(self.available))
        return {'items': [{'type': 'function_call', 'name': name, 'call_id': call_id, 'arguments': json.dumps(args)}],
            'calls': [{'id': call_id, 'name': name, 'args': args}], 'usage': {}}


class FocusTests(unittest.IsolatedAsyncioTestCase):
    """다른 사건 재사용과 임의 ID를 차단하고 실패도 정직하게 종료한다."""

    async def test_missing_selected_detail_forces_exact_tool_then_finishes(self):
        """다른 상세가 있어도 첫 모델 호출에는 선택 ID의 상세 조회만 제공한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 잘못된 도구·근거. Side Effects: 대역 그래프 실행.
        """
        analysis, run, detail = scenario()
        business, provider = FocusBusiness(detail), FocusProvider()
        await Agent(Config(), business, analysis, run, provider).execute('선택한 사건을 검토해줘')
        self.assertEqual([tool['name'] for tool in provider.available[0]], ['insight_signal'])
        self.assertEqual(provider.available[0][0]['parameters']['properties']['signalId']['enum'], ['101'])
        context = json.loads(next(m['content'] for m in provider.inputs[0] if m.get('role') == 'user'))
        self.assertEqual(context['context']['evidence'], [])
        self.assertEqual(business.calls, [('insight_signal', {'signalId': '101'})])
        self.assertEqual(run['status'], 'COMPLETED')
        self.assertNotIn('ev-other', run['citations'])

    async def test_other_case_read_review_and_finish_are_rejected(self):
        """상세 확보 후에도 다른 사건 원문·검토 의견·종료 인용을 허용하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 범위 혼합. Side Effects: 대역 그래프 메모리.
        """
        analysis, run, detail = scenario()
        analysis['evidence'].append(detail)
        business = FocusBusiness(detail)
        agent = Agent(Config(), business, analysis, run, provider=object())
        calls = [('read_evidence', {'evidenceId': 'ev-other'}),
                 ('review_explanation', {'evidenceId': 'ev-other', 'reviewItemId': '500', 'explanationId': '600'}),
                 ('insight_signal', {'signalId': '102'})]
        for name, args in calls:
            result = await agent.tool_node({'messages': [], 'tool_calls': 0, 'calls': [{'id': name, 'name': name, 'args': args}]})
            self.assertTrue(json.loads(result['messages'][-1]['output'])['error'])
        with self.assertRaises(ValueError):
            agent.finish({'answer': '다른 사건의 설명입니다.', 'evidenceIds': ['ev-other'], 'actions': [], 'missingInformation': []})
        self.assertEqual(business.calls, [])

    async def test_real_detail_error_allows_only_partial_finish(self):
        """업무 상세 오류 뒤에는 추가 조회 없이 미확인 범위를 남겨 종료한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 실패 은폐·무한 재시도. Side Effects: 대역 그래프 실행.
        """
        analysis, run, detail = scenario()
        business, provider = FocusBusiness(detail, fail=True), FocusProvider()
        await Agent(Config(), business, analysis, run, provider).execute('선택한 사건 확인')
        self.assertEqual([tool['name'] for tool in provider.available[-1]], ['finish_answer'])
        self.assertEqual(run['status'], 'PARTIAL')
        self.assertTrue(run['answer'])
        self.assertTrue(analysis['missingInformation'])
        self.assertEqual(len(business.calls), 1)

    def test_unknown_or_previous_list_id_is_not_a_valid_focus(self):
        """임의 ID 및 최신 목록에 없는 구사건 선택을 거부한다.

        Args: 없음. Returns: 없음. Raises: AssertionError 임의 선택. Side Effects: 합성 관찰만 변경.
        """
        analysis, _, _ = scenario()
        with self.assertRaises(ValueError):
            focus_signal_context(analysis['evidence'], analysis['basis'], '999')
        newer = deepcopy(analysis['evidence'][0])
        newer['data']['items'] = [{'id': 999}]
        analysis['evidence'].append(newer)
        with self.assertRaises(ValueError):
            focus_signal_context(analysis['evidence'], analysis['basis'], '101')


class FocusApiTests(unittest.TestCase):
    """Chat 계약의 명시 선택을 작업 생성 전에 검사한다."""

    def test_chat_rejects_unobserved_focus_without_starting_model(self):
        """화면이 임의 사건 ID를 보내면 현재 분석에 실행을 생성하지 않는다.

        Args: 없음. Returns: 없음. Raises: AssertionError 임의 작업 생성. Side Effects: 메모리 FastAPI·HTTP 대역만 사용.
        """
        app = create_app(Config(origin='http://testserver', business_url='https://business.example'), client_factory=MockBusiness(), provider=object())
        with TestClient(app) as client:
            self.assertEqual(client.post('/api/auth/login', json={'email': 'planner@example.test'}).status_code, 200)
            created = client.post('/api/analyses', json={'masterId': '1', 'year': 2026, 'targetProfitEok': '1070'}).json()
            response = client.post('/api/analyses/' + created['id'] + '/chat', json={
                'expectedRevision': created['revision'], 'message': '소명 확인', 'focusSignalId': '999'})
            self.assertEqual(response.status_code, 422)
            session = next(iter(app.state.sessions.values()))
            self.assertEqual(session['runs'], {})


if __name__ == '__main__':
    unittest.main()
