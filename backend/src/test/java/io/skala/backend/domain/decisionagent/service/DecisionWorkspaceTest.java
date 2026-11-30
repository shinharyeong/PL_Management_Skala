package io.skala.backend.domain.decisionagent.service;

import static io.skala.backend.domain.decisionagent.dto.DecisionWorkspaceDtos.*;
import static io.skala.backend.domain.decisionagent.dto.DecisionAssistantDtos.*;
import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import io.skala.backend.domain.decisionagent.dto.DecisionAgentDtos.*;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.security.AuthenticatedUser;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.ByteArrayInputStream;
import java.time.*;
import java.util.*;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import org.apache.poi.ss.usermodel.CellType;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** DB 생성 없이 작업 재개·멱등성·권한·기준·최종 보고서의 실제 계약을 검증한다. */
class DecisionWorkspaceTest {
    private final DecisionBaselineLoader baselines=mock(DecisionBaselineLoader.class);
    private final DecisionAssistantService assistant=mock(DecisionAssistantService.class);
    private final DecisionReportArtifactStore artifacts=mock(DecisionReportArtifactStore.class);
    private final DecisionWorkspaceReport reports=new DecisionWorkspaceReport();
    private final ExecutorService executor=mock(ExecutorService.class);
    private final Clock clock=mock(Clock.class);
    private final AuthenticatedUser actor=new AuthenticatedUser(1L,UserRole.PLANNER,null);
    private final Instant now=Instant.parse("2026-11-30T00:00:00Z");
    private final Snapshot snapshot=new Snapshot("3","master_ver10.01",2026,10,OffsetDateTime.ofInstant(now,ZoneOffset.UTC),List.of("5"),List.of(new Organization("9","D","검증 조직","100","80","20")),"20");
    private final List<Runnable> queued=new ArrayList<>();
    private DecisionWorkspaceService service;

    /** 목적: 모든 저장소와 AI를 메모리 대역으로 준비한다. Args: 없음. Returns: 없음. Raises: 없음. Side Effects: mock 초기화만. */
    @BeforeEach
    void prepare() {
        when(clock.instant()).thenReturn(now); when(baselines.load(3L)).thenReturn(snapshot);
        doAnswer(invocation -> { queued.add(invocation.getArgument(0)); return null; }).when(executor).execute(any());
        service=new DecisionWorkspaceService(baselines,assistant,artifacts,reports,clock,executor);
        when(assistant.ask(eq(actor),any(),any())).thenReturn(response("COMPLETED"));
    }

    /** 목적: 연도 필터 없이 최신 확정본을 제안하고 빈 경우를 구분한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: mock 조회만. */
    @Test
    void proposesLatestWithoutGuessingCurrentYear() {
        var baseline=new Baseline("3","기준",2025,12,snapshot.asOf(),1);
        when(baselines.recent()).thenReturn(List.of(baseline));
        assertThat(service.basis(actor,null).proposed()).isEqualTo(baseline); verify(baselines,never()).list(any());
        when(baselines.recent()).thenReturn(List.of()); assertThat(service.basis(actor,null).proposed()).isNull();
    }

    /** 목적: 작업은 요청 접수 후 실행되고 새로고침 조회에서 같은 결과를 제공한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 실행만. */
    @Test
    void resumesQueuedAndCompletedWorkWithoutDuplicateModelCall() {
        Session session=create(); StartRun request=request("현황을 검토해 줘",0,"request-key-00001");
        Run run=service.start(actor,session.id(),request);
        assertThat(run.status()).isEqualTo("QUEUED"); assertThat(service.session(actor,session.id()).activeRunId()).isEqualTo(run.id());
        assertThat(service.start(actor,session.id(),request).id()).isEqualTo(run.id()); assertThat(queued).hasSize(1);
        queued.getFirst().run();
        assertThat(service.run(actor,run.id()).status()).isEqualTo("COMPLETED");
        assertThat(service.session(actor,session.id()).revision()).isEqualTo(1);
        assertThat(service.start(actor,session.id(),request).id()).isEqualTo(run.id());
        verify(assistant,times(1)).ask(eq(actor),any(),any());
    }

    /** 목적: 다른 사용자가 세션·실행을 읽지 못하게 한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 조회만. */
    @Test
    void rejectsOtherOwnerForSessionRunAndExport() {
        Session session=create(); Run run=service.start(actor,session.id(),request("검토",0,"request-key-00001"));
        var other=new AuthenticatedUser(2L,UserRole.PLANNER,null);
        assertThatThrownBy(() -> service.session(other,session.id())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.run(other,run.id())).isInstanceOf(BusinessException.class);
        assertThatThrownBy(() -> service.export(other,session.id(),new ExportReport(1))).isInstanceOf(BusinessException.class);
    }

    /** 목적: 중복키의 다른 내용·동시 요청·낡은 revision을 거부한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 실행만. */
    @Test
    void protectsIdempotencyAndReportRevision() {
        Session session=create(); service.start(actor,session.id(),request("검토",0,"request-key-00001"));
        assertThatThrownBy(() -> service.start(actor,session.id(),request("다른 요청",0,"request-key-00001"))).isInstanceOf(BusinessException.class).extracting("code").isEqualTo("IDEMPOTENCY_KEY_REUSED");
        assertThatThrownBy(() -> service.start(actor,session.id(),request("추가 요청",0,"request-key-00002"))).isInstanceOf(BusinessException.class).extracting("code").isEqualTo("REQUEST_IN_PROGRESS");
        queued.getFirst().run();
        assertThatThrownBy(() -> service.start(actor,session.id(),request("추가 요청",0,"request-key-00002"))).isInstanceOf(BusinessException.class).extracting("code").isEqualTo("RESOURCE_CHANGED");
    }

    /** 목적: 실행 실패가 마지막 검토 보고서를 지우지 않으며 현재 조회 결과를 별도 제공한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: mock 실행만. */
    @Test
    void retainsLastReportOnFailureAndProvidesContextForFollowUp() {
        Session session=create(); service.start(actor,session.id(),request("현황 검토",0,"request-key-00001")); queued.getFirst().run();
        Report prior=service.session(actor,session.id()).report();
        when(assistant.ask(eq(actor),any(),any())).thenAnswer(invocation -> {
            Request request=invocation.getArgument(1); WorkspaceContext context=invocation.getArgument(2);
            assertThat(request.history()).hasSize(2); assertThat(context.intent()).isEqualTo("REFINE");
            assertThat(context.previousSummary()).isEqualTo(prior.response().answer());
            assertThat(context.originalRequest()).isEqualTo("현황 검토"); assertThat(context.reportScope()).contains("현황 확인");
            assertThat(context.requiredTools()).contains("company_pnl","organization_pnl");
            return response("FAILED");
        });
        Run run=service.start(actor,session.id(),request("추가 검토",1,"request-key-00002")); queued.get(1).run();
        assertThat(service.run(actor,run.id()).status()).isEqualTo("FAILED");
        assertThat(service.session(actor,session.id()).report()).isEqualTo(prior);
        assertThat(service.session(actor,session.id()).revision()).isEqualTo(1);
    }

    /** 목적: 첫 실행 실패 후에도 원요청을 잃지 않고 새 근거를 읽도록 이어간다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 대역만. */
    @Test
    void continuesFirstFailedAttemptAfterReload() {
        when(assistant.ask(eq(actor),any(),any())).thenReturn(response("FAILED"));
        Session session=create(); Run first=service.start(actor,session.id(),request("현황 검토",0,"request-key-00001")); queued.getFirst().run();
        assertThat(service.session(actor,session.id()).lastRunId()).isEqualTo(first.id());
        assertThat(service.session(actor,session.id()).report()).isNull();
        when(assistant.ask(eq(actor),any(),any())).thenAnswer(invocation -> {
            Request request=invocation.getArgument(1); WorkspaceContext context=invocation.getArgument(2);
            assertThat(context.intent()).isEqualTo("CONTINUE"); assertThat(context.originalRequest()).isEqualTo("현황 검토");
            assertThat(request.history()).hasSize(2); return response("COMPLETED");
        });
        Run next=service.start(actor,session.id(),request("이어서 검토해 줘",0,"request-key-00002")); queued.get(1).run();
        assertThat(service.run(actor,next.id()).status()).isEqualTo("COMPLETED");
    }

    /** 목적: 중간 업무 조회 뒤에도 가정 입력을 유지하고 새 목표와 충돌하지 않게 한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 대역만. */
    @Test
    void retainsScenarioInputsAcrossOtherRequestsAndSynchronizesGoal() {
        var data=new ObjectMapper().createObjectNode();
        data.putObject("input").put("targetYear",2026).put("targetProfitEok","1000").put("marker","unconfirmed");
        when(assistant.ask(eq(actor),any(),any())).thenReturn(withInput("scenario_simulate",data));
        Session session=create(); service.start(actor,session.id(),request("가정 검토",0,"request-key-00001")); queued.getFirst().run();
        when(assistant.ask(eq(actor),any(),any())).thenReturn(response("COMPLETED"));
        service.start(actor,session.id(),request("업무도 확인",1,"request-key-00002")); queued.get(1).run();
        when(assistant.ask(eq(actor),any(),any())).thenReturn(withInput("goal_preview",new ObjectMapper().createObjectNode().put("targetProfitEok","1100")));
        service.start(actor,session.id(),request("목표만 변경",2,"request-key-00003")); queued.get(2).run();
        when(assistant.ask(eq(actor),any(),any())).thenAnswer(invocation -> {
            WorkspaceContext context=invocation.getArgument(2);
            assertThat(context.previousInputs().at("/scenario_simulate/targetProfitEok").textValue()).isEqualTo("1100");
            assertThat(context.previousInputs().at("/scenario_simulate/marker").textValue()).isEqualTo("unconfirmed");
            assertThat(context.previousInputs().at("/goal_preview/targetProfitEok").textValue()).isEqualTo("1100");
            assertThat(context.requiredTools()).contains("company_pnl","organization_pnl","scenario_simulate","goal_preview");
            return response("COMPLETED");
        });
        service.start(actor,session.id(),request("마진만 수정",3,"request-key-00004")); queued.get(3).run();
        assertThat(service.session(actor,session.id()).revision()).isEqualTo(4);
    }

    /** 목적: 이미 검증된 도구 입력 대역을 응답에 붙인다. Args: tool 도구 이름, data 합성 데이터. Returns: 테스트 응답. Raises: 없음. Side Effects: 메모리만. */
    private Response withInput(String tool, com.fasterxml.jackson.databind.JsonNode data) {
        var base=response("COMPLETED"); var source=base.observations().getFirst();
        return new Response(base.mode(),base.status(),base.answer(),base.context(),base.toolCalls(),
                List.of(new Observation(source.id(),tool,source.label(),source.status(),source.basis(),data,List.of())),base.citations(),base.nextActions(),base.limitations(),base.brief());
    }

    /** 목적: 기준 금액이 바뀌면 재조회 사실을 새 기준처럼 섞지 않는다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: mock 실행만. */
    @Test
    void blocksChangedBaselineBeforeModelCall() {
        Session session=create(); Run run=service.start(actor,session.id(),request("검토",0,"request-key-00001"));
        when(baselines.load(3L)).thenReturn(new Snapshot(snapshot.masterId(),snapshot.masterLabel(),2026,10,snapshot.asOf(),snapshot.sourceSubmissionIds(),snapshot.organizations(),"21"));
        queued.getFirst().run();
        assertThat(service.run(actor,run.id()).errorCode()).isEqualTo("RESOURCE_CHANGED"); verifyNoInteractions(assistant);
    }

    /** 목적: 모델 실행 중 기준이 변경되어도 원래 세션에 새 수치를 게시하지 않는다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: mock 실행만. */
    @Test
    void blocksBaselineChangeBeforePublishingReport() {
        Session session=create(); Run run=service.start(actor,session.id(),request("검토",0,"request-key-00001"));
        when(assistant.ask(eq(actor),any(),any())).thenAnswer(invocation -> {
            when(baselines.load(3L)).thenReturn(new Snapshot(snapshot.masterId(),snapshot.masterLabel(),2026,10,snapshot.asOf(),snapshot.sourceSubmissionIds(),snapshot.organizations(),"21"));
            return response("COMPLETED");
        });
        queued.getFirst().run();
        assertThat(service.run(actor,run.id()).errorCode()).isEqualTo("RESOURCE_CHANGED");
        assertThat(service.session(actor,session.id()).report()).isNull();
    }

    /** 목적: 한 시간 뒤 작업공간·실행 근거 접근을 만료시킨다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 시각 변경만. */
    @Test
    void expiresSessionsAndRunsTogether() {
        Session session=create(); Run run=service.start(actor,session.id(),request("검토",0,"request-key-00001")); queued.getFirst().run();
        when(clock.instant()).thenReturn(now.plusSeconds(3601));
        assertThatThrownBy(() -> service.session(actor,session.id())).isInstanceOf(BusinessException.class).extracting("code").isEqualTo("WORKSPACE_EXPIRED");
        assertThatThrownBy(() -> service.run(actor,run.id())).isInstanceOf(BusinessException.class);
    }

    /** 목적: 작업자가 포화되어도 영구 RUNNING 상태나 유령 멱등키를 남기지 않는다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: mock 예약 실패만. */
    @Test
    void rollsBackRejectedQueueReservation() {
        Session session=create(); doThrow(new RejectedExecutionException()).when(executor).execute(any());
        assertThatThrownBy(() -> service.start(actor,session.id(),request("검토",0,"request-key-00001"))).isInstanceOf(BusinessException.class);
        assertThat(service.session(actor,session.id()).status()).isEqualTo("IDLE");
    }

    /** 목적: 파일에는 최종 판단·근거 원문을 포함하고 긴 소수와 수식 모양 문장을 문자열로 보존한다. Args: 없음. Returns: 없음. Raises: IOException 또는 단언 오류. Side Effects: 메모리 XLSX 생성만. */
    @Test
    void exportsFinalNarrativeAndPreciseEvidenceWithoutFormulaExecution() throws Exception {
        Report report=reports.compose(response("COMPLETED"),new Baseline("3","기준",2026,10,snapshot.asOf(),1),"요청",1,now);
        try (var book=new XSSFWorkbook(new ByteArrayInputStream(reports.export(report)))) {
            assertThat(book.getSheet("검토 보고서").getRow(5).getCell(1).getStringCellValue()).isEqualTo("확인된 손익을 검토했습니다.");
            var evidence=book.getSheet("조회 원장");
            assertThat(evidence.getRow(3).getCell(3).getStringCellValue()).isEqualTo("12345678901234567890.123456");
            assertThat(evidence.getRow(4).getCell(3).getCellType()).isEqualTo(CellType.STRING);
            assertThat(evidence.getRow(4).getCell(3).getStringCellValue()).isEqualTo("=SUM(A1:A2)");
            assertThat(book.getNumberOfSheets()).isEqualTo(6);
            assertThat(book.getSheet("보고서 확인 범위").getRow(1).getCell(1).getStringCellValue()).isEqualTo("READY");
        }
    }

    /** 목적: 내보내기는 화면에서 검토한 revision과 일치해야 한다. Args: 없음. Returns: 없음. Raises: 단언 오류. Side Effects: 메모리 파일 생성만. */
    @Test
    void exportsOnlyReviewedCurrentRevision() {
        Session session=create(); service.start(actor,session.id(),request("검토",0,"request-key-00001")); queued.getFirst().run();
        assertThatThrownBy(() -> service.export(actor,session.id(),new ExportReport(2))).isInstanceOf(BusinessException.class);
        service.export(actor,session.id(),new ExportReport(1)); verify(artifacts).put(eq(actor),contains("r1.xlsx"),any(byte[].class));
        service.start(actor,session.id(),request("추가",1,"request-key-00002"));
        assertThatThrownBy(() -> service.export(actor,session.id(),new ExportReport(1))).isInstanceOf(BusinessException.class);
    }

    /** 목적: 테스트 세션을 발급한다. Args: 없음. Returns: 세션. Raises: 설정 오류. Side Effects: 메모리 생성. */
    private Session create() { return service.create(actor,new CreateSession("3")); }
    /** 목적: 고정 입력으로 실행 요청을 만든다. Args: message 질문, revision 버전, key 요청키. Returns: 요청. Raises: 없음. Side Effects: 없음. */
    private StartRun request(String message,int revision,String key) { return new StartRun(message,revision,key); }
    /** 목적: 이미 검증된 응답 대역을 만든다. Args: status 완료 상태. Returns: 합성 근거 응답. Raises: JSON 오류. Side Effects: 메모리 객체만. */
    private Response response(String status) {
        var data=new ObjectMapper().createObjectNode().put("amountWon","12345678901234567890.123456").put("note","=SUM(A1:A2)");
        var context=new Context("3","master_ver10.01",2026,10,null,null,snapshot.asOf());
        var observation=new Observation("obs-1","company_pnl","전사 손익","SUCCESS",new Basis("3",2026,10,null,null,snapshot.asOf(),"계획 대비"),data,List.of());
        var citation=new Citation("obs-1","/data/amountWon","12345678901234567890.123456");
        var brief=new Brief("확인된 손익을 검토했습니다.",List.of(new Requirement("q1","검토","현황 확인","ANSWERED",List.of("f1"),null,null)),List.of(new Finding("f1","FACT","손익 근거가 있습니다.",List.of(citation),null)));
        var organizationData=new ObjectMapper().createObjectNode(); organizationData.putObject("summary").put("scopeOrganizationCount",1);
        var organization=new Observation("obs-2","organization_pnl","조직 손익","SUCCESS",observation.basis(),organizationData,List.of());
        return new Response("MODEL",status,brief.summary(),context,
                List.of(new ToolCall("call-1","company_pnl","전사 손익","SUCCESS","obs-1"),new ToolCall("call-2","organization_pnl","조직 손익","SUCCESS","obs-2")),
                List.of(observation,organization),List.of(citation),List.of(),List.of("조건부 효과는 실적이 아닙니다."),brief);
    }
}
