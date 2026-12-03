package io.skala.backend.domain.master.service;

import io.skala.backend.domain.file.entity.StoredObject;
import io.skala.backend.domain.file.repository.StoredObjectRepository;
import io.skala.backend.domain.file.service.FileStorage;
import io.skala.backend.domain.file.value.FilePurpose;
import io.skala.backend.domain.user.value.UserRole;
import io.skala.backend.global.exception.*;
import io.skala.backend.global.security.AuthenticatedUser;
import java.io.*;
import java.math.BigDecimal;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Approval snapshots are immutable. Store once under the master row lock, serve the same bytes thereafter. */
@Service @RequiredArgsConstructor
public class MasterArtifactService {
    private final JdbcTemplate jdbc;
    private final FileStorage storage;
    private final StoredObjectRepository objects;
    private final MasterQueryService monthly;
    private final AnnualMasterQueryService annual;

    public record Artifact(String objectKey, long sizeBytes, String sha256) {}
    public record Amount(String itemCode,String itemName,int year,int month,String scenario,BigDecimal amount) {}

    @Transactional
    public Artifact generate(AuthenticatedUser actor, long id, boolean isAnnual) throws IOException {
        actor.requireRole(UserRole.PLANNER);
        return generate(id,isAnnual);
    }
    @Transactional
    public Artifact generate(long id, boolean isAnnual) throws IOException {
        List<String> found=jdbc.query("SELECT file_object_key FROM "+table(isAnnual)+" WHERE id=? FOR UPDATE",
                (rs,i)->rs.getString(1),id);
        if(found.isEmpty())throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        String key=found.get(0); // Null is valid for a historical master awaiting its first export.
        if(key!=null)return info(objects.findById(key).orElseThrow(()->new BusinessException(ErrorCode.RESOURCE_NOT_FOUND)));
        ByteArrayOutputStream out=new ByteArrayOutputStream();
        if(isAnnual)annual.writeExcel(id,out);else monthly.writeExcel(id,out);
        StoredObject saved=storage.save(FilePurpose.MASTER_EXCEL,"master.xlsx","application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",new ByteArrayInputStream(out.toByteArray()));
        objects.flush();
        jdbc.update("UPDATE "+table(isAnnual)+" SET file_object_key=? WHERE id=?",saved.getObjectKey(),id);
        return info(saved);
    }
    @Transactional(readOnly=true)
    public byte[] download(AuthenticatedUser actor,long id,boolean isAnnual) throws IOException {
        actor.requireRole(UserRole.PLANNER);
        List<String> keys=jdbc.query("SELECT file_object_key FROM "+table(isAnnual)+" WHERE id=?",(rs,i)->rs.getString(1),id);
        if(keys.isEmpty())throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);
        if(keys.get(0)==null)throw new BusinessException(ErrorCode.RESOURCE_CHANGED,"master 파일을 먼저 생성해 주세요.");
        StoredObject stored=objects.findById(keys.get(0)).orElseThrow(()->new BusinessException(ErrorCode.RESOURCE_NOT_FOUND));
        try(InputStream in=storage.open(stored)){return in.readAllBytes();}
    }
    /** Same item/year/month/scenario across ALL source organizations. No hierarchical subtotal double counting. */
    @Transactional(readOnly=true)
    public List<Amount> aggregate(AuthenticatedUser actor,long id,boolean isAnnual) {
        actor.requireRole(UserRole.PLANNER);
        if(isAnnual)annual.filename(actor,id);else monthly.filename(actor,id);
        return jdbc.query("""
            SELECT ri.code,ri.name,v.year,v.month,v.scenario,sum(v.amount) AS amount
              FROM %s ms JOIN %s m ON m.id=ms.master_id
              JOIN submission_request r ON r.id=m.request_id JOIN annual_plan p ON p.id=r.annual_plan_id
              JOIN financial_line l ON l.submission_id=ms.submission_id
              JOIN report_item ri ON ri.id=l.report_item_id JOIN financial_value v ON v.line_id=l.id
             WHERE ms.master_id=? AND v.year=p.year %s AND NOT EXISTS (SELECT 1 FROM review_item approval_item
 WHERE approval_item.submission_id=l.submission_id AND approval_item.report_item_id=l.report_item_id
 AND approval_item.year=v.year AND approval_item.month=v.month AND approval_item.scenario=v.scenario
 AND approval_item.scenario<>'PLAN' AND approval_item.active=true AND approval_item.reflected_at IS NULL)
             GROUP BY ri.code,ri.name,ri.display_order,v.year,v.month,v.scenario
             ORDER BY ri.display_order,ri.code,v.year,v.month,v.scenario
            """.formatted(isAnnual?"annual_master_source":"master_source",table(isAnnual),isAnnual?"AND v.scenario='PLAN'":""),
            (rs,i)->new Amount(rs.getString("code"),rs.getString("name"),rs.getInt("year"),rs.getInt("month"),rs.getString("scenario"),rs.getBigDecimal("amount")),id);
    }
    private static String table(boolean annual){return annual?"annual_master":"master_version";}
    private static Artifact info(StoredObject o){return new Artifact(o.getObjectKey(),o.getSizeBytes(),o.getSha256());}
}
