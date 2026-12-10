package app.echopdo

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Telephony
import org.json.JSONObject
import java.io.IOException
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter

// Bank SMS → "To add" list. The SMS is read and parsed here on the phone; only the parsed
// fields (amount, direction, date, last digits, payee, UPI ref, bank) are sent to eChopdo.
object Captures {
    private const val CHANNEL = "captures"

    fun smsPermitted(ctx: Context) = ctx.checkSelfPermission(Manifest.permission.RECEIVE_SMS) == PackageManager.PERMISSION_GRANTED
    fun active(ctx: Context) = Store.paired(ctx) && Store.smsEnabled(ctx) && smsPermitted(ctx)

    fun body(t: BankTxn, smsTime: Long): JSONObject = JSONObject().put("action", "capture")
        .put("direction", t.direction).put("amount", t.amount)
        .put("date", (t.date ?: Instant.ofEpochMilli(smsTime).atZone(ZoneId.systemDefault()).toLocalDate()).toString())
        .put("at", Instant.ofEpochMilli(smsTime).toString()) // when the SMS came: the time shown in Hisab
        .put("account_hint", t.accountHint).put("card", t.card).put("payee", t.payee).put("ref", t.ref).put("bank", t.bank)
        .also { if (t.direction == "bill") it.put("kind", "bill") } // a card's bill paid: marks it paid in Plan

    /** Blocking. Sends one parsed SMS; shows the notification. Returns false if it was already sent. */
    var lastError: String? = null

    fun handle(ctx: Context, sender: String?, text: String, smsTime: Long, notify: Boolean = true, refresh: Boolean = true): Boolean {
        // Personal SMS (a phone number) are never looked at, nor logged.
        if (!SmsParser.fromBank(sender)) return false
        val d = SmsParser.decide(sender, text)
        val log: (String, String) -> Unit = { outcome, detail -> runCatching { Store.logSms(ctx, smsTime, sender, text, outcome, detail) }; Unit }
        val t = d.txn ?: run {
            log(if (d.reason.contains("OTP", true) || d.reason.contains("password", true) || d.reason.contains("verification", true)) "otp" else d.outcome, d.reason)
            return false
        }
        val what = "${d.reason} · ${Calc.money(t.amount)}${t.accountHint?.let { " · ••$it" } ?: ""}"
        // Key without "|" (the list separator): a reference, else a hash of sender + text.
        if (!Store.markSeen(ctx, t.ref ?: "h" + Integer.toHexString("$sender $text".hashCode()))) { log("sent", "$what · already sent"); return false }
        // Direction or amount could be read two ways: don't guess, ask ("Check ₹208").
        if (!t.sure) { hold(ctx, t, smsTime); log("check", "$what · ${t.why} — waiting for your tap"); return true }
        return deliver(ctx, t, sender, text, smsTime, notify, refresh, what, log)
    }

    /** A payment read for sure: sends it, shows the result. Also used when you settle a "Check" payment. */
    private fun deliver(ctx: Context, t: BankTxn, sender: String?, text: String, smsTime: Long, notify: Boolean, refresh: Boolean, what: String,
                        log: (String, String) -> Unit): Boolean {
        // GPay / Paytm told us who this payment was to: use that name instead of a bare UPI id.
        val notice = if (t.direction == "in" || t.direction == "out") runCatching { UpiLink.claimNotice(ctx, t.direction, t.amount, smsTime) }.getOrNull() else null
        val named = notice?.optString("name")?.takeIf { it.isNotEmpty() }
        val req = body(if (named != null && (t.payee.isNullOrEmpty() || t.payee.contains('@'))) t.copy(payee = named) else t, smsTime)
        try {
            val res = Api.call(ctx, JSONObject(req.toString()))
            // Remember this payment, so a nameless GPay / Paytm notice for it isn't added a second time.
            if ((t.direction == "in" || t.direction == "out") && !res.optBoolean("duplicate")) runCatching { Store.noteSmsPayment(ctx, smsTime, t.direction, t.amount, notice != null) }
            if (notify && !res.optBoolean("duplicate")) show(ctx, res)
            log("sent", what + when {
                res.optBoolean("duplicate") -> " · already in eChopdo"
                res.optBoolean("transfer") -> " · between your own accounts (not added)"
                res.optBoolean("matched") -> " · matched an entry added by hand"
                res.optBoolean("unmatched") -> " · card not set up in eChopdo"
                else -> " · added"
            })
        } catch (e: IOException) {
            Store.enqueue(ctx, req); SyncWorker.schedule(ctx); lastError = "offline — queued"
            log("sent", "$what · offline, will send later")
        } catch (e: ApiError) {
            lastError = e.message
            log("error", "$what · ${e.message}")
            if (e.unpaired) QuickWidget.refreshAll(ctx)
        }
        if (refresh) runCatching { Api.refreshConfig(ctx) }
        if (notify) Store.setSmsStatus(ctx, "Last payment read ${java.time.LocalTime.now().withNano(0).withSecond(0)} · ${Calc.money(t.amount)} ${t.bank}")
        return true
    }

    /** Blocking. Reads bank SMS from the last [days] days (after turning capture on). */
    /** Blocking. Reads bank SMS from the last [days] days. Returns a one-line summary (also kept as the status). */
    fun scanInbox(ctx: Context, days: Int): String {
        if (ctx.checkSelfPermission(Manifest.permission.READ_SMS) != PackageManager.PERMISSION_GRANTED) return "SMS reading isn't allowed yet".also { Store.setSmsStatus(ctx, it) }
        val since = System.currentTimeMillis() - days * 86_400_000L
        var total = 0; var fromBanks = 0; var payments = 0; var sent = 0
        lastError = null
        ctx.contentResolver.query(Telephony.Sms.Inbox.CONTENT_URI, arrayOf(Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.DATE),
            "${Telephony.Sms.DATE} >= ?", arrayOf(since.toString()), "${Telephony.Sms.DATE} ASC")?.use { c ->
            while (c.moveToNext()) {
                total++
                val sender = c.getString(0); val text = c.getString(1) ?: ""
                if (!SmsParser.fromBank(sender)) continue
                fromBanks++
                if (SmsParser.decide(sender, text).txn != null) payments++
                if (handle(ctx, sender, text, c.getLong(2), notify = false, refresh = false)) sent++
            }
        }
        runCatching { Api.refreshConfig(ctx) }
        val summary = "Looked back $days days: $total SMS, $fromBanks from banks/services, $payments payments" +
            (if (sent < payments) ", ${payments - sent} already sent" else "") + (lastError?.let { " · $it" } ?: "")
        Store.setSmsStatus(ctx, summary)
        return summary
    }

    // ----- "Check" payments: the SMS could be read two ways, so you decide -----
    private fun heldJson(t: BankTxn, smsTime: Long) = JSONObject().put("direction", t.direction).put("amount", t.amount).put("date", t.date?.toString())
        .put("account_hint", t.accountHint).put("card", t.card).put("payee", t.payee).put("ref", t.ref).put("bank", t.bank).put("why", t.why).put("at", smsTime)

    fun hold(ctx: Context, t: BankTxn, smsTime: Long) {
        val nm = manager(ctx) ?: return
        val h = heldJson(t, smsTime)
        val id = 30_000 + ((t.ref ?: "${t.amount}$smsTime").hashCode() and 0xFFFF)
        fun act(a: String, dir: String?, req: Int) = PendingIntent.getBroadcast(ctx, req,
            Intent(ctx, ActionReceiver::class.java).setAction(a).putExtra("held", h.toString()).putExtra("dir", dir).putExtra("nid", id), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val edit = PendingIntent.getActivity(ctx, id, Intent(ctx, QuickAddActivity::class.java).setAction("app.echopdo.HELD.$id")
            .putExtra("direction", t.direction).putExtra("amount", t.amount.toString()).putExtra("date", (t.date ?: LocalDate.now()).toString())
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = Notification.Builder(ctx, CHANNEL).setSmallIcon(R.drawable.ic_stat).setColor(0xFFE8694A.toInt()).setAutoCancel(true).setContentIntent(edit)
            .setContentTitle("Check ${Calc.money(t.amount)}${t.payee?.let { " · $it" } ?: ""}")
            .setContentText(t.why.ifEmpty { "Please check this payment" })
            .setSubText(listOfNotNull(t.bank, t.accountHint?.let { "·$it" }).joinToString(" "))
            .addAction(Notification.Action.Builder(null, "Paid", act(ActionReceiver.HELD_ADD, "out", id + 1)).build())
            .addAction(Notification.Action.Builder(null, "Received", act(ActionReceiver.HELD_ADD, "in", id + 2)).build())
            .addAction(Notification.Action.Builder(null, "Ignore", act(ActionReceiver.HELD_IGNORE, null, id + 3)).build())
        nm.notify(id, b.build())
    }

    /** Settles a "Check" payment: [dir] is "out" (paid) or "in" (received). Blocking. */
    fun settle(ctx: Context, held: JSONObject, dir: String): String {
        val t = BankTxn(dir, held.optDouble("amount"), held.optString("date").takeIf { it.isNotEmpty() && it != "null" }?.let { runCatching { LocalDate.parse(it) }.getOrNull() },
            held.optString("account_hint").takeIf { it.isNotEmpty() && it != "null" }, held.optBoolean("card"), held.optString("payee").takeIf { it.isNotEmpty() && it != "null" },
            held.optString("ref").takeIf { it.isNotEmpty() && it != "null" }, held.optString("bank"))
        val ok = deliver(ctx, t, null, "", held.optLong("at"), notify = true, refresh = true, what = "Check payment", log = { _, _ -> })
        return if (ok) "Added ${Calc.money(t.amount)} as ${if (dir == "out") "paid" else "received"}" else "Not added"
    }

    // ----- Notification with one-tap actions -----
    private fun manager(ctx: Context): NotificationManager? {
        if (Build.VERSION.SDK_INT >= 33 && ctx.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return null
        val nm = ctx.getSystemService(NotificationManager::class.java)
        if (nm.getNotificationChannel(CHANNEL) == null) {
            nm.createNotificationChannel(NotificationChannel(CHANNEL, "Bank payments", NotificationManager.IMPORTANCE_DEFAULT).apply {
                description = "A payment read from a bank SMS, to add to Hisab or Budget in one tap"
            })
        }
        return nm
    }

    fun title(c: JSONObject): String {
        val who = c.optString("payee").ifEmpty { "UPI" }
        return "${Calc.money(c.optDouble("amount"))} ${if (c.optString("direction") == "in") "from" else "to"} $who"
    }

    fun subtitle(c: JSONObject): String {
        val date = runCatching { LocalDate.parse(c.optString("date")).format(DateTimeFormatter.ofPattern("d MMM")) }.getOrDefault("")
        val acct = c.optString("account_hint").takeIf { it.isNotEmpty() }?.let { (if (c.optBoolean("card")) "card ·" else "·") + it }
        return listOfNotNull(c.optString("bank").ifEmpty { null }, acct, date.ifEmpty { null }).joinToString(" ")
    }

    fun nid(c: JSONObject) = 20_000 + (c.optString("id").hashCode() and 0xFFFF)

    fun chooseIntent(ctx: Context, c: JSONObject) = Intent(ctx, QuickAddActivity::class.java)
        .setAction("app.echopdo.CAPTURE.${c.optString("id")}").putExtra("capture", c.toString())
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)

    fun actionIntent(ctx: Context, action: String, c: JSONObject, req: Int): PendingIntent {
        val i = Intent(ctx, ActionReceiver::class.java).setAction(action)
            .putExtra("capture", c.toString()).putExtra("nid", nid(c))
        return PendingIntent.getBroadcast(ctx, req, i, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    fun show(ctx: Context, c: JSONObject) {
        val nm = manager(ctx) ?: return
        val id = nid(c)
        val choose = PendingIntent.getActivity(ctx, id, chooseIntent(ctx, c), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
        val b = Notification.Builder(ctx, CHANNEL).setSmallIcon(R.drawable.ic_stat).setColor(0xFF60A5FA.toInt())
            .setAutoCancel(true).setContentIntent(choose).setSubText(subtitle(c))
        if (c.optBoolean("bill")) {
            // A card bill paid (its "payment received" SMS).
            if (c.optBoolean("already")) return
            val amt = Calc.money(c.optDouble("amount"))
            b.setContentTitle("$amt bill paid · ${c.optString("label")}")
            if (c.has("id")) {
                b.setContentText("Marked paid in Plan")
                    .addAction(Notification.Action.Builder(null, "Undo", actionIntent(ctx, ActionReceiver.CAP_UNBILL, c, id + 10)).build())
            } else b.setContentText("Give this card its bill day in eChopdo → ⚙ Accounts to track its bill")
            nm.notify(id, b.build())
            return
        }
        val filed = c.optJSONObject("filed")
        val sug = c.optJSONObject("suggestion") ?: c.optJSONObject("guess")
        val icon = c.optString("icon").takeIf { it.isNotEmpty() && it != "null" }?.let { "$it " } ?: ""
        val label = c.optString("label").takeIf { it.isNotEmpty() && it != "null" }
        val where = if (filed?.optString("target") == "budget") "Budget" else "Hisab"
        when {
            filed != null && !filed.has("already") -> {
                // Added automatically: Change… reopens it in the sheet, Remove takes it out.
                b.setContentTitle("Added ${title(c)}").setContentText("$icon${label ?: where} · $where")
                    .setContentIntent(PendingIntent.getActivity(ctx, id, chooseIntent(ctx, c.put("refile", true)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT))
                    .addAction(Notification.Action.Builder(null, "Change…", PendingIntent.getActivity(ctx, id + 5, chooseIntent(ctx, c.put("refile", true)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build())
                    .addAction(Notification.Action.Builder(null, "Remove", actionIntent(ctx, ActionReceiver.CAP_UNFILE, c, id + 6)).build())
                    .addAction(Notification.Action.Builder(null, "My account", actionIntent(ctx, ActionReceiver.CAP_SELF, c, id + 8)).build())
            }
            c.optBoolean("transfer") -> {
                // Between the family's own accounts (paired, or a payee marked "My account"): not added.
                b.setContentTitle(title(c)).setContentText("Transfer between your own accounts — not added")
                    .addAction(Notification.Action.Builder(null, "Add anyway", PendingIntent.getActivity(ctx, id + 9, chooseIntent(ctx, c.put("refile", true)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build())
            }
            c.optBoolean("matched") -> {
                b.setContentTitle(title(c)).setContentText("Already added by you — not added again")
                    .addAction(Notification.Action.Builder(null, "Add anyway", PendingIntent.getActivity(ctx, id + 7, chooseIntent(ctx, c.put("refile", true)), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)).build())
            }
            else -> {
                b.setContentTitle(title(c)).setContentText(if (sug != null) "Tap ✓ to add it as ${sug.optString("label")}" else "Tap to add it to eChopdo")
                if (sug != null) b.addAction(Notification.Action.Builder(null, "✓ ${sug.optString("icon").let { if (it.isEmpty() || it == "null") "" else "$it " }}${sug.optString("label")}", actionIntent(ctx, ActionReceiver.CAP_FILE, c, id + 3)).build())
                b.addAction(Notification.Action.Builder(null, if (sug != null) "Change…" else "Add…", choose).build())
                b.addAction(Notification.Action.Builder(null, "Ignore", actionIntent(ctx, ActionReceiver.CAP_IGNORE, c, id + 4)).build())
            }
        }
        nm.notify(id, b.build())
    }
}

// New SMS. Android wakes the app only for this; nothing runs in the background otherwise.
class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(ctx: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION || !Captures.active(ctx)) return
        val msgs = Telephony.Sms.Intents.getMessagesFromIntent(intent) ?: return
        // A long SMS arrives in parts: join them per sender.
        val bySender = msgs.groupBy { it.originatingAddress }
        val pending = goAsync()
        val app = ctx.applicationContext
        Thread {
            try {
                for ((sender, parts) in bySender) {
                    val text = parts.joinToString("") { it.messageBody ?: "" }
                    runCatching { Captures.handle(app, sender, text, parts.first().timestampMillis) }
                }
            } finally { pending.finish() }
        }.start()
    }
}
