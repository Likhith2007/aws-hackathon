package com.mdmesh.policy.security

import android.os.Build
import android.os.UserManager
import com.mdmesh.policy.PolicyOutcome
import com.mdmesh.policy.TogglePolicy
import com.mdmesh.policy.wifi.DpmHandle

/**
 * Generic Device-Owner user-restriction toggle, for lockdown restrictions whose only behavior is
 * add/clear (no per-restriction logic). Mirrors the dedicated ones like [UsbDebugRestrictionPolicy]
 * but data-driven so the content-filter lockdown set doesn't need four near-identical files.
 *
 * Toggle semantics (consistent with the rest of the policy layer):
 *   setEnabled(true)  = feature ALLOWED  → restriction cleared
 *   setEnabled(false) = feature BLOCKED  → restriction added
 *
 * So the content filter sends `value=false` to lock each of these down.
 */
internal class UserRestrictionToggle(
    private val handle: DpmHandle,
    override val capabilityKey: String,
    private val restriction: String,
    private val minSdk: Int,
) : TogglePolicy {

    override fun isSupported(): Boolean =
        Build.VERSION.SDK_INT >= minSdk && handle.dpm.isDeviceOwnerApp(handle.admin.packageName)

    override fun setEnabled(enabled: Boolean): PolicyOutcome = runCatching {
        if (enabled) {
            handle.dpm.clearUserRestriction(handle.admin, restriction)
        } else {
            handle.dpm.addUserRestriction(handle.admin, restriction)
        }
        PolicyOutcome.Applied
    }.getOrElse { PolicyOutcome.Failed(it.message ?: "$capabilityKey setEnabled failed") }

    companion object {
        // Capability keys — see proto/registry.md. (usbDebug / factoryReset / unknownSources already
        // have dedicated policies and are NOT duplicated here.)
        const val KEY_CONFIG_PRIVATE_DNS = "configPrivateDns"
        const val KEY_CONFIG_VPN = "configVpn"
        const val KEY_SAFE_BOOT = "safeBoot"
        const val KEY_ADD_USER = "addUser"

        /** The lockdown restriction toggles supported on this device (each omitted if unsupported). */
        fun lockdownRestrictions(handle: DpmHandle): Map<String, TogglePolicy> = buildMap {
            fun add(key: String, restriction: String, minSdk: Int) {
                val toggle = UserRestrictionToggle(handle, key, restriction, minSdk)
                if (toggle.isSupported()) put(key, toggle)
            }
            // DISALLOW_CONFIG_PRIVATE_DNS is API 29+; the others are older but we gate conservatively.
            add(KEY_CONFIG_PRIVATE_DNS, UserManager.DISALLOW_CONFIG_PRIVATE_DNS, Build.VERSION_CODES.Q)
            add(KEY_CONFIG_VPN, UserManager.DISALLOW_CONFIG_VPN, Build.VERSION_CODES.LOLLIPOP)
            add(KEY_SAFE_BOOT, UserManager.DISALLOW_SAFE_BOOT, Build.VERSION_CODES.P)
            add(KEY_ADD_USER, UserManager.DISALLOW_ADD_USER, Build.VERSION_CODES.LOLLIPOP)
        }
    }
}
