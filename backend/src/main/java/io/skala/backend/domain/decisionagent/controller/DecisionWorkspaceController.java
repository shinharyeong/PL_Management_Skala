package io.skala.backend.domain.decisionagent.controller;

import static io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.*;
import io.skala.backend.domain.decisionagent.service.DecisionWorkspaceService;
import io.skala.backend.domain.decisionagent.service.DecisionReportArtifactStore;
import io.skala.backend.global.security.CurrentUser;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** 고정 기준의 임시 보고서 작업공간. 모든 상태는 메모리이며 업무 저장 API를 호출하지 않는다. */
@RestController
@RequestMapping("/api/v1/decision-agent/workspace")
@RequiredArgsConstructor
public class DecisionWorkspaceController {
    private final DecisionWorkspaceService service;
    private final CurrentUser currentUser;

    /** 목적: 최신 확정 기준을 제안한다. Args: year 선택 연도. Returns: 기본 기준·선택지. Raises: 권한·연도 오류. Side Effects: DB 읽기만. */
    @GetMapping("/basis")
    public ResponseEntity<BasisOptions> basis(@RequestParam(required=false) Integer year) { return response(service.basis(currentUser.get(),year),HttpStatus.OK); }

    /** 목적: 보고서 기준을 고정한다. Args: request 확정 master. Returns: 임시 세션. Raises: 권한·기준 오류. Side Effects: 메모리 세션 생성. */
    @PostMapping("/sessions")
    public ResponseEntity<Session> create(@Valid @RequestBody CreateSession request) { return response(service.create(currentUser.get(),request),HttpStatus.CREATED); }

    /** 목적: 현재 보고서와 진행 작업을 복구한다. Args: id 세션. Returns: 세션. Raises: 권한·만료 오류. Side Effects: DB 권한 읽기만. */
    @GetMapping("/sessions/{id}")
    public ResponseEntity<Session> session(@PathVariable String id) { return response(service.session(currentUser.get(),id),HttpStatus.OK); }

    /** 목적: 브라우저 연결과 분리해 보고서 작성을 시작한다. Args: id 세션, request 요청. Returns: 실행 접수. Raises: 권한·revision·중복키 오류. Side Effects: 비동기 읽기·AI 호출만. */
    @PostMapping("/sessions/{id}/runs")
    public ResponseEntity<Run> start(@PathVariable String id, @Valid @RequestBody StartRun request) { return response(service.start(currentUser.get(),id,request),HttpStatus.ACCEPTED); }

    /** 목적: 실제 실행 상태와 검증 결과를 조회한다. Args: id 실행. Returns: 실행. Raises: 권한·만료 오류. Side Effects: DB 권한 읽기만. */
    @GetMapping("/runs/{id}")
    public ResponseEntity<Run> run(@PathVariable String id) { return response(service.run(currentUser.get(),id),HttpStatus.OK); }

    /** 목적: 최종 보고서 revision을 일치시켜 파일을 준비한다. Args: id 세션, request revision. Returns: 임시 다운로드 영수증. Raises: 권한·충돌 오류. Side Effects: 메모리 파일 생성만. */
    @PostMapping("/sessions/{id}/export")
    public ResponseEntity<DecisionReportArtifactStore.Receipt> export(@PathVariable String id, @Valid @RequestBody ExportReport request) { return response(service.export(currentUser.get(),id,request),HttpStatus.OK); }

    /** 목적: 민감한 재무 보고서의 브라우저 캐시를 금지한다. Args: value 응답, status 상태 코드. Returns: 캐시 금지 응답. Raises: 없음. Side Effects: 없음. */
    private <T> ResponseEntity<T> response(T value, HttpStatus status) { return ResponseEntity.status(status).cacheControl(CacheControl.noStore()).body(value); }
}
