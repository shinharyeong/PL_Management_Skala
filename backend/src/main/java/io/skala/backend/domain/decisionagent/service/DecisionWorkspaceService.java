package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.*;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Baseline;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.Snapshot;
import io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.exception.ErrorCode;
import io.skala.backend.global.security.AuthenticatedUser;
import jakarta.annotation.PreDestroy;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import java.time.Clock;
import java.time.Instant;
import java.util.*;
import java.util.concurrent.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

/** 브라우저 연결과 분리한 보고서 실행. 소유자·기준·revision을 고정하며 한 시간 동안 메모리에만 보관한다. */
@Service
public class DecisionWorkspaceService {
    private final DecisionBaselineLoader baselines;
    private final DecisionAssistantService assistant;
    private final DecisionReportArtifactStore artifacts;
    private final DecisionWorkspaceReport reports;
    private final Clock clock;
    private final ExecutorService executor;
    private final Map<String,State> sessions = new HashMap<>();
    private final Map<String,Job> jobs = new HashMap<>();

    /** 목적: 동시 모델 호출과 대기열을 제한한 작업공간을 구성한다. Args: baselines 기준 조회, assistant 검증 실행, artifacts 권한·파일, reports 공통 문서, clock 시각. Returns: 서비스. Raises: 없음. Side Effects: 호출 시에만 실행되는 메모리 작업자 구성; 파일 없음. */
    @Autowired
    public DecisionWorkspaceService(DecisionBaselineLoader baselines, DecisionAssistantService assistant,
                                    DecisionReportArtifactStore artifacts, DecisionWorkspaceReport reports, Clock clock) {
        this(baselines,assistant,artifacts,reports,clock,new ThreadPoolExecutor(2,2,30,TimeUnit.SECONDS,new ArrayBlockingQueue<>(8),
                task -> { Thread thread = new Thread(task,"decision-workspace"); thread.setDaemon(true); return thread; },new ThreadPoolExecutor.AbortPolicy()));
    }

    /** 목적: 검증에서 메모리 실행기를 주입한다. Args: 조회·문서 의존성과 executor 작업자. Returns: 서비스. Raises: 없음. Side Effects: 메모리 초기화만. */
    DecisionWorkspaceService(DecisionBaselineLoader baselines, DecisionAssistantService assistant,
                             DecisionReportArtifactStore artifacts, DecisionWorkspaceReport reports, Clock clock, ExecutorService executor) {
        this.baselines=baselines; this.assistant=assistant; this.artifacts=artifacts; this.reports=reports; this.clock=clock; this.executor=executor;
    }

    /** 목적: 기본 필터 없이 최신 확정 기간과 바꿀 기준을 제공한다. Args: actor 현재 사용자, year 선택 연도. Returns: 확정본 제안. Raises: 권한·연도 오류. Side Effects: DB 읽기만. */
    public BasisOptions basis(AuthenticatedUser actor, Integer year) {
        artifacts.assertCurrent(actor);
        List<Baseline> options = year == null ? baselines.recent() : baselines.list(year);
        return new BasisOptions(options.isEmpty() ? null : options.getFirst(),options);
    }

    /** 목적: 선택한 확정 마스터를 불변 기준으로 고정한다. Args: actor 소유자, request 기준 ID. Returns: 빈 임시 작업공간. Raises: 권한·기준·용량 오류. Side Effects: DB 읽기, 메모리 세션 생성만. */
    public synchronized Session create(AuthenticatedUser actor, CreateSession request) {
        artifacts.assertCurrent(actor); expire();
        if (sessions.size()>=50 || sessions.values().stream().filter(value -> value.owner.id().equals(actor.id())).count()>=5)
            throw new BusinessException(ErrorCode.RATE_LIMITED,"임시 보고서 작업공간이 많습니다. 기존 작업을 사용하거나 만료 후 다시 시작해 주세요.");
        long masterId;
        try { masterId=Long.parseLong(request.masterId()); if (masterId<1) throw new NumberFormatException(); }
        catch (NumberFormatException exception) { throw new BusinessException(ErrorCode.INVALID_REQUEST); }
        Snapshot snapshot = baselines.load(masterId);
        var basis = new Baseline(snapshot.masterId(),snapshot.masterLabel(),snapshot.year(),snapshot.baseMonth(),snapshot.asOf(),snapshot.organizations().size());
        State state = new State(UUID.randomUUID().toString(),actor,basis,snapshot,clock.instant().plusSeconds(3600));
        sessions.put(state.id,state);
        return view(state);
    }

    /** 목적: 새로고침 후 현재 보고서와 실행 상태를 복구한다. Args: actor 소유자, id 세션 ID. Returns: 세션 사본. Raises: 권한·만료 오류. Side Effects: DB 권한 읽기·만료 메모리 정리만. */
    public synchronized Session session(AuthenticatedUser actor, String id) { return view(require(actor,id)); }

    /** 목적: 같은 요청 키의 재시도를 중복 실행하지 않고 후속 검토를 예약한다. Args: actor 소유자, id 세션, request 질문·revision·요청키. Returns: 예약된 실행. Raises: 충돌·동시실행·용량 오류. Side Effects: DB 권한 읽기, 제한된 비동기 조회·AI 작업 예약; 업무 저장 없음. */
    public synchronized Run start(AuthenticatedUser actor, String id, StartRun request) {
        State state = require(actor,id);
        if (request.message()==null || request.message().isBlank() || request.message().length()>2000 || request.requestId()==null || !request.requestId().matches("[a-zA-Z0-9-]{16,100}"))
            throw new BusinessException(ErrorCode.INVALID_REQUEST);
        Job previous = state.requests.get(request.requestId());
        if (previous != null) {
            if (!previous.request.equals(request)) throw new BusinessException(ErrorCode.IDEMPOTENCY_KEY_REUSED);
            return previous.view;
        }
        if (state.revision!=request.expectedRevision()) throw new BusinessException(ErrorCode.RESOURCE_CHANGED);
        if (state.activeRunId!=null) throw new BusinessException(ErrorCode.REQUEST_IN_PROGRESS);
        if (state.requests.size()>=20 || jobs.size()>=100) throw new BusinessException(ErrorCode.RATE_LIMITED,"임시 실행 보관 한도에 도달했습니다. 새 보고서에서 이어 작성해 주세요.");
        String runId=UUID.randomUUID().toString(); Instant now=clock.instant();
        Job job=new Job(state.owner.id(),state.id,request,new Run(runId,state.id,"QUEUED","QUEUED",now,null,null,null,null));
        jobs.put(runId,job); state.requests.put(request.requestId(),job); state.activeRunId=runId; state.expires=now.plusSeconds(3600);
        try { executor.execute(() -> execute(state,job)); }
        catch (RejectedExecutionException exception) {
            jobs.remove(runId); state.requests.remove(request.requestId()); state.activeRunId=null;
            throw new BusinessException(ErrorCode.RATE_LIMITED,"분석 작업이 많습니다. 잠시 후 같은 요청을 다시 보내 주세요.");
        }
        return job.view;
    }

    /** 목적: 본인의 비동기 실행 진행 상황을 반환한다. Args: actor 소유자, id 실행 ID. Returns: 실행 사본. Raises: 권한·만료 오류. Side Effects: DB 권한 읽기·만료 정리만. */
    public synchronized Run run(AuthenticatedUser actor, String id) {
        artifacts.assertCurrent(actor); expire();
        Job job=jobs.get(id);
        if (job==null || !job.owner.equals(actor.id()) || !sessions.containsKey(job.sessionId)) throw missing();
        return job.view;
    }

    /** 목적: 화면에서 검토한 정확한 revision의 최종 보고서만 내보낸다. Args: actor 소유자, id 세션, request 기대 revision. Returns: 임시 XLSX 영수증. Raises: 권한·충돌·보고서 없음. Side Effects: 메모리 XLSX 생성, 권한 DB 읽기만. */
    public DecisionReportArtifactStore.Receipt export(AuthenticatedUser actor, String id, ExportReport request) {
        Report report;
        synchronized (this) {
            State state=require(actor,id);
            if (state.report==null) throw new BusinessException(ErrorCode.INVALID_REQUEST,"먼저 검토 보고서를 작성해 주세요.");
            if (state.revision!=request.expectedRevision() || state.activeRunId!=null) throw new BusinessException(ErrorCode.RESOURCE_CHANGED);
            report=state.report;
        }
        byte[] bytes=reports.export(report);
        synchronized (this) {
            State state=require(actor,id);
            if (state.revision!=request.expectedRevision() || state.activeRunId!=null) throw new BusinessException(ErrorCode.RESOURCE_CHANGED);
            return artifacts.put(actor,"손익_검토_"+report.basis().label()+"_r"+report.revision()+".xlsx",bytes);
        }
    }

    /** 목적: 새 원장으로 검토한 결과만 현재 보고서를 대체한다. Args: state 고정 세션, job 예약 작업. Returns: 없음. Raises: 외부 오류를 안전한 실행 코드로 변환한다. Side Effects: 읽기 DB·AI 호출, 소유자 메모리 보고서 갱신만. */
    private void execute(State state, Job job) {
        List<History> history; WorkspaceContext context; Report previousReport;
        synchronized (this) {
            job.view=phase(job.view,"RUNNING","ANALYZING");
            history=List.copyOf(state.history);
            previousReport=state.report;
            if (state.originalRequest==null) state.originalRequest=job.request.message();
            var prior=state.report==null ? null : state.report.response().brief();
            var open=new LinkedHashSet<>(state.pendingQuestions);
            if (prior!=null) prior.requirements().stream().filter(value -> !value.status().equals("ANSWERED")).map(Requirement::question).forEach(open::add);
            context=new WorkspaceContext("전사 손익 검토 보고서",prior==null ? null : prior.summary(),
                    open.stream().limit(6).toList(),
                    state.failedAttempt ? "CONTINUE" : state.report==null ? "CREATE" : "REFINE",state.originalRequest,
                    state.unconfirmedInputs==null ? null : state.unconfirmedInputs.deepCopy(),List.copyOf(state.reportScope),reports.requiredTools(previousReport));
        }
        try {
            if (!state.snapshot.equals(baselines.load(Long.parseLong(state.basis.masterId())))) throw new BusinessException(ErrorCode.RESOURCE_CHANGED);
            Response response=assistant.ask(state.owner,new Request(state.basis.masterId(),null,null,job.request.message(),history),context);
            if (!state.snapshot.equals(baselines.load(Long.parseLong(state.basis.masterId())))) throw new BusinessException(ErrorCode.RESOURCE_CHANGED);
            synchronized (this) { job.view=phase(job.view,"RUNNING","COMPOSING"); }
            Report report=reports.compose(response,state.basis,job.request.message(),state.revision+1,clock.instant(),previousReport);
            synchronized (this) {
                String status=response.status().equals("FAILED") ? "FAILED"
                        : response.status().equals("COMPLETED") && !reports.incomplete(report) ? "COMPLETED" : "PARTIAL";
                if (!status.equals("FAILED")) {
                    state.report=report; state.revision=report.revision();
                    JsonNode inputs=previousInputs(report,state.unconfirmedInputs);
                    if (inputs!=null) state.unconfirmedInputs=inputs;
                    if (response.brief()!=null) for (Requirement requirement : response.brief().requirements()) {
                        state.reportScope.remove(requirement.question()); state.reportScope.add(requirement.question());
                    }
                    while (state.reportScope.size()>12) state.reportScope.removeFirst();
                }
                state.history.add(new History("user",job.request.message()));
                state.history.add(new History("assistant",historyText(response)));
                while (state.history.size()>8) state.history.removeFirst();
                state.pendingQuestions.clear();
                if (response.brief()!=null) response.brief().requirements().stream().filter(value -> !value.status().equals("ANSWERED")).map(Requirement::question).forEach(state.pendingQuestions::add);
                state.failedAttempt=status.equals("FAILED"); state.lastRunId=job.view.id();
                job.view=new Run(job.view.id(),state.id,status,"DONE",job.view.startedAt(),clock.instant(),report,
                        status.equals("FAILED") ? response.diagnostics()==null ? "MODEL_UNAVAILABLE" : response.diagnostics().completionReason() : null,
                        status.equals("FAILED") ? "검토를 완료하지 못했습니다. 확인된 근거와 진단을 보고 같은 기준으로 다시 요청해 주세요." : null);
                state.activeRunId=null;
            }
        } catch (RuntimeException exception) {
            synchronized (this) {
                String code=exception instanceof BusinessException business ? business.getCode() : "PROCESSING_UNAVAILABLE";
                String message=code.equals("RESOURCE_CHANGED") ? "기준 데이터가 변경되었습니다. 기준본을 다시 선택해 주세요." : "검토를 진행하지 못했습니다. 연결과 접근 권한을 확인하고 다시 요청해 주세요.";
                job.view=new Run(job.view.id(),state.id,"FAILED","DONE",job.view.startedAt(),clock.instant(),null,code,message);
                state.failedAttempt=true; state.lastRunId=job.view.id();
                state.history.add(new History("user",job.request.message())); state.history.add(new History("assistant",message));
                while (state.history.size()>8) state.history.removeFirst();
                state.activeRunId=null;
            }
        }
    }

    /** 목적: 이전 보고서는 새 요청의 문맥으로만 남기고 근거 ID를 재사용하지 않는다. Args: response 검증 응답. Returns: 2천 자 이내 문맥. Raises: 없음. Side Effects: 없음. */
    private String historyText(Response response) {
        StringBuilder text=new StringBuilder("이전 검토 문맥이며 현재 근거가 아닙니다. 같은 기준의 최신 관찰로 다시 확인하세요.\n").append(response.answer());
        if (response.brief()!=null) for (Finding finding : response.brief().findings()) text.append("\n").append(finding.kind()).append(": ").append(finding.text());
        return text.substring(0,Math.min(2000,text.length()));
    }

    /** 목적: 계산 입력만 보존하고 목표 수정은 관찰 순서대로 동기화한다. Args: report 최신 검증 보고서, prior 보존된 미확인 입력. Returns: 최대 12KB 입력 또는 null. Raises: 없음. Side Effects: 메모리 사본만; 과거 결과·인용을 근거로 승격하지 않는다. */
    private JsonNode previousInputs(Report report, JsonNode prior) {
        if (report==null) return null;
        var inputs=prior==null ? JsonNodeFactory.instance.objectNode() : (com.fasterxml.jackson.databind.node.ObjectNode) prior.deepCopy();
        for (Observation observation : report.response().observations()) {
            if (!observation.status().equals("SUCCESS") || observation.data()==null) continue;
            if (observation.tool().equals("scenario_simulate") && observation.data().path("input").isObject()) {
                inputs.set("scenario_simulate",observation.data().get("input").deepCopy());
                var goal=inputs.putObject("goal_preview");
                goal.set("targetYear",observation.data().get("input").get("targetYear")); goal.set("targetProfitEok",observation.data().get("input").get("targetProfitEok"));
            }
            if (observation.tool().equals("goal_preview") && observation.data().path("targetProfitEok").isTextual()) {
                var goal=inputs.putObject("goal_preview"); goal.put("targetYear",report.basis().year()); goal.put("targetProfitEok",observation.data().get("targetProfitEok").textValue());
                if (inputs.path("scenario_simulate").isObject()) {
                    var scenario=(com.fasterxml.jackson.databind.node.ObjectNode)inputs.get("scenario_simulate");
                    scenario.put("targetYear",report.basis().year()); scenario.put("targetProfitEok",observation.data().get("targetProfitEok").textValue());
                }
            }
        }
        return inputs.isEmpty() || inputs.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8).length>12000 ? null : inputs;
    }

    /** 목적: 활성 권한·소유권·TTL을 한 경계에서 검사한다. Args: actor 사용자, id 세션. Returns: 내부 상태. Raises: 권한·만료 오류. Side Effects: DB 읽기·메모리 만료 정리. */
    private State require(AuthenticatedUser actor, String id) {
        artifacts.assertCurrent(actor); expire(); State state=sessions.get(id);
        if (state==null || !state.owner.id().equals(actor.id())) throw missing();
        return state;
    }

    /** 목적: 내부 가변 상태를 노출하지 않고 현재 보고서를 반환한다. Args: state 내부 상태. Returns: 불변 DTO. Raises: 없음. Side Effects: 없음. */
    private Session view(State state) { return new Session(state.id,state.basis,state.revision,state.expires,state.activeRunId==null ? "IDLE" : "RUNNING",state.activeRunId,state.lastRunId,state.report); }

    /** 목적: 실행 식별자와 시작 시각을 보존해 진행 단계를 바꾼다. Args: run 기존 실행, status 상태, phase 단계. Returns: 새 DTO. Raises: 없음. Side Effects: 없음. */
    private Run phase(Run run, String status, String phase) { return new Run(run.id(),run.sessionId(),status,phase,run.startedAt(),null,null,null,null); }

    /** 목적: 만료된 세션과 연결 실행을 메모리에서 제거한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 해당 메모리 객체 제거만; 실행 중 작업은 종료 후 만료 처리. */
    private void expire() {
        sessions.entrySet().removeIf(value -> value.getValue().activeRunId==null && !value.getValue().expires.isAfter(clock.instant()));
        jobs.entrySet().removeIf(value -> !sessions.containsKey(value.getValue().sessionId));
    }

    /** 목적: 타인 세션과 미존재·만료를 구분해서 노출하지 않는다. Args: 없음. Returns: 공통 오류. Raises: 없음. Side Effects: 없음. */
    private BusinessException missing() { return new BusinessException(HttpStatus.NOT_FOUND,"WORKSPACE_EXPIRED","보고서 작업공간이 만료되었거나 접근할 수 없습니다. 새 보고서를 시작해 주세요."); }

    /** 목적: 애플리케이션 종료 시 대기 실행을 정리한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: 메모리 작업자 중단; 영구 저장 없음. */
    @PreDestroy
    public void close() { executor.shutdownNow(); }

    private static final class State {
        final String id; final AuthenticatedUser owner; final Baseline basis; final Snapshot snapshot;
        final List<History> history=new ArrayList<>(); final Map<String,Job> requests=new HashMap<>();
        final List<String> reportScope=new ArrayList<>();
        final List<String> pendingQuestions=new ArrayList<>();
        Instant expires; int revision; String activeRunId; String lastRunId; boolean failedAttempt; String originalRequest; JsonNode unconfirmedInputs; Report report;
        /** 목적: 세션 기준을 고정한다. Args: id 세션, owner 사용자, basis 기준표시, snapshot 정확한 기준값, expires 만료. Returns: 상태. Raises: 없음. Side Effects: 메모리 초기화만. */
        State(String id, AuthenticatedUser owner, Baseline basis, Snapshot snapshot, Instant expires) { this.id=id; this.owner=owner; this.basis=basis; this.snapshot=snapshot; this.expires=expires; }
    }
    private static final class Job {
        final Long owner; final String sessionId; final StartRun request; Run view;
        /** 목적: 요청 멱등성과 실행 소유권을 고정한다. Args: owner 사용자, sessionId 세션, request 원요청, view 실행 DTO. Returns: 작업. Raises: 없음. Side Effects: 메모리 초기화만. */
        Job(Long owner, String sessionId, StartRun request, Run view) { this.owner=owner; this.sessionId=sessionId; this.request=request; this.view=view; }
    }
}
