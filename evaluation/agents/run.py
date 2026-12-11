"""에이전트 평가 실행·재채점·자료 확인의 공통 진입점."""
import argparse
from pathlib import Path
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('command', choices=['run', 'score', 'validate'],
                        help='run: 전체 실행, score: 저장 결과 재채점, validate: 입력 검사')
    # 하위 실행기의 옵션과 --help를 그대로 전달한다.
    args = parser.parse_args(sys.argv[1:2])
    sys.path.insert(0, str(Path(__file__).resolve().parent / 'src'))
    sys.argv = [sys.argv[0], *sys.argv[2:]]
    if args.command == 'run':
        from run_all import main as execute
    else:
        from evaluate import main as execute
        if args.command == 'validate':
            sys.argv.append('--validate')
    return execute()


if __name__ == '__main__':
    raise SystemExit(main())
