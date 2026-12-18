/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence;

import com.google.inject.Inject;
import com.google.inject.Singleton;
import com.hmdm.persistence.domain.ScheduledLockdownPolicy;
import com.hmdm.persistence.mapper.ScheduledLockdownPolicyMapper;

import java.util.List;

/** DAO for {@link ScheduledLockdownPolicy} — the bucket-attached scheduled connectivity lockdown. */
@Singleton
public class ScheduledLockdownPolicyDAO {

    private final ScheduledLockdownPolicyMapper mapper;

    @Inject
    public ScheduledLockdownPolicyDAO(ScheduledLockdownPolicyMapper mapper) {
        this.mapper = mapper;
    }

    public void upsert(ScheduledLockdownPolicy policy) {
        mapper.upsert(policy);
    }

    public ScheduledLockdownPolicy findByGroupId(Integer groupId) {
        return mapper.findByGroupId(groupId);
    }

    public List<ScheduledLockdownPolicy> listAll() {
        return mapper.listAll();
    }

    public void setBlockedNow(Integer groupId, boolean blockedNow, long updatedAt) {
        mapper.setBlockedNow(groupId, blockedNow, updatedAt);
    }

    public void deleteByGroupId(Integer groupId) {
        mapper.deleteByGroupId(groupId);
    }
}
