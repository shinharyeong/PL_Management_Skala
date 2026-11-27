package io.skala.backend.domain.insight.controller;

import io.skala.backend.domain.insight.dto.InsightResponses.Mark;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalCard;
import io.skala.backend.domain.insight.dto.InsightResponses.SignalDetail;
import io.skala.backend.domain.insight.dto.InsightResponses.Summary;
import io.skala.backend.domain.insight.service.InsightQueryService;
import io.skala.backend.global.security.CurrentUser;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** 전사 소명 인사이트 조회 API(경영기획팀만). 분석·저장은 별도 작업이 하고 여기서는 읽기만 한다. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/insight")
public class InsightController {

    private final InsightQueryService insightQueryService;
    private final CurrentUser currentUser;

    @GetMapping("/summary")
    public Summary summary(@RequestParam(required = false) String period) {
        return insightQueryService.summary(currentUser.get(), period);
    }

    @GetMapping("/signals")
    public List<SignalCard> signals(@RequestParam(required = false) Long masterId, @RequestParam(required = false) String period) {
        return insightQueryService.signals(currentUser.get(), masterId, period);
    }

    @GetMapping("/signals/{id}")
    public SignalDetail signal(@PathVariable long id) {
        return insightQueryService.signal(currentUser.get(), id);
    }

    @GetMapping("/monthly-marks")
    public List<Mark> monthlyMarks(@RequestParam long organizationId, @RequestParam(required = false) Long requestId) {
        return insightQueryService.marks(currentUser.get(), organizationId, requestId);
    }
}
