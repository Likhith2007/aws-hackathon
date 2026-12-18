package com.mdmesh.policy.security

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.os.Build
import android.util.Log
import com.mdmesh.policy.ComplexPolicy
import com.mdmesh.policy.PolicyOutcome
import com.mdmesh.policy.wifi.DpmHandle
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Device-wide Private DNS (DNS-over-TLS) enforcement — the content filter. Device Owner, API 29+.
 *
 * Payload:
 *   { "policy":"privateDns", "mode":"specified", "host":"family.cloudflare-dns.com" }  → force filtering
 *   { "policy":"privateDns", "mode":"automatic" }                                       → kill switch
 *
 * The host is NEVER hard-coded — it arrives in the payload, so the dashboard can switch to an AdGuard
 * Home host later in one place. `mode=automatic` (the emergency kill switch) stops forcing a host by
 * putting the device back into opportunistic (automatic) Private DNS.
 *
 * On a transient "host not serving" (common right after boot, before the network is validated) it
 * registers a one-shot connectivity callback and re-applies once a network is available.
 */
interface PrivateDnsPolicy : ComplexPolicy {
    companion object {
        const val CAPABILITY_KEY = "privateDns"
    }
}

internal class PrivateDnsManagedPolicy(
    private val handle: DpmHandle,
) : PrivateDnsPolicy {

    override val capabilityKey: String = PrivateDnsPolicy.CAPABILITY_KEY

    override fun isSupported(): Boolean =
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q &&
            handle.dpm.isDeviceOwnerApp(handle.admin.packageName)

    override suspend fun apply(payload: JsonObject): PolicyOutcome {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return PolicyOutcome.Unsupported
        return when (val mode = payload["mode"]?.jsonPrimitive?.content ?: "specified") {
            // Kill switch: stop forcing a specific resolver (back to automatic/opportunistic DoT).
            "automatic", "off" -> runCatching {
                handle.dpm.setGlobalPrivateDnsModeOpportunistic(handle.admin)
                PolicyOutcome.Applied
            }.getOrElse { PolicyOutcome.Failed(it.message ?: "privateDns automatic failed") }

            "specified" -> {
                val host = payload["host"]?.jsonPrimitive?.content?.takeIf { it.isNotBlank() }
                    ?: return PolicyOutcome.Failed("privateDns: missing host for specified mode")
                applySpecified(host)
            }

            else -> PolicyOutcome.Failed("privateDns: unknown mode '$mode'")
        }
    }

    private fun applySpecified(host: String): PolicyOutcome = runCatching {
        when (val code = handle.dpm.setGlobalPrivateDnsModeSpecifiedHost(handle.admin, host)) {
            DevicePolicyManager.PRIVATE_DNS_SET_NO_ERROR -> PolicyOutcome.Applied
            DevicePolicyManager.PRIVATE_DNS_SET_ERROR_HOST_NOT_SERVING -> {
                Log.w(TAG, "Private DNS host '$host' not serving yet; retrying on next connectivity")
                retryWhenNetworkAvailable(host)
                // Report Failed so the server keeps re-asserting; the callback also self-heals.
                PolicyOutcome.Failed("host not serving (will retry on connectivity): $host")
            }
            DevicePolicyManager.PRIVATE_DNS_SET_ERROR_FAILURE_SETTING ->
                PolicyOutcome.Failed("failed to set Private DNS host: $host")
            else -> PolicyOutcome.Failed("unexpected Private DNS result code $code for host $host")
        }
    }.getOrElse { PolicyOutcome.Failed(it.message ?: "privateDns setSpecifiedHost failed") }

    /** One-shot: re-apply the host the first time any internet-capable network appears. */
    private fun retryWhenNetworkAvailable(host: String) {
        val cm = handle.context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return
        val request = NetworkRequest.Builder()
            .addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
            .build()
        runCatching {
            cm.registerNetworkCallback(request, object : ConnectivityManager.NetworkCallback() {
                override fun onAvailable(network: Network) {
                    runCatching { handle.dpm.setGlobalPrivateDnsModeSpecifiedHost(handle.admin, host) }
                        .onSuccess { Log.i(TAG, "Private DNS host '$host' re-applied on connectivity") }
                    runCatching { cm.unregisterNetworkCallback(this) }
                }
            })
        }
    }

    companion object {
        private const val TAG = "PrivateDnsPolicy"
    }
}

object PrivateDnsPolicyFactory {
    /** Null (capability not advertised) unless Device Owner on API 29+. */
    fun create(handle: DpmHandle): PrivateDnsPolicy? =
        listOf(PrivateDnsManagedPolicy(handle)).firstOrNull { it.isSupported() }
}
