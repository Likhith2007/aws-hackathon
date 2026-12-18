package com.mdmesh.policy.app

import android.os.Build
import android.os.Bundle
import com.mdmesh.policy.ComplexPolicy
import com.mdmesh.policy.PolicyOutcome
import com.mdmesh.policy.wifi.DpmHandle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Managed-Chrome app restriction: force Chrome's `DnsOverHttpsMode` so Chrome's built-in DoH can't
 * resolve around the device-wide Private DNS content filter.
 *
 * Payload: { "policy":"chromeDoh", "dnsOverHttps":"off" }   (default "off"; "automatic" relaxes it)
 *
 * Uses [android.app.admin.DevicePolicyManager.setApplicationRestrictions] on com.android.chrome —
 * best-effort: it's a no-op if Chrome isn't installed/managed, which is fine (the device Private DNS
 * still applies to every app including Chrome; this just closes Chrome's own DoH side-channel).
 */
interface ChromeManagedPolicy : ComplexPolicy {
    companion object {
        const val CAPABILITY_KEY = "chromeDoh"
        const val CHROME_PKG = "com.android.chrome"
    }
}

internal class ChromeDohManagedPolicy(
    private val handle: DpmHandle,
) : ChromeManagedPolicy {

    override val capabilityKey: String = ChromeManagedPolicy.CAPABILITY_KEY

    override fun isSupported(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP &&
            handle.dpm.isDeviceOwnerApp(handle.admin.packageName)

    override suspend fun apply(payload: JsonObject): PolicyOutcome = runCatching {
        val mode = payload["dnsOverHttps"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() } ?: "off"
        val restrictions = Bundle().apply { putString("DnsOverHttpsMode", mode) }
        handle.dpm.setApplicationRestrictions(handle.admin, ChromeManagedPolicy.CHROME_PKG, restrictions)
        PolicyOutcome.Applied
    }.getOrElse { PolicyOutcome.Failed(it.message ?: "chromeDoh apply failed") }
}

object ChromeManagedPolicyFactory {
    fun create(handle: DpmHandle): ChromeManagedPolicy? =
        listOf(ChromeDohManagedPolicy(handle)).firstOrNull { it.isSupported() }
}
