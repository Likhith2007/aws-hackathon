package com.hmdm.rest.json;

import java.io.Serializable;

/** Body for POST /public/agent/v1/exceptions — a device raising its OWN exception request. */
public class AgentExceptionCreateRequest implements Serializable {
    private static final long serialVersionUID = 1L;

    private String deviceId;   // the device's own number (authenticated via Bearer secret)
    private String type;       // internet | apps | contentFilter
    private String reason;
    private Long startAt;      // epoch millis
    private Long endAt;        // epoch millis

    public String getDeviceId() { return deviceId; }
    public void setDeviceId(String deviceId) { this.deviceId = deviceId; }

    public String getType() { return type; }
    public void setType(String type) { this.type = type; }

    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }

    public Long getStartAt() { return startAt; }
    public void setStartAt(Long startAt) { this.startAt = startAt; }

    public Long getEndAt() { return endAt; }
    public void setEndAt(Long endAt) { this.endAt = endAt; }
}
