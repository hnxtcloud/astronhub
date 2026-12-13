package com.iflytek.skillhub.controller.portal;

import com.iflytek.skillhub.dto.DeploymentReportRequest;
import com.iflytek.skillhub.dto.ResourceBudgetRequest;
import com.iflytek.skillhub.exception.LocalizedException;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.lang.reflect.Type;
import org.springframework.core.MethodParameter;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpInputMessage;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.web.bind.annotation.ControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.RequestBodyAdviceAdapter;

/** Bounds JSON before deserialization, even when the client supplies no Content-Length. */
@ControllerAdvice(assignableTypes = EnvironmentFeedbackController.class)
public class EnvironmentFeedbackBodyLimit extends RequestBodyAdviceAdapter {

    @Override
    public boolean supports(MethodParameter parameter, Type type, Class<? extends HttpMessageConverter<?>> converter) {
        return type == DeploymentReportRequest.class || type == ResourceBudgetRequest.class;
    }

    @Override
    public HttpInputMessage beforeBodyRead(HttpInputMessage message, MethodParameter parameter, Type type,
                                            Class<? extends HttpMessageConverter<?>> converter) throws IOException {
        int limit = type == DeploymentReportRequest.class ? 2 * 1024 * 1024 : 4096;
        if (message.getHeaders().getContentLength() > limit) {
            throw new BodyTooLarge(limit);
        }
        byte[] bytes = message.getBody().readNBytes(limit + 1);
        if (bytes.length > limit) {
            throw new BodyTooLarge(limit);
        }
        return new HttpInputMessage() {
            private final InputStream body = new ByteArrayInputStream(bytes);

            @Override
            public InputStream getBody() { return body; }

            @Override
            public HttpHeaders getHeaders() { return message.getHeaders(); }
        };
    }

    private static final class BodyTooLarge extends LocalizedException {
        private BodyTooLarge(int limit) {
            super("error.feedback.body.large", limit);
        }

        @Override
        public HttpStatus status() {
            return HttpStatus.PAYLOAD_TOO_LARGE;
        }
    }
}
