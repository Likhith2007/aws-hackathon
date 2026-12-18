/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.domain;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;

import java.io.Serializable;

/**
 * <p>The "Adult Content Filter" policy attached to a device {@link Group} (bucket). One row per
 * group. Enforced device-wide by pointing Android Private DNS at a filtering resolver (Cloudflare
 * for Families by default, or a self-hosted AdGuard Home) plus a set of Device-Owner lockdown
 * restrictions, and by hiding non-Chrome browsers.</p>
 *
 * <p>{@code dnsHost} is the single source of truth for the resolver — never hard-coded in the agent;
 * it rides in the pushed {@code privateDns} payload, so switching to AdGuard later is one edit.
 * {@code enabled=false} is the emergency kill switch: the asserter then pushes the "off" command set
 * (Private DNS back to automatic, lockdown restrictions cleared, browsers unhidden).</p>
 *
 * <p>{@code blockDebugging} gates DISALLOW_DEBUGGING_FEATURES and defaults to FALSE so ADB/dev access
 * survives setup; flip it on last, in rollout.</p>
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public class ContentFilterPolicy implements Serializable {

    private static final long serialVersionUID = 1L;

    private Integer groupId;
    private boolean enabled = true;
    private String dnsHost;
    /** "specified" (force the host) or "automatic" (opportunistic). */
    private String dnsMode = "specified";
    private boolean chromeDohOff = true;
    /** JSON array (TEXT) of package names to hide (non-Chrome browsers, proxy/VPN apps). */
    private String blockedPackages;
    private boolean blockDebugging = false;
    private Long updatedAt;

    public ContentFilterPolicy() {
    }

    public Integer getGroupId() { return groupId; }
    public void setGroupId(Integer groupId) { this.groupId = groupId; }

    public boolean isEnabled() { return enabled; }
    public void setEnabled(boolean enabled) { this.enabled = enabled; }

    public String getDnsHost() { return dnsHost; }
    public void setDnsHost(String dnsHost) { this.dnsHost = dnsHost; }

    public String getDnsMode() { return dnsMode; }
    public void setDnsMode(String dnsMode) { this.dnsMode = dnsMode; }

    public boolean isChromeDohOff() { return chromeDohOff; }
    public void setChromeDohOff(boolean chromeDohOff) { this.chromeDohOff = chromeDohOff; }

    public String getBlockedPackages() { return blockedPackages; }
    public void setBlockedPackages(String blockedPackages) { this.blockedPackages = blockedPackages; }

    public boolean isBlockDebugging() { return blockDebugging; }
    public void setBlockDebugging(boolean blockDebugging) { this.blockDebugging = blockDebugging; }

    public Long getUpdatedAt() { return updatedAt; }
    public void setUpdatedAt(Long updatedAt) { this.updatedAt = updatedAt; }
}
