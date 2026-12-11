package io.skala.backend.domain.dashboard.dto;

import java.time.OffsetDateTime;
import java.util.List;

/**
 * 승인된 월간 제출본의 소명 검색 결과(셀장고 헬퍼). 아카이브를 여는 제출 연월(year·submissionMonth)과 실제 소명 대상 월·구분
 * (targetMonth·scenario)을 각각 담는다. explanationId는 변경 이력(ARCH-03)의 같은 review_explanation.id다.
 * versionLabel은 아카이브 버전 행의 label({연}-{월}-{seq}), approvedLabel은 승인 버전(ver{월}.{NN}). years는 걸린 제출 연도(내림차순).
 * itemNames는 키워드를 빼고 같은 사업부·연도·월 범위에서 소명이 있는 항목 이름(최대 80개)이다. 키워드로 0건일 때 대체 검색어를 이 안에서 고른다.
 */
public record ExplanationSearchResponse(List<Hit> items, List<Integer> years, boolean truncated, List<String> itemNames) {

    public record Hit(long explanationId, String submissionId, String organizationId, String organizationName, int year,
                      int submissionMonth, String versionLabel, String approvedLabel, String itemCode, String itemName,
                      int targetMonth, String scenario, int round, OffsetDateTime answeredAt, String explanation) {
    }
}
