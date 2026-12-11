# Agent 성능평가 결과

2026-12-11 / `gpt-6.2-sol` / reasoning `low` / 합성 데이터 / **사례별 최신 관측 160개**.

| Agent | 정확도 | 통과 | 미충족 |
|---|---:|---:|---:|
| 헬퍼 | 100.0% | 40/40 | 0 |
| 소명 추적 | 100.0% | 40/40 | 0 |
| 보고서 | 95.0% | 38/40 | 2 |
| P&L | 97.5% | 39/40 | 1 |
| **전체** | **98.1%** | **157/160** | **3** |

정확도는 각 사례의 필수 체크를 모두 충족한 비율입니다. 각 사례의 최신 관측을 하나씩 합산했으며, 동일 코드에서 160개를 동시에 새로 실행한 결과는 아닙니다. 미실행·차단·수집 오류는 0개입니다.

| 검증 범위 | 통과 |
|---|---:|
| 실제 LLM 평가 | 95/96 |
| 코드 계약 | 30/32 |
| 통합 흐름 | 32/32 |

## 미충족 3개

| 사례 | 결과 |
|---|---|
| REPORT-V3-029 | 저장된 소명 선택 유지 / 정답은 최신 회차 자동 치환 요구 |
| REPORT-V3-032 | 실제 시트 좌표 / 정답은 표 내부 좌표 기준 |
| PNL-V3-020 | 실제 상태 AFTER_BASIS / 정답은 ESTIMATE |

[점수](results/score.json) / [관측](results/observations.jsonl) / [집계 정보](results/run.json)

정답은 팀 검토 전 제안이며 공식 업무 정확도·전체 환각률을 뜻하지 않습니다. 통합 검증은 컴포넌트·서비스·DB 기준으로, 실제 브라우저 배치 검사는 포함하지 않습니다.

## 실행 코드

```text
evaluation/
├── README.md    평가 결과와 실행 안내
├── run.py       실행·재채점 진입점
├── results/     관측·점수·집계 정보
├── data/        합성 입력과 160개 사례
├── src/         평가 코드
└── tests/       평가 도구 검사
```

Python 3.12, Node 20.19+, Java 21, PostgreSQL 17과 서비스별 의존성이 필요합니다. frontend 의존성과 ai/.env의 API 키를 사용합니다. DB는 평가 전용 `127.0.0.1:15439/skala_agent160`을 준비합니다.

```bash
# 저장소 루트. 실제 API 비용 발생. 기존 결과는 덮어쓰지 않음
PYTHONPATH=shared:ai python3 -B evaluation/run.py run --live \
  --output-dir evaluation/results/new-run

# API 호출 없는 입력·도구 검사
python3 -B evaluation/run.py validate
python3 -B -m unittest discover -s evaluation/tests -p 'test_*.py' -q

# 저장 결과 재채점
python3 -B evaluation/run.py score --results evaluation/results/observations.jsonl
```

미충족 사례가 있으면 채점기의 종료 코드는 1입니다. 중간 파일은 제거하며 Java 평가 코드는 `-PagentEvaluation`에서만 포함합니다. 업무 DB는 사용하지 않습니다.
