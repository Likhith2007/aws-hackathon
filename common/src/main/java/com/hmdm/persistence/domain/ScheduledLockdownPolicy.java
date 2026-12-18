/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.domain;

import java.io.Serializable;

/**
 * <p>A bucket-attached scheduled lockdown: during the daily {@code startTime}–{@code endTime} window
 * (HH:mm, may cross midnight) the selected connectivity/features are cut on the department's phones
 * — internet (via the agent's block-all VPN, covering Wi-Fi + mobile data), Bluetooth, and USB data.
 * Outside the window they are restored. Server-driven (the server knows the clock and pushes the
 * toggle commands on each window boundary), same pattern as {@code GroupPolicy} blockScheduled.</p>
 *
 * <p>{@code enabled=false} disables the whole schedule (restores everything). One row per group.</p>
 */
public class ScheduledLockdownPolicy implements Serializable {

    private static final long serialVersionUID = 1L;

    private Integer groupId;
    private Boolean enabled;
    private String startTime;
    private String endTime;
    private Boolean blockInternet;
    private Boolean blockBluetooth;
    private Boolean blockUsb;
    /** The scheduler's own tracked "currently inside the window" flag (for status display). */
    private Boolean blockedNow;
    private Long updatedAt;

    public ScheduledLockdownPolicy() {
    }

    public Integer getGroupId() { return groupId; }
    public void setGroupId(Integer groupId) { this.groupId = groupId; }

    public Boolean getEnabled() { return enabled; }
    public void setEnabled(Boolean enabled) { this.enabled = enabled; }
    public boolean isEnabled() { return Boolean.TRUE.equals(enabled); }

    public String getStartTime() { return startTime; }
    public void setStartTime(String startTime) { this.startTime = startTime; }

    public String getEndTime() { return endTime; }
    public void setEndTime(String endTime) { this.endTime = endTime; }

    public Boolean getBlockInternet() { return blockInternet; }
    public void setBlockInternet(Boolean blockInternet) { this.blockInternet = blockInternet; }
    public boolean isBlockInternet() { return Boolean.TRUE.equals(blockInternet); }

    public Boolean getBlockBluetooth() { return blockBluetooth; }
    public void setBlockBluetooth(Boolean blockBluetooth) { this.blockBluetooth = blockBluetooth; }
    public boolean isBlockBluetooth() { return Boolean.TRUE.equals(blockBluetooth); }

    public Boolean getBlockUsb() { return blockUsb; }
    public void setBlockUsb(Boolean blockUsb) { this.blockUsb = blockUsb; }
    public boolean isBlockUsb() { return Boolean.TRUE.equals(blockUsb); }

    public Boolean getBlockedNow() { return blockedNow; }
    public void setBlockedNow(Boolean blockedNow) { this.blockedNow = blockedNow; }

    public Long getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Long updatedAt) { this.updatedAt = updatedAt; }
}
