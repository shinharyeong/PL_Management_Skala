-- 전사 소명 인사이트: 소명 가공 결과, 신호, 근거. 설계: docs/development/insight-pipeline.md
-- 추가만 한다(기존 표·뷰를 바꾸지 않음). pgvector/CREATE EXTENSION/vector 타입을 쓰지 않는다(마이그레이션이 실패하면 backend 가 뜨지 못함).

CREATE TABLE insight_explanation_fact (
    explanation_id   BIGINT PRIMARY KEY REFERENCES review_explanation (id),
    text_sha256      CHAR(64)     NOT NULL,
    normalized_text  VARCHAR(400) NOT NULL,
    embedding        REAL[],
    embedding_model  VARCHAR(60),
    fact_json        JSONB,
    pipeline_version VARCHAR(30)  NOT NULL,
    processed_at     TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX insight_explanation_fact_processed_idx ON insight_explanation_fact (processed_at);

CREATE TABLE insight_signal (
    id                BIGSERIAL PRIMARY KEY,
    master_id         BIGINT       NOT NULL REFERENCES master_version (id),
    signal_type       VARCHAR(30)  NOT NULL,   -- REPEAT_REASON | SHARED_REASON | PROMISE_CHECK
    group_key         VARCHAR(120) NOT NULL,   -- 재계산해도 같은 신호면 같은 키
    status            VARCHAR(20)  NOT NULL,   -- CONFIRMED | NEEDS_CHECK
    title             VARCHAR(200) NOT NULL,
    org_summary       VARCHAR(200),
    first_month       DATE         NOT NULL,
    last_month        DATE         NOT NULL,
    months_count      INT          NOT NULL,   -- 백엔드가 계산
    impact_won        NUMERIC(20, 0),          -- 최근 월 영향액(백엔드가 계산)
    impact_kind       VARCHAR(10),             -- MONTHLY | DEFERRED
    item_path         VARCHAR(200),
    trend_json        JSONB,                   -- {caption, months[], rows[{label, values[], note}]}  (백엔드가 계산)
    org_rows_json     JSONB,                   -- [{organizationId, orgName, reasonText, deltaWon, revenueText}]
    ai_explanation    TEXT,                    -- 근거 인용 중심 설명(추측 금지)
    explanation_model VARCHAR(60),
    superseded_by     BIGINT REFERENCES insight_signal (id),
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    UNIQUE (master_id, signal_type, group_key)
);
CREATE INDEX insight_signal_master_idx ON insight_signal (master_id) WHERE superseded_by IS NULL;

CREATE TABLE insight_signal_evidence (
    signal_id       BIGINT NOT NULL REFERENCES insight_signal (id) ON DELETE CASCADE,
    explanation_id  BIGINT NOT NULL REFERENCES review_explanation (id),
    review_item_id  BIGINT NOT NULL REFERENCES review_item (id),
    organization_id BIGINT NOT NULL REFERENCES organization (id),
    month           DATE   NOT NULL,
    quote           VARCHAR(300),              -- 원문에서 그대로 인용한 구절(검증됨)
    question_draft  VARCHAR(600),              -- 소명 요청 질문 초안(비어 있으면 초안 없음)
    gap_note        VARCHAR(500),              -- Gap 상세 아래 "지난 소명 확인" 문장
    PRIMARY KEY (signal_id, explanation_id)
);
CREATE INDEX insight_signal_evidence_item_idx ON insight_signal_evidence (review_item_id);
CREATE INDEX insight_signal_evidence_org_idx ON insight_signal_evidence (organization_id);
