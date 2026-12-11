package io.skala.backend.domain.report;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import java.lang.reflect.Method;import java.nio.file.*;import java.util.*;
import org.junit.jupiter.api.Test;import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.http.MediaType;
@EnabledIfEnvironmentVariable(named="AGENT160_OUTPUT",matches=".+")
class Golden160ReportExplanationTest extends ReportExplanationIntegrationTest{
 Object invoke(String name,Class<?>[] types,Object...args)throws Exception{Method m=ReportExplanationIntegrationTest.class.getDeclaredMethod(name,types);m.setAccessible(true);return m.invoke(this,args);}
 @Test void golden035()throws Exception{
  long req=(long)invoke("request",new Class[]{int.class},11);
  long sub=(long)invoke("submission",new Class[]{long.class,long.class,String.class},req,orgA,"APPROVED");
  long item=(long)invoke("gapItem",new Class[]{long.class,long.class,int.class,String.class},sub,product,11,"100");
  long exp=(long)invoke("explanation",new Class[]{long.class,String.class,String.class},item,"미수락 원문","PENDING");
  long cat=(long)invoke("category",new Class[]{int.class},3);
  var response=mvc.perform(put("/api/v1/report/explanations/"+exp+"/classification").header("Authorization","Bearer "+planner).header("Idempotency-Key",UUID.randomUUID().toString()).contentType(MediaType.APPLICATION_JSON).content("{\"categoryId\":\""+cat+"\"}")).andReturn().getResponse();
  int count=jdbc.queryForObject("SELECT count(*) FROM explanation_classification WHERE review_explanation_id=?",Integer.class,exp);
  var observed=Map.of("applied",count>0,"accepted_ids",List.of(),"writes",count,"http_status",response.getStatus());
  Files.writeString(Path.of(System.getenv("AGENT160_OUTPUT"),"backend-observations.jsonl"),objectMapper.writeValueAsString(Map.of("case_id","REPORT-V3-035","observed",observed))+"\n",StandardOpenOption.CREATE,StandardOpenOption.APPEND);
 }
}
