# Agent 성능평가

[평가 결과](results/README.md)와 재실행 코드입니다. 전체 160개 평가와 보완 후 11개 재검증을 구분합니다.

```text
agents/
├── run.py       실행·재채점 진입점
├── data/        사례 160개, 합성 자료, PDF
├── src/         Python 수집기·채점기, UI·백엔드 평가 코드
├── tests/       평가 도구 검사
└── results/     결과 요약·관측·점수·실행 정보
```

## 실행

Python 3.12, Node 20.19+, Java 21, PostgreSQL 17과 서비스별 의존성이 필요합니다. `frontend`의 Node 의존성도 설치합니다. API 키는 `ai/.env`를 사용하며 모델은 `gpt-6.2-sol`입니다.

DB는 **평가 전용 `127.0.0.1:15439/skala_agent160`**을 준비합니다. 업무 DB를 지정하지 않습니다.

```bash
# 저장소 루트. 실제 API 비용 발생, 기존 결과는 덮어쓰지 않음
PYTHONPATH=shared:ai python3 -B evaluation/agents/run.py run --live \
  --output-dir evaluation/agents/results/new-run
```

결과는 `observations.jsonl`, `score.json`, `run.json` 세 파일로 저장합니다. 중간 파일은 제거합니다. 백엔드 평가 코드는 실행기가 지정하는 `-PagentEvaluation`에서만 포함됩니다.

## 저장 결과 확인

```bash
# API 호출 없는 입력·평가 도구 검사
python3 -B evaluation/agents/run.py validate
python3 -B -m unittest discover -s evaluation/agents/tests -p 'test_*.py' -q

# 전체 결과 재채점
python3 -B evaluation/agents/run.py score \
  --results evaluation/agents/results/full-suite/observations.jsonl

# 보완 후 11개만 재채점
python3 -B evaluation/agents/run.py score --only-observed \
  --results evaluation/agents/results/recheck/observations.jsonl
```

미충족이 있으면 채점기의 종료 코드는 1입니다. 미실행·차단은 통과로 세지 않습니다. 정답은 팀 검토 전 제안이며 필수 체크 충족률을 공식 업무 정확도·환각률로 해석하지 않습니다. 통합 검증은 컴포넌트·서비스·DB 기준이며 실제 브라우저 배치 검사는 포함하지 않습니다.
