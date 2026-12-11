package io.skala.backend.domain.dashboard.dto;

import java.util.List;

/**
 * 사업부 한 곳의 월간 손익 요약(매출·영업비용·영업이익의 실적·계획·전월 추정). 금액은 원 단위 십진 문자열, 값이 없으면 null.
 * 홈 손익(HOME-03)과 같은 확정본·계획 출처를 쓰며, 보고서 시작 화면의 손익 참고자료가 읽는다.
 *
 * @param dataStatus CONFIRMED(확정 master) · PROVISIONAL(승인본 잠정) · NONE(자료 없음)
 * @param included   그 달 출처에 이 조직이 있는지. 없으면 values의 금액은 모두 null이다.
 */
public record HomeDivisionPnlResponse(String dataStatus, boolean included, List<Value> values) {

    /** key = REVENUE·COST·OP. previousEstimate는 전월 출처가 예측한 이번 기준월 값이다. */
    public record Value(String key, String actual, String plan, String previousEstimate) {
    }
}
