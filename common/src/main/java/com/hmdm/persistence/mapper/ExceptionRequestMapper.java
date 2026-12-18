/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence.mapper;

import com.hmdm.persistence.domain.ExceptionRequest;
import org.apache.ibatis.annotations.Insert;
import org.apache.ibatis.annotations.Param;
import org.apache.ibatis.annotations.Select;
import org.apache.ibatis.annotations.SelectKey;
import org.apache.ibatis.annotations.Update;

import java.util.List;

/**
 * <p>MyBatis mapper for {@link ExceptionRequest} — the time-boxed policy-exception request/approve
 * records. Auto-registered by the common persistence package scan. Resolve/cancel use the same
 * atomic claim-guard idiom as {@link AgentAppPendingInstallMapper#resolve} so two admins acting at
 * once can't double-apply.</p>
 */
public interface ExceptionRequestMapper {

    @Insert({"INSERT INTO exceptionRequest (customerId, scope, groupId, deviceNumber, exceptionType, " +
            "reason, startAt, endAt, status, requestedBy, requestedAt, activeApplied, createdAt) " +
            "VALUES (#{customerId}, #{scope}, #{groupId}, #{deviceNumber}, #{exceptionType}, " +
            "#{reason}, #{startAt}, #{endAt}, #{status}, #{requestedBy}, #{requestedAt}, #{activeApplied}, #{createdAt})"})
    @SelectKey(statement = "SELECT currval('exceptionrequest_id_seq')", keyColumn = "id", keyProperty = "id",
            before = false, resultType = int.class)
    void insert(ExceptionRequest row);

    @Select({"SELECT * FROM exceptionRequest WHERE id = #{id}"})
    ExceptionRequest findById(@Param("id") Integer id);

    /** All rows for a customer, newest first — the console list (further access-filtered in the resource). */
    @Select({"SELECT * FROM exceptionRequest WHERE customerId = #{customerId} ORDER BY createdAt DESC LIMIT #{limit}"})
    List<ExceptionRequest> listForCustomer(@Param("customerId") Integer customerId, @Param("limit") int limit);

    /** A single device's own requests, newest first — the on-device "my requests" list. */
    @Select({"SELECT * FROM exceptionRequest WHERE scope = 'device' AND deviceNumber = #{deviceNumber} " +
            "ORDER BY createdAt DESC LIMIT #{limit}"})
    List<ExceptionRequest> listForDevice(@Param("deviceNumber") String deviceNumber, @Param("limit") int limit);

    /** Count a device's still-open (pending) requests — cheap abuse guard for the public endpoint. */
    @Select({"SELECT COUNT(*) FROM exceptionRequest WHERE scope = 'device' AND deviceNumber = #{deviceNumber} " +
            "AND status = 'pending'"})
    int countPendingForDevice(@Param("deviceNumber") String deviceNumber);

    /** Approved rows the scheduler must still manage (not yet past, or just past and awaiting restore). */
    @Select({"SELECT * FROM exceptionRequest WHERE status = 'approved'"})
    List<ExceptionRequest> listApproved();

    /**
     * Atomically resolve a still-pending request (approve/reject). Returns 1 iff THIS caller resolved it.
     */
    @Update({"UPDATE exceptionRequest SET status = #{status}, resolvedBy = #{resolvedBy}, " +
            "resolvedAt = #{resolvedAt}, decisionNote = #{decisionNote} " +
            "WHERE id = #{id} AND status = 'pending'"})
    int resolvePending(@Param("id") Integer id, @Param("status") String status,
                       @Param("resolvedBy") String resolvedBy, @Param("resolvedAt") Long resolvedAt,
                       @Param("decisionNote") String decisionNote);

    /** Atomically cancel a pending or approved request. Returns 1 iff THIS caller cancelled it. */
    @Update({"UPDATE exceptionRequest SET status = 'cancelled', resolvedBy = #{resolvedBy}, resolvedAt = #{resolvedAt} " +
            "WHERE id = #{id} AND status IN ('pending', 'approved')"})
    int cancel(@Param("id") Integer id, @Param("resolvedBy") String resolvedBy, @Param("resolvedAt") Long resolvedAt);

    /** Mark an approved exception whose window has ended as expired (terminal). */
    @Update({"UPDATE exceptionRequest SET status = 'expired' WHERE id = #{id} AND status = 'approved'"})
    int markExpired(@Param("id") Integer id);

    /** The scheduler's own "reversal currently pushed" flag — like scheduledLockdownPolicy.blockedNow. */
    @Update({"UPDATE exceptionRequest SET activeApplied = #{applied} WHERE id = #{id}"})
    void setActiveApplied(@Param("id") Integer id, @Param("applied") boolean applied);
}
