package io.skala.backend.domain.file.service;

import io.skala.backend.domain.file.entity.StoredObject;
import io.skala.backend.domain.file.repository.StoredObjectRepository;
import io.skala.backend.domain.file.value.FilePurpose;
import io.skala.backend.global.exception.*;
import java.io.*;
import java.security.*;
import java.time.YearMonth;
import java.time.ZoneOffset;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import software.amazon.awssdk.core.sync.RequestBody;
import software.amazon.awssdk.regions.Region;
import software.amazon.awssdk.services.s3.*;
import software.amazon.awssdk.services.s3.model.*;

/** Private S3 objects; credentials follow the AWS default chain (IAM role/environment). */
@Service
@ConditionalOnProperty(name="app.storage.provider", havingValue="s3")
public class S3FileStorage implements FileStorage, AutoCloseable {
    private final S3Client client;
    private final String bucket;
    private final StoredObjectRepository repository;

    @org.springframework.beans.factory.annotation.Autowired
    public S3FileStorage(StoredObjectRepository repository,
            @Value("${app.storage.s3.bucket:}") String bucket,
            @Value("${app.storage.s3.region:ap-northeast-2}") String region,
            @Value("${app.storage.s3.endpoint:}") String endpoint) {
        if (bucket.isBlank()) throw new IllegalArgumentException("S3_BUCKET is required for S3 storage");
        this.repository=repository; this.bucket=bucket;
        var builder=S3Client.builder().region(Region.of(region));
        if (!endpoint.isBlank()) builder.endpointOverride(java.net.URI.create(endpoint)).forcePathStyle(true);
        this.client=builder.build();
    }

    S3FileStorage(S3Client client, String bucket, StoredObjectRepository repository) {
        this.client=client; this.bucket=bucket; this.repository=repository;
    }

    @Override @Transactional
    public StoredObject save(FilePurpose purpose, String filename, String contentType, InputStream content) {
        String ext=filename!=null&&filename.contains(".")?filename.substring(filename.lastIndexOf('.')+1).toLowerCase(Locale.ROOT):"";
        if (!purpose.getAllowedExtensions().isEmpty()&&!purpose.getAllowedExtensions().contains(ext)) throw new BusinessException(ErrorCode.UNSUPPORTED_FILE_TYPE);
        // Bounded temporary spool avoids buffering large uploads and supplies S3 with a known content length.
        java.nio.file.Path temp=null;
        try {
            temp=java.nio.file.Files.createTempFile("skala-s3-", ".tmp");
            MessageDigest digest=MessageDigest.getInstance("SHA-256"); long size=0;
            try (OutputStream out=java.nio.file.Files.newOutputStream(temp)) {
                byte[] buffer=new byte[8192]; int read;
                while ((read=content.read(buffer))!=-1) {
                    size+=read;
                    if(size>purpose.getMaxBytes())throw new BusinessException(ErrorCode.FILE_TOO_LARGE);
                    digest.update(buffer,0,read);out.write(buffer,0,read);
                }
            }
            if(size==0)throw new BusinessException(ErrorCode.INVALID_REQUEST,"빈 파일은 올릴 수 없습니다.");
            String key=purpose.getPrefix()+YearMonth.now(ZoneOffset.UTC).toString().replace('-','/')+"/"+UUID.randomUUID()+(ext.isEmpty()?"":"."+ext);
            String type=contentType==null||contentType.isBlank()?"application/octet-stream":contentType;
            client.putObject(PutObjectRequest.builder().bucket(bucket).key(key).contentType(type).build(),RequestBody.fromFile(temp));
            return repository.save(StoredObject.create(key,type,size,HexFormat.of().formatHex(digest.digest())));
        } catch (IOException|NoSuchAlgorithmException e) { throw new IllegalStateException("파일 저장에 실패했습니다.",e); }
          catch (software.amazon.awssdk.core.exception.SdkException e) { throw new BusinessException(ErrorCode.PROCESSING_UNAVAILABLE,"S3 파일 저장에 실패했습니다."); }
        finally { if(temp!=null)try{java.nio.file.Files.deleteIfExists(temp);}catch(IOException ignored){} }
    }
    @Override @Transactional
    public StoredObject promote(StoredObject draft) {
        if(!draft.getObjectKey().startsWith("drafts/"))return draft;
        String key="uploads/"+draft.getObjectKey().substring("drafts/".length());
        try {
            client.copyObject(CopyObjectRequest.builder().sourceBucket(bucket).sourceKey(draft.getObjectKey()).destinationBucket(bucket).destinationKey(key).build());
            return repository.findById(key).orElseGet(()->repository.save(StoredObject.create(key,draft.getContentType(),draft.getSizeBytes(),draft.getSha256())));
        } catch(software.amazon.awssdk.core.exception.SdkException e){throw new BusinessException(ErrorCode.PROCESSING_UNAVAILABLE,"S3 파일 확정에 실패했습니다.");}
    }
    @Override public InputStream open(StoredObject object) {
        try{return client.getObject(GetObjectRequest.builder().bucket(bucket).key(object.getObjectKey()).build());}
        catch(NoSuchKeyException e){throw new BusinessException(ErrorCode.RESOURCE_NOT_FOUND);}
        catch(software.amazon.awssdk.core.exception.SdkException e){throw new BusinessException(ErrorCode.PROCESSING_UNAVAILABLE,"S3 파일 조회에 실패했습니다.");}
    }
    @Override public Optional<KeyedFile> openKey(String key) {
        if (key.isBlank() || key.startsWith("/") || Arrays.asList(key.split("/")).contains("..")) throw new BusinessException(ErrorCode.INVALID_REQUEST);
        try{
            var in=client.getObject(GetObjectRequest.builder().bucket(bucket).key(key).build());
            return Optional.of(new KeyedFile(in.response().contentLength(), in));
        }
        catch(NoSuchKeyException e){return Optional.empty();}
        catch(software.amazon.awssdk.core.exception.SdkException e){throw new BusinessException(ErrorCode.PROCESSING_UNAVAILABLE,"S3 파일 조회에 실패했습니다.");}
    }
    @Override public void close(){client.close();}
}
