"""160개 평가를 실행하고 관측·점수·실행 정보만 저장한다. 실제 모델 호출 비용이 발생한다."""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory

from evaluate import ROOT, VERSION, load_cases, summarize


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('--live', action='store_true')
    cli.add_argument('--output-dir', type=Path, required=True)
    args = cli.parse_args()
    if not args.live:
        cli.error('--live required; external model calls incur charges')
    repo = ROOT.parents[2]
    cases = load_cases()
    destination = args.output_dir.resolve()
    if destination.exists():
        cli.error('Output folder already exists; choose a new folder')
    link = ROOT / 'src/ui/node_modules'
    if not link.exists():
        if not (repo / 'frontend/node_modules').is_dir():
            cli.error('Run npm ci in frontend first')
        link.symlink_to('../../../../../frontend/node_modules', target_is_directory=True)

    sources = []
    for relative in ['ai/app', 'shared/llm_runtime', 'goal-agent/server', 'frontend/src', 'backend/src', 'scripts/tools/agent-evaluation']:
        sources.extend(p for p in (repo / relative).rglob('*')
                       if p.is_file() and p.suffix in ('.py', '.js', '.mjs', '.vue', '.java', '.json', '.pdf')
                       and 'node_modules' not in p.parts and '__pycache__' not in p.parts
                       and ROOT / 'results' not in p.parents)
    sources.append(repo / 'backend/build.gradle.kts')
    manifest = {str(p.relative_to(repo)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(set(sources))}
    source_hash = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
    revision = subprocess.check_output(['git', 'rev-parse', 'HEAD'], cwd=repo, text=True).strip()

    with TemporaryDirectory(prefix='agent-evaluation-') as folder:
        work = Path(folder)
        env = {**os.environ,
               'PYTHONPATH': os.pathsep.join(str(repo / p) for p in ['shared', 'ai', 'ai/tests', 'goal-agent/server', 'goal-agent/tests', 'scripts/tools/agent-evaluation/src']),
               'AGENT_EVAL_OUTPUT': str(work), 'AGENT160_OUTPUT': str(work),
               'TEST_DB_URL': 'jdbc:postgresql://127.0.0.1:15439/skala_agent160', 'TEST_DB_USERNAME': 'postgres'}

        def command(name, command_args):
            with (work / (name + '.log')).open('x') as stream:
                result = subprocess.run(command_args, cwd=repo, env=env, stdout=stream, stderr=subprocess.STDOUT)
            if result.returncode:
                raise RuntimeError(f'{name} execution failed (exit {result.returncode})')
            print(name + ' complete', flush=True)

        command('backend', [str(repo / 'backend/gradlew'), '-p', 'backend', 'test', '-PagentEvaluation',
                            '--tests', '*Golden160*', '--rerun-tasks', '--no-daemon'])
        with ThreadPoolExecutor(max_workers=2) as pool:
            tasks = [pool.submit(command, 'models', [sys.executable, '-B', str(ROOT / 'src/collect_live.py'),
                          '--live', '--workers', '2', '--max-calls', '110', '--output', str(work / 'models.jsonl')]),
                     pool.submit(command, 'pnl', [sys.executable, '-B', str(ROOT / 'src/collect_pnl.py'),
                          '--live', '--output', str(work / 'pnl.jsonl')])]
            for task in tasks:
                task.result()
        command('native', [sys.executable, '-B', str(ROOT / 'src/collect_native.py'),
                           '--live', '--output', str(work / 'native.jsonl')])
        rows = [json.loads(line) for file in ('models.jsonl', 'pnl.jsonl', 'native.jsonl')
                for line in (work / file).read_text().splitlines()]
        if len(rows) != 160 or len({row['case_id'] for row in rows}) != 160:
            raise RuntimeError('Expected exactly 160 distinct observations')
        score = summarize(cases, rows)
        counts = {status: sum(row['status'] == status for row in score['results'])
                  for status in ['PASS', 'FAIL', 'BLOCKED', 'NOT_RUN']}
        metadata = {'date': datetime.now(timezone.utc).date().isoformat(), 'model': 'gpt-6.2-sol',
                    'reasoning': 'low', 'dataset_version': VERSION, 'scope': '전체 160개',
                    'case_count': 160, 'counts': counts, 'code_revision': revision,
                    'source_snapshot_sha256': source_hash, 'publication_ready': score['publication_ready']}
        destination.mkdir(parents=True, exist_ok=False)
        (destination / 'observations.jsonl').write_text(''.join(json.dumps(row, ensure_ascii=False) + '\n' for row in rows))
        (destination / 'score.json').write_text(json.dumps(score, ensure_ascii=False, indent=2) + '\n')
        (destination / 'run.json').write_text(json.dumps(metadata, ensure_ascii=False, indent=2) + '\n')
        print(json.dumps({'cases': 160, 'counts': counts, 'output': str(destination)}, ensure_ascii=False), flush=True)


if __name__ == '__main__':
    main()
