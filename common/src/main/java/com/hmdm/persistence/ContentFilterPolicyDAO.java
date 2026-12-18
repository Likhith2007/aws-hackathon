/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence;

import com.google.inject.Inject;
import com.google.inject.Singleton;
import com.hmdm.persistence.domain.ContentFilterPolicy;
import com.hmdm.persistence.mapper.ContentFilterPolicyMapper;

import java.util.List;

/**
 * <p>DAO for {@link ContentFilterPolicy} — the bucket-attached content-filter policy.</p>
 */
@Singleton
public class ContentFilterPolicyDAO {

    private final ContentFilterPolicyMapper mapper;

    @Inject
    public ContentFilterPolicyDAO(ContentFilterPolicyMapper mapper) {
        this.mapper = mapper;
    }

    public void upsert(ContentFilterPolicy policy) {
        mapper.upsert(policy);
    }

    public ContentFilterPolicy findByGroupId(Integer groupId) {
        return mapper.findByGroupId(groupId);
    }

    public List<ContentFilterPolicy> listAll() {
        return mapper.listAll();
    }

    public void deleteByGroupId(Integer groupId) {
        mapper.deleteByGroupId(groupId);
    }
}
