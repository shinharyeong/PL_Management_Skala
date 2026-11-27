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

    /** tags: 사람이 보고서에서 분류한 사유 유형 이름(미분류는 없음) */
    public record SignalCard(long id, String signalType, String status, String title, List<String> tags, String orgSummary,
                             Impact impact, int monthsCount) {
    }

    public record OrgRef(long organizationId, String name) {
    }

    public record Evidence(long organizationId, long reviewItemId, long explanationId, String orgName, String month, String quote) {
    }

    public record SignalDetail(SignalCard card, List<OrgRef> relatedOrgs, String itemPath, String periodFrom, String periodTo,
                               JsonNode trend, String aiExplanation, JsonNode orgRows, List<Evidence> evidences) {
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
    public record Mark(long reviewItemId, Chip chip, Card card, String questionDraft, GapNote gapNote) {
    }
}
