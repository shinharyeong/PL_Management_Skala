plugins {
	java
	id("org.springframework.boot") version "3.4.1"
	id("io.spring.dependency-management") version "1.1.7"
}

group = "io.skala"
version = "0.0.1-SNAPSHOT"

java {
	toolchain {
		languageVersion = JavaLanguageVersion.of(21)
	}
}

configurations {
	compileOnly {
		extendsFrom(configurations.annotationProcessor.get())
	}
}

repositories {
	mavenCentral()
}

dependencies {
	implementation("org.springframework.boot:spring-boot-starter-web")
	implementation("org.springframework.boot:spring-boot-starter-validation")
	implementation("org.springframework.boot:spring-boot-starter-data-jpa")
	implementation("org.springframework.boot:spring-boot-starter-security")
	implementation("org.springframework.boot:spring-boot-starter-actuator")
	implementation("org.flywaydb:flyway-core")
	implementation("software.amazon.awssdk:s3:2.29.52")
	// 운영 파드는 IRSA(ServiceAccount s3-access)로 S3에 접근한다. 웹 ID 토큰 자격 증명은 sts 모듈이 있어야 쓸 수 있다.
	implementation("software.amazon.awssdk:sts:2.29.52")
	// master 엑셀 다운로드(ARCH-05)
	implementation("org.apache.poi:poi-ooxml:5.3.0")
	// 보고서 틀(definition) 저장 검사: AI 모델에서 뽑은 JSON 스키마(resources/report/template-definition.schema.json)
	implementation("com.networknt:json-schema-validator:1.5.1")
	runtimeOnly("org.flywaydb:flyway-database-postgresql")
	runtimeOnly("org.postgresql:postgresql")
	// 운영 모니터링: /actuator/prometheus (클러스터 Prometheus가 관리 포트로 수집)
	runtimeOnly("io.micrometer:micrometer-registry-prometheus")

	compileOnly("org.projectlombok:lombok")
	annotationProcessor("org.projectlombok:lombok")

	testImplementation("org.springframework.boot:spring-boot-starter-test")
	testImplementation("org.springframework.security:spring-security-test")
	testRuntimeOnly("org.junit.platform:junit-platform-launcher")
}

tasks.withType<Test> {
	useJUnitPlatform()
}

// 별도 평가 실행에서만 합성 관측 수집 코드를 포함한다.
if (project.hasProperty("agentEvaluation")) {
	sourceSets.named("test") {
		java.srcDir("../scripts/tools/agent-evaluation/src/backend")
	}
}
