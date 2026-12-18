/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.task;

import com.google.inject.Inject;
import com.google.inject.Singleton;
import com.hmdm.persistence.ExceptionRequestDAO;
import com.hmdm.persistence.GroupDAO;
import com.hmdm.persistence.domain.ExceptionRequest;

import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * <p>Read-only helper that answers "is device D currently exempt from policy type T by an active,
 * approved exception?". Consulted by {@link ScheduledLockdownScheduler}, {@link GroupPolicyScheduler}
 * and {@link ContentFilterAsserter} so that while an exception window is open those schedulers do not
 * re-assert the very restriction the exception is lifting (otherwise they'd fight the
 * {@code ExceptionScheduler} every tick).</p>
 *
 * <p>Dependency-light on purpose (only DAOs) so the three enforcing schedulers can depend on it
 * without a cycle — the heavier {@code ExceptionScheduler} is what actually pushes the reversal and
 * depends on those schedulers for restore.</p>
 *
 * <p>The exempt sets are recomputed at most every {@link #TTL_MILLIS}; a tick calls isExempt many
 * times (once per device per package), so the cache keeps that cheap.</p>
 */
@Singleton
public class ExceptionQuery {

    private static final long TTL_MILLIS = 5_000L;

    private final ExceptionRequestDAO exceptionDAO;
    private final GroupDAO groupDAO;

    private final Object lock = new Object();
    private Map<String, Set<String>> cache = Collections.emptyMap();
    private long cacheBuiltAt = 0L;

    @Inject
    public ExceptionQuery(ExceptionRequestDAO exceptionDAO, GroupDAO groupDAO) {
        this.exceptionDAO = exceptionDAO;
        this.groupDAO = groupDAO;
    }

    /** True if an approved exception of {@code type} is in its window right now and covers the device. */
    public boolean isExempt(String deviceNumber, String type) {
        if (deviceNumber == null || type == null) {
            return false;
        }
        Set<String> devices = exemptDevices(type);
        return devices.contains(deviceNumber);
    }

    /** The set of device numbers currently exempt for the given policy type (cached, {@link #TTL_MILLIS}). */
    public Set<String> exemptDevices(String type) {
        Map<String, Set<String>> snapshot = snapshot();
        return snapshot.getOrDefault(type, Collections.emptySet());
    }

    private Map<String, Set<String>> snapshot() {
        long now = System.currentTimeMillis();
        synchronized (lock) {
            if (now - cacheBuiltAt < TTL_MILLIS) {
                return cache;
            }
        }
        Map<String, Set<String>> built = build(now);
        synchronized (lock) {
            cache = built;
            cacheBuiltAt = now;
        }
        return built;
    }

    private Map<String, Set<String>> build(long now) {
        Map<String, Set<String>> byType = new HashMap<>();
        List<ExceptionRequest> approved;
        try {
            approved = exceptionDAO.listApproved();
        } catch (Exception e) {
            return Collections.emptyMap();
        }
        if (approved == null) {
            return Collections.emptyMap();
        }
        for (ExceptionRequest r : approved) {
            if (r.getStartAt() == null || r.getEndAt() == null) {
                continue;
            }
            if (now < r.getStartAt() || now >= r.getEndAt()) {
                continue; // not currently in its window
            }
            Set<String> set = byType.computeIfAbsent(r.getExceptionType(), k -> new HashSet<>());
            for (String deviceNumber : resolveTargets(r)) {
                if (deviceNumber != null) {
                    set.add(deviceNumber);
                }
            }
        }
        return byType;
    }

    private List<String> resolveTargets(ExceptionRequest r) {
        if (ExceptionRequest.SCOPE_DEVICE.equals(r.getScope())) {
            return r.getDeviceNumber() == null
                    ? Collections.emptyList()
                    : Collections.singletonList(r.getDeviceNumber());
        }
        if (r.getGroupId() == null) {
            return Collections.emptyList();
        }
        List<String> numbers = groupDAO.listDeviceNumbersByGroupId(r.getGroupId());
        return numbers == null ? Collections.emptyList() : numbers;
    }
}
