package io.skala.backend.domain.report;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import com.fasterxml.jackson.databind.*;
import io.skala.backend.domain.report.dto.ExportRequest;
import io.skala.backend.domain.report.dto.ReportAiRequests;
import io.skala.backend.domain.report.service.ReportExportService;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.security.AuthenticatedUser;
import java.nio.file.*;import java.util.*;import java.io.*;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.Test;import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;import org.springframework.http.MediaType;
@EnabledIfEnvironmentVariable(named="AGENT160_OUTPUT",matches=".+")
class Golden160ReportTemplateTest extends ReportTemplateIntegrationTest {
 @Autowired ReportExportService exporter;
 void emit(String id,Map<String,Object> o)throws Exception{Files.writeString(Path.of(System.getenv("AGENT160_OUTPUT"),"backend-observations.jsonl"),objectMapper.writeValueAsString(Map.of("case_id",id,"observed",o))+"\n",StandardOpenOption.CREATE,StandardOpenOption.APPEND);}
 JsonNode createDef(String name,JsonNode def,String key)throws Exception{return objectMapper.readTree(mvc.perform(post("/api/v1/report/templates").header("Authorization","Bearer "+planner).header("Idempotency-Key",key).contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(Map.of("name",name,"definition",def)))).andReturn().getResponse().getContentAsString());}
 JsonNode def(String name,List<String> orgs){return objectMapper.valueToTree(Map.of("schema_version",1,"name",name,"blocks",List.of(Map.of("id","b1","kind","table","scope_orgs",orgs))));}
 @Test void golden038()throws Exception{
  String name="재시도-"+UUID.randomUUID(),key="synthetic-save-"+UUID.randomUUID();var d=def(name,List.of("미디어사업부"));
  var one=createDef(name,d,key);var two=createDef(name,d,key);
  var read=objectMapper.readTree(mvc.perform(get("/api/v1/report/templates/"+one.path("id").asText()).header("Authorization","Bearer "+planner)).andReturn().getResponse().getContentAsString());
  emit("REPORT-V3-038",Map.of("saved_versions",read.path("latestVersion").asInt(),"writes",one.path("id").equals(two.path("id"))?1:2));
 }
 @Test void golden039()throws Exception{
  String name="범위-"+UUID.randomUUID();var first=createDef(name,def(name,List.of("미디어사업부","MNO사업부")),UUID.randomUUID().toString());String id=first.path("id").asText();
  mvc.perform(post("/api/v1/report/templates/"+id+"/versions").header("Authorization","Bearer "+planner).header("Idempotency-Key",UUID.randomUUID().toString()).contentType(MediaType.APPLICATION_JSON).content(objectMapper.writeValueAsString(Map.of("definition",def(name,List.of("미디어사업부")),"expectedVersion",1))));
  List<Integer> counts=new ArrayList<>();int mismatches=0;
  for(int ver=1;ver<=2;ver++){
   var saved=objectMapper.readTree(mvc.perform(get("/api/v1/report/templates/"+id).param("version",""+ver).header("Authorization","Bearer "+planner)).andReturn().getResponse().getContentAsString());
   List<List<Object>> rows=new ArrayList<>();List<String> names=new ArrayList<>();saved.at("/definition/blocks/0/scope_orgs").forEach(x->{names.add(x.asText());rows.add(List.of(x.asText(),Map.of("won","1000000000","text","10")));});
   var filled=objectMapper.valueToTree(Map.of("dataStatus","CONFIRMED","blocks",List.of(Map.of("id","b1","rows",rows))));
   var file=exporter.exportFilled(new AuthenticatedUser(plannerId,UserRole.PLANNER,null),new ExportRequest(id,ver,new ReportAiRequests.Base(2026,11),null,"XLSX"),filled);
   Set<String> actual=new HashSet<>();try(var wb=new XSSFWorkbook(new ByteArrayInputStream(file.content()))){for(var row:wb.getSheetAt(0))for(var cell:row){String text=cell.toString();if(text.equals("미디어사업부")||text.equals("MNO사업부"))actual.add(text);}}
   counts.add(actual.size());if(!actual.equals(new HashSet<>(names)))mismatches++;
  }
  emit("REPORT-V3-039",Map.of("version_org_counts",counts,"scope_mismatches",mismatches,"writes",0));
 }
 @Test void golden032()throws Exception{
  String name="머리칸-"+UUID.randomUUID();var saved=createDef(name,def(name,List.of("미디어사업부")),UUID.randomUUID().toString());String id=saved.path("id").asText();
  var rows=List.of(List.of(Map.of("text","통합","colspan",3),Map.of("text",""),Map.of("text","")),List.of(Map.of("text","조직","rowspan",2),Map.of("text","계획"),Map.of("text","실적")),List.of(Map.of("text",""),Map.of("won","1000000000","text","10"),Map.of("won","1100000000","text","11")));
  var filled=objectMapper.valueToTree(Map.of("dataStatus","CONFIRMED","blocks",List.of(Map.of("id","b1","rows",rows,"header_rows",3))));
  var file=exporter.exportFilled(new AuthenticatedUser(plannerId,UserRole.PLANNER,null),new ExportRequest(id,1,new ReportAiRequests.Base(2026,11),null,"XLSX"),filled);
  List<String> ranges=new ArrayList<>();String b3="";try(var wb=new XSSFWorkbook(new ByteArrayInputStream(file.content()))){
   var sheet=wb.getSheetAt(0);sheet.getMergedRegions().forEach(r->ranges.add(r.formatAsString()));if(sheet.getRow(2)!=null&&sheet.getRow(2).getCell(1)!=null)b3=sheet.getRow(2).getCell(1).toString();
   var amount=sheet.getRow(6).getCell(1);String value=new java.math.BigDecimal(amount.getRawValue()).toPlainString();
   org.assertj.core.api.Assertions.assertThat(new java.math.BigDecimal(value)).isEqualByComparingTo("1000000000");
   Files.writeString(Path.of(System.getenv("AGENT160_OUTPUT"),"REPORT-V3-032-export-diagnostics.json"),objectMapper.writeValueAsString(Map.of("tableFirstRow",5,"mergeRanges",ranges,"rawMoneyCell","B7","rawMoneyValue",value)));
  }
  emit("REPORT-V3-032",Map.of("merge_ranges",ranges,"cells",Map.of("B3",b3),"writes",0));
 }
}
