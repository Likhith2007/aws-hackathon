package com.hmdm.persistence.domain;

import java.io.Serializable;

/**
 * One completed app-foreground session in a device's activity timeline (table {@code app_activity}).
 * Reported by the agent from {@code UsageStatsManager} events; {@code startedAt} is the session's own
 * resume timestamp (its dedupe key per device), {@code recordedAt} is when the server stored it.
 */
public class AppActivity implements Serializable {

    private static final long serialVersionUID = 1L;

    private Long id;
    private String deviceNumber;
    private String packageName;
    private String appName;
    private long startedAt;
    private long foregroundMs;
    private long recordedAt;

    public AppActivity() {
    }

    public Long getId() {
        return id;
    }

    public void setId(Long id) {
        this.id = id;
    }

    public String getDeviceNumber() {
        return deviceNumber;
    }

    public void setDeviceNumber(String deviceNumber) {
        this.deviceNumber = deviceNumber;
    }

    public String getPackageName() {
        return packageName;
    }

    public void setPackageName(String packageName) {
        this.packageName = packageName;
    }

    public String getAppName() {
        return appName;
    }

    public void setAppName(String appName) {
        this.appName = appName;
    }

    public long getStartedAt() {
        return startedAt;
    }

    public void setStartedAt(long startedAt) {
        this.startedAt = startedAt;
    }

    public long getForegroundMs() {
        return foregroundMs;
    }

    public void setForegroundMs(long foregroundMs) {
        this.foregroundMs = foregroundMs;
    }

    public long getRecordedAt() {
        return recordedAt;
    }

    public void setRecordedAt(long recordedAt) {
        this.recordedAt = recordedAt;
    }
}
