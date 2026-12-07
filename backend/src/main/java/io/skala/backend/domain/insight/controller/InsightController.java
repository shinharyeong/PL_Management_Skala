package io.skala.backend.domain.insight.controller;

import io.skala.backend.domain.insight.dto.InsightResponses.Check;
import io.skala.backend.domain.insight.dto.InsightResponses.Mark;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalCard;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalDetail;
import io.skala.backend.domain.insight.dto.InsightResponses.Summary;
import io.skala.backend.domain.insight.dto.InsightResponses.Decision;
import io.skala.backend.domain.insight.service.InsightDecisionService;
import io.skala.backend.domain.insight.service.InsightQueryService;
import io.skala.backend.domain.insight.service.InsightRunService;
import java.util.Map;
import org.springframework.web.bind.annotation.PostMapping;
import io.skala.backend.global.security.CurrentUser;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 전사 소명 인사이트 조회 API(경영기획팀만). 분석·저장은 별도 작업이 하고 여기서는 읽기만 한다. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/insight")
public class InsightController {

    private final InsightQueryService insightQueryService;
    private final InsightRunService insightRunService;
    private final InsightDecisionService insightDecisionService;
    private final CurrentUser currentUser;

    @GetMapping("/summary")
    public Summary summary(@RequestParam(required = false) String period) {
        return insightQueryService.summary(currentUser.get(), period);
    }

    @GetMapping("/signals")
    public List<SignalCard> signals(@RequestParam(required = false) Long masterId, @RequestParam(required = false) String period) {
        return insightQueryService.signals(currentUser.get(), masterId, period);
    }

    /** 분석 실행 등록(수동). 마스터 발행 때는 같은 경로가 자동으로 등록된다. 결과는 GET /runs/{id} 로 확인한다. */
    @PostMapping("/runs")
    public Map<String, Object> requestRun(@RequestParam long masterId) {
        return insightRunService.request(currentUser.get(), masterId);
    }

    /** 목적: 과거 자료의 최초 분석을 명시한 연도 범위에서 실행한다.
     * Args: fromYear 시작, toYear 종료. Returns: 예약된 실행과 기존 분석 건수.
     * Raises: 권한·범위 오류. Side Effects: 분석 큐 저장 및 AI 호출; 소명·재무 원본 변경 없음. */
    @PostMapping("/backfill")
    public Map<String, Object> backfill(@RequestParam int fromYear, @RequestParam int toYear) {
        return insightRunService.backfill(currentUser.get(), fromYear, toYear);
    }

    @GetMapping("/runs/{id}")
    public Map<String, Object> run(@PathVariable long id) {
        return insightRunService.run(currentUser.get(), id);
    }

    /** 목적: 분석 이력을 배열 응답으로 페이지 조회한다.
     * Args: offset 시작 위치, limit 최대200. Returns: 실행 목록. Raises: 권한·페이지 오류. Side Effects: 읽기만. */
    @GetMapping("/runs")
    public List<Map<String, Object>> runs(@RequestParam(defaultValue="0") int offset,
                                        @RequestParam(defaultValue="50") int limit) {
        return insightRunService.runs(currentUser.get(), offset, limit);
    }

    /** 기간 안에 분류된 소명과 확인 상태(신호 · 소명대로 · 확인 대기 · 확인 안 함) */
    @GetMapping("/checks")
    public List<Check> checks(@RequestParam(required = false) String period) {
        return insightQueryService.checks(currentUser.get(), period);
    }

    @GetMapping("/signals/{id}")
    public SignalDetail signal(@PathVariable long id) {
        return insightQueryService.signal(currentUser.get(), id);
    }

    /** 추적 제외 요청 본문. memo 는 선택(비어 있어도 저장). */
    public record ExcludeRequest(String memo) {
    }

    /** 목적: 추적 건을 후속 확인 대상에서 제외한다(경영기획팀만). 이미 제외면 현재 결정을 그대로 돌려준다.
     * Args: id 추적 신호, body 선택 메모. Returns: 현재 결정. Raises: 권한·대상·메모 오류. Side Effects: 결정 이력 추가. */
    @PostMapping("/signals/{id}/exclusion")
    public Decision exclude(@PathVariable long id, @RequestBody(required = false) ExcludeRequest body) {
        return insightDecisionService.exclude(currentUser.get(), id, body == null ? null : body.memo());
    }

    /** 제목 수정 요청 본문. title 이 비어 있으면 자동 제목으로 되돌린다. */
    public record TitleRequest(String title) {
    }

    /** 목적: 추적 건의 제목을 고친다(경영기획팀만). Args: id 추적 신호, body 새 제목. Returns: {title} 저장된 제목(되돌리면 null). Side Effects: 제목 이력 추가. */
    @PostMapping("/signals/{id}/title")
    public java.util.Map<String, String> retitle(@PathVariable long id, @RequestBody(required = false) TitleRequest body) {
        java.util.Map<String, String> result = new java.util.HashMap<>();
        result.put("title", insightDecisionService.retitle(currentUser.get(), id, body == null ? null : body.title()));
        return result;
    }

    /** 목적: 확인 필요 건을 계속 추적한다(경영기획팀만). Args: id 추적 신호. Returns: 현재 결정. Side Effects: 결정 이력 추가. */
    @PostMapping("/signals/{id}/completion")
    public Decision complete(@PathVariable long id, @RequestBody(required = false) ExcludeRequest body) {
        return insightDecisionService.complete(currentUser.get(), id, body == null ? null : body.memo());
    }

    @PostMapping("/signals/{id}/tracking")
    public Decision track(@PathVariable long id) {
        return insightDecisionService.track(currentUser.get(), id);
    }

    /** 목적: 계속 추적 중인 건을 확인 필요로 옮긴다. Args: id 추적 신호. Returns: 현재 결정(없으면 빈 응답). Side Effects: 결정 이력 추가. */
    @PostMapping("/signals/{id}/review")
    public ResponseEntity<Decision> review(@PathVariable long id) {
        Decision decision = insightDecisionService.review(currentUser.get(), id);
        return decision == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(decision);
    }

    /** 목적: 제외한 추적 건을 다시 추적한다. Args: id 추적 신호. Returns: 현재 결정(제외 기록이 없으면 빈 응답). Side Effects: 결정 이력 추가. */
    @PostMapping("/signals/{id}/resumption")
    public ResponseEntity<Decision> resume(@PathVariable long id) {
        Decision decision = insightDecisionService.resume(currentUser.get(), id);
        return decision == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(decision);
    }

    @GetMapping("/monthly-marks")
    public List<Mark> monthlyMarks(@RequestParam long organizationId, @RequestParam(required = false) Long requestId) {
        return insightQueryService.marks(currentUser.get(), organizationId, requestId);
    }
}
