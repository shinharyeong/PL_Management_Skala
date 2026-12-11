-- 전사 소명 인사이트: "분류된 소명이 이후 실제 데이터에서 지켜졌는지" 확인해 신호를 만든다(규칙 기반 참고 구현. AI 호출 없음).
-- 사용: docker compose exec -T postgres psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" < scripts/tools/demo-data/insight_generate.sql
--
-- 입력: 사람이 보고서 4단계에서 붙인 소명 분류(explanation_classification). 금액은 보고서용 뷰 report.gap(전 버전 비교를 우선, 없으면 계획 비교)에서 읽는다.
--       소명 월 이후의 달은 실적(ACTUAL)이 있으면 실적, 없으면 추정(ESTIMATE)을 쓴다(추정은 월 이름에 "(추정)"을 붙인다).
-- 분류별 확인 규칙(r = 이후 달 차이 / 소명 달 차이):
--   월정액 추정 Gap → RECURRING_CHECK : 이후 달 중 부호가 바뀌었거나 r 이 0.5~1.5 밖인 달이 있으면 신호("월정액이라 했는데 달라짐")
--   일시적 효과     → TEMPORARY_CHECK : 이후 달 중 같은 방향이고 r >= 0.5 로 남아 있는 달이 있으면 신호("한 번뿐이라 했는데 계속 남음")
--   이연 효과       → DEFERRAL_CHECK  : 이후 달이 있는데 반대 방향(r >= 0.5)이 한 번도 없으면 신호("넘어간 달에 반영 안 됨")
--   기타 과추정 등 / 이후 달 자료 없음 → 신호 없음(이후 달 자료가 없으면 "확인 대기")
-- 기간: Nm = 소명 월이 기준 월 포함 최근 N개월(2~11), year = 올해 1월~기준 월. 기준 월 = 실적 소명이 있는 가장 최근 월.
-- 숫자(금액·개월 수)는 모두 여기서 계산한다. 같은 스크립트를 다시 돌려도 결과가 같다(이전 생성분은 지우고 다시 만든다).
-- 임계값 0.5 / 1.5 는 파일럿 기본값이다.
DO $$
DECLARE
    m BIGINT; asof DATE; w RECORD; start_m DATE; waiting INT;
BEGIN
    SELECT mv.id INTO m FROM master_version mv ORDER BY mv.id DESC LIMIT 1;
    IF m IS NULL THEN RAISE NOTICE 'master 가 없어 건너뜁니다'; RETURN; END IF;
    SELECT make_date(max(e.year), max(e.month) FILTER (WHERE e.year = (SELECT max(year) FROM report.explanation WHERE scenario = 'ACTUAL')), 1)
      INTO asof FROM report.explanation e WHERE e.scenario = 'ACTUAL';
    DELETE FROM insight_signal WHERE master_id = m AND (group_key LIKE 'gen:%' OR group_key LIKE 'demo:%');

    -- 분류된 소명(월정액·이연·일시적만. 기타 과추정 등은 확인하지 않는다)
    CREATE TEMP TABLE _cls ON COMMIT DROP AS
    SELECT DISTINCT ON (ec.review_explanation_id)
           ec.review_explanation_id AS eid, split_part(e.gap_id, '-', 2)::bigint AS rid, o.id AS org_id, e.org_code, e.org_name, e.item,
           make_date(e.year, e.month, 1) AS mon, e.answer, k.name AS cat,
           CASE k.name WHEN '월정액 추정 Gap' THEN 'RECURRING_CHECK' WHEN '이연 효과' THEN 'DEFERRAL_CHECK' WHEN '일시적 효과' THEN 'TEMPORARY_CHECK' END AS ctype,
           b.diff_won AS base, b.basis AS bb
      FROM explanation_classification ec
      JOIN explanation_category k ON k.id = ec.category_id AND k.name IN ('월정액 추정 Gap', '이연 효과', '일시적 효과')
      JOIN report.explanation e ON e.explanation_id = 'EX-' || ec.review_explanation_id
      JOIN organization o ON o.code = e.org_code
      -- 소명 달의 차이: 실적(ACTUAL) Gap 중 전 버전 비교(PREVIOUS)를 우선하고 없으면 계획 비교(PLAN)
      JOIN LATERAL (SELECT g.diff_won, g.basis FROM report.gap g WHERE g.org_code = e.org_code AND g.item = e.item AND g.year = e.year AND g.month = e.month
                       AND g.scenario = 'ACTUAL' ORDER BY (g.basis = 'PREVIOUS') DESC, split_part(g.gap_id, '-', 2)::bigint DESC LIMIT 1) b ON true
     ORDER BY ec.review_explanation_id;

    -- 소명마다 이후 달을 확인한 결과. 이후 달 값: 그 달 실적이 들어와 있으면(조직의 실적 소명이 있는 달) 같은 기준의 Gap, Gap 행이 없으면 차이 0(해소).
    -- 실적이 아직 없는 달은 추정(ESTIMATE, 전 버전 비교)이 있을 때만 쓰고 월 이름에 "(추정)"을 붙인다.
    CREATE TEMP TABLE _chk ON COMMIT DROP AS
    SELECT c.*, l.n_later, l.n_same, l.n_rev, l.n_off, l.mons, l.vals, l.lm
      FROM _cls c
      LEFT JOIN LATERAL (
        SELECT count(*) AS n_later,
               count(*) FILTER (WHERE sign(x.v) = sign(c.base) AND abs(x.v) >= 0.5 * abs(c.base)) AS n_same,
               count(*) FILTER (WHERE sign(x.v) <> sign(c.base) AND abs(x.v) >= 0.5 * abs(c.base)) AS n_rev,
               count(*) FILTER (WHERE NOT (sign(x.v) = sign(c.base) AND abs(x.v) BETWEEN 0.5 * abs(c.base) AND 1.5 * abs(c.base))) AS n_off,
               to_jsonb(array_agg(to_char(x.mo, 'FMMM"월"') || CASE WHEN x.est THEN '(추정)' ELSE '' END ORDER BY x.mo)) AS mons,
               to_jsonb(array_agg(x.v::numeric(20,0)::text ORDER BY x.mo)) AS vals, max(x.mo) AS lm
          FROM (
            SELECT mo::date AS mo,
                   CASE WHEN EXISTS (SELECT 1 FROM report.explanation z WHERE z.org_code = c.org_code AND z.scenario = 'ACTUAL' AND make_date(z.year, z.month, 1) = mo::date)
                        THEN coalesce((SELECT g.diff_won FROM report.gap g WHERE g.org_code = c.org_code AND g.item = c.item AND make_date(g.year, g.month, 1) = mo::date
                                          AND g.scenario = 'ACTUAL' AND g.basis = c.bb ORDER BY split_part(g.gap_id, '-', 2)::bigint DESC LIMIT 1), 0)
                        ELSE (SELECT g.diff_won FROM report.gap g WHERE g.org_code = c.org_code AND g.item = c.item AND make_date(g.year, g.month, 1) = mo::date
                                 AND g.scenario = 'ESTIMATE' AND g.basis = 'PREVIOUS' AND c.bb = 'PREVIOUS' ORDER BY split_part(g.gap_id, '-', 2)::bigint DESC LIMIT 1) END AS v,
                   NOT EXISTS (SELECT 1 FROM report.explanation z WHERE z.org_code = c.org_code AND z.scenario = 'ACTUAL' AND make_date(z.year, z.month, 1) = mo::date) AS est
              FROM generate_series(c.mon + interval '1 month', make_date(extract(year FROM c.mon)::int, 12, 1), interval '1 month') mo) x
         WHERE x.v IS NOT NULL) l ON true
     WHERE c.base IS NOT NULL AND c.base <> 0;

    SELECT count(*) INTO waiting FROM _chk WHERE coalesce(n_later, 0) = 0;
    RAISE NOTICE '분류된 소명 % 건 중 이후 달 자료가 없어 확인 대기: % 건', (SELECT count(*) FROM _chk), waiting;

    FOR w IN SELECT (n || 'm')::text AS k, n FROM generate_series(2, 11) n UNION ALL SELECT 'year', NULL::int LOOP
        start_m := CASE WHEN w.n IS NULL THEN date_trunc('year', asof)::date ELSE (asof - ((w.n - 1) || ' months')::interval)::date END;

        INSERT INTO insight_signal (master_id, window_key, signal_type, group_key, status, title, org_summary, first_month, last_month, months_count,
                                    impact_won, impact_kind, item_path, trend_json, org_rows_json, ai_explanation, explanation_model)
        SELECT m, w.k, s.ctype, 'gen:' || s.ctype || ':' || s.eid, 'CONFIRMED',
               s.item || ' · ' || s.cat || ' 소명인데 ' ||
                 CASE s.ctype WHEN 'RECURRING_CHECK' THEN '이후 ' || s.cnt || '개월 차이가 달라졌어요'
                              WHEN 'TEMPORARY_CHECK' THEN '이후 ' || s.cnt || '개월 같은 방향 차이가 남아 있어요'
                              ELSE '넘어간 달에 반대 방향 반영이 확인되지 않아요' END,
               s.org_name || ' · ' || s.item || ' · ' || to_char(s.mon, 'FMMM"월"') || ' 소명', s.mon, coalesce(s.lm, s.mon), s.cnt,
               s.base::numeric(20,0), CASE s.ctype WHEN 'DEFERRAL_CHECK' THEN 'DEFERRED' ELSE 'MONTHLY' END, s.item,
               jsonb_build_object('caption', '월별 차이(원 단위 · 소명 월 + 이후 달, 차이 0은 해소)', 'months', to_jsonb(to_char(s.mon, 'FMMM"월"')) || s.mons, 'rows',
                                  jsonb_build_array(jsonb_build_object('label', s.item, 'values', to_jsonb(s.base::numeric(20,0)::text) || s.vals,
                                                    'note', s.cat))),
               jsonb_build_array(jsonb_build_object('organizationId', s.org_id, 'orgName', s.org_name, 'reasonText', left(s.answer, 200),
                                                    'deltaWon', s.base::numeric(20,0)::text, 'revenueText', '')),
               s.org_name || ' ' || to_char(s.mon, 'FMMM"월"') || ' 소명: “' || left(s.answer, 120) || '” (분류: ' || s.cat || '). ' ||
                 CASE s.ctype WHEN 'RECURRING_CHECK' THEN '월정액이면 이후 달에도 비슷한 차이(소명 달의 0.5~1.5배, 같은 방향)가 이어져야 하는데, ' || s.cnt || '개월은 그 범위를 벗어났어요.'
                              WHEN 'TEMPORARY_CHECK' THEN '한 번으로 끝나면 이후 달에는 차이가 줄어야 하는데, ' || s.cnt || '개월은 같은 방향으로 절반 이상 남아 있어요.'
                              ELSE '이연이면 이후 달에 반대 방향 차이(소명 달의 0.5배 이상)가 나타나야 하는데, 확인한 ' || s.cnt || '개월 중에는 없어요.' END ||
                 ' (소명 월 ' || round(s.base / 100000000.0, 1) || '억, 이후 달은 추이 표 참고)', 'rule'
          FROM (SELECT c.*, CASE c.ctype WHEN 'RECURRING_CHECK' THEN c.n_off WHEN 'TEMPORARY_CHECK' THEN c.n_same ELSE c.n_later END AS cnt
                  FROM _chk c WHERE c.mon BETWEEN start_m AND asof AND coalesce(c.n_later, 0) > 0
                   AND ((c.ctype = 'RECURRING_CHECK' AND c.n_off >= 1) OR (c.ctype = 'TEMPORARY_CHECK' AND c.n_same >= 1)
                        OR (c.ctype = 'DEFERRAL_CHECK' AND c.n_rev = 0))) s;

        -- 근거 소명 연결(소명 ID · 검토 항목 ID · 조직 ID · 월 · 원문 인용 + 질문 초안 · Gap 안내 문장)
        INSERT INTO insight_signal_evidence (signal_id, explanation_id, review_item_id, organization_id, month, quote, question_draft, gap_note)
        SELECT sg.id, c.eid, c.rid, c.org_id, c.mon, left(c.answer, 300),
               '“' || left(c.answer, 120) || '”라고 적으셨고 분류는 ' || c.cat || '였어요. 이후 달이 소명대로 흘러갔는지 알려 주세요.',
               c.item || ' 소명(분류: ' || c.cat || ')대로 이후 달 데이터가 흐르지 않았어요.'
          FROM insight_signal sg JOIN _chk c ON sg.group_key = 'gen:' || c.ctype || ':' || c.eid
         WHERE sg.master_id = m AND sg.window_key = w.k
        ON CONFLICT DO NOTHING;
    END LOOP;
END $$;
