package com.mdmesh.policy.quota

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent

/**
 * Fired by [QuotaEnforcer]'s self-rescheduling alarm. Re-evaluates today's usage, suspends or
 * un-suspends the quota apps, and arms the next check. Declared in the app manifest by its
 * fully-qualified name; it needs no DI — everything is rebuilt from [Context] (the admin component
 * is read from [QuotaStore]).
 */
class QuotaReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        try {
            QuotaEnforcer.reschedule(context.applicationContext)
        } finally {
            pending.finish()
        }
    }
}
