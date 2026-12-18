/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.mapper;

import com.hmdm.persistence.domain.ScheduledLockdownPolicy;
import org.apache.ibatis.annotations.Delete;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.Update;

import java.util.List;

/** MyBatis mapper for {@link ScheduledLockdownPolicy} (auto-registered by package scan). */
public interface ScheduledLockdownPolicyMapper {

    @Insert({"INSERT INTO scheduledLockdownPolicy " +
            "(groupId, enabled, startTime, endTime, blockInternet, blockBluetooth, blockUsb, blockedNow, updatedAt) " +
            "VALUES (#{groupId}, #{enabled}, #{startTime}, #{endTime}, #{blockInternet}, #{blockBluetooth}, " +
            "#{blockUsb}, COALESCE(#{blockedNow}, FALSE), #{updatedAt}) " +
            "ON CONFLICT (groupId) DO UPDATE SET " +
            "enabled = EXCLUDED.enabled, startTime = EXCLUDED.startTime, endTime = EXCLUDED.endTime, " +
            "blockInternet = EXCLUDED.blockInternet, blockBluetooth = EXCLUDED.blockBluetooth, " +
            "blockUsb = EXCLUDED.blockUsb, updatedAt = EXCLUDED.updatedAt"})
    void upsert(ScheduledLockdownPolicy policy);

    @Select("SELECT * FROM scheduledLockdownPolicy WHERE groupId = #{groupId}")
    ScheduledLockdownPolicy findByGroupId(@Param("groupId") Integer groupId);

    @Select("SELECT * FROM scheduledLockdownPolicy")
    List<ScheduledLockdownPolicy> listAll();

    @Update("UPDATE scheduledLockdownPolicy SET blockedNow = #{blockedNow}, updatedAt = #{updatedAt} WHERE groupId = #{groupId}")
    void setBlockedNow(@Param("groupId") Integer groupId, @Param("blockedNow") boolean blockedNow,
                       @Param("updatedAt") long updatedAt);

    @Delete("DELETE FROM scheduledLockdownPolicy WHERE groupId = #{groupId}")
    void deleteByGroupId(@Param("groupId") Integer groupId);
}
