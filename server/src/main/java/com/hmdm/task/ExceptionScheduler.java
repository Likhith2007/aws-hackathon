/*
 * Headwind MDM: Open Source Android MDM Software
 * Licensed under the Apache License, Version 2.0.
 */

package com.hmdm.task;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.google.inject.Inject;
import com.google.inject.Singleton;
import com.hmdm.notification.AgentWakeHub;
import com.hmdm.persistence.AgentCommandDAO;
import com.hmdm.persistence.ExceptionRequestDAO;
import com.hmdm.persistence.GroupDAO;
import com.hmdm.persistence.GroupPolicyDAO;
import com.hmdm.persistence.UnsecureDAO;
import com.hmdm.persistence.domain.AgentCommand;
import com.hmdm.persistence.domain.Device;
import com.hmdm.persistence.domain.ExceptionRequest;
import com.hmdm.persistence.domain.GroupPolicy;
import com.hmdm.rest.json.LookupItem;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * <p>Enforces approved {@link ExceptionRequest}s — the inverse of {@link ScheduledLockdownScheduler}.
 * Once a minute it walks every approved exception and, while the clock is inside its [startAt, endAt]
 * window, pushes the <em>reversing</em> {@code policy.apply} command(s) to the targeted device(s)
 * (internet unblock / app unblock / content-filter relax). At window end it restores the normal
 * policy by reconciling the owning scheduler for the affected group(s), then marks the exception
 * {@code expired}.</p>
 *
 * <p>Coordination: while an exception is active, {@link ExceptionQuery} tells the three enforcing
 * schedulers to skip the exempt devices, so they don't re-assert the restriction this is lifting.
 * Idempotent (deduped against pending commands), same as the other schedulers.</p>
 */
@Singleton
public class ExceptionScheduler {

    private static final Logger logger = LoggerFactory.getLogger(ExceptionScheduler.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final long TICK_SECONDS = 60L;

    private static final String CAP_INTERNET = "policy.internetBlock";
    private static final String CAP_APP_BLOCK = "policy.appBlock";

    private final ExceptionRequestDAO exceptionDAO;
    private final GroupDAO groupDAO;
    private final GroupPolicyDAO groupPolicyDAO;
    private final AgentCommandDAO commandDAO;
    private final AgentWakeHub wakeHub;
    private final UnsecureDAO unsecureDAO;
    private final ScheduledLockdownScheduler lockdownScheduler;
    private final GroupPolicyScheduler groupPolicyScheduler;
    private final ContentFilterAsserter contentFilterAsserter;

    @Inject
    public ExceptionScheduler(ExceptionRequestDAO exceptionDAO, GroupDAO groupDAO,
                              GroupPolicyDAO groupPolicyDAO, AgentCommandDAO commandDAO,
                              AgentWakeHub wakeHub, UnsecureDAO unsecureDAO,
                              ScheduledLockdownScheduler lockdownScheduler,
                              GroupPolicyScheduler groupPolicyScheduler,
                              ContentFilterAsserter contentFilterAsserter) {
        this.exceptionDAO = exceptionDAO;
        this.groupDAO = groupDAO;
        this.groupPolicyDAO = groupPolicyDAO;
        this.commandDAO = commandDAO;
        this.wakeHub = wakeHub;
        this.unsecureDAO = unsecureDAO;
        this.lockdownScheduler = lockdownScheduler;
        this.groupPolicyScheduler = groupPolicyScheduler;
        this.contentFilterAsserter = contentFilterAsserter;

        ThreadFactory daemonFactory = r -> {
            Thread t = new Thread(r, "exception-scheduler");
            t.setDaemon(true);
            return t;
        };
        ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(daemonFactory);
        executor.scheduleAtFixedRate(this::safeEvaluateAll, TICK_SECONDS, TICK_SECONDS, TimeUnit.SECONDS);
        logger.info("ExceptionScheduler started, ticking every {}s", TICK_SECONDS);
    }

    private void safeEvaluateAll() {
        long now = System.currentTimeMillis();
        List<ExceptionRequest> approved;
        try {
            approved = exceptionDAO.listApproved();
        } catch (Exception e) {
            logger.error("ExceptionScheduler tick failed to load", e);
            return;
        }
        if (approved == null) {
            return;
        }
        for (ExceptionRequest row : approved) {
            try {
                evaluate(row, now);
            } catch (Exception e) {
                logger.error("ExceptionScheduler failed on exception {}", row.getId(), e);
            }
        }
    }

    /** Apply an exception's current state immediately (called right after approve). */
    public void reconcileNow(Integer id) {
        ExceptionRequest row = exceptionDAO.findById(id);
        if (row != null) {
            try {
                evaluate(row, System.currentTimeMillis());
            } catch (Exception e) {
                logger.error("ExceptionScheduler reconcile failed for {}", id, e);
            }
        }
    }

    /** Lift an active exception now (called on cancel / end-now): restore the normal policy. */
    public void revertNow(Integer id) {
        ExceptionRequest row = exceptionDAO.findById(id);
        if (row == null) {
            return;
        }
        try {
            if (row.isActiveApplied()) {
                restore(row);
                exceptionDAO.setActiveApplied(row.getId(), false);
            }
        } catch (Exception e) {
            logger.error("ExceptionScheduler revert failed for {}", id, e);
        }
    }

    private void evaluate(ExceptionRequest row, long now) {
        if (!ExceptionRequest.STATUS_APPROVED.equals(row.getStatus())) {
            return;
        }
        Long start = row.getStartAt();
        Long end = row.getEndAt();
        if (start == null || end == null) {
            return;
        }
        boolean inWindow = now >= start && now < end;
        boolean past = now >= end;

        if (inWindow) {
            pushReversal(row);
            if (!row.isActiveApplied()) {
                exceptionDAO.setActiveApplied(row.getId(), true);
            }
        } else if (past) {
            if (row.isActiveApplied()) {
                restore(row);
                exceptionDAO.setActiveApplied(row.getId(), false);
            }
            exceptionDAO.markExpired(row.getId());
            logger.info("Exception {} window ended — restored and expired", row.getId());
        } else {
            // Scheduled (window not open yet). Defensive: undo a stray applied state.
            if (row.isActiveApplied()) {
                restore(row);
                exceptionDAO.setActiveApplied(row.getId(), false);
            }
        }
    }

    // --- reversal (while active) ---

    private void pushReversal(ExceptionRequest row) {
        List<String> targets = targets(row);
        if (targets.isEmpty()) {
            return;
        }
        String type = row.getExceptionType();
        if (ExceptionRequest.TYPE_INTERNET.equals(type)) {
            String payload = buildPayload("internetBlock", false);
            for (String deviceNumber : targets) {
                enqueueDeduped(deviceNumber, CAP_INTERNET, payload);
            }
        } else if (ExceptionRequest.TYPE_APPS.equals(type)) {
            List<String> packages = appPackagesFor(row);
            for (String deviceNumber : targets) {
                for (String pkg : packages) {
                    enqueueDeduped(deviceNumber, CAP_APP_BLOCK, buildAppBlock(pkg, false));
                }
            }
        } else if (ExceptionRequest.TYPE_CONTENT_FILTER.equals(type)) {
            for (Integer groupId : affectedGroupIds(row)) {
                contentFilterAsserter.relaxDevices(groupId, targets);
            }
        }
    }

    // --- restore (window end / cancel) ---

    private void restore(ExceptionRequest row) {
        String type = row.getExceptionType();
        for (Integer groupId : affectedGroupIds(row)) {
            if (groupId == null) {
                continue;
            }
            if (ExceptionRequest.TYPE_INTERNET.equals(type)) {
                lockdownScheduler.reconcileNow(groupId);
            } else if (ExceptionRequest.TYPE_APPS.equals(type)) {
                groupPolicyScheduler.reconcileNow(groupId, packagesForGroup(groupId));
            } else if (ExceptionRequest.TYPE_CONTENT_FILTER.equals(type)) {
                contentFilterAsserter.assertForGroup(groupId);
            }
        }
    }

    // --- target resolution ---

    private List<String> targets(ExceptionRequest row) {
        if (ExceptionRequest.SCOPE_DEVICE.equals(row.getScope())) {
            return row.getDeviceNumber() == null
                    ? Collections.emptyList()
                    : Collections.singletonList(row.getDeviceNumber());
        }
        if (row.getGroupId() == null) {
            return Collections.emptyList();
        }
        List<String> numbers = groupDAO.listDeviceNumbersByGroupId(row.getGroupId());
        return numbers == null ? Collections.emptyList() : numbers;
    }

    private List<Integer> affectedGroupIds(ExceptionRequest row) {
        if (ExceptionRequest.SCOPE_DEPARTMENT.equals(row.getScope())) {
            return row.getGroupId() == null ? Collections.emptyList()
                    : Collections.singletonList(row.getGroupId());
        }
        // device scope: the groups the device belongs to carry the owning policies.
        if (row.getDeviceNumber() == null) {
            return Collections.emptyList();
        }
        Device device = unsecureDAO.getDeviceByNumber(row.getDeviceNumber());
        if (device == null || device.getGroups() == null) {
            return Collections.emptyList();
        }
        List<Integer> ids = new ArrayList<>();
        for (LookupItem g : device.getGroups()) {
            if (g != null && g.getId() > 0) {
                ids.add(g.getId());
            }
        }
        return ids;
    }

    private List<String> appPackagesFor(ExceptionRequest row) {
        if (ExceptionRequest.SCOPE_DEPARTMENT.equals(row.getScope())) {
            return packagesForGroup(row.getGroupId());
        }
        Set<String> union = new LinkedHashSet<>();
        for (Integer groupId : affectedGroupIds(row)) {
            union.addAll(packagesForGroup(groupId));
        }
        return new ArrayList<>(union);
    }

    private List<String> packagesForGroup(Integer groupId) {
        if (groupId == null) {
            return Collections.emptyList();
        }
        GroupPolicy policy = groupPolicyDAO.findByGroupId(groupId);
        if (policy == null) {
            return Collections.emptyList();
        }
        return readPackages(policy.getPackages());
    }

    // --- command helpers ---

    private void enqueueDeduped(String deviceNumber, String capability, String payload) {
        if (alreadyPending(deviceNumber, payload)) {
            return;
        }
        AgentCommand command = new AgentCommand();
        command.setDeviceNumber(deviceNumber);
        command.setType("policy.apply");
        command.setRequiresCapability(capability);
        command.setPayload(payload);
        command.setStatus("pending");
        command.setCreatedAt(System.currentTimeMillis());
        commandDAO.insert(command);
        wakeHub.wake(deviceNumber, "commands");
    }

    private boolean alreadyPending(String deviceNumber, String payload) {
        List<AgentCommand> pending = commandDAO.listPending(deviceNumber);
        if (pending == null) {
            return false;
        }
        for (AgentCommand c : pending) {
            if ("policy.apply".equals(c.getType()) && payload.equals(c.getPayload())) {
                return true;
            }
        }
        return false;
    }

    private static String buildPayload(String policyKey, boolean value) {
        try {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("policy", policyKey);
            m.put("value", value);
            return MAPPER.writeValueAsString(m);
        } catch (Exception e) {
            return "{}";
        }
    }

    private static String buildAppBlock(String packageName, boolean value) {
        try {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("policy", "appBlock");
            m.put("packageName", packageName);
            m.put("value", value);
            return MAPPER.writeValueAsString(m);
        } catch (Exception e) {
            return "{}";
        }
    }

    private static List<String> readPackages(String json) {
        if (json == null || json.trim().isEmpty()) {
            return Collections.emptyList();
        }
        try {
            return MAPPER.readValue(json,
                    MAPPER.getTypeFactory().constructCollectionType(List.class, String.class));
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }
}
