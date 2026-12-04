package io.skala.backend.domain.insight.service;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import java.sql.Array;
import java.sql.Date;
import java.time.LocalDate;
import java.time.YearMonth;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicLong;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * 전사 소명 인사이트 분석 실행(DB 작업 큐: insight_analysis_run). parsing_job 과 같은 방식으로 커밋 뒤 자체 스레드에서 돈다.
 * 승인 요청은 LLM 을 기다리지 않는다. 마스터 발행은 예약 작업이 감지해 AUTO 실행을 등록하고, 같은 경로를 POST /api/v1/insight/runs 로 수동 실행할 수 있다.
 * AI 서버(/v1/insight/track)가 읽기 전용 조회와 계산을 하고, 이 서비스가 결과·근거·소명 가공 캐시를 저장한다.
 */
@Slf4j
@Service
public class InsightRunService {

    static final String EXTRACT_VERSION = "track-extract/4";
    private static final Set<String> FINAL = Set.of("REFLECTED", "NORMALIZED");
    private static final Map<String, String> LABEL = Map.of(
            "WAITING", "대상 월 확정 전이라 확인 대기", "NEEDS_REVIEW", "확인 필요", "OPPOSITE_OBSERVED", "반대 방향 차이 관찰 · 같은 건인지 확인 필요",
            "NOT_REFLECTED", "대상 월에 반영되지 않았어요", "PARTIAL", "일부만 반영됐어요", "REFLECTED", "반영 확인",
            "NORMALIZED", "정상화 확인", "NOT_NORMALIZED", "정상화되지 않았어요");

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final InsightAiClient ai;
    private final TransactionTemplate tx;
    private final boolean autoEnabled;
    private final ExecutorService executor = Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "insight-run");
        t.setDaemon(true);
        return t;
    });
    private final AtomicLong watermark = new AtomicLong(-1);

    public InsightRunService(JdbcTemplate jdbc, ObjectMapper mapper, InsightAiClient ai, TransactionTemplate tx,
                             @Value("${app.insight.auto-run.enabled:true}") boolean autoEnabled) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.ai = ai;
        this.tx = tx;
        this.autoEnabled = autoEnabled;
    }

    /** 목적: 경영기획팀의 수동 분석을 등록하고 실행별 결과 이력을 보존한다.
     * Args: user 인증 사용자, masterId 확정 기준본. Returns: 등록한 실행 상태.
     * Raises: 권한·기준본 오류. Side Effects: 실행 행 생성 및 비동기 분석 예약. */
    public Map<String, Object> request(AuthenticatedUser user, long masterId) {
        user.requireRole(UserRole.PLANNER);
        Integer exists = jdbc.queryForObject("SELECT count(*) FROM master_version WHERE id = ?", Integer.class, masterId);
        if (exists == null || exists == 0) throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        long runId = enqueue(masterId, "MANUAL", user.id());
        return run(user, runId);
    }

    /** 목적: 지정 연도의 월별 최신 확정본 중 아직 완료 분석이 없는 기준을 업무 시간 순서대로 등록한다.
     * Args: user 기획팀, fromYear 시작 연도, toYear 종료 연도.
     * Returns: 선택 기준 수·새 실행 ID·완료 또는 진행 중이라 건너뛴 수.
     * Raises: 권한·연도 범위·DB 오류. Side Effects: 요청한 범위에 한해 분석 큐와 AI 작업을 생성한다. 자동 발송은 없다. */
    public Map<String, Object> backfill(AuthenticatedUser user, int fromYear, int toYear) {
        user.requireRole(UserRole.PLANNER);
        if (fromYear < 2000 || toYear > 2100 || toYear < fromYear || toYear - fromYear > 4)
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "과거 분석 범위는 2000~2100년 중 최대 5년입니다.");
        return tx.execute(transaction -> {
            // 동시 backfill 요청의 존재 검사와 예약을 같은 트랜잭션으로 직렬화한다.
            jdbc.execute("SELECT pg_advisory_xact_lock(hashtext('insight-backfill'))");
            List<Long> masters = jdbc.queryForList("""
                SELECT id FROM (
                    SELECT DISTINCT ON(p.year,q.month) m.id,p.year,q.month,m.seq
                    FROM master_version m JOIN submission_request q ON q.id=m.request_id
                    JOIN annual_plan p ON p.id=q.annual_plan_id
                    WHERE q.type='MONTHLY_ACTUAL' AND p.year BETWEEN ? AND ?
                    ORDER BY p.year,q.month,m.seq DESC,m.id DESC
                ) latest ORDER BY year,month
                """, Long.class, fromYear, toYear);
            List<Long> runs = new ArrayList<>();
            for (Long masterId : masters) {
                Integer existing = jdbc.queryForObject("SELECT count(*) FROM insight_analysis_run WHERE master_id=? "
                        + "AND status IN('DONE','QUEUED','RUNNING')", Integer.class, masterId);
                if (existing != null && existing > 0) continue;
                runs.add(enqueue(masterId, "BACKFILL", user.id()));
            }
            return Map.of("fromYear", fromYear, "toYear", toYear, "selectedMasters", masters.size(),
                    "queuedRuns", runs, "skippedMasters", masters.size() - runs.size());
        });
    }

    public Map<String, Object> run(AuthenticatedUser user, long runId) {
        user.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        List<Map<String, Object>> rows = jdbc.queryForList("SELECT id, master_id, trigger_kind, status, input_sha256, explanation_count, candidate_count, "
                + "track_count, error, created_at, started_at, finished_at FROM insight_analysis_run WHERE id = ?", runId);
        if (rows.isEmpty()) throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        return rows.get(0);
    }

    /** 목적: 기존 내부 호출에 분석 이력 기본 페이지를 제공한다.
     * Args: user 기획팀. Returns: 최대50개 실행. Raises: 권한 오류. Side Effects: 읽기 조회만. */
    public List<Map<String, Object>> runs(AuthenticatedUser user) {
        return runs(user, 0, 50);
    }

    /** 목적: 과거 분석 24개월 이상도 다음 페이지로 읽고 기존 배열 응답을 유지한다.
     * Args: user 기획팀, offset 시작 위치, limit 1~200.
     * Returns: 최신 실행부터의 읽기 전용 목록. Raises: 권한·잘못된 페이지 범위.
     * Side Effects: DB SELECT만 수행한다. */
    public List<Map<String, Object>> runs(AuthenticatedUser user, int offset, int limit) {
        user.requireAnyRole(UserRole.PLANNER, UserRole.EXECUTIVE);
        if (offset < 0 || limit < 1 || limit > 200)
            throw new BusinessException(ErrorCode.INVALID_REQUEST, "offset은 0 이상, limit은 1~200입니다.");
        return jdbc.queryForList("SELECT id, master_id, trigger_kind, status, explanation_count, candidate_count, track_count, error, created_at, finished_at "
                + "FROM insight_analysis_run ORDER BY id DESC LIMIT ? OFFSET ?", limit, offset);
    }

    long enqueue(long masterId, String trigger, Long userId) {
        Long id = jdbc.queryForObject("INSERT INTO insight_analysis_run (master_id, trigger_kind, status, requested_by) VALUES (?, ?, 'QUEUED', ?) RETURNING id",
                Long.class, masterId, trigger, userId);
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    executor.execute(() -> execute(id));
                }
            });
        } else {
            executor.execute(() -> execute(id));
        }
        return id;
    }

    /** 마스터 발행 감지: 마지막으로 분석한 마스터 이후에 생긴 마스터를 AUTO 실행으로 등록한다. 서버가 꺼져 있던 동안 발행된 마스터도 다시 떠서 잡는다.
     * 분석 이력이 하나도 없는 DB(새 환경)는 현재 최신 마스터부터 감시하며, 과거 마스터 일괄 분석은 backfill(수동)로 한다. 남은 QUEUED 도 다시 돌린다. */
    @Scheduled(initialDelayString = "${app.insight.auto-run.initial-delay:PT20S}", fixedDelayString = "${app.insight.auto-run.interval:PT30S}")
    public void poll() {
        if (!autoEnabled) return;
        try {
            long latest = jdbc.queryForObject("SELECT coalesce(max(id), 0) FROM master_version", Long.class);
            if (watermark.get() < 0) watermark.set(startWatermark(latest));
            for (Long masterId : jdbc.queryForList("SELECT id FROM master_version WHERE id > ? AND NOT EXISTS "
                    + "(SELECT 1 FROM insight_analysis_run r WHERE r.master_id = master_version.id) ORDER BY id", Long.class, watermark.get())) {
                enqueue(masterId, "AUTO", null);
            }
            watermark.set(Math.max(watermark.get(), latest));
            jdbc.update("UPDATE insight_analysis_run SET status = 'FAILED', error = '제한 시간 초과', finished_at = now() "
                    + "WHERE status = 'RUNNING' AND started_at < now() - interval '30 minutes'");
            for (Long runId : jdbc.queryForList("SELECT id FROM insight_analysis_run WHERE status = 'QUEUED' AND created_at < now() - interval '2 minutes'", Long.class)) {
                executor.execute(() -> execute(runId));
            }
        } catch (Exception e) {
            log.warn("insight auto-run poll failed: {}", e.getClass().getSimpleName());
        }
    }

    /** 목적: 서버 시작 시 감시 시작점을 정한다. 서버가 내려가 있던 동안 발행된 마스터를 놓치지 않는다.
     * Args: latest 현재 최신 마스터 ID. Returns: 이 ID보다 큰 마스터만 자동 분석 대상이다.
     * Raises: SQL 오류. Side Effects: 읽기 조회만 한다. */
    long startWatermark(long latest) {
        Long analyzed = jdbc.queryForObject("SELECT max(master_id) FROM insight_analysis_run", Long.class);
        return analyzed == null ? latest : Math.min(analyzed, latest);
    }

    /** 목적: 대기 실행을 한 번만 시작하고 고정 master의 캐시·이전 주장으로 분석한 뒤 결과를 저장한다.
     * Args: runId 등록된 실행. Returns: 없음. Raises: 시작 SQL 오류; 분석·저장 오류는 실패 상태로 기록한다.
     * Side Effects: DB 실행 상태·결과 변경 및 AI HTTP 호출. 비밀값을 오류 기록에서 가린다. */
    void execute(long runId) {
        Long masterId = jdbc.query("UPDATE insight_analysis_run SET status = 'RUNNING', started_at = now() WHERE id = ? AND status = 'QUEUED' RETURNING master_id",
                (rs, i) -> rs.getLong(1), runId).stream().findFirst().orElse(null);
        if (masterId == null) return;
        try {
            Map<String, Object> body = new LinkedHashMap<>();
            body.put("masterId", masterId);
            body.put("knowledgeAt", jdbc.queryForObject("SELECT to_char(started_at AT TIME ZONE 'UTC', "
                    + "'YYYY-MM-DD\"T\"HH24:MI:SS.US\"Z\"') FROM insight_analysis_run WHERE id=?", String.class, runId));
            body.put("cache", cache(masterId));
            body.put("openTracks", openTracks(masterId, runId));
            JsonNode result = ai.track(body);
            tx.executeWithoutResult(s -> save(runId, masterId, result));
        } catch (Exception e) {
            String msg = e.getClass().getSimpleName() + ": " + String.valueOf(e.getMessage()).replaceAll("sk-[\\w*-]+", "sk-***");
            jdbc.update("UPDATE insight_analysis_run SET status = 'FAILED', error = ?, finished_at = now() WHERE id = ?",
                    msg.length() > 900 ? msg.substring(0, 900) : msg, runId);
            log.warn("insight run {} failed: {}", runId, e.getClass().getSimpleName());
        }
    }

    /** 이 마스터 소명의 가공 캐시(원문 해시·가공 버전·임베딩). 원문은 담지 않는다. */
    private Map<String, Object> cache(long masterId) {
        Map<String, Object> out = new HashMap<>();
        jdbc.query("SELECT f.explanation_id, f.text_sha256, f.pipeline_version, f.fact_json, f.embedding, f.embedding_model FROM insight_explanation_fact f "
                + "JOIN review_explanation re ON re.id = f.explanation_id JOIN review_item ri ON ri.id = re.review_item_id "
                + "JOIN master_source ms ON ms.submission_id = ri.submission_id WHERE ms.master_id = ?", rs -> {
            Map<String, Object> c = new HashMap<>();
            c.put("sha", rs.getString("text_sha256"));
            c.put("version", rs.getString("pipeline_version"));
            c.put("fact", json(rs.getString("fact_json")));
            c.put("embedding", floats(rs.getArray("embedding")));
            c.put("model", rs.getString("embedding_model"));
            out.put(String.valueOf(rs.getLong("explanation_id")), c);
        }, masterId);
        return out;
    }

    /** 목적: 허용 업무 기간 안에서 가장 최근 계산 완료된 주장 상태를 승계한다. 완료 건도 수정 확정 월이 추적 기간에 속하면 재검증한다.
     * Args: masterId 재분석 기준본, runId 현재 실행. Returns: 원문과 기존 추적 JSON 전체를 포함한 주장 목록.
     * Raises: JDBC 조회 오류. Side Effects: 읽기만 수행하며 이후 기준본·실행 결과를 섞지 않는다.
     * 업무 연월·seq로 후보를 제한한 뒤 finished_at으로 재계산 신선도를 판단한다. 중간 월 회신 복원에는 월순 재분석이 필요하다. */
    private List<JsonNode> openTracks(long masterId, long runId) {
        String month = jdbc.queryForObject("SELECT to_char(make_date(p.year, r.month, 1), 'YYYY-MM') FROM master_version mv JOIN submission_request r ON r.id = mv.request_id "
                + "JOIN annual_plan p ON p.id = r.annual_plan_id WHERE mv.id = ?", String.class, masterId);
        List<JsonNode> out = new ArrayList<>();
        for (Map<String, Object> row : jdbc.queryForList("""
                WITH basis AS (
                    SELECT make_date(bp.year,bq.month,1) AS period,bm.seq,br.started_at AS knowledge_at
                    FROM master_version bm JOIN submission_request bq ON bq.id=bm.request_id
                    JOIN annual_plan bp ON bp.id=bq.annual_plan_id
                    JOIN insight_analysis_run br ON br.master_id=bm.id AND br.id=?
                    WHERE bm.id=?
                ), latest AS (
                    SELECT DISTINCT ON (s.group_key) s.status, s.track_json
                      FROM insight_signal s JOIN insight_analysis_run r ON r.id = s.run_id
                      JOIN master_version sm ON sm.id=s.master_id
                      JOIN submission_request sq ON sq.id=sm.request_id
                      JOIN annual_plan sp ON sp.id=sq.annual_plan_id
                      CROSS JOIN basis b
                     WHERE r.status = 'DONE' AND r.id < ? AND s.window_key = 'track' AND s.master_id <> ?
                       AND r.finished_at<=b.knowledge_at AND sm.created_at<=b.knowledge_at
                       AND s.first_month<=b.period
                       AND (make_date(sp.year,sq.month,1)<b.period
                            OR (make_date(sp.year,sq.month,1)=b.period AND sm.seq<=b.seq))
                     ORDER BY s.group_key, r.finished_at DESC,r.id DESC,sp.year DESC,sq.month DESC,sm.seq DESC,s.id DESC
                )
                SELECT s.status, s.track_json, re.answer, f.embedding FROM latest s
                  JOIN review_explanation re ON re.id = (s.track_json->>'originExplanationId')::bigint
                  LEFT JOIN insight_explanation_fact f ON f.explanation_id = re.id
                """, runId, masterId, runId, masterId)) {
            ObjectNode t = (ObjectNode) json(String.valueOf(row.get("track_json")));
            if (t == null) continue;
            boolean inRange = t.path("firstMonth").asText("").compareTo(month) <= 0 && t.path("lastMonth").asText("").compareTo(month) >= 0;
            String resolvedFloor = YearMonth.parse(month).minusMonths(12).toString();          // 반영 완료·정상화된 건도 12개월 동안은 이어 들고 와 '처리 이력'·기간 필터에 남긴다(그 뒤엔 자연히 빠진다)
            boolean recentlyResolved = t.path("lastMonth").asText("").compareTo(resolvedFloor) >= 0;
            if (FINAL.contains(String.valueOf(row.get("status"))) && !inRange && !recentlyResolved) continue;
            t.put("originText", String.valueOf(row.get("answer")));
            try {
                List<Float> v = floats((Array) row.get("embedding"));
                if (v != null) t.set("originEmbedding", mapper.valueToTree(v));
            } catch (Exception ignored) {
                // 임베딩이 없으면 AI 가 다시 만든다
            }
            out.add(t);
        }
        return out;
    }

    /** 목적: 분석 결과와 근거를 실행별로 추가하고 이전 판정의 후속 결과를 연결한다.
     * Args: runId 현재 실행, masterId 고정 기준본, result AI·계산 결과. Returns: 없음.
     * Raises: JSON 형식·JDBC 저장 오류. Side Effects: 캐시 갱신, 결과·근거 추가, 이전 결과 연결, 실행 완료 기록; 이전 결과는 삭제하지 않는다. */
    private void save(long runId, long masterId, JsonNode result) {
        JsonNode facts = result.path("facts");
        facts.fieldNames().forEachRemaining(id -> {
            JsonNode f = facts.get(id);
            JsonNode emb = f.path("embedding");
            jdbc.update("INSERT INTO insight_explanation_fact (explanation_id, text_sha256, normalized_text, embedding, embedding_model, fact_json, pipeline_version, processed_at) "
                            + "VALUES (?, ?, ?, ?::real[], ?, ?::jsonb, ?, now()) ON CONFLICT (explanation_id) DO UPDATE SET text_sha256 = EXCLUDED.text_sha256, "
                            + "normalized_text = EXCLUDED.normalized_text, embedding = coalesce(EXCLUDED.embedding, insight_explanation_fact.embedding), "
                            + "embedding_model = coalesce(EXCLUDED.embedding_model, insight_explanation_fact.embedding_model), fact_json = coalesce(EXCLUDED.fact_json, insight_explanation_fact.fact_json), "
                            + "pipeline_version = EXCLUDED.pipeline_version, processed_at = now()",
                    Long.parseLong(id), f.path("sha").asText(), cut(f.path("fact").path("quote").asText(""), 400),
                    emb.isArray() ? "{" + String.join(",", toStrings(emb)) + "}" : null,
                    f.path("model").isMissingNode() || f.path("model").isNull() ? null : f.path("model").asText(),
                    f.path("fact").isMissingNode() || f.path("fact").isNull() ? null : f.path("fact").toString(), f.path("version").asText(EXTRACT_VERSION));
        });
        int count = 0;
        for (JsonNode t : result.path("tracks")) {
            ObjectNode track = (ObjectNode) t.deepCopy();
            track.remove("originText");               // 원문은 소명 ID로 다시 읽는다(복제하지 않음)
            JsonNode claim = t.path("claim");
            String status = t.path("status").asText();
            String reason = claim.path("reason").asText("").isBlank() ? t.path("item").asText() : claim.path("reason").asText();
            ArrayNode months = mapper.createArrayNode(), values = mapper.createArrayNode();
            t.path("months").forEach(m -> { months.add(m.path("month").asText()); values.add(m.path("diff")); });
            ObjectNode trend = mapper.createObjectNode().put("caption", "월별 계획 대비 차이(확정 버전 기준)");
            trend.set("months", months);
            trend.set("rows", mapper.createArrayNode().add(mapper.createObjectNode().put("label", t.path("item").asText()).put("note", status).set("values", values)));
            ArrayNode orgRows = mapper.createArrayNode().add(mapper.createObjectNode().put("organizationId", t.path("orgId").asLong())
                    .put("orgName", t.path("orgName").asText()).put("reasonText", claim.path("quote").asText("")).put("deltaWon", t.path("impactWon").asText("")).put("revenueText", ""));
            Long signalId = jdbc.queryForObject("INSERT INTO insight_signal (master_id, window_key, signal_type, group_key, status, title, org_summary, first_month, last_month, "
                            + "months_count, impact_won, impact_kind, item_path, trend_json, org_rows_json, ai_explanation, explanation_model, run_id, track_json) "
                            + "VALUES (?, 'track', 'CLAIM_TRACK', ?, ?, ?, ?, ?, ?, ?, ?, 'MONTHLY', ?, ?::jsonb, ?::jsonb, ?, ?, ?, ?::jsonb) RETURNING id", Long.class,
                    masterId, t.path("trackKey").asText(), status, cut("\"" + reason + "\" " + LABEL.getOrDefault(status, status), 200),
                    cut(t.path("orgName").asText() + " · " + t.path("item").asText() + " · " + claim.path("baseMonth").asText() + " → " + claim.path("targetMonth").asText(), 200),
                    Date.valueOf(LocalDate.parse(t.path("firstMonth").asText() + "-01")), Date.valueOf(LocalDate.parse(t.path("lastMonth").asText() + "-01")),
                    t.path("months").size(), t.path("impactWon").isNull() || t.path("impactWon").isMissingNode() ? null : new java.math.BigDecimal(t.path("impactWon").asText()),
                    t.path("itemPath").asText(null), trend.toString(), orgRows.toString(), t.path("explanation").asText(), t.path("explanationSource").asText("rule"),
                    runId, track.toString());
            // 과거 판정과 근거를 보존하고 같은 주장에 대한 다음 결과만 연결한다.
            jdbc.update("""
                    UPDATE insight_signal old SET superseded_by = ?
                    FROM master_version om JOIN submission_request oq ON oq.id=om.request_id
                    JOIN annual_plan op ON op.id=oq.annual_plan_id,
                    master_version bm JOIN submission_request bq ON bq.id=bm.request_id
                    JOIN annual_plan bp ON bp.id=bq.annual_plan_id
                    WHERE old.master_id=om.id AND bm.id=? AND old.window_key='track'
                      AND old.group_key=? AND old.superseded_by IS NULL AND old.run_id<? AND old.id<>?
                      AND ((op.year,oq.month)<(bp.year,bq.month)
                           OR ((op.year,oq.month)=(bp.year,bq.month) AND om.seq<=bm.seq))
                    """, signalId, masterId, t.path("trackKey").asText(), runId, signalId);
            Map<Long, JsonNode> follow = new HashMap<>();
            t.path("followups").forEach(f -> follow.put(f.path("explanationId").asLong(), f));
            long origin = t.path("originExplanationId").asLong();
            for (JsonNode idNode : t.path("evidenceIds")) {
                long eid = idNode.asLong();
                JsonNode f = follow.get(eid);
                boolean isOrigin = eid == origin;
                jdbc.update("INSERT INTO insight_signal_evidence (signal_id, explanation_id, review_item_id, organization_id, month, quote, question_draft, gap_note, role, similarity) "
                                + "SELECT ?, re.id, ri.id, s.organization_id, make_date(ri.year, ri.month, 1), ?, ?, ?, ?, ? FROM review_explanation re "
                                + "JOIN review_item ri ON ri.id = re.review_item_id JOIN submission s ON s.id = ri.submission_id WHERE re.id = ? ON CONFLICT DO NOTHING",
                        signalId, cut(isOrigin ? claim.path("quote").asText(null) : f == null ? null : f.path("quote").asText(null), 300),
                        isOrigin ? cut(t.path("questionDraft").asText(null), 600) : null,
                        isOrigin ? cut(t.path("statusReason").asText(null), 500) : null, isOrigin ? "ORIGIN" : f != null ? "FOLLOWUP" : "RELATED",
                        f == null || f.path("similarity").isNull() ? null : (float) f.path("similarity").asDouble(), eid);
            }
            count++;
        }
        jdbc.update("UPDATE insight_analysis_run SET status = 'DONE', finished_at = now(), input_sha256 = ?, explanation_count = ?, candidate_count = ?, track_count = ? WHERE id = ?",
                result.path("inputSha256").asText(null), result.path("explanations").asInt(), result.path("candidates").asInt(), count, runId);
    }

    private JsonNode json(String value) {
        try {
            return value == null || "null".equals(value) ? null : mapper.readTree(value);
        } catch (Exception e) {
            return null;
        }
    }

    private static List<Float> floats(Array array) throws java.sql.SQLException {
        if (array == null) return null;
        Object raw = array.getArray();
        List<Float> out = new ArrayList<>();
        if (raw instanceof Float[] fs) for (Float f : fs) out.add(f);
        else if (raw instanceof Object[] os) for (Object o : os) out.add(((Number) o).floatValue());
        return out;
    }

    private static List<String> toStrings(JsonNode arr) {
        List<String> out = new ArrayList<>();
        arr.forEach(n -> out.add(n.asText()));
        return out;
    }

    private static String cut(String s, int n) {
        return s == null ? null : s.length() > n ? s.substring(0, n) : s;
    }
}
