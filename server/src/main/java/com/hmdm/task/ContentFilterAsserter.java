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
import com.hmdm.persistence.ContentFilterPolicyDAO;
import com.hmdm.persistence.GroupDAO;
import com.hmdm.persistence.domain.AgentCommand;
import com.hmdm.persistence.domain.ContentFilterPolicy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ThreadFactory;
import java.util.concurrent.TimeUnit;

/**
 * <p>Enforces the bucket-attached {@link ContentFilterPolicy} by queuing the content-filter command
 * set (Private DNS + Device-Owner lockdown restrictions + managed-Chrome DoH + browser blocks) to
 * every device in the bucket. This is the server-side orchestration ("Option A"): the agent is
 * purely command-driven, so a reusable, auto-applied, re-appliable policy must be <em>pushed</em>.</p>
 *
 * <p>Pushed: on assign/update (immediately, via {@link #assertForGroup}), and on a periodic
 * re-assert (so devices added to the bucket, or that came back online, converge without re-enroll).
 * Idempotent: identical commands already pending for a device are not re-queued, so the queue never
 * piles up. {@code enabled=false} (the emergency kill switch) and bucket removal push the "off" set
 * instead — Private DNS back to automatic, restrictions cleared, browsers unhidden.</p>
 *
 * <p>Eager singleton (see {@code PrivateRestModule}), same pattern as {@link GroupPolicyScheduler}.</p>
 */
@Singleton
public class ContentFilterAsserter {

    private static final Logger logger = LoggerFactory.getLogger(ContentFilterAsserter.class);
    private static final ObjectMapper MAPPER = new ObjectMapper();
    /** Re-assert cadence. Long enough not to spam, short enough that a newly-bucketed or
     *  returned-online device converges quickly. */
    private static final long REASSERT_MINUTES = 30L;

    /** Default browsers / proxy-capable apps hidden so Chrome stays the only browser. The admin can
     *  override per-policy; DISALLOW_CONFIG_VPN is the real guard against arbitrary VPN apps. */
    static final List<String> DEFAULT_BLOCKED = Collections.unmodifiableList(Arrays.asList(
            "org.mozilla.firefox", "org.mozilla.firefox_beta",
            "com.opera.browser", "com.opera.mini.native", "com.opera.gx",
            "com.brave.browser",
            "org.torproject.torbrowser", "org.torproject.android",
            "com.duckduckgo.mobile.android",
            "com.microsoft.emmx",
            "com.sec.android.app.sbrowser",
            "com.UCMobile.intl", "mark.via.gp",
            "com.kiwibrowser.browser", "com.vivaldi.browser"));

    private final ContentFilterPolicyDAO policyDAO;
    private final GroupDAO groupDAO;
    private final AgentCommandDAO commandDAO;
    private final AgentWakeHub wakeHub;
    private final ExceptionQuery exceptionQuery;

    @Inject
    public ContentFilterAsserter(ContentFilterPolicyDAO policyDAO, GroupDAO groupDAO,
                                 AgentCommandDAO commandDAO, AgentWakeHub wakeHub,
                                 ExceptionQuery exceptionQuery) {
        this.policyDAO = policyDAO;
        this.groupDAO = groupDAO;
        this.commandDAO = commandDAO;
        this.wakeHub = wakeHub;
        this.exceptionQuery = exceptionQuery;

        ThreadFactory daemonFactory = r -> {
            Thread t = new Thread(r, "content-filter-asserter");
            t.setDaemon(true);
            return t;
        };
        ScheduledExecutorService executor = Executors.newSingleThreadScheduledExecutor(daemonFactory);
        executor.scheduleAtFixedRate(this::safeReassertAll, REASSERT_MINUTES, REASSERT_MINUTES, TimeUnit.MINUTES);
        logger.info("ContentFilterAsserter started, re-asserting every {}min", REASSERT_MINUTES);
    }

    private void safeReassertAll() {
        try {
            for (ContentFilterPolicy policy : policyDAO.listAll()) {
                assertForGroup(policy.getGroupId());
            }
        } catch (Exception e) {
            logger.error("ContentFilterAsserter re-assert failed", e);
        }
    }

    /** Push the correct command set (lockdown if enabled, "off" if disabled) to every device in the
     *  bucket. Safe to call repeatedly — deduped against each device's pending commands. */
    public void assertForGroup(Integer groupId) {
        ContentFilterPolicy policy = policyDAO.findByGroupId(groupId);
        if (policy == null) {
            return;
        }
        List<String> deviceNumbers = groupDAO.listDeviceNumbersByGroupId(groupId);
        boolean enabled = policy.isEnabled();
        List<CommandSpec> specs = enabled ? lockdownSpecs(policy) : offSpecs(policy);
        int queued = 0;
        for (String deviceNumber : deviceNumbers) {
            // While a content-filter exception is active for a device, don't re-assert the lockdown
            // on it — the ExceptionScheduler is holding it relaxed. (The "off" set is never suppressed.)
            if (enabled && exceptionQuery.isExempt(deviceNumber, "contentFilter")) {
                continue;
            }
            queued += pushSpecs(deviceNumber, specs);
        }
        logger.info("Content filter {} for group {}: {} command(s) queued across {} device(s)",
                enabled ? "asserted" : "DISABLED (kill switch)", groupId, queued, deviceNumbers.size());
    }

    /**
     * Push the "off" (relaxed) content-filter set to specific devices — used by the ExceptionScheduler
     * to lift the filter for the duration of an approved exception. Private DNS back to automatic,
     * lockdown restrictions cleared, the blocked browsers un-hidden. No-op if the group has no policy.
     */
    public void relaxDevices(Integer groupId, List<String> deviceNumbers) {
        if (groupId == null || deviceNumbers == null || deviceNumbers.isEmpty()) {
            return;
        }
        ContentFilterPolicy policy = policyDAO.findByGroupId(groupId);
        if (policy == null) {
            return; // no content filter on this group → nothing to relax
        }
        List<CommandSpec> specs = offSpecs(policy);
        int queued = 0;
        for (String deviceNumber : deviceNumbers) {
            queued += pushSpecs(deviceNumber, specs);
        }
        if (queued > 0) {
            logger.info("Content filter relaxed (exception) for group {}: {} command(s) across {} device(s)",
                    groupId, queued, deviceNumbers.size());
        }
    }

    /** Push the "off" set to the bucket's devices, then remove the policy (used on bucket un-assign). */
    public void clearAndRemove(Integer groupId) {
        ContentFilterPolicy policy = policyDAO.findByGroupId(groupId);
        if (policy != null) {
            List<String> deviceNumbers = groupDAO.listDeviceNumbersByGroupId(groupId);
            List<CommandSpec> specs = offSpecs(policy);
            for (String deviceNumber : deviceNumbers) {
                pushSpecs(deviceNumber, specs);
            }
            logger.info("Content filter removed from group {}: off-set pushed to {} device(s)",
                    groupId, deviceNumbers.size());
        }
        policyDAO.deleteByGroupId(groupId);
    }

    // --- command set builders ---

    private List<CommandSpec> lockdownSpecs(ContentFilterPolicy policy) {
        List<CommandSpec> specs = new ArrayList<>();
        String mode = policy.getDnsMode() == null ? "specified" : policy.getDnsMode();
        specs.add(policyApply("policy.privateDns", mapOf("policy", "privateDns", "mode", mode, "host", policy.getDnsHost())));
        // value=false = BLOCK (restriction added).
        specs.add(toggle("policy.configPrivateDns", "configPrivateDns", false));
        specs.add(toggle("policy.configVpn", "configVpn", false));
        specs.add(toggle("policy.safeBoot", "safeBoot", false));
        specs.add(toggle("policy.addUser", "addUser", false));
        specs.add(toggle("policy.unknownSources", "unknownSources", false));
        specs.add(policyApply("policy.chromeDoh",
                mapOf("policy", "chromeDoh", "dnsOverHttps", policy.isChromeDohOff() ? "off" : "automatic")));
        for (String pkg : blockedPackages(policy)) {
            specs.add(policyApply("policy.appBlock", mapOf("policy", "appBlock", "packageName", pkg, "value", true)));
        }
        if (policy.isBlockDebugging()) {
            specs.add(toggle("policy.usbDebug", "usbDebug", false));
        }
        return specs;
    }

    private List<CommandSpec> offSpecs(ContentFilterPolicy policy) {
        List<CommandSpec> specs = new ArrayList<>();
        // Kill switch: stop forcing the resolver + clear every lockdown restriction.
        specs.add(policyApply("policy.privateDns", mapOf("policy", "privateDns", "mode", "automatic")));
        specs.add(toggle("policy.configPrivateDns", "configPrivateDns", true));
        specs.add(toggle("policy.configVpn", "configVpn", true));
        specs.add(toggle("policy.safeBoot", "safeBoot", true));
        specs.add(toggle("policy.addUser", "addUser", true));
        specs.add(toggle("policy.unknownSources", "unknownSources", true));
        specs.add(policyApply("policy.chromeDoh", mapOf("policy", "chromeDoh", "dnsOverHttps", "automatic")));
        for (String pkg : blockedPackages(policy)) {
            specs.add(policyApply("policy.appBlock", mapOf("policy", "appBlock", "packageName", pkg, "value", false)));
        }
        if (policy.isBlockDebugging()) {
            specs.add(toggle("policy.usbDebug", "usbDebug", true));
        }
        return specs;
    }

    private List<String> blockedPackages(ContentFilterPolicy policy) {
        List<String> parsed = readList(policy.getBlockedPackages());
        return parsed.isEmpty() ? DEFAULT_BLOCKED : parsed;
    }

    /** Queue each spec for a device, skipping any identical command already pending (dedup). */
    private int pushSpecs(String deviceNumber, List<CommandSpec> specs) {
        List<AgentCommand> pending = commandDAO.listPending(deviceNumber);
        int queued = 0;
        boolean woke = false;
        for (CommandSpec spec : specs) {
            if (alreadyPending(pending, spec)) {
                continue;
            }
            AgentCommand command = new AgentCommand();
            command.setDeviceNumber(deviceNumber);
            command.setType("policy.apply");
            command.setRequiresCapability(spec.requiresCapability);
            command.setPayload(spec.payload);
            command.setStatus("pending");
            command.setCreatedAt(System.currentTimeMillis());
            commandDAO.insert(command);
            queued++;
            if (!woke) {
                wakeHub.wake(deviceNumber, "commands");
                woke = true;
            }
        }
        return queued;
    }

    private static boolean alreadyPending(List<AgentCommand> pending, CommandSpec spec) {
        if (pending == null) {
            return false;
        }
        for (AgentCommand c : pending) {
            if ("policy.apply".equals(c.getType()) && spec.payload.equals(c.getPayload())) {
                return true;
            }
        }
        return false;
    }

    // --- small helpers ---

    private static CommandSpec toggle(String requiresCapability, String policyKey, boolean enabled) {
        return policyApply(requiresCapability, mapOf("policy", policyKey, "value", enabled));
    }

    private static CommandSpec policyApply(String requiresCapability, Map<String, Object> payload) {
        return new CommandSpec(requiresCapability, toJson(payload));
    }

    private static Map<String, Object> mapOf(Object... kv) {
        LinkedHashMap<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i + 1 < kv.length; i += 2) {
            if (kv[i + 1] != null) {
                m.put((String) kv[i], kv[i + 1]);
            }
        }
        return m;
    }

    private static String toJson(Map<String, Object> m) {
        try {
            return MAPPER.writeValueAsString(m);
        } catch (Exception e) {
            return "{}";
        }
    }

    private static List<String> readList(String json) {
        if (json == null || json.trim().isEmpty()) {
            return Collections.emptyList();
        }
        try {
            return MAPPER.readValue(json, MAPPER.getTypeFactory().constructCollectionType(List.class, String.class));
        } catch (Exception e) {
            return Collections.emptyList();
        }
    }

    /** One queued command: its capability gate + its JSON payload. */
    private static final class CommandSpec {
        final String requiresCapability;
        final String payload;
        CommandSpec(String requiresCapability, String payload) {
            this.requiresCapability = requiresCapability;
            this.payload = payload;
        }
    }
}
