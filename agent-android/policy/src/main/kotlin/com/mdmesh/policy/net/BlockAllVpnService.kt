package com.mdmesh.policy.net

import android.content.Intent
import android.net.VpnService
import android.os.ParcelFileDescriptor
import android.util.Log

/**
 * A "block-all" VPN: it captures every app's traffic into a local tun interface and simply never
 * forwards it — so nothing reaches the internet, on Wi-Fi AND mobile data. This is the only reliable
 * way to cut internet on modern Android (the Wi-Fi/mobile radios can't be force-off'd by a Device
 * Owner). Started as an always-on VPN by the DO (see [InternetBlockPolicy]), so a normal user can't
 * switch it off.
 *
 * The agent's own package is excluded from the tunnel so it keeps connectivity and can still receive
 * the "unblock" command — otherwise the block would trap the device permanently offline.
 */
class BlockAllVpnService : VpnService() {

    private var iface: ParcelFileDescriptor? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        establish()
        return START_STICKY
    }

    private fun establish() {
        if (iface != null) return
        iface = runCatching {
            val builder = Builder()
                .setSession("Lockdown")
                .addAddress("10.111.222.2", 32)
                .addRoute("0.0.0.0", 0)      // route ALL IPv4 into the tun (then drop)
                .addDnsServer("10.111.222.1")
            runCatching {
                builder.addAddress("fd00:111:222::2", 128)
                builder.addRoute("::", 0)    // route ALL IPv6 too
            }
            // Let the agent itself bypass the block so it can still fetch the un-block command.
            runCatching { builder.addDisallowedApplication(packageName) }
            builder.establish()
        }.getOrElse {
            Log.w(TAG, "block-all VPN establish failed", it)
            null
        }
        Log.i(TAG, "block-all VPN established=${iface != null}")
    }

    override fun onRevoke() {
        teardown()
        super.onRevoke()
    }

    override fun onDestroy() {
        teardown()
        super.onDestroy()
    }

    private fun teardown() {
        runCatching { iface?.close() }
        iface = null
    }

    private companion object {
        const val TAG = "BlockAllVpn"
    }
}
