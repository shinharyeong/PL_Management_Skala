package io.skala.backend.domain.helper;

import io.skala.backend.global.security.CurrentUser;
import lombok.RequiredArgsConstructor;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** 셀장고 헬퍼 질문 해석(경영기획팀만). 해석이 애매한 자유 입력에만 화면이 부른다. */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/helper")
public class HelperController {

    private final HelperService helperService;
    private final CurrentUser currentUser;

    /** question 질문 한 줄, lastSearch 직전 검색 조건(이어 묻기, 선택), failedKeywords 결과가 없던 검색어(대체 검색어 후보, 선택) */
    public record InterpretRequest(String question, HelperService.SearchContext lastSearch, java.util.List<String> failedKeywords) {
    }

    @PostMapping("/interpret")
    public HelperService.Interpretation interpret(@RequestBody InterpretRequest body) {
        return helperService.interpret(currentUser.get(), body.question(), body.lastSearch(), body.failedKeywords());
    }
}
