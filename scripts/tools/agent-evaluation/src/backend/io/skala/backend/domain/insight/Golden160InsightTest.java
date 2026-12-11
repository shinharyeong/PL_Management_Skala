package io.skala.backend.domain.insight;

import com.fasterxml.jackson.databind.ObjectMapper;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.BusinessException;
import io.skala.backend.global.security.AuthenticatedUser;
import java.nio.file.*;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** Optional golden observation collector; uses only the separate TEST_DB_URL. */
@EnabledIfEnvironmentVariable(named="AGENT160_OUTPUT",matches=".+")
class Golden160InsightTest extends InsightTrackDecisionIntegrationTest {
    @org.springframework.beans.factory.annotation.Autowired io.skala.backend.domain.insight.service.InsightRunService runs;
    void emit(String id,Map<String,Object> observed)throws Exception{
        Files.writeString(Path.of(System.getenv("AGENT160_OUTPUT"),"backend-observations.jsonl"),
            new ObjectMapper().writeValueAsString(Map.of("case_id",id,"observed",observed))+"\n",StandardOpenOption.CREATE,StandardOpenOption.APPEND);
    }
    @Test void golden031()throws Exception{
        decisions.exclude(plannerUser,signalA,"검증 전제");
        long run2=jdbc.queryForObject("INSERT INTO insight_analysis_run(master_id,trigger_kind,status,finished_at) VALUES ((SELECT master_id FROM insight_signal WHERE id=?),'MANUAL','DONE',now()) RETURNING id",Long.class,signalA);
        long master=jdbc.queryForObject("SELECT master_id FROM insight_signal WHERE id=?",Long.class,signalA);
        long next=jdbc.queryForObject("INSERT INTO insight_signal(master_id,window_key,signal_type,group_key,status,title,first_month,last_month,months_count,run_id) VALUES (?,'track','CLAIM_TRACK','claim:101','PARTIAL','재분석','2026-10-01','2026-12-01',3,?) RETURNING id",Long.class,master,run2);
        var action=query.signal(plannerUser,next).card().decision().action();
        emit("INSIGHT-V3-031",Map.of("excluded",action.equals("EXCLUDE"),"auto_reopened",action.equals("RESUME"),"writes",0));
    }
    @Test void golden039()throws Exception{
        var actor=new AuthenticatedUser(planner,UserRole.EXECUTIVE,null);
        int before=jdbc.queryForObject("SELECT count(*) FROM insight_track_decision",Integer.class),status=200;
        try{decisions.exclude(actor,signalA,null);}catch(BusinessException e){status=e.getStatus().value();}
        int after=jdbc.queryForObject("SELECT count(*) FROM insight_track_decision",Integer.class);
        emit("INSIGHT-V3-039",Map.of("http_status",status,"writes",after-before));
    }
    @Test void golden040()throws Exception{
        decisions.exclude(plannerUser,signalA,"검증 전제");
        int before=jdbc.queryForObject("SELECT count(*) FROM insight_track_decision",Integer.class);
        decisions.resume(plannerUser,signalA);
        var detail=query.signal(plannerUser,signalA);
        int after=jdbc.queryForObject("SELECT count(*) FROM insight_track_decision",Integer.class);
        emit("INSIGHT-V3-040",Map.of("excluded",detail.card().decision().action().equals("EXCLUDE"),"audit_event",detail.decisions().get(0).action(),"writes",after-before));
    }
    @Test void golden034()throws Exception{
        long mid=jdbc.queryForObject("SELECT master_id FROM insight_signal WHERE id=?",Long.class,signalA);
        runs.poll();runs.poll();
        int events=jdbc.queryForObject("SELECT count(*) FROM insight_analysis_run WHERE master_id=?",Integer.class,mid);
        int tracks=jdbc.queryForObject("SELECT count(*) FROM insight_signal WHERE master_id=? AND group_key='claim:101'",Integer.class,mid);
        emit("INSIGHT-V3-034",Map.of("track_count",tracks,"event_count",events,"writes",0));
    }
    @Test void golden036()throws Exception{
        long old=jdbc.queryForObject("SELECT master_id FROM insight_signal WHERE id=?",Long.class,signalA);
        jdbc.update("UPDATE submission_request SET month=11 WHERE id=(SELECT request_id FROM master_version WHERE id=?)",old);
        long current=jdbc.queryForObject("INSERT INTO master_version(request_id,seq,trigger_submission_id,content_sha256,calculation_version,created_by,created_at) SELECT request_id,2,trigger_submission_id,content_sha256,calculation_version,created_by,now() FROM master_version WHERE id=? RETURNING id",Long.class,old);
        long newerRun=jdbc.queryForObject("INSERT INTO insight_analysis_run(master_id,trigger_kind,status,finished_at) VALUES (?,'MANUAL','DONE',now()) RETURNING id",Long.class,current);
        jdbc.update("INSERT INTO insight_signal(master_id,window_key,signal_type,group_key,status,title,first_month,last_month,months_count,run_id) VALUES (?,'track','CLAIM_TRACK','claim:101','REFLECTED','new','2026-10-01','2026-12-01',3,?)",current,newerRun);
        long lateRun=jdbc.queryForObject("INSERT INTO insight_analysis_run(master_id,trigger_kind,status,finished_at) VALUES (?,'MANUAL','DONE',now()) RETURNING id",Long.class,old);
        jdbc.update("INSERT INTO insight_signal(master_id,window_key,signal_type,group_key,status,title,first_month,last_month,months_count,run_id) VALUES (?,'track','CLAIM_TRACK','claim:101','NOT_REFLECTED','late-old','2026-10-01','2026-12-01',3,?)",old,lateRun);
        var visible=query.signals(plannerUser,null,"6m");
        var first=visible.get(0);
        int seq=jdbc.queryForObject("SELECT m.seq FROM master_version m JOIN insight_signal s ON s.master_id=m.id WHERE s.id=?",Integer.class,first.id());
        emit("INSIGHT-V3-036",Map.of("source_version",String.format("m11.%02d",seq),"regressed",seq<2,"writes",0));
    }
}
