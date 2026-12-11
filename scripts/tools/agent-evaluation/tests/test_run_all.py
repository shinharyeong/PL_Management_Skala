"""정리된 실행기의 수집 연결·임시 파일 제거·기존 결과 보호를 외부 호출 없이 검증한다."""
from contextlib import redirect_stdout
import io
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import sys
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'src'))
import evaluate
import run_all


class RunnerTests(unittest.TestCase):
    def test_collects_160_distinct_cases_and_keeps_only_result_files(self):
        cases = evaluate.load_cases()
        working_folders = []

        def collect(command, **kwargs):
            if Path(command[0]).name == 'gradlew':
                self.assertIn('-PagentEvaluation', command)
                return SimpleNamespace(returncode=0)
            script = Path(command[2]).name
            output = Path(command[command.index('--output') + 1])
            working_folders.append(output.parent)
            chosen = [case for case in cases if
                      (script == 'collect_live.py' and case['layer'] == 'MODEL' and case['agent'] != 'pnl') or
                      (script == 'collect_pnl.py' and case['layer'] == 'MODEL' and case['agent'] == 'pnl') or
                      (script == 'collect_native.py' and case['layer'] != 'MODEL')]
            # 실행기 연결만 검사하며 대역을 실제 모델 평가로 표시하지 않는다.
            output.write_text(''.join(json.dumps({'case_id': case['id'], 'round': 1, 'status': 'NOT_RUN',
                'dataset_version': evaluate.VERSION, 'case_hash': evaluate.fingerprint(case)}) + '\n' for case in chosen))
            (output.parent / 'temporary-raw.json').write_text('{}')
            return SimpleNamespace(returncode=0)

        with TemporaryDirectory() as directory:
            repo = Path(directory) / 'repo'
            root = repo / 'scripts/tools/agent-evaluation'
            (root / 'src/ui/node_modules').mkdir(parents=True)
            (repo / 'backend').mkdir()
            (repo / 'backend/build.gradle.kts').write_text('// test fixture')
            output = root / 'results/new-run'
            with patch.object(run_all, 'ROOT', root), patch.object(run_all, 'load_cases', return_value=cases), \
                 patch.object(run_all.subprocess, 'check_output', return_value='test-revision'), \
                 patch.object(run_all.subprocess, 'run', side_effect=collect), \
                 patch('sys.argv', ['run_all.py', '--live', '--output-dir', str(output)]), redirect_stdout(io.StringIO()):
                run_all.main()
            self.assertEqual({path.name for path in output.iterdir()}, {'observations.jsonl', 'score.json', 'run.json'})
            score = json.loads((output / 'score.json').read_text())
            self.assertEqual(len(score['results']), 160)
            self.assertEqual({row['status'] for row in score['results']}, {'NOT_RUN'})
            self.assertTrue(all(not path.exists() for path in working_folders))

    def test_existing_results_are_never_overwritten(self):
        with TemporaryDirectory() as directory:
            existing = Path(directory)
            sentinel = existing / 'keep.txt'
            sentinel.write_text('keep')
            with patch('sys.argv', ['run_all.py', '--live', '--output-dir', str(existing)]), \
                 patch.object(run_all.subprocess, 'run') as command, redirect_stdout(io.StringIO()), \
                 patch('sys.stderr', io.StringIO()):
                with self.assertRaises(SystemExit):
                    run_all.main()
            command.assert_not_called()
            self.assertEqual(sentinel.read_text(), 'keep')

    def test_subset_replay_does_not_count_unexecuted_cases(self):
        case = evaluate.load_cases()[0]
        row = {'case_id': case['id'], 'round': 1, 'status': 'NOT_RUN',
               'dataset_version': evaluate.VERSION, 'case_hash': evaluate.fingerprint(case)}
        with TemporaryDirectory() as directory:
            file = Path(directory) / 'observations.jsonl'
            file.write_text(json.dumps(row) + '\n')
            output = io.StringIO()
            with patch('sys.argv', ['evaluate.py', '--results', str(file), '--only-observed']), redirect_stdout(output):
                self.assertEqual(evaluate.main(), 2)
            result = json.loads(output.getvalue())
            self.assertEqual(result['designed_cases'], 1)
            self.assertEqual(result['catalog_cases'], 160)
            self.assertTrue(result['selection']['only_observed'])
