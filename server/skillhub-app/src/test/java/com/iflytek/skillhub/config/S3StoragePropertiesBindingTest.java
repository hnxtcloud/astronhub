package com.iflytek.skillhub.config;

import com.iflytek.skillhub.storage.S3StorageProperties;
import org.junit.jupiter.api.Test;
import org.springframework.boot.context.properties.bind.Binder;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.core.env.StandardEnvironment;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.core.io.ClassPathResource;

import java.io.IOException;
import java.time.Duration;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class S3StoragePropertiesBindingTest {

    @Test
    void usesLongerTimeoutsForS3RequestsByDefault() throws IOException {
        var properties = bindProperties(Map.of());

        assertThat(properties.getApiCallAttemptTimeout()).isEqualTo(Duration.ofSeconds(60));
        assertThat(properties.getApiCallTimeout()).isEqualTo(Duration.ofSeconds(180));
    }

    @Test
    void acceptsTimeoutOverridesFromDeploymentEnvironment() throws IOException {
        var properties = bindProperties(Map.of(
                "SKILLHUB_STORAGE_S3_API_CALL_ATTEMPT_TIMEOUT", "PT75S",
                "SKILLHUB_STORAGE_S3_API_CALL_TIMEOUT", "PT210S"));

        assertThat(properties.getApiCallAttemptTimeout()).isEqualTo(Duration.ofSeconds(75));
        assertThat(properties.getApiCallTimeout()).isEqualTo(Duration.ofSeconds(210));
    }

    private S3StorageProperties bindProperties(Map<String, Object> envVars) throws IOException {
        var environment = new StandardEnvironment();
        var sources = environment.getPropertySources();
        sources.remove(StandardEnvironment.SYSTEM_PROPERTIES_PROPERTY_SOURCE_NAME);
        sources.replace(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME,
                new SystemEnvironmentPropertySource(StandardEnvironment.SYSTEM_ENVIRONMENT_PROPERTY_SOURCE_NAME, envVars));
        new YamlPropertySourceLoader().load("application.yml", new ClassPathResource("application.yml"))
                .forEach(sources::addLast);

        return Binder.get(environment)
                .bind("skillhub.storage.s3", S3StorageProperties.class)
                .orElseThrow(() -> new IllegalStateException("Failed to bind S3 storage properties"));
    }
}
