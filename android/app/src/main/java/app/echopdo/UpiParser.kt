package app.echopdo

import java.util.Locale

/** One UPI payment read from a GPay / Paytm notification. Only these fields are kept. */
data class UpiNotice(
    val direction: String,   // "out" (you paid) | "in" (you received)
    val amount: Double,
    val name: String?,       // the other side's name as the app shows it
    val app: String,         // "GPay" | "Paytm"
)

// Reads the notifications GPay and Paytm post after a payment, on the phone. Wording differs by
// app and version, so it's matched loosely: an amount (₹ / Rs), a paid / received word and a
// name after "to" / "from". Reminders, offers, requests and failures are ignored. The UPI log in
// the app shows what was read, so a missed wording can be reported and added here.
object UpiParser {
    val APPS = mapOf(
        "com.google.android.apps.nbu.paisa.user" to "GPay",
        "net.one97.paytm" to "Paytm",
        "com.phonepe.app" to "PhonePe",
        "in.org.npci.upiapp" to "BHIM",
        "com.dreamplug.androidapp" to "CRED",
    )

    private val SKIP = Regex(
        "(?i)\\b(failed|declined|unsuccessful|pending|reminder|remind|requested|requests?|request money|collect|" +
            "offers?|cashback|reward|scratch|win|earn|coupon|deadline|due|expires?|expiring|autopay|mandate|" +
            "otp|verification|refund (initiated|in progress)|will be (debited|credited))\\b"
    )
    private val AMOUNT = Regex("(?i)(?:₹|rs\\.?|inr)\\s*([0-9][0-9,]*(?:\\.[0-9]{1,2})?)")
    // "X paid you ₹5" / "X sent you ₹5" / "received ₹5 from X" / "₹5 received".
    private val IN_WORDS = Regex("(?i)\\b(paid you|sent you|received|credited|money received|payment received|added to)\\b")
    private val OUT_WORDS = Regex("(?i)\\b(you paid|paid|sent|spent|made a payment|payment (of )?successful|payment successful|debited|money sent|transferred)\\b")
    private val NAME_AFTER_TO = Regex("(?i)\\b(?:paid|sent|payment)?\\s*(?:to|for)\\s+([^\\n]+?)(?=\\s+(?:on|via|using|from|at|with|ref|upi|successful|\\.|,|$)|[.,]|$)")
    private val NAME_AFTER_FROM = Regex("(?i)\\bfrom\\s+([^\\n]+?)(?=\\s+(?:on|via|using|to|at|with|ref|upi|\\.|,|$)|[.,]|$)")
    private val NAME_BEFORE_PAID_YOU = Regex("(?i)^\\s*([^\\n]+?)\\s+(?:paid|sent)\\s+you\\b")

    /** [extra]: apps chosen under "More apps" (bank apps, Gmail…), package → name. */
    fun appFor(pkg: String?, extra: Map<String, String> = emptyMap()): String? = APPS[pkg] ?: extra[pkg]

    /** [title] and [text] as the notification shows them. Null if it isn't a completed payment. */
    fun parse(pkg: String?, title: String?, text: String?): UpiNotice? {
        val app = appFor(pkg) ?: return null
        val t = tidy(title)
        val x = tidy(text)
        val full = listOf(t, x).filter { it.isNotEmpty() }.joinToString(" · ")
        if (full.isEmpty() || SKIP.containsMatchIn(full)) return null
        val amount = AMOUNT.find(full)?.groupValues?.get(1)?.replace(",", "")?.toDoubleOrNull()?.takeIf { it > 0 } ?: return null
        // "paid you / sent you" says money came in even though it also contains "paid" / "sent".
        val inward = IN_WORDS.containsMatchIn(full)
        val outward = OUT_WORDS.containsMatchIn(full.replace(Regex("(?i)\\b(paid|sent) you\\b"), ""))
        val direction = when {
            inward && !outward -> "in"
            outward && !inward -> "out"
            inward -> if (Regex("(?i)\\bfrom\\b").containsMatchIn(full) && !Regex("(?i)\\bto\\b").containsMatchIn(full)) "in" else return null
            else -> return null
        }
        val name = nameOf(direction, t, x, full)
        return UpiNotice(direction, amount, name, app)
    }

    /** A bank app's push notification or a bank e-mail alert ("Rs 40.00 debited from a/c XX1234 … UPI Ref …"): the bank-SMS reader
     *  does the work. Anything it isn't sure about is left alone (the bank SMS, or you, will cover it). */
    fun parseBank(app: String, title: String?, text: String?): UpiNotice? {
        val full = listOf(tidy(title), tidy(text)).filter { it.isNotEmpty() }.joinToString(" · ")
        if (full.isEmpty()) return null
        val t = SmsParser.parseText(full, app) ?: return null
        if (!t.sure || (t.direction != "in" && t.direction != "out")) return null
        return UpiNotice(t.direction, t.amount, t.payee?.takeIf { it.length in 2..60 }, app)
    }

    // Whitespace squeezed, and the "Tap to see details." call to action dropped (its "to see details" is not a payee).
    private fun tidy(raw: String?): String = (raw ?: "").replace(Regex("\\s+"), " ")
        .replace(Regex("(?i)\\b(?:tap|click|touch)\\s+(?:here\\s+)?to\\s+(?:see|view|check|know)\\b[^.]*\\.?"), "").trim()

    private fun nameOf(direction: String, title: String, text: String, full: String): String? {
        val candidates = listOf(text, title, full)
        val found = when (direction) {
            "in" -> candidates.firstNotNullOfOrNull { NAME_BEFORE_PAID_YOU.find(it)?.groupValues?.get(1) }
                ?: candidates.firstNotNullOfOrNull { NAME_AFTER_FROM.find(it)?.groupValues?.get(1) }
            else -> candidates.firstNotNullOfOrNull { NAME_AFTER_TO.find(it)?.groupValues?.get(1) }
        }
        return found?.let { clean(it) }
    }

    private fun clean(raw: String): String? {
        var n = raw.replace(Regex("(?i)^(?:the\\s+)?(?:your\\s+)?"), "").trim().trim('.', ',', ':', '-', '·', '!', '"')
        n = n.replace(Regex("(?i)\\s+(?:successfully|successful)$"), "").trim()
        if (n.length < 2 || n.length > 60) return null
        if (AMOUNT.containsMatchIn(n) || n.all { it.isDigit() || it == ' ' }) return null
        if (n.lowercase(Locale.ROOT) in setOf("you", "your account", "bank account", "upi", "wallet", "paytm", "google pay", "gpay")) return null
        return n
    }
}
