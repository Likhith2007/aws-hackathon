package com.mdmesh.policy.quota

import android.app.AlarmManager
import android.app.PendingIntent
import android.app.admin.DevicePolicyManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.os.Build
import android.util.Log
import java.util.Calendar

/**
 * On-device enforcer for the daily-app-usage quota. The server can't count a phone's real usage, so
 * this runs locally: it reads today's foreground time for the policy's app set (same OS source as
 * Digital Wellbeing), and suspends those apps when the daily budget is spent or the device is
 * outside the allowed window — leaving the rest of the phone usable. Unsuspends again next day
 * (usage resets at local midnight) or when the window reopens.
 *
 * Triggered from: the policy apply, boot, the keep-alive heartbeat, and its own self-rescheduling
 * alarm whose delay shrinks toward the budget's end so enforcement lands within ~a minute or two of
 * the limit during active use — without a battery-hungry tight loop.
 */
object QuotaEnforcer {

    private const val TAG = "QuotaEnforcer"
    private const val REQUEST_CODE = 0x51544131 // "QTA1"
    private const val MIN_DELAY_MS = 90_000L          // never busier than ~90s
    private const val MAX_DELAY_MS = 600_000L         // idle re-check at most every 10 min
    private const val BLOCKED_RECHECK_MS = 900_000L   // while suspended, re-check for reset/window every 15 min

    const val ACTION_TICK = "com.mdmesh.policy.quota.TICK"

    /** Evaluate + enforce, then (re)arm the next check — or cancel the alarm if no quota is active. */
    fun reschedule(context: Context) {
        val appContext = context.applicationContext
        val delay = runCatching { enforce(appContext) }.getOrDefault(BLOCKED_RECHECK_MS)
        if (delay > 0) scheduleNext(appContext, delay) else cancel(appContext)
    }

    /** Apply the current state. Returns the suggested next-check delay (ms), or -1 to stop checking. */
    fun enforce(context: Context): Long {
        val store = QuotaStore(context)
        val c = store.load() ?: return -1L
        val admin = c.admin?.let { ComponentName.unflattenFromString(it) } ?: return -1L
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as? DevicePolicyManager ?: return -1L

        // Decide which packages SHOULD be suspended right now.
        val quotaMs = c.quotaMinutes.coerceAtLeast(0).toLong() * 60_000L
        val inWindow = isInWindow(c.startTime, c.endTime)
        val usedMs = if (c.enabled && c.packages.isNotEmpty() && inWindow) foregroundMsToday(context, c.packages) else 0L
        val blocked = c.enabled && c.packages.isNotEmpty() && (!inWindow || (quotaMs > 0 && usedMs >= quotaMs))
        val desired = if (blocked) c.packages else emptySet()

        // Reconcile against what we last suspended, so apps that dropped out of the set (config
        // changed) or everything (allowed / disabled) get un-suspended — not just the current set.
        val previouslySuspended = store.loadSuspended()
        val toUnsuspend = (previouslySuspended + c.packages) - desired
        if (toUnsuspend.isNotEmpty()) setSuspended(dpm, admin, toUnsuspend, false)
        if (desired.isNotEmpty()) setSuspended(dpm, admin, desired, true)
        store.saveSuspended(desired)

        Log.i(TAG, "enforce: enabled=${c.enabled} inWindow=$inWindow usedMin=${usedMs / 60000} " +
            "quotaMin=${c.quotaMinutes} blocked=$blocked suspended=${desired.size}")

        if (!c.enabled || c.packages.isEmpty()) return -1L
        if (blocked) return BLOCKED_RECHECK_MS
        val remaining = (quotaMs - usedMs).coerceAtLeast(0)
        var next = remaining.coerceIn(MIN_DELAY_MS, MAX_DELAY_MS)
        msUntilWindowClose(c.startTime, c.endTime)?.let { close ->
            if (close in MIN_DELAY_MS until next) next = close
        }
        return next
    }

    private fun setSuspended(dpm: DevicePolicyManager, admin: ComponentName, pkgs: Set<String>, suspend: Boolean) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return
        runCatching { dpm.setPackagesSuspended(admin, pkgs.toTypedArray(), suspend) }
            .onFailure { Log.w(TAG, "setPackagesSuspended(suspend=$suspend) failed", it) }
    }

    /** Combined foreground time today (ms) across [pkgs], from UsageStats resume/pause events. */
    private fun foregroundMsToday(context: Context, pkgs: Set<String>): Long {
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return 0L
        val start = startOfToday()
        val end = System.currentTimeMillis()
        val events = usm.queryEvents(start, end) ?: return 0L
        val resumedAt = HashMap<String, Long>()
        var total = 0L
        val e = UsageEvents.Event()
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            val pkg = e.packageName ?: continue
            if (pkg !in pkgs) continue
            when (e.eventType) {
                UsageEvents.Event.MOVE_TO_FOREGROUND -> resumedAt[pkg] = e.timeStamp
                UsageEvents.Event.MOVE_TO_BACKGROUND -> {
                    val r = resumedAt.remove(pkg)
                    if (r != null && e.timeStamp > r) total += e.timeStamp - r
                }
            }
        }
        // Count any app still in the foreground (no matching pause yet).
        for ((_, r) in resumedAt) if (end > r) total += end - r
        return total
    }

    // --- allowed-window helpers (minutes-of-day; handles a window that crosses midnight) ---

    private fun isInWindow(startStr: String?, endStr: String?): Boolean {
        val start = parseMin(startStr) ?: return true // no window → always "in window"
        val end = parseMin(endStr) ?: return true
        if (start == end) return false
        val now = nowMin()
        return if (start < end) now in start until end else (now >= start || now < end)
    }

    private fun msUntilWindowClose(startStr: String?, endStr: String?): Long? {
        parseMin(startStr) ?: return null
        val end = parseMin(endStr) ?: return null
        if (!isInWindow(startStr, endStr)) return null
        var mins = (end - nowMin() + 1440) % 1440
        if (mins == 0) mins = 1440
        return mins.toLong() * 60_000L
    }

    private fun parseMin(hhmm: String?): Int? {
        if (hhmm.isNullOrBlank()) return null
        val parts = hhmm.trim().split(":")
        if (parts.size != 2) return null
        val h = parts[0].toIntOrNull() ?: return null
        val m = parts[1].toIntOrNull() ?: return null
        if (h !in 0..23 || m !in 0..59) return null
        return h * 60 + m
    }

    private fun nowMin(): Int {
        val cal = Calendar.getInstance()
        return cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE)
    }

    private fun startOfToday(): Long = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, 0); set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    // --- self-rescheduling alarm ---

    private fun scheduleNext(context: Context, delayMs: Long) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        val triggerAt = System.currentTimeMillis() + delayMs
        val pi = pendingIntent(context)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, triggerAt, pi)
        } else {
            am.set(AlarmManager.RTC_WAKEUP, triggerAt, pi)
        }
    }

    fun cancel(context: Context) {
        val am = context.getSystemService(Context.ALARM_SERVICE) as AlarmManager
        am.cancel(pendingIntent(context))
    }

    private fun pendingIntent(context: Context): PendingIntent {
        val intent = Intent(context, QuotaReceiver::class.java).setAction(ACTION_TICK)
        var flags = PendingIntent.FLAG_UPDATE_CURRENT
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            flags = flags or PendingIntent.FLAG_IMMUTABLE
        }
        return PendingIntent.getBroadcast(context, REQUEST_CODE, intent, flags)
    }
}
