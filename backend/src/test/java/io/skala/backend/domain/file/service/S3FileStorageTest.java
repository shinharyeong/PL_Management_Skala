package io.skala.backend.domain.file.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.Mockito.*;
import java.io.ByteArrayInputStream;
import java.util.Optional;
import io.skala.backend.domain.file.entity.StoredObject;
import io.skala.backend.domain.file.repository.StoredObjectRepository;
import io.skala.backend.domain.file.value.FilePurpose;
import io.skala.backend.global.exception.BusinessException;
import org.junit.jupiter.api.Test;
import software.amazon.awssdk.services.s3.S3Client;
import software.amazon.awssdk.services.s3.model.*;
import software.amazon.awssdk.core.sync.RequestBody;

class S3FileStorageTest {
    @Test void savesExactBytesInPrivateBucketAndTracksHash() throws Exception {
        var client=mock(S3Client.class);var repo=mock(StoredObjectRepository.class);
        when(repo.save(any())).thenAnswer(i->i.getArgument(0));
        when(client.putObject(any(PutObjectRequest.class),any(RequestBody.class))).thenAnswer(i->{
            PutObjectRequest r=i.getArgument(0);RequestBody body=i.getArgument(1);
            assertThat(r.bucket()).isEqualTo("private-test");assertThat(r.acl()).isNull();
            try(var in=body.contentStreamProvider().newStream()){assertThat(in.readAllBytes()).containsExactly(1,2,3);}
            return PutObjectResponse.builder().build();
        });
        try(var storage=new S3FileStorage(client,"private-test",repo)){
            var saved=storage.save(FilePurpose.MASTER_EXCEL,"master.xlsx","application/test",new ByteArrayInputStream(new byte[]{1,2,3}));
            assertThat(saved.getObjectKey()).startsWith("masters/excel/");
            assertThat(saved.getSizeBytes()).isEqualTo(3);
            assertThat(saved.getSha256()).isEqualTo("039058c6f2c0cb492c533b0a4d14ef77cc0f78abccced5287d84a1a2011cfb81");
        }
    }
    @Test void invalidUploadsNeverReachS3AndMissingObjectsAreReported() {
        var client=mock(S3Client.class);var repo=mock(StoredObjectRepository.class);
        try(var storage=new S3FileStorage(client,"private-test",repo)){
            assertThatThrownBy(()->storage.save(FilePurpose.MASTER_EXCEL,"bad.exe",null,new ByteArrayInputStream(new byte[]{1}))).isInstanceOf(BusinessException.class);
            assertThatThrownBy(()->storage.save(FilePurpose.MASTER_EXCEL,"empty.xlsx",null,new ByteArrayInputStream(new byte[]{}))).isInstanceOf(BusinessException.class);
            verifyNoInteractions(client);
            when(client.getObject(any(GetObjectRequest.class))).thenThrow(NoSuchKeyException.builder().message("missing").build());
            assertThatThrownBy(()->storage.open(StoredObject.create("missing.xlsx","application/test",1,"hash"))).isInstanceOf(BusinessException.class);
        }
    }

    /** 제출 양식처럼 stored_object 없이 고정 키로 읽는다. 없는 키는 빈 값, 상위 경로는 S3까지 가지 않고 거절한다. */
    @Test void opensFixedKeysAndRejectsParentPaths() throws Exception {
        var client=mock(S3Client.class);var repo=mock(StoredObjectRepository.class);
        when(client.getObject(GetObjectRequest.builder().bucket("private-test").key("templates/form.xlsb").build())).thenReturn(
                new software.amazon.awssdk.core.ResponseInputStream<>(GetObjectResponse.builder().contentLength(3L).build(),
                        software.amazon.awssdk.http.AbortableInputStream.create(new ByteArrayInputStream(new byte[]{7,8,9}))));
        when(client.getObject(GetObjectRequest.builder().bucket("private-test").key("templates/none.xlsb").build()))
                .thenThrow(NoSuchKeyException.builder().message("missing").build());
        try(var storage=new S3FileStorage(client,"private-test",repo)){
            var file=storage.openKey("templates/form.xlsb").orElseThrow();
            assertThat(file.size()).isEqualTo(3);
            try(var in=file.content()){assertThat(in.readAllBytes()).containsExactly(7,8,9);}
            assertThat(storage.openKey("templates/none.xlsb")).isEmpty();
            assertThatThrownBy(()->storage.openKey("templates/../uploads/x.xlsx")).isInstanceOf(BusinessException.class);
            assertThatThrownBy(()->storage.openKey("/etc/passwd")).isInstanceOf(BusinessException.class);
        }
    }

    /** 운영 파드는 IRSA로 자격 증명을 받는다. 기본 자격 증명 체인이 웹 ID 토큰을 쓰려면 sts 모듈이 클래스패스에 있어야 한다. */
    @Test void webIdentityCredentialsAreAvailableForIrsa() {
        assertThatCode(() -> Class.forName("software.amazon.awssdk.services.sts.StsClient")).doesNotThrowAnyException();
        assertThatCode(() -> Class.forName("software.amazon.awssdk.services.sts.internal.StsWebIdentityCredentialsProviderFactory")).doesNotThrowAnyException();
    }
}
