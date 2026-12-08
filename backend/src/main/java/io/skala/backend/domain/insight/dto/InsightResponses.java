package io.skala.backend.domain.insight.dto;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;

/** 전사 소명 인사이트 공개 API 응답. 금액은 원 단위 문자열이고 숫자·문장은 서버가 저장한 값 그대로다. 설계: docs/development/insight-pipeline.md 6.1 */
public final class InsightResponses {

    private InsightResponses() {
    }

    public record Summary(int signalCount, Long masterId, String asOfMonth) {
    }

    public record Impact(String kind, String amountWon) {
    }

    /** 경영기획팀의 추적 제외·재개 결정 한 건. action: EXCLUDE · RESUME · TRACK · REVIEW · COMPLETE. 자료 판정(status)과 별개다. */
    public record Decision(String action, String memo, String decidedBy, String decidedAt) {
    }

    /** customTitle: 담당자가 직접 고친 제목(없으면 null, 화면은 자동 제목을 쓴다). tags: 사람이 보고서에서 분류한 사유 유형 이름(미분류는 없음). decision: 가장 최근 담당자 결정(없으면 null, action=EXCLUDE 면 추적 제외 상태) */
    public record SignalCard(long id, String signalType, String status, String title, List<String> tags, String orgSummary,
                             Impact impact, int monthsCount, Decision decision, String customTitle) {
    }

    public record OrgRef(long organizationId, String name) {
    }

    /** role: ORIGIN(원래 소명) · FOLLOWUP(후속 회신). similarity 는 후보 검색 코사인(참고값). category 는 사람이 붙인 분류(없으면 null). */
    public record Evidence(long organizationId, long reviewItemId, long explanationId, String orgName, String month, String quote,
                           String role, Double similarity, String category) {
    }

    public record SignalDetail(SignalCard card, List<OrgRef> relatedOrgs, String itemPath, String periodFrom, String periodTo,
                               JsonNode trend, String aiExplanation, JsonNode orgRows, List<Evidence> evidences,
                               JsonNode track, Long runId, String explanationSource, List<Decision> decisions) {
    }

    public record Chip(String kind, String label) {
    }

    public record SignalLink(long id, int count) {
    }

    public record Card(String title, List<String> evidences, String guide, SignalLink signal) {
    }

    public record GapNote(String confirmText, int signalCount, Long signalId) {
    }

    /** reviewItemId 로 표의 항목 행에 붙는다(이름 매칭 금지). */
    /** 보고서 4단계에서 분류한 소명 한 건의 확인 상태. status: SIGNAL(소명과 다르게 흐름) · KEPT(소명대로) · WAITING(이후 달 자료 없음) · NO_BASE(비교할 Gap 금액 없음) · SKIPPED(기타, 확인 안 함) */
    public record Check(long explanationId, long reviewItemId, String category, String orgName, String item, String month,
                        String answer, String gapWon, String status) {
    }

    public record Mark(long reviewItemId, Chip chip, Card card, String questionDraft, GapNote gapNote) {
    }
}
