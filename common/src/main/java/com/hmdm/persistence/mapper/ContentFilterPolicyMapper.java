/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.mapper;

import com.hmdm.persistence.domain.ContentFilterPolicy;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;

import java.util.List;

/**
 * <p>MyBatis mapper for {@link ContentFilterPolicy} — the bucket-attached content-filter policy.
 * Auto-registered by the persistence module's package scan.</p>
 */
public interface ContentFilterPolicyMapper {

    @Insert({"INSERT INTO contentFilterPolicy " +
            "(groupId, enabled, dnsHost, dnsMode, chromeDohOff, blockedPackages, blockDebugging, updatedAt) " +
            "VALUES (#{groupId}, #{enabled}, #{dnsHost}, #{dnsMode}, #{chromeDohOff}, #{blockedPackages}, " +
            "#{blockDebugging}, #{updatedAt}) " +
            "ON CONFLICT (groupId) DO UPDATE SET " +
            "enabled = EXCLUDED.enabled, dnsHost = EXCLUDED.dnsHost, dnsMode = EXCLUDED.dnsMode, " +
            "chromeDohOff = EXCLUDED.chromeDohOff, blockedPackages = EXCLUDED.blockedPackages, " +
            "blockDebugging = EXCLUDED.blockDebugging, updatedAt = EXCLUDED.updatedAt"})
    void upsert(ContentFilterPolicy policy);

    @Select({"SELECT * FROM contentFilterPolicy WHERE groupId = #{groupId}"})
    ContentFilterPolicy findByGroupId(@Param("groupId") Integer groupId);

    @Select({"SELECT * FROM contentFilterPolicy"})
    List<ContentFilterPolicy> listAll();

    @Delete({"DELETE FROM contentFilterPolicy WHERE groupId = #{groupId}"})
    void deleteByGroupId(@Param("groupId") Integer groupId);
}
