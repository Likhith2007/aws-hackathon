/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.domain;

/**
 * <p>A time-boxed, approved relaxation of a policy for a whole department or a single device —
 * e.g. "allow internet for department X during the festival, 18:00–23:00". Raised by a sub-admin
 * (status {@code pending}), approved by a super-admin / settings user (status {@code approved}).
 * While approved and the clock is inside [startAt, endAt], {@code ExceptionScheduler} pushes the
 * reversing {@code policy.apply} command(s) to the target device(s) and restores the normal policy
 * at window end (status {@code expired}). The inverse of {@link ScheduledLockdownPolicy}.</p>
 */
public class ExceptionRequest {

    public static final String SCOPE_DEPARTMENT = "department";
    public static final String SCOPE_DEVICE = "device";

    public static final String TYPE_INTERNET = "internet";
    public static final String TYPE_APPS = "apps";
    public static final String TYPE_CONTENT_FILTER = "contentFilter";

    public static final String STATUS_PENDING = "pending";
    public static final String STATUS_APPROVED = "approved";
    public static final String STATUS_REJECTED = "rejected";
    public static final String STATUS_CANCELLED = "cancelled";
    public static final String STATUS_EXPIRED = "expired";

    private Integer id;
    private Integer customerId;
    private String scope;          // department | device
    private Integer groupId;       // set when scope=department
    private String deviceNumber;   // set when scope=device
    private String exceptionType;  // internet | apps | contentFilter
    private String reason;
    private Long startAt;
    private Long endAt;
    private String status;
    private String requestedBy;
    private Long requestedAt;
    private String resolvedBy;
    private Long resolvedAt;
    private String decisionNote;
    private boolean activeApplied;
    private Long createdAt;

    public Integer getId() { return id; }
    public void setId(Integer id) { this.id = id; }

    public Integer getCustomerId() { return customerId; }
    public void setCustomerId(Integer customerId) { this.customerId = customerId; }

    public String getScope() { return scope; }
    public void setScope(String scope) { this.scope = scope; }

    public Integer getGroupId() { return groupId; }
    public void setGroupId(Integer groupId) { this.groupId = groupId; }

    public String getDeviceNumber() { return deviceNumber; }
    public void setDeviceNumber(String deviceNumber) { this.deviceNumber = deviceNumber; }

    public String getExceptionType() { return exceptionType; }
    public void setExceptionType(String exceptionType) { this.exceptionType = exceptionType; }

    public String getReason() { return reason; }
    public void setReason(String reason) { this.reason = reason; }

    public Long getStartAt() { return startAt; }
    public void setStartAt(Long startAt) { this.startAt = startAt; }

    public Long getEndAt() { return endAt; }
    public void setEndAt(Long endAt) { this.endAt = endAt; }

    public String getStatus() { return status; }
    public void setStatus(String status) { this.status = status; }

    public String getRequestedBy() { return requestedBy; }
    public void setRequestedBy(String requestedBy) { this.requestedBy = requestedBy; }

    public Long getRequestedAt() { return requestedAt; }
    public void setRequestedAt(Long requestedAt) { this.requestedAt = requestedAt; }

    public String getResolvedBy() { return resolvedBy; }
    public void setResolvedBy(String resolvedBy) { this.resolvedBy = resolvedBy; }

    public Long getResolvedAt() { return resolvedAt; }
    public void setResolvedAt(Long resolvedAt) { this.resolvedAt = resolvedAt; }

    public String getDecisionNote() { return decisionNote; }
    public void setDecisionNote(String decisionNote) { this.decisionNote = decisionNote; }

    public boolean isActiveApplied() { return activeApplied; }
    public void setActiveApplied(boolean activeApplied) { this.activeApplied = activeApplied; }

    public Long getCreatedAt() { return createdAt; }
    public void setCreatedAt(Long createdAt) { this.createdAt = createdAt; }
}
