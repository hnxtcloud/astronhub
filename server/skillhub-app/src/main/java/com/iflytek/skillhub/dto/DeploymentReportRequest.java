package com.iflytek.skillhub.dto;

import com.iflytek.skillhub.domain.feedback.DeploymentReport;
import java.util.List;

public record DeploymentReportRequest(String reportId, String deploymentId, String action,
                                      List<DeploymentReport.Entry> entries) {
}
