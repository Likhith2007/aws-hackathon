package com.hmdm.rest.json;

import java.io.Serializable;

/** Request body for POST /private/agent/v1/exceptions — raise a time-boxed policy exception. */
public class ExceptionCreateRequest implements Serializable {
    private static final long serialVersionUID = 1L;

    private String scope;      // department | device
    private String type;       // internet | apps | contentFilter
    private String targetId;   // department id (string) or device number
    private String reason;
    private Long startAt;      // epoch millis
    private Long endAt;        // epoch millis

    public String getScope() { return scope; }
    public void setScope(String scope) { this.scope = scope; }

    public String getType() { return type; }
    public void setType(String type) { this.type = type; }

    public String getTargetId() { return targetId; }
    public void setTargetId(String targetId) { this.targetId = targetId; }

    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }

    public Long getStartAt() { return startAt; }
    public void setStartAt(Long startAt) { this.startAt = startAt; }

    public Long getEndAt() { return endAt; }
    public void setEndAt(Long endAt) { this.endAt = endAt; }
}
