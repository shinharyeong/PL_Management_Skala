package io.skala.backend.domain.master.controller;

import io.skala.backend.domain.master.dto.MasterResponse;
import io.skala.backend.domain.master.service.MasterQueryService;
import io.skala.backend.global.security.AuthenticatedUser;
import io.skala.backend.global.security.CurrentUser;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** ARCH-04 월별 master 목록, ARCH-05 master 엑셀 다운로드 */
@RestController
@RequiredArgsConstructor
@RequestMapping("/api/v1/masters")
public class MasterController {

    private static final MediaType XLSX =
            MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");

    private final MasterQueryService masterService;
    private final CurrentUser currentUser;
    private final io.skala.backend.domain.master.service.MasterArtifactService artifacts;

    @GetMapping
    public MasterResponse.ListResponse list(@RequestParam(required = false) Integer year,
                                            @RequestParam(required = false) Integer month) {
        return masterService.list(currentUser.get(), year, month);
    }

    @org.springframework.web.bind.annotation.PostMapping("/{masterId}/file")
    public io.skala.backend.domain.master.service.MasterArtifactService.Artifact generate(@PathVariable Long masterId) throws IOException {
        return artifacts.generate(currentUser.get(), masterId, false);
    }

    @GetMapping("/{masterId}/aggregate")
    public java.util.List<io.skala.backend.domain.master.service.MasterArtifactService.Amount> aggregate(@PathVariable Long masterId) {
        return artifacts.aggregate(currentUser.get(), masterId, false);
    }

    @GetMapping("/{masterId}/file")
    public ResponseEntity<byte[]> download(@PathVariable Long masterId) throws IOException {
        AuthenticatedUser actor = currentUser.get();
        String filename = masterService.filename(actor, masterId);
        byte[] file = artifacts.download(actor, masterId, false);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_DISPOSITION,
                        ContentDisposition.attachment().filename(filename, StandardCharsets.UTF_8).build().toString())
                .contentType(XLSX)
                .body(file);
    }
}
