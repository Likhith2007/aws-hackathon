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
import com.hmdm.persistence.GroupDAO;
import com.hmdm.persistence.ScheduledLockdownPolicyDAO;
import com.hmdm.persistence.domain.AgentCommand;
import com.hmdm.persistence.domain.ScheduledLockdownPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.time.LocalTime;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * <p>Enforces the bucket-attached {@link ScheduledLockdownPolicy}: once a minute it checks whether
 * each schedule's daily window is active and pushes the connectivity/feature toggles to the group's
 * devices — internet (agent {@code internetBlock} block-all VPN), Bluetooth, USB data. Because the
 * window is time-based, enforcement is server-driven (the server knows the clock), exactly like the
 * {@code blockScheduled} group policy; the agent just applies the pushed toggles.</p>
 *
 * <p>Eager singleton. Idempotent: commands already pending on a device are not re-queued, so the
 * queue never piles up and devices that join the group (or return online) converge within a minute.
 * A feature the admin un-checks, a disabled schedule, or bucket removal all push the RESTORE value.</p>
 */
@Singleton
public class ScheduledLockdownScheduler {

    private static final Logger logger = LoggerFactory.getLogger(ScheduledLockdownScheduler.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();
    private static final DateTimeFormatter TIME_FMT = DateTimeFormatter.ofPattern("HH:mm");
    private static final long TICK_SECONDS = 60L;

    // Capability tokens (AgentCapabilityTokens prefixes "policy." before each capabilities.policy[]).
    private static final String CAP_INTERNET = "policy.internetBlock";
    private static final String CAP_BLUETOOTH = "policy.bluetooth";
    private static final String CAP_USB = "policy.usbStorage";

    private final ScheduledLockdownPolicyDAO policyDAO;
    private final GroupDAO groupDAO;
    private final AgentCommandDAO commandDAO;
    private final AgentWakeHub wakeHub;
    private final ExceptionQuery exceptionQuery;

    @Inject
    public ScheduledLockdownScheduler(ScheduledLockdownPolicyDAO policyDAO, GroupDAO groupDAO,
                                      AgentCommandDAO commandDAO, AgentWakeHub wakeHub,
                                      ExceptionQuery exceptionQuery) {
        this.policyDAO = policyDAO;
        this.groupDAO = groupDAO;
        this.commandDAO = commandDAO;
        this.wakeHub = wakeHub;
        this.exceptionQuery = exceptionQuery;

        ThreadFactory daemonFactory = r -> {
            Thread t = new Thread(r, "scheduled-lockdown-scheduler");
            t.setDaemon(true);
            return t;
        };
        ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(daemonFactory);
        executor.scheduleAtFixedRate(this::safeEvaluateAll, TICK_SECONDS, TICK_SECONDS, TimeUnit.SECONDS);
        logger.info("ScheduledLockdownScheduler started, ticking every {}s", TICK_SECONDS);
    }

    private void safeEvaluateAll() {
        try {
            for (ScheduledLockdownPolicy policy : policyDAO.listAll()) {
                apply(policy, false);
            }
        } catch (Exception e) {
            logger.error("ScheduledLockdownScheduler tick failed", e);
        }
    }

    /** Apply one schedule's current state immediately (on save). */
    public void reconcileNow(Integer groupId) {
        ScheduledLockdownPolicy policy = policyDAO.findByGroupId(groupId);
        if (policy != null) {
            apply(policy, true);
        }
    }

    /** Push the full restore state to the group's devices, then delete the schedule. */
    public void clearAndRemove(Integer groupId) {
        ScheduledLockdownPolicy policy = policyDAO.findByGroupId(groupId);
        if (policy != null) {
            policy.setEnabled(false); // force restore of everything
            apply(policy, true);
        }
        policyDAO.deleteByGroupId(groupId);
    }

    /**
     * @param full on a save/remove: also push the RESTORE value for features this schedule does NOT
     *             control, so a just-un-checked feature is un-done. The periodic tick ({@code false})
     *             only manages the controlled features, to avoid clobbering unrelated state.
     */
    private void apply(ScheduledLockdownPolicy policy, boolean full) {
        Integer groupId = policy.getGroupId();
        boolean inWindow = policy.isEnabled() && isWithinWindow(policy);
        List<String> deviceNumbers = groupDAO.listDeviceNumbersByGroupId(groupId);

        int queued = 0;
        // internet: value=true means BLOCK. Devices with an active internet exception are held
        // unblocked by the ExceptionScheduler, so leave them out of internet enforcement entirely —
        // when the exception ends, reconcileNow re-runs apply and they're no longer exempt.
        List<String> internetDevices = deviceNumbers;
        Set<String> exemptInternet = exceptionQuery.exemptDevices("internet");
        if (!exemptInternet.isEmpty()) {
            internetDevices = new java.util.ArrayList<>(deviceNumbers);
            internetDevices.removeAll(exemptInternet);
        }
        queued += feature(internetDevices, policy.isBlockInternet(), full, CAP_INTERNET, "internetBlock",
                inWindow && policy.isBlockInternet(), true);
        // bluetooth/usb are allow-toggles: value=true means ALLOWED (on), so block => value=false.
        queued += feature(deviceNumbers, policy.isBlockBluetooth(), full, CAP_BLUETOOTH, "bluetooth",
                inWindow && policy.isBlockBluetooth(), false);
        queued += feature(deviceNumbers, policy.isBlockUsb(), full, CAP_USB, "usbStorage",
                inWindow && policy.isBlockUsb(), false);

        policyDAO.setBlockedNow(groupId, inWindow, System.currentTimeMillis());
        if (queued > 0) {
            logger.info("Scheduled lockdown group {}: inWindow={}, {} command(s) queued across {} device(s)",
                    groupId, inWindow, queued, deviceNumbers.size());
        }
    }

    /**
     * Push one feature's toggle to every device (deduped).
     *
     * @param controlled  whether this schedule manages the feature at all.
     * @param full        push a restore even when not controlled (save/remove only).
     * @param blockNow     whether the feature should be blocked right now.
     * @param valueIsBlock true if the agent payload's {@code value} means "blocked" (internetBlock);
     *                     false if {@code value} means "allowed/on" (bluetooth, usbStorage).
     */
    private int feature(List<String> deviceNumbers, boolean controlled, boolean full,
                        String capability, String policyKey, boolean blockNow, boolean valueIsBlock) {
        if (!controlled && !full) {
            return 0; // periodic tick: leave features this schedule doesn't manage alone
        }
        // value sent to the agent: blockNow mapped through the toggle's polarity.
        boolean value = valueIsBlock ? blockNow : !blockNow;
        String payload = buildPayload(policyKey, value);
        int queued = 0;
        for (String deviceNumber : deviceNumbers) {
            if (alreadyPending(deviceNumber, payload)) {
                continue;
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
            queued++;
        }
        return queued;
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

    private boolean isWithinWindow(ScheduledLockdownPolicy policy) {
        LocalTime start = parseTime(policy.getStartTime());
        LocalTime end = parseTime(policy.getEndTime());
        if (start == null || end == null || start.equals(end)) {
            return false;
        }
        LocalTime now = LocalTime.now();
        if (start.isBefore(end)) {
            return !now.isBefore(start) && now.isBefore(end);
        }
        return !now.isBefore(start) || now.isBefore(end); // window crosses midnight
    }

    private static LocalTime parseTime(String hhmm) {
        if (hhmm == null || hhmm.trim().isEmpty()) {
            return null;
        }
        try {
            return LocalTime.parse(hhmm.trim(), TIME_FMT);
        } catch (Exception e) {
            return null;
        }
    }
}
