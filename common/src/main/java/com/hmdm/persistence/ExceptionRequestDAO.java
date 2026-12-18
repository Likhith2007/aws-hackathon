/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.persistence;

import com.google.inject.Inject;
import com.google.inject.Singleton;
import com.hmdm.persistence.domain.ExceptionRequest;
import com.hmdm.persistence.mapper.ExceptionRequestMapper;

import java.util.List;

/**
 * <p>DAO for {@link ExceptionRequest} — time-boxed policy-exception request/approve records.
 * Thin wrapper over {@link ExceptionRequestMapper}; the enforcement lives in
 * {@code ExceptionScheduler}.</p>
 */
@Singleton
public class ExceptionRequestDAO {

    private final ExceptionRequestMapper mapper;

    @Inject
    public ExceptionRequestDAO(ExceptionRequestMapper mapper) {
        this.mapper = mapper;
    }

    public void insert(ExceptionRequest row) {
        mapper.insert(row);
    }

    public ExceptionRequest findById(Integer id) {
        return mapper.findById(id);
    }

    public List<ExceptionRequest> listForCustomer(Integer customerId, int limit) {
        return mapper.listForCustomer(customerId, limit);
    }

    public List<ExceptionRequest> listForDevice(String deviceNumber, int limit) {
        return mapper.listForDevice(deviceNumber, limit);
    }

    public int countPendingForDevice(String deviceNumber) {
        return mapper.countPendingForDevice(deviceNumber);
    }

    public List<ExceptionRequest> listApproved() {
        return mapper.listApproved();
    }

    /** Atomically resolve a still-pending request. Returns true iff this caller resolved it. */
    public boolean resolvePending(Integer id, String status, String resolvedBy, Long resolvedAt, String decisionNote) {
        return mapper.resolvePending(id, status, resolvedBy, resolvedAt, decisionNote) == 1;
    }

    /** Atomically cancel a pending/approved request. Returns true iff this caller cancelled it. */
    public boolean cancel(Integer id, String resolvedBy, Long resolvedAt) {
        return mapper.cancel(id, resolvedBy, resolvedAt) == 1;
    }

    public void markExpired(Integer id) {
        mapper.markExpired(id);
    }

    public void setActiveApplied(Integer id, boolean applied) {
        mapper.setActiveApplied(id, applied);
    }
}
