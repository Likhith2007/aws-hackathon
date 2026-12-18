package com.mdmesh.policy.quota

import android.os.Build
import com.mdmesh.policy.ComplexPolicy
import com.mdmesh.policy.PolicyOutcome
import com.mdmesh.policy.wifi.DpmHandle
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Daily app-usage quota (capability `appQuota`). The payload carries the whole config; applying it
 * just persists the config and kicks the local [QuotaEnforcer] — enforcement is continuous and
 * on-device (the server can't count real usage).
 *
 * Payload: `{ "policy": "appQuota", "enabled": true, "quotaMinutes": 60,
 *            "startTime": "09:00"|null, "endTime": "18:00"|null, "packages": ["com.x", ...] }`
 * `enabled=false` (policy switched away / kill switch) un-suspends the apps and stops enforcing.
 */
interface AppQuotaPolicy : ComplexPolicy {
    companion object {
        const val CAPABILITY_KEY = "appQuota"
    }
}

internal class AppQuotaManagedPolicy(private val handle: DpmHandle) : AppQuotaPolicy {

    override val capabilityKey: String = AppQuotaPolicy.CAPABILITY_KEY

    override fun isSupported(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
            handle.dpm.isDeviceOwnerApp(handle.admin.packageName)

    override suspend fun apply(payload: JsonObject): PolicyOutcome = runCatching {
        val enabled = payload["enabled"]?.jsonPrimitive?.content?.toBoolean() ?: true
        val quotaMinutes = payload["quotaMinutes"]?.jsonPrimitive?.content?.toIntOrNull() ?: 0
        val startTime = payload["startTime"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        val endTime = payload["endTime"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
        val packages = (payload["packages"] as? JsonArray)
            ?.mapNotNull { it.jsonPrimitive.content.takeIf { s -> s.isNotBlank() } }
            ?.toSet()
            ?: emptySet()

        QuotaStore(handle.context).save(
            QuotaStore.Config(
                enabled = enabled,
                quotaMinutes = quotaMinutes,
                startTime = startTime,
                endTime = endTime,
                packages = packages,
                admin = handle.admin.flattenToString(),
            ),
        )
        // Apply immediately and arm the self-rescheduling check (or cancel it when disabled).
        QuotaEnforcer.reschedule(handle.context)
        PolicyOutcome.Applied
    }.getOrElse { PolicyOutcome.Failed(it.message ?: "appQuota apply failed") }
}

/** Selects the [AppQuotaPolicy] strategy; null (capability not advertised) unless API 24+ & DO. */
object AppQuotaPolicyFactory {
    fun create(handle: DpmHandle): AppQuotaPolicy? =
        AppQuotaManagedPolicy(handle).takeIf { it.isSupported() }
}
