package io.skala.backend.domain.insight.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** AI 서버의 전사 인사이트 내부 API(/v1/insight/track) 호출. 보고서 AI와 같은 주소·내부 토큰을 쓴다. */
@Component
public class InsightAiClient {

    private final RestClient client;
    private final String token;

    public InsightAiClient(@Value("${app.report-ai.base-url}") String baseUrl, @Value("${app.report-ai.token:}") String token,
                           @Value("${app.insight.ai-timeout-seconds:600}") int timeoutSeconds) {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(10)).build());
        factory.setReadTimeout(Duration.ofSeconds(timeoutSeconds));
        this.client = RestClient.builder().baseUrl(baseUrl).requestFactory(factory).build();
        this.token = token;
    }

    public JsonNode track(Object body) {
        return client.post().uri("/v1/insight/track").contentType(MediaType.APPLICATION_JSON)
                .headers(h -> { if (token != null && !token.isBlank()) h.set("X-Internal-Token", token); })
                .body(body).retrieve().body(JsonNode.class);
    }
}
