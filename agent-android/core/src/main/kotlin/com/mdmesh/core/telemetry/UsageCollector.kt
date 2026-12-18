package com.mdmesh.core.telemetry

import android.app.AppOpsManager
import android.app.usage.UsageEvents
import android.app.usage.UsageStatsManager
import android.content.Context
import android.os.Build
import android.os.Process
import com.mdmesh.proto.AppSession
import com.mdmesh.proto.AppUsage
import com.mdmesh.proto.AppUsageReport
import dagger.hilt.android.qualifiers.ApplicationContext
import java.util.Calendar
import javax.inject.Inject
import javax.inject.Singleton

/**
 * Per-app foreground usage for the current day via [UsageStatsManager] — the same OS source
 * Digital Wellbeing reads (so the numbers match, on every OEM). Returns null unless Usage-Access
 * (the appop GET_USAGE_STATS / PACKAGE_USAGE_STATS) is granted; that special access can't be
 * silently granted even by a Device Owner, so it's enabled once per device via
 * `appops set <pkg> GET_USAGE_STATS allow` at provisioning, or a one-time user tap in Settings.
 */
@Singleton
class UsageCollector @Inject constructor(
    @ApplicationContext private val context: Context,
) {
    fun collect(): AppUsageReport? {
        if (!hasUsageAccess()) return null
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
        val end = System.currentTimeMillis()
        val start = startOfToday()

        // Prefer raw events: they're written immediately on every app switch, so a just-used app
        // (or the one currently open) is reflected right away — queryAndAggregateUsageStats lags and
        // omits the in-progress session. Fall back to the aggregate if events are unavailable.
        val apps = foregroundFromEvents(usm, start, end) ?: aggregateFallback(usm, start, end) ?: return null
        if (apps.isEmpty()) return null
        return AppUsageReport(windowStart = start, windowEnd = end, apps = apps)
    }

    /** Per-app foreground time computed from resume/pause events, closing any still-open session at
     *  [end] so the app currently in the foreground is counted too. Null if no events. */
    private fun foregroundFromEvents(usm: UsageStatsManager, start: Long, end: Long): List<AppUsage>? {
        val events = usm.queryEvents(start, end) ?: return null
        val foregroundMs = HashMap<String, Long>()
        val resumedAt = HashMap<String, Long>()
        val lastUsed = HashMap<String, Long>()
        val e = UsageEvents.Event()
        var any = false
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            val pkg = e.packageName ?: continue
            when (e.eventType) {
                // ACTIVITY_RESUMED (API 29+) and the older MOVE_TO_FOREGROUND share value 1.
                UsageEvents.Event.MOVE_TO_FOREGROUND -> {
                    any = true
                    resumedAt[pkg] = e.timeStamp
                    lastUsed[pkg] = e.timeStamp
                }
                // ACTIVITY_PAUSED / MOVE_TO_BACKGROUND share value 2.
                UsageEvents.Event.MOVE_TO_BACKGROUND -> {
                    any = true
                    val r = resumedAt.remove(pkg)
                    if (r != null && e.timeStamp > r) {
                        foregroundMs[pkg] = (foregroundMs[pkg] ?: 0L) + (e.timeStamp - r)
                    }
                    lastUsed[pkg] = e.timeStamp
                }
            }
        }
        if (!any) return null
        // Close out apps still in the foreground (no matching background event yet).
        for ((pkg, r) in resumedAt) {
            if (end > r) foregroundMs[pkg] = (foregroundMs[pkg] ?: 0L) + (end - r)
        }
        return foregroundMs.entries.asSequence()
            .filter { it.value > 0 }
            .map {
                AppUsage(
                    packageName = it.key,
                    appName = labelFor(it.key),
                    foregroundMs = it.value,
                    lastUsedAt = lastUsed[it.key] ?: 0L,
                )
            }
            .sortedByDescending { it.foregroundMs }
            .take(MAX_APPS)
            .toList()
    }

    /**
     * Discrete COMPLETED foreground sessions since start-of-day: each resume event paired with its
     * matching pause (one "open" of an app). The currently-open session is intentionally excluded —
     * its duration would keep growing between check-ins, breaking the server's dedupe-on-start — so a
     * session appears in the timeline only once it has ended. Null when events are unavailable.
     */
    fun collectSessions(): List<AppSession>? {
        if (!hasUsageAccess()) return null
        val usm = context.getSystemService(Context.USAGE_STATS_SERVICE) as? UsageStatsManager ?: return null
        val events = usm.queryEvents(startOfToday(), System.currentTimeMillis()) ?: return null
        val openAt = HashMap<String, Long>() // pkg -> resume timestamp of the open session
        val sessions = ArrayList<AppSession>()
        val e = UsageEvents.Event()
        var any = false
        while (events.hasNextEvent()) {
            events.getNextEvent(e)
            val pkg = e.packageName ?: continue
            when (e.eventType) {
                UsageEvents.Event.MOVE_TO_FOREGROUND -> {
                    any = true
                    openAt[pkg] = e.timeStamp
                }
                UsageEvents.Event.MOVE_TO_BACKGROUND -> {
                    any = true
                    val started = openAt.remove(pkg) ?: continue
                    val dur = e.timeStamp - started
                    if (dur > 0) {
                        sessions += AppSession(
                            packageName = pkg,
                            appName = labelFor(pkg),
                            startedAt = started,
                            foregroundMs = dur,
                        )
                    }
                }
            }
        }
        if (!any) return null
        // Newest first, capped — one check-in can't flood the timeline table.
        return sessions.sortedByDescending { it.startedAt }.take(MAX_SESSIONS)
    }

    private fun aggregateFallback(usm: UsageStatsManager, start: Long, end: Long): List<AppUsage>? {
        val aggregate = usm.queryAndAggregateUsageStats(start, end) ?: return null
        if (aggregate.isEmpty()) return null
        return aggregate.values.asSequence()
            .filter { it.totalTimeInForeground > 0 }
            .map {
                AppUsage(
                    packageName = it.packageName,
                    appName = labelFor(it.packageName),
                    foregroundMs = it.totalTimeInForeground,
                    lastUsedAt = it.lastTimeUsed,
                )
            }
            .sortedByDescending { it.foregroundMs }
            .take(MAX_APPS)
            .toList()
    }

    /** Human-readable app label via PackageManager (e.g. "Instagram"); null if not resolvable.
     *  Cached per collect() run since several entries may repeat package lookups. */
    private val labelCache = HashMap<String, String?>()
    private fun labelFor(pkg: String): String? = labelCache.getOrPut(pkg) {
        runCatching {
            val pm = context.packageManager
            pm.getApplicationLabel(pm.getApplicationInfo(pkg, 0)).toString().takeIf { it.isNotBlank() }
        }.getOrNull()
    }

    /** True if this app currently holds Usage-Access. */
    fun hasUsageAccess(): Boolean = runCatching {
        val appOps = context.getSystemService(Context.APP_OPS_SERVICE) as AppOpsManager
        val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            appOps.unsafeCheckOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName,
            )
        } else {
            @Suppress("DEPRECATION")
            appOps.checkOpNoThrow(
                AppOpsManager.OPSTR_GET_USAGE_STATS, Process.myUid(), context.packageName,
            )
        }
        mode == AppOpsManager.MODE_ALLOWED
    }.getOrDefault(false)

    private fun startOfToday(): Long = Calendar.getInstance().apply {
        set(Calendar.HOUR_OF_DAY, 0)
        set(Calendar.MINUTE, 0)
        set(Calendar.SECOND, 0)
        set(Calendar.MILLISECOND, 0)
    }.timeInMillis

    companion object {
        private const val MAX_APPS = 60
        private const val MAX_SESSIONS = 300
    }
}
