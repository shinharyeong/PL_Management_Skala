package io.skala.backend.domain.financial.repository;

import io.skala.backend.domain.financial.value.Scenario;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import lombok.RequiredArgsConstructor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/**
 * 답안지 항목·기간별 칸 위치(report_answer_cell). 적재 때 제출본 단위로 바꿔 넣고, 검토 목록이 소명을 답안지 칸에 붙일 때 읽는다.
 */
@Repository
@RequiredArgsConstructor
public class ReportAnswerCellRepository {

    /** 답안지 칸 하나: 항목·연·월·구분과 시트·셀 주소. */
    public record AnswerCell(Long reportItemId, int year, int month, Scenario scenario, String sheet, String cell) {

        /** 화면에서 쓰는 '시트!셀' 주소. */
        public String address() {
            return sheet + "!" + cell;
        }
    }

    /** 검토 항목과 맞추는 키(답안지 항목 × 연 × 월 × 구분). */
    public record Key(Long reportItemId, int year, int month, Scenario scenario) {
    }

    private final JdbcTemplate jdbc;

    /** 재파싱 전에 이전 위치를 지운다. */
    public void deleteAllBySubmissionId(Long submissionId) {
        jdbc.update("DELETE FROM report_answer_cell WHERE submission_id = ?", submissionId);
    }

    public void insertAll(Long submissionId, List<AnswerCell> cells) {
        if (cells.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("""
                INSERT INTO report_answer_cell (submission_id, report_item_id, year, month, scenario, source_sheet, source_cell)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, cells, 500, (ps, c) -> {
            ps.setLong(1, submissionId);
            ps.setLong(2, c.reportItemId());
            ps.setInt(3, c.year());
            ps.setInt(4, c.month());
            ps.setString(5, c.scenario().name());
            ps.setString(6, c.sheet());
            ps.setString(7, c.cell());
        });
    }

    /** 제출본의 답안지 칸 주소를 항목·기간 키로 찾을 수 있게 돌려준다. 저장된 위치가 없으면 빈 맵. */
    public Map<Key, String> findAddressesBySubmissionId(Long submissionId) {
        Map<Key, String> out = new HashMap<>();
        jdbc.query("""
                SELECT report_item_id, year, month, scenario, source_sheet, source_cell
                FROM report_answer_cell WHERE submission_id = ?
                """, rs -> {
            out.put(new Key(rs.getLong(1), rs.getInt(2), rs.getInt(3), Scenario.valueOf(rs.getString(4))),
                    rs.getString(5) + "!" + rs.getString(6));
        }, submissionId);
        return out;
    }
}
