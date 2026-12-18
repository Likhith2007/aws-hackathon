package com.mdmesh.agent

import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.os.Bundle
import android.provider.Settings
import android.text.InputType
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.activity.ComponentActivity
import androidx.lifecycle.lifecycleScope
import com.mdmesh.core.exception.ExceptionRepository
import com.mdmesh.core.telemetry.UsageCollector
import com.mdmesh.proto.ExceptionDto
import dagger.hilt.android.AndroidEntryPoint
import kotlinx.coroutines.launch
import java.text.DateFormat
import java.util.Calendar
import java.util.Date
import java.util.concurrent.TimeUnit
import javax.inject.Inject

/**
 * The on-device well-being + requests screen for the device's own user. Shows today's app usage
 * (the same numbers Digital Wellbeing reads) and lets the user ask their admin for a time-boxed
 * exception (internet / apps / content filter). The admin approves in the console; the server then
 * applies it for the window and reverts it automatically. Launched from [MainActivity].
 */
@AndroidEntryPoint
class RequestsActivity : ComponentActivity() {

    @Inject lateinit var exceptions: ExceptionRepository
    @Inject lateinit var usage: UsageCollector

    // form state
    private var selectedType: String = TYPE_INTERNET
    private var selectedDuration: Duration = Duration.TWO_HOURS
    private val typeButtons = mutableMapOf<String, Button>()
    private val durationButtons = mutableMapOf<Duration, Button>()

    private lateinit var windowPreview: TextView
    private lateinit var reasonInput: EditText
    private lateinit var submitButton: Button
    private lateinit var usageBox: LinearLayout
    private lateinit var requestsBox: LinearLayout

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(buildUi())
    }

    override fun onResume() {
        super.onResume()
        renderUsage()
        loadRequests()
    }

    // ---- UI construction ----

    private fun buildUi(): ScrollView {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setBackgroundColor(INK)
            setPadding(dp(24), dp(36), dp(24), dp(40))
            layoutParams = ViewGroup.LayoutParams(MATCH, MATCH)
        }

        root.addView(text("Well-being & requests", 26f, SIGNAL, bold = true))
        root.addView(text("Your screen time today, and ask your admin for a temporary exception.",
            13f, MUTED).apply { setPadding(0, dp(4), 0, dp(22)) })

        // --- usage summary ---
        root.addView(label("TODAY'S SCREEN TIME"))
        usageBox = column()
        root.addView(usageBox)
        root.addView(spacer())

        // --- request form ---
        root.addView(label("ASK FOR AN EXCEPTION"))
        root.addView(text("What do you need?", 14f, TEXT).apply { setPadding(0, dp(6), 0, dp(6)) })
        root.addView(typeRow())
        root.addView(text("For how long?", 14f, TEXT).apply { setPadding(0, dp(12), 0, dp(6)) })
        root.addView(durationRow())

        reasonInput = EditText(this).apply {
            hint = "Reason (e.g. Janmashtami — call family)"
            setTextColor(TEXT)
            setHintTextColor(FAINT)
            setBackgroundColor(CARD)
            setPadding(dp(12), dp(12), dp(12), dp(12))
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_CAP_SENTENCES
        }
        root.addView(spacerH(10))
        root.addView(reasonInput)

        windowPreview = text("", 13f, MUTED).apply { setPadding(0, dp(10), 0, dp(10)) }
        root.addView(windowPreview)

        submitButton = Button(this).apply {
            text = "Send request to admin"
            setOnClickListener { submit() }
        }
        root.addView(submitButton)
        root.addView(spacer())

        // --- my requests ---
        root.addView(label("MY REQUESTS"))
        requestsBox = column()
        root.addView(requestsBox)

        updateTypeSelection()
        updateDurationSelection()

        return ScrollView(this).apply {
            setBackgroundColor(INK)
            addView(root)
            layoutParams = ViewGroup.LayoutParams(MATCH, MATCH)
        }
    }

    private fun typeRow(): LinearLayout {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for ((type, lbl) in listOf(
            TYPE_INTERNET to "Internet",
            TYPE_APPS to "Apps",
            TYPE_CONTENT_FILTER to "Web filter",
        )) {
            val b = chip(lbl) { selectedType = type; updateTypeSelection(); updatePreview() }
            typeButtons[type] = b
            row.addView(b)
        }
        return row
    }

    private fun durationRow(): LinearLayout {
        val row = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        for (d in Duration.values()) {
            val b = chip(d.label) { selectedDuration = d; updateDurationSelection(); updatePreview() }
            durationButtons[d] = b
            row.addView(b)
        }
        return row
    }

    private fun updateTypeSelection() {
        for ((type, b) in typeButtons) styleChip(b, type == selectedType)
        updatePreview()
    }

    private fun updateDurationSelection() {
        for ((d, b) in durationButtons) styleChip(b, d == selectedDuration)
        updatePreview()
    }

    private fun updatePreview() {
        val (start, end) = selectedDuration.window()
        val typeLabel = when (selectedType) {
            TYPE_INTERNET -> "Internet"
            TYPE_APPS -> "Apps"
            else -> "Web filter"
        }
        windowPreview.text = "$typeLabel · ${formatWindow(start, end)}"
    }

    // ---- actions ----

    private fun submit() {
        val reason = reasonInput.text.toString().trim()
        if (reason.isEmpty()) {
            toastDialog("Add a reason", "Please say why you need this, so your admin can decide.")
            return
        }
        val (start, end) = selectedDuration.window()
        submitButton.isEnabled = false
        submitButton.text = "Sending…"
        lifecycleScope.launch {
            val result = exceptions.create(selectedType, reason, start, end)
            submitButton.isEnabled = true
            submitButton.text = "Send request to admin"
            result.onSuccess {
                reasonInput.setText("")
                toastDialog("Request sent",
                    "Your admin will review it. You'll see the status below once they decide.")
                loadRequests()
            }.onFailure {
                toastDialog("Couldn't send", friendlyError(it.message))
            }
        }
    }

    private fun loadRequests() {
        lifecycleScope.launch {
            val result = exceptions.myRequests()
            requestsBox.removeAllViews()
            result.onSuccess { list ->
                if (list.isEmpty()) {
                    requestsBox.addView(text("No requests yet.", 14f, MUTED))
                } else {
                    for (r in list) requestsBox.addView(requestRow(r))
                }
            }.onFailure {
                requestsBox.addView(text("Couldn't load your requests. Pull down later.", 13f, MUTED))
            }
        }
    }

    private fun renderUsage() {
        usageBox.removeAllViews()
        if (!usage.hasUsageAccess()) {
            usageBox.addView(text("Usage access is off, so screen time can't be shown.", 14f, MUTED))
            val open = Button(this).apply {
                text = "Turn on usage access"
                setOnClickListener {
                    runCatching { startActivity(Intent(Settings.ACTION_USAGE_ACCESS_SETTINGS)) }
                }
            }
            usageBox.addView(open)
            return
        }
        val report = usage.collect()
        val apps = report?.apps.orEmpty()
        if (apps.isEmpty()) {
            usageBox.addView(text("No app usage recorded yet today.", 14f, MUTED))
            return
        }
        val total = apps.sumOf { it.foregroundMs }
        usageBox.addView(text(formatDuration(total), 22f, TEXT, bold = true))
        usageBox.addView(text("across ${apps.size} app${if (apps.size == 1) "" else "s"} today",
            12f, MUTED).apply { setPadding(0, 0, 0, dp(8)) })
        for (a in apps.take(6)) {
            val rowView = LinearLayout(this).apply {
                orientation = LinearLayout.HORIZONTAL
                setPadding(0, dp(4), 0, dp(4))
            }
            rowView.addView(text(a.appName ?: a.packageName, 14f, TEXT).apply {
                layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
            })
            rowView.addView(text(formatDuration(a.foregroundMs), 14f, MUTED))
            usageBox.addView(rowView)
        }
    }

    private fun requestRow(r: ExceptionDto): View {
        val box = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(dp(12), dp(10), dp(12), dp(10))
            background = roundedBg(CARD)
            layoutParams = LinearLayout.LayoutParams(MATCH, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
                topMargin = dp(8)
            }
        }
        val head = LinearLayout(this).apply { orientation = LinearLayout.HORIZONTAL }
        val typeLabel = when (r.exceptionType) {
            TYPE_INTERNET -> "Internet"
            TYPE_APPS -> "Apps"
            TYPE_CONTENT_FILTER -> "Web filter"
            else -> r.exceptionType ?: "Exception"
        }
        head.addView(text(typeLabel, 15f, TEXT, bold = true).apply {
            layoutParams = LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f)
        })
        val (statusText, statusColor) = statusOf(r)
        head.addView(text(statusText, 12f, statusColor, bold = true))
        box.addView(head)
        if (r.startAt != null && r.endAt != null) {
            box.addView(text(formatWindow(r.startAt!!, r.endAt!!), 12f, MUTED))
        }
        if (!r.reason.isNullOrBlank()) {
            box.addView(text("“${r.reason}”", 12f, MUTED))
        }
        if (!r.decisionNote.isNullOrBlank()) {
            box.addView(text("Admin: ${r.decisionNote}", 12f, MUTED))
        }
        return box
    }

    private fun statusOf(r: ExceptionDto): Pair<String, Int> {
        val now = System.currentTimeMillis()
        return when (r.status) {
            "pending" -> "Awaiting approval" to SIGNAL
            "approved" -> when {
                r.endAt != null && now >= r.endAt!! -> "Ended" to MUTED
                r.startAt != null && now < r.startAt!! -> "Approved" to OK
                else -> "Active now" to OK
            }
            "rejected" -> "Rejected" to ALERT
            "cancelled" -> "Cancelled" to MUTED
            "expired" -> "Ended" to MUTED
            else -> (r.status ?: "") to MUTED
        }
    }

    // ---- small view helpers (same visual language as MainActivity) ----

    private fun chip(labelText: String, onClick: () -> Unit): Button = Button(this).apply {
        text = labelText
        isAllCaps = false
        setTextSize(TypedValue.COMPLEX_UNIT_SP, 13f)
        setPadding(dp(10), dp(6), dp(10), dp(6))
        layoutParams = LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT,
        ).apply { rightMargin = dp(8) }
        setOnClickListener { onClick() }
    }

    private fun styleChip(b: Button, selected: Boolean) {
        b.background = roundedBg(if (selected) SIGNAL else CARD)
        b.setTextColor(if (selected) INK else TEXT)
        b.setTypeface(b.typeface, if (selected) Typeface.BOLD else Typeface.NORMAL)
    }

    private fun roundedBg(color: Int): GradientDrawable = GradientDrawable().apply {
        setColor(color)
        cornerRadius = dp(10).toFloat()
    }

    private fun column(): LinearLayout = LinearLayout(this).apply {
        orientation = LinearLayout.VERTICAL
        layoutParams = LinearLayout.LayoutParams(MATCH, ViewGroup.LayoutParams.WRAP_CONTENT)
    }

    private fun label(s: String): TextView = text(s, 11f, FAINT).apply {
        letterSpacing = 0.10f
        setPadding(0, 0, 0, dp(6))
    }

    private fun spacer(): TextView = TextView(this).apply { height = dp(20) }
    private fun spacerH(h: Int): TextView = TextView(this).apply { height = dp(h) }

    private fun text(s: String, sizeSp: Float, color: Int, bold: Boolean = false): TextView =
        TextView(this).apply {
            text = s
            setTextSize(TypedValue.COMPLEX_UNIT_SP, sizeSp)
            setTextColor(color)
            if (bold) setTypeface(typeface, Typeface.BOLD)
        }

    private fun toastDialog(title: String, message: String) {
        android.app.AlertDialog.Builder(this)
            .setTitle(title).setMessage(message).setPositiveButton("OK", null).show()
    }

    private fun friendlyError(key: String?): String = when {
        key == null -> "Something went wrong. Try again."
        key.contains("tooMany") -> "You already have several open requests. Wait for your admin to respond first."
        key.contains("window") -> "The time window isn't valid. Try a different duration."
        key.contains("reason") -> "Please add a reason."
        key.contains("unauthorized") || key.contains("not-enrolled") ->
            "This device isn't fully set up yet. Try again in a minute."
        else -> "Couldn't send the request. Try again."
    }

    private fun dp(v: Int): Int = (v * resources.displayMetrics.density).toInt()

    // ---- duration windows ----

    private enum class Duration(val label: String) {
        ONE_HOUR("1 hour"),
        TWO_HOURS("2 hours"),
        FOUR_HOURS("4 hours"),
        EVENING("This evening");

        /** [startAt, endAt] in epoch millis. */
        fun window(): Pair<Long, Long> {
            val now = System.currentTimeMillis()
            return when (this) {
                ONE_HOUR -> now to now + TimeUnit.HOURS.toMillis(1)
                TWO_HOURS -> now to now + TimeUnit.HOURS.toMillis(2)
                FOUR_HOURS -> now to now + TimeUnit.HOURS.toMillis(4)
                EVENING -> {
                    val startCal = Calendar.getInstance().apply {
                        set(Calendar.HOUR_OF_DAY, 18); set(Calendar.MINUTE, 0)
                        set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
                    }
                    val endCal = Calendar.getInstance().apply {
                        set(Calendar.HOUR_OF_DAY, 23); set(Calendar.MINUTE, 0)
                        set(Calendar.SECOND, 0); set(Calendar.MILLISECOND, 0)
                    }
                    // If it's already past 11pm, use tomorrow evening.
                    if (now >= endCal.timeInMillis) {
                        startCal.add(Calendar.DAY_OF_YEAR, 1)
                        endCal.add(Calendar.DAY_OF_YEAR, 1)
                    }
                    val start = maxOf(now, startCal.timeInMillis)
                    start to endCal.timeInMillis
                }
            }
        }
    }

    private fun formatWindow(start: Long, end: Long): String {
        val df = DateFormat.getDateInstance(DateFormat.MEDIUM)
        val tf = DateFormat.getTimeInstance(DateFormat.SHORT)
        val sameDay = isSameDay(start, end)
        return if (sameDay) {
            "${df.format(Date(start))}, ${tf.format(Date(start))} – ${tf.format(Date(end))}"
        } else {
            "${df.format(Date(start))} ${tf.format(Date(start))} → ${df.format(Date(end))} ${tf.format(Date(end))}"
        }
    }

    private fun isSameDay(a: Long, b: Long): Boolean {
        val ca = Calendar.getInstance().apply { timeInMillis = a }
        val cb = Calendar.getInstance().apply { timeInMillis = b }
        return ca.get(Calendar.YEAR) == cb.get(Calendar.YEAR) &&
            ca.get(Calendar.DAY_OF_YEAR) == cb.get(Calendar.DAY_OF_YEAR)
    }

    private fun formatDuration(ms: Long): String {
        val totalMin = ms / 60000
        val h = totalMin / 60
        val m = totalMin % 60
        return when {
            totalMin < 1 -> "<1 min"
            h == 0L -> "${m} min"
            m == 0L -> "${h}h"
            else -> "${h}h ${m}m"
        }
    }

    private companion object {
        const val TYPE_INTERNET = "internet"
        const val TYPE_APPS = "apps"
        const val TYPE_CONTENT_FILTER = "contentFilter"
        const val MATCH = ViewGroup.LayoutParams.MATCH_PARENT
        val INK = Color.parseColor("#0E1117")
        val CARD = Color.parseColor("#1A212C")
        val TEXT = Color.parseColor("#E8EEF4")
        val MUTED = Color.parseColor("#8693A4")
        val FAINT = Color.parseColor("#5C6675")
        val SIGNAL = Color.parseColor("#F4B942")
        val OK = Color.parseColor("#3FD08A")
        val ALERT = Color.parseColor("#F2545B")
    }
}
