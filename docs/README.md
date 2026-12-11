# docs

요구사항은 PRD를 기준으로 합니다.

- [PRD](경영팀을부탁해_PRD_ver1.xlsx) — 기능·비기능 요구사항, 용어, 범위 (기준 문서)
- [인프라 구성](infrastructure.md) — SKALA 플랫폼 EKS 공유 클러스터(`skala-pg`) 기준 요청 경로·워크로드·RDS·ECR·GitHub Actions 배포·runner·모니터링·S3 파일 저장. RabbitMQ·parser-worker는 2차 목표 구성
- [인프라 구성도](architecture.png)
- [물리 ERD 원본(DBML)](erd/physical-erd.dbml) — [dbdiagram.io](https://dbdiagram.io) 편집창에서 확인·수정할 수 있음. 실제 환경 적용 여부는 Flyway 이력으로 확인
- [이전 ERD 그림(SVG)](erd/physical-erd.svg) — 위 DBML의 최신 변경은 반영하지 않은 이전 그림
- [API 명세](api/api-spec.md) — 화면별 API 개요·공통 규칙·FR 대응. 상세(요청·응답·오류)는 [OpenAPI](api/openapi.yaml)

## 테스트 결과

- [AI Agent 골든셋](test-results/ai-agent-golden-set.md) — P&L·보고서·소명 추적·도움말 Agent 사례·평가 기준·관측 점수(87.0%, 47/54)
- [P&L Agent 골든셋](test-results/pnl-agent-golden-set.md) — 대표 질문과 합격 조건
- [AI 보고서 PDF 구조 추출·채우기](test-results/ai-report-pdf-extraction.md) — 규칙 vs VLM 블록 일치, 어려운 PDF 채점, 적재 정답 대조
- [파서 정확도 검증](test-results/parser-accuracy.md) — 원본 전수 대조 결과와 평가 계약

서비스별 실행·구조는 각 폴더 README([frontend](../frontend/README.md) · [backend](../backend/README.md) · [parser](../parser/README.md) · [ai](../ai/README.md) · [goal-agent](../goal-agent/README.md) · [k8s](../k8s/README.md))를 봅니다.

입력 Excel, 원본 셀 값, 실행 결과·로그·캐시·비밀 설정은 저장소에 넣지 않습니다.
