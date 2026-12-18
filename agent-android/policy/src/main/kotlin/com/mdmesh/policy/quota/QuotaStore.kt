package com.mdmesh.policy.quota

import android.content.Context

/**
 * Persists the active daily-app-quota config so the on-device enforcer survives process death and
 * reboots (the server pushes the config once; enforcement is local and continuous). The admin
 * [ComponentName] is stored flattened so the standalone [QuotaReceiver] can rebuild a DPM handle
 * from [Context] alone, without a dependency on the app module's AdminReceiver.
 */
internal class QuotaStore(context: Context) {

    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    data class Config(
        val enabled: Boolean,
        val quotaMinutes: Int,
        /** "HH:mm" allowed-window start, or null for "anytime in 24h". */
        val startTime: String?,
        val endTime: String?,
        val packages: Set<String>,
        /** Flattened admin ComponentName (DevicePolicyManager.setPackagesSuspended needs it). */
        val admin: String?,
    )

    fun save(c: Config) {
        prefs.edit()
            .putBoolean(K_ENABLED, c.enabled)
            .putInt(K_QUOTA, c.quotaMinutes)
            .putString(K_START, c.startTime)
            .putString(K_END, c.endTime)
            .putStringSet(K_PKGS, c.packages)
            .putString(K_ADMIN, c.admin)
            .apply()
    }

    /** The package set this enforcer currently has suspended (so a later config change / disable can
     *  un-suspend apps that dropped out of the set — kept separate from [Config] so [save] never
     *  clobbers it). */
    fun loadSuspended(): Set<String> = prefs.getStringSet(K_SUSP, emptySet())?.toSet() ?: emptySet()

    fun saveSuspended(pkgs: Set<String>) {
        prefs.edit().putStringSet(K_SUSP, pkgs).apply()
    }

    /** Null when no quota policy has ever been pushed to this device. */
    fun load(): Config? {
        if (!prefs.contains(K_ADMIN)) return null
        return Config(
            enabled = prefs.getBoolean(K_ENABLED, false),
            quotaMinutes = prefs.getInt(K_QUOTA, 0),
            startTime = prefs.getString(K_START, null),
            endTime = prefs.getString(K_END, null),
            packages = prefs.getStringSet(K_PKGS, emptySet())?.toSet() ?: emptySet(),
            admin = prefs.getString(K_ADMIN, null),
        )
    }

    private companion object {
        const val PREFS = "mdmesh_quota"
        const val K_ENABLED = "enabled"
        const val K_QUOTA = "quotaMinutes"
        const val K_START = "startTime"
        const val K_END = "endTime"
        const val K_PKGS = "packages"
        const val K_ADMIN = "admin"
        const val K_SUSP = "suspended"
    }
}
