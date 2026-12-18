package com.mdmesh.policy.net

import android.os.Build
import com.mdmesh.policy.PolicyOutcome
import com.mdmesh.policy.TogglePolicy
import com.mdmesh.policy.wifi.DpmHandle

/**
 * `internetBlock` toggle — cuts (or restores) all internet by forcing the agent's [BlockAllVpnService]
 * on as an **always-on VPN** via the Device Owner, so a normal user can't turn it off. Works on both
 * Wi-Fi and mobile data.
 *
 * `setEnabled(true)`  → block: set this app as the always-on VPN (the system starts the block-all VPN).
 * `setEnabled(false)` → restore: clear the always-on VPN (the tunnel stops; internet returns).
 *
 * Note the polarity: the capability is "internetBlock", so enabled=true means the BLOCK is on — the
 * server's `{ "policy":"internetBlock", "value": true }` means "cut the internet now".
 */
interface InternetBlockPolicy : TogglePolicy {
    companion object {
        const val CAPABILITY_KEY = "internetBlock"
    }
}

internal class AlwaysOnVpnInternetBlockPolicy(private val handle: DpmHandle) : InternetBlockPolicy {

    override val capabilityKey: String = InternetBlockPolicy.CAPABILITY_KEY

    override fun isSupported(): Boolean =
        // setAlwaysOnVpnPackage(admin, pkg, lockdown) is API 24+; needs Device Owner.
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.N &&
            handle.dpm.isDeviceOwnerApp(handle.admin.packageName)

    override fun setEnabled(enabled: Boolean): PolicyOutcome = runCatching {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) {
            return PolicyOutcome.Unsupported
        }
        if (enabled) {
            // lockdown=false so the agent's own excluded traffic (and only it) still flows; the user
            // can't disable a DO-set always-on VPN, so the block stands.
            handle.dpm.setAlwaysOnVpnPackage(handle.admin, handle.context.packageName, false)
        } else {
            handle.dpm.setAlwaysOnVpnPackage(handle.admin, null, false)
        }
        PolicyOutcome.Applied
    }.getOrElse { PolicyOutcome.Failed(it.message ?: "internetBlock setEnabled failed") }
}

/** Selects the [InternetBlockPolicy] strategy; null (capability not advertised) unless API 24+ & DO. */
object InternetBlockPolicyFactory {
    fun create(handle: DpmHandle): InternetBlockPolicy? =
        AlwaysOnVpnInternetBlockPolicy(handle).takeIf { it.isSupported() }
}
