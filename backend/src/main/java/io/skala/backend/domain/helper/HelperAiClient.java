package io.skala.backend.domain.helper;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.http.HttpClient;
import java.time.Duration;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

/** AI 서버의 셀장고 헬퍼 질문 해석 내부 API(/v1/helper/interpret) 호출. 보고서 AI와 같은 주소·내부 토큰을 쓴다. */
@Component
public class HelperAiClient {

    private final RestClient client;
    private final String token;

    public HelperAiClient(@Value("${app.report-ai.base-url}") String baseUrl, @Value("${app.report-ai.token:}") String token,
                          @Value("${app.helper.ai-timeout-seconds:20}") int timeoutSeconds) {
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(timeoutSeconds));
        this.client = RestClient.builder().baseUrl(baseUrl).requestFactory(factory).build();
        this.token = token;
    }

    /** 목적: 질문 한 줄을 모델에 보내 해석 JSON을 받는다. Args: body {question, thisYear}. Returns: 해석 JSON. Raises: 호출 오류. Side Effects: 외부 호출 1회. */
    public JsonNode interpret(Object body) {
        return client.post().uri("/v1/helper/interpret").contentType(MediaType.APPLICATION_JSON)
                .headers(h -> { if (token != null && !token.isBlank()) h.set("X-Internal-Token", token); })
                .body(body).retrieve().body(JsonNode.class);
    }
}
