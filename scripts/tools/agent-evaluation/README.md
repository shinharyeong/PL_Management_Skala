# Agent 평가 실행 코드

[전체 결과](../../../evaluation/README.md)는 `evaluation/`에 있습니다. 이 폴더에는 실행 코드와 합성 입력만 둡니다.

| 위치 | 내용 |
|---|---|
| `run.py` | 실행·재채점·입력 검사 진입점 |
| `data/` | 160개 사례, 합성 자료, PDF |
| `src/` | 수집기·채점기 및 UI·백엔드 평가 코드 |
| `tests/` | 평가 도구 검사 |

## 실행

Python 3.12, Node 20.19+, Java 21, PostgreSQL 17과 서비스별 의존성이 필요합니다. `frontend`의 Node 의존성도 설치합니다. API 키는 `ai/.env`, 모델은 `gpt-6.2-sol`입니다. DB는 **평가 전용 `127.0.0.1:15439/skala_agent160`**을 준비합니다.

```bash
# 저장소 루트. 실제 API 비용 발생. 기존 결과는 덮어쓰지 않음
PYTHONPATH=shared:ai python3 -B scripts/tools/agent-evaluation/run.py run --live \
  --output-dir evaluation/new-run

# API 호출 없는 입력·도구 검사
python3 -B scripts/tools/agent-evaluation/run.py validate
python3 -B -m unittest discover -s scripts/tools/agent-evaluation/tests -p 'test_*.py' -q

# 저장된 전체 결과 재채점
python3 -B scripts/tools/agent-evaluation/run.py score \
  --results evaluation/observations.jsonl
```

실행 결과는 `observations.jsonl`, `score.json`, `run.json` 세 파일입니다. 중간 파일은 제거하며 Java 평가 코드는 `-PagentEvaluation`에서만 포함합니다. 미충족 사례가 있으면 채점기의 종료 코드는 1입니다. 평가 DB는 업무 DB와 분리합니다.
