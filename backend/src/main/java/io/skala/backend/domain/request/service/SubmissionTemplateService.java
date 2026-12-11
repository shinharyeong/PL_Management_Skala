package io.skala.backend.domain.request.service;

import io.skala.backend.domain.file.service.FileStorage;
import io.skala.backend.domain.request.exception.RequestErrorCode;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.util.Locale;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.Resource;
import org.springframework.core.io.ResourceLoader;
import org.springframework.stereotype.Service;

/**
 * 제출 양식(UP-01). 연간 계획과 월간 시트가 같은 양식이라 파일 하나를 모든 요청에 내려준다.
 * 파일 위치는 app.submission-template.location(기본 file:./templates/submission-template.xlsx).
 * storage:로 시작하면 파일 저장소(운영은 S3 팀 버킷)의 그 키에서 읽는다. 예) storage:templates/submission-template.xlsb
 * 엑셀 파일은 저장소에 커밋하지 않으므로 배포 환경에 따로 둔다.
 */
@Service
public class SubmissionTemplateService {

    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    /** 실제 배포 양식(Excel 바이너리 통합 문서) */
    private static final String XLSB = "application/vnd.ms-excel.sheet.binary.macroEnabled.12";

    static final String STORAGE_PREFIX = "storage:";

    private final FileStorage storage;
    private final String storageKey;
    private final Resource resource;
    private final String filename;

    public SubmissionTemplateService(ResourceLoader resourceLoader, FileStorage storage,
                                     @Value("${app.submission-template.location:file:./templates/submission-template.xlsx}") String location,
                                     @Value("${app.submission-template.filename:제출양식.xlsx}") String filename) {
        this.storage = storage;
        this.storageKey = location.startsWith(STORAGE_PREFIX) ? location.substring(STORAGE_PREFIX.length()) : null;
        this.resource = storageKey == null ? resourceLoader.getResource(location) : null;
        this.filename = filename;
    }

    /** 파일이 없으면 404 TEMPLATE_NOT_FOUND */
    public Download download() {
        if (storageKey != null) {
            FileStorage.KeyedFile file = storage.openKey(storageKey)
                    .orElseThrow(RequestErrorCode.TEMPLATE_NOT_FOUND::exception);
            return new Download(filename, contentType(filename), file.size(), file.content());
        }
        if (!resource.exists() || !resource.isReadable()) {
            throw RequestErrorCode.TEMPLATE_NOT_FOUND.exception();
        }
        try {
            return new Download(filename, contentType(filename), resource.contentLength(), resource.getInputStream());
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** 내려받는 파일 이름의 확장자로 형식을 정한다(.xlsb면 바이너리 통합 문서, 그 밖은 xlsx). */
    static String contentType(String filename) {
        return filename.toLowerCase(Locale.ROOT).endsWith(".xlsb") ? XLSB : XLSX;
    }

    public record Download(String filename, String contentType, long size, InputStream content) {
    }
}
