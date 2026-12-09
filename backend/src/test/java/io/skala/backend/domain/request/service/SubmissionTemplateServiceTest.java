package io.skala.backend.domain.request.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import io.skala.backend.domain.file.service.LocalFileStorage;
import io.skala.backend.global.exception.BusinessException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.core.io.DefaultResourceLoader;

class SubmissionTemplateServiceTest {

    @TempDir
    Path dir;

    @Test
    void contentTypeFollowsFilenameExtension() {
        assertThat(SubmissionTemplateService.contentType("제출양식.xlsb"))
                .isEqualTo("application/vnd.ms-excel.sheet.binary.macroEnabled.12");
        assertThat(SubmissionTemplateService.contentType("제출양식.XLSB"))
                .isEqualTo("application/vnd.ms-excel.sheet.binary.macroEnabled.12");
        assertThat(SubmissionTemplateService.contentType("제출양식.xlsx"))
                .isEqualTo("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    }

    /** storage:로 시작하면 파일 저장소(운영은 S3)의 키에서 읽고, 없으면 TEMPLATE_NOT_FOUND */
    @Test
    void readsTemplateFromFileStorageKey() throws Exception {
        Files.createDirectories(dir.resolve("templates"));
        Files.write(dir.resolve("templates/form.xlsb"), new byte[] {1, 2, 3, 4});
        var storage = new LocalFileStorage(null, dir.toString());
        var loader = new DefaultResourceLoader();

        var download = new SubmissionTemplateService(loader, storage, "storage:templates/form.xlsb", "제출양식.xlsb").download();
        assertThat(download.size()).isEqualTo(4);
        assertThat(download.contentType()).isEqualTo("application/vnd.ms-excel.sheet.binary.macroEnabled.12");
        try (var in = download.content()) {
            assertThat(in.readAllBytes()).containsExactly(1, 2, 3, 4);
        }
        assertThatThrownBy(() -> new SubmissionTemplateService(loader, storage, "storage:templates/none.xlsb", "제출양식.xlsb").download())
                .isInstanceOf(BusinessException.class);
    }

    /** 기존 file: 위치도 그대로 읽는다(로컬 개발) */
    @Test
    void stillReadsFileLocation() throws Exception {
        Path file = Files.write(dir.resolve("form.xlsx"), new byte[] {5, 6});
        var download = new SubmissionTemplateService(new DefaultResourceLoader(), new LocalFileStorage(null, dir.toString()),
                file.toUri().toString(), "제출양식.xlsx").download();
        assertThat(download.size()).isEqualTo(2);
        download.content().close();
    }
}
