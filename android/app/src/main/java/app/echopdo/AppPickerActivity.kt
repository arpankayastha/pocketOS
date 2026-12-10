package app.echopdo

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import android.view.Gravity
import android.view.ViewGroup
import android.widget.CheckBox
import android.widget.LinearLayout
import android.widget.ScrollView

// "More apps": the bank apps, UPI apps and Gmail whose payment notifications eChopdo may read. Banks stop sending an SMS for
// UPI payments of ₹500 or less from 1 Jan 2027, but most still push the payment to their app or e-mail it; reading those
// notifications (on this phone only, payment-looking ones only) fills the gap. The chosen apps are kept in Store.extraApps.
class AppPickerActivity : Activity() {
    private val chosen = linkedMapOf<String, String>()

    // Apps people commonly get payment alerts from. Others installed can be ticked from the full list.
    private val known = mapOf(
        "com.google.android.gm" to "Gmail",
        "com.phonepe.app" to "PhonePe",
        "com.enstage.wibmo.hdfc" to "HDFC PayZapp",
        "com.snapwork.hdfc" to "HDFC Bank",
        "com.csam.icici.bank.imobile" to "ICICI iMobile",
        "com.sbi.lotusintouch" to "SBI YONO",
        "com.bankofbaroda.mconnect" to "Bank of Baroda",
        "com.fedmobile" to "Federal FedMobile",
        "com.msf.kbank.mobile" to "Kotak",
        "com.axis.mobile" to "Axis",
        "com.canarabank.mobility" to "Canara",
    )

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setLayout(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        chosen.putAll(Store.extraApps(this))
        val pm = packageManager
        val apps = pm.queryIntentActivities(Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER), 0)
            .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }.distinctBy { it.first }
            .filter { it.first != packageName }
        val suggested = apps.filter { known.containsKey(it.first) || it.second.contains("bank", true) || it.first.contains("bank", true) }.sortedBy { it.second.lowercase() }
        val rest = apps.filter { a -> suggested.none { it.first == a.first } }.sortedBy { it.second.lowercase() }

        val col = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(24), dp(20), dp(24)) }
        col.addView(label("‹  More apps", 20f, C.text, true).apply { setPadding(0, 0, 0, dp(6)); setOnClickListener { finish() } })
        col.addView(label("Banks stop the SMS for UPI payments of ₹500 or less from 1 Jan 2027. Tick the apps that still tell you about a payment — a bank app, Gmail (bank e-mail alerts), PhonePe… eChopdo reads only notifications that look like a payment, on this phone. Untick the ones you don't use.", 13f, C.muted).apply { setPadding(0, 0, 0, dp(14)); setLineSpacing(0f, 1.2f) })
        fun section(title: String, list: List<Pair<String, String>>) {
            if (list.isEmpty()) return
            col.addView(label(title.uppercase(), 11f, C.muted, true).apply { letterSpacing = 0.08f; setPadding(0, dp(14), 0, dp(6)) })
            for ((pkg, name) in list) col.addView(CheckBox(this).apply {
                text = name; textSize = 15f; setTextColor(C.text); isChecked = chosen.containsKey(pkg); minHeight = dp(48)
                setOnCheckedChangeListener { _, on -> if (on) chosen[pkg] = name else chosen.remove(pkg); Store.setExtraApps(this@AppPickerActivity, chosen) }
            }, LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT))
        }
        section("Suggested", suggested)
        section("All apps", rest)
        if (suggested.isEmpty() && rest.isEmpty()) col.addView(label("No apps found.", 14f, C.muted))
        setContentView(ScrollView(this).apply { setBackgroundColor(C.bg); isFillViewport = true; addView(col) })
    }
}
