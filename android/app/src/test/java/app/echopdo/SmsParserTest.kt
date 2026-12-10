package app.echopdo

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDate

// Formats copied from real bank SMS; every name, VPA, account and reference is made up.
class SmsParserTest {
    private fun p(sender: String, body: String) = SmsParser.parse(sender, body)!!

    @Test fun bankOfBarodaDebit() {
        val t = p("JK-BOBSMS-S", "Rs.3576.00 Dr. from A/C XXXXXX1234 and Cr. to someone.demo@ptyes. Ref:111122223333. AvlBal:Rs10000.00(2026:09:09 12:34:56). Not you? Call 18005700/5000-BOB")
        assertEquals("out", t.direction); assertEquals(3576.0, t.amount, 0.0)
        assertEquals("1234", t.accountHint); assertEquals("someone.demo@ptyes", t.payee)
        assertEquals("111122223333", t.ref); assertEquals(LocalDate.of(2026, 9, 9), t.date)
        assertFalse(t.card); assertEquals("Bank of Baroda", t.bank)
    }

    @Test fun bankOfBarodaPhoneVpa() {
        val t = p("JK-BOBSMS-S", "Rs.270.00 Dr. from A/C XXXXXX1234 and Cr. to 9000000001@okbizaxis. Ref:444455556666. AvlBal:Rs900.00(2026:09:26 07:52:22). Not you? Call 18005700/5000-BOB")
        assertEquals(270.0, t.amount, 0.0); assertEquals("9000000001@okbizaxis", t.payee); assertEquals(LocalDate.of(2026, 9, 26), t.date)
    }

    @Test fun federalDebits() {
        val a = p("AD-FEDBNK-T", "Debited Rs 145.00 from a/c X5678 on 23Aug26 19:54 via UPI to XXXXXXXXXXXX. Ref 623500000001.Bal Rs 99.25. Not you? Call 18004251199 -Federal Bank")
        assertEquals("out", a.direction); assertEquals(145.0, a.amount, 0.0); assertEquals("5678", a.accountHint)
        assertEquals("UPI", a.payee); assertEquals("623500000001", a.ref); assertEquals(LocalDate.of(2026, 8, 23), a.date)
        val b = p("AD-FEDBNK-T", "Debited Rs 19.40 from a/c X5678 on 24Aug26 17:51 via UPI to Indian Railw. Ref 660200000002.Bal Rs 19.85. Not you?Call 18004251199 -Federal Bank")
        assertEquals("Indian Railw", b.payee); assertEquals(19.4, b.amount, 0.0)
        val c = p("AD-FEDBNK-T", "Debited Rs 270.00 from a/c X5678 on 23Sep26 19:53 via UPI to DEMO STORE D. Ref 315300000003.Bal Rs 342.77. Not you?Call 18004251199 -Federal Bank")
        assertEquals("DEMO STORE D", c.payee); assertEquals(LocalDate.of(2026, 9, 23), c.date)
    }

    @Test fun iciciCreditCard() {
        val t = p("JD-ICICIT-S", "ICICI Bank Credit Card XX4321 debited for INR 1,050.00 on 26-Sep-26 for UPI-614800000004-Demo Stores. To dispute call 18001080/SMS BLOCK 4321 to 9215676766")
        assertEquals("out", t.direction); assertEquals(1050.0, t.amount, 0.0); assertEquals("4321", t.accountHint)
        assertTrue(t.card); assertEquals("Demo Stores", t.payee); assertEquals("614800000004", t.ref)
        assertEquals(LocalDate.of(2026, 9, 26), t.date); assertEquals("ICICI", t.bank)
    }

    @Test fun iciciAccountDebitAndCredit() {
        val d = p("AX-ICICIT-S", "ICICI Bank Acct XX987 debited for Rs 900.00 on 20-Sep-26; DEMO PERSON credited. UPI:614400000005. Call 18002662 for dispute. SMS BLOCK 987 to 9215676766.")
        assertEquals("out", d.direction); assertEquals(900.0, d.amount, 0.0); assertEquals("987", d.accountHint)
        assertEquals("DEMO PERSON", d.payee); assertEquals("614400000005", d.ref); assertFalse(d.card)
        val c = p("AX-ICICIT-S", "Dear Customer, Acct XX987 is credited with Rs 200.00 on 22-Sep-26 from DEMO SENDER. UPI:216200000006-ICICI Bank.")
        assertEquals("in", c.direction); assertEquals(200.0, c.amount, 0.0); assertEquals("DEMO SENDER", c.payee)
        assertEquals("216200000006", c.ref); assertEquals(LocalDate.of(2026, 9, 22), c.date)
    }

    @Test fun kotak() {
        val cc = p("AD-KOTAKB-S", "INR 151 spent on Kotak Credit Card x7777 on 25-09-26 at UPI-K-216400000007-DEMO. Avl limit INR 29770 Not you? SMS CCLOST 7777 to 5676788")
        assertEquals("out", cc.direction); assertEquals(151.0, cc.amount, 0.0); assertEquals("7777", cc.accountHint); assertTrue(cc.card)
        assertEquals("DEMO", cc.payee); assertEquals("216400000007", cc.ref); assertEquals(LocalDate.of(2026, 9, 25), cc.date)
        val sent = p("JD-KOTAKB-S", "Sent Rs.40.00 from Kotak Bank A/c X8888 to Demo Person Name on 27-09-26. UPI Ref 627000000008. Not done by you? Tap https://kotak.bank.in/KBANKT/Fraud")
        assertEquals("out", sent.direction); assertEquals(40.0, sent.amount, 0.0); assertEquals("8888", sent.accountHint)
        assertEquals("Demo Person Name", sent.payee); assertEquals("627000000008", sent.ref); assertEquals(LocalDate.of(2026, 9, 27), sent.date)
        val vpa = p("JD-KOTAKB-S", "Sent Rs.30.00 from Kotak Bank AC X8888 to 9000000002-2@ibl on 24-07-26.UPI Ref 620500000009. Not you, https://kotak.com/KBANKT/Fraud")
        assertEquals("9000000002-2@ibl", vpa.payee); assertEquals(LocalDate.of(2026, 7, 24), vpa.date)
        val rcv = p("JD-KOTAKB-S", "Received Rs.5000.00 in your Kotak Bank AC 8888 from DEMO SENDER NAME on 26-08-26.UPI Ref:623800000010")
        assertEquals("in", rcv.direction); assertEquals(5000.0, rcv.amount, 0.0); assertEquals("8888", rcv.accountHint)
        assertEquals("DEMO SENDER NAME", rcv.payee); assertEquals("623800000010", rcv.ref); assertEquals(LocalDate.of(2026, 8, 26), rcv.date)
    }

    // ----- Any other bank (made-up messages in each bank's usual wording) -----
    @Test fun hdfcUpiAndCard() {
        val u = p("VM-HDFCBK", "Sent Rs.250.00\nFrom HDFC Bank A/C *1234\nTo DEMO SHOP\nOn 20/09/26\nRef 426312345678\nNot You?\nCall 18002586161/SMS BLOCK UPI to 7308080808")
        assertEquals("out", u.direction); assertEquals(250.0, u.amount, 0.0); assertEquals("1234", u.accountHint)
        assertEquals("DEMO SHOP", u.payee); assertEquals("426312345678", u.ref); assertEquals(LocalDate.of(2026, 9, 20), u.date); assertEquals("HDFC", u.bank)
        val c = p("AD-HDFCBK", "Spent Rs.1499 On HDFC Bank Card 9876 At DEMO ELECTRONICS On 2026-09-21:18:22:10 Not You? To Block+Reissue Call 18002586161/SMS BLOCK CC 9876 to 7308080808")
        assertEquals("out", c.direction); assertEquals(1499.0, c.amount, 0.0); assertEquals("9876", c.accountHint); assertTrue(c.card)
        assertEquals("DEMO ELECTRONICS", c.payee); assertEquals(LocalDate.of(2026, 9, 21), c.date)
    }

    @Test fun sbiDebitAndCredit() {
        val d = p("AD-SBIUPI", "Dear UPI user A/C X4321 debited by 150.0 on date 22Sep26 trf to DEMO KIRANA Refno 426500000011. If not u? call 1800111109. -SBI")
        assertEquals("out", d.direction); assertEquals(150.0, d.amount, 0.0); assertEquals("4321", d.accountHint)
        assertEquals("DEMO KIRANA", d.payee); assertEquals("426500000011", d.ref); assertEquals(LocalDate.of(2026, 9, 22), d.date); assertEquals("SBI", d.bank)
        val c = p("JD-SBIINB", "Dear SBI UPI User, ur A/cX4321 credited by Rs500 on 23Sep26 by (Ref no 426600000012)")
        assertEquals("in", c.direction); assertEquals(500.0, c.amount, 0.0); assertEquals("4321", c.accountHint); assertEquals("426600000012", c.ref)
    }

    @Test fun axisIdfcAtmYesPaytm() {
        val a = p("VK-AXISBK", "Debit INR 2000.00 A/c no. XX5555 24-09-26, 10:15:01 UPI/P2M/426700000013/DEMO FOODS Not you? SMS BLOCKALL to 919951860002")
        assertEquals("out", a.direction); assertEquals(2000.0, a.amount, 0.0); assertEquals("5555", a.accountHint)
        assertEquals("DEMO FOODS", a.payee); assertEquals("426700000013", a.ref); assertEquals(LocalDate.of(2026, 9, 24), a.date); assertEquals("Axis", a.bank)
        val s = p("JM-IDFCFB", "Your A/C XXXXX6789 has been credited with INR 45,000.00 on 01/10/2026. Info: NEFT-DEMO EMPLOYER PVT LTD. Avl Bal: INR 60,000.00")
        assertEquals("in", s.direction); assertEquals(45000.0, s.amount, 0.0); assertEquals("6789", s.accountHint)
        assertEquals("NEFT-DEMO EMPLOYER PVT LTD", s.payee); assertEquals(LocalDate.of(2026, 10, 1), s.date)
        val atm = p("BZ-PNBSMS", "Rs 2000 withdrawn at ATM DEMO BRANCH from A/c XX1111 on 25-Sep-26. Avl bal Rs 5000")
        assertEquals("out", atm.direction); assertEquals(2000.0, atm.amount, 0.0); assertEquals("1111", atm.accountHint); assertEquals("ATM DEMO BRANCH", atm.payee)
        val y = p("AX-YESBNK", "INR 349.00 spent on YES BANK Credit Card XX2222 at DEMO OTT on 26-09-2026. Avl Lmt INR 90,000")
        assertEquals("out", y.direction); assertEquals(349.0, y.amount, 0.0); assertEquals("2222", y.accountHint); assertTrue(y.card); assertEquals("DEMO OTT", y.payee)
        val pt = p("BZ-PAYTMB", "Rs.99 sent to demo@paytm from Paytm Payments Bank a/c 3333. UPI Ref: 426800000014")
        assertEquals("out", pt.direction); assertEquals(99.0, pt.amount, 0.0); assertEquals("3333", pt.accountHint)
        assertEquals("demo@paytm", pt.payee); assertEquals("426800000014", pt.ref)
    }

    @Test fun iciciCardSpentUsingFormat() {
        val t = p("JD-ICICIT-S", "INR 768.00 spent using ICICI Bank Card XX1234 on 25-Sep-26 on IND*DEMO FUELS. Avl Limit: INR 1,00,000. If not you, call 1800 2662/SMS BLOCK 1234 to 9215676766")
        assertEquals("out", t.direction); assertEquals(768.0, t.amount, 0.0); assertEquals("1234", t.accountHint); assertTrue(t.card)
        assertEquals("IND*DEMO FUELS", t.payee); assertEquals(LocalDate.of(2026, 9, 25), t.date)
    }

    @Test fun balanceIsNotTheAmount() {
        val t = p("AD-CANBNK", "Avl Bal Rs 10,000.00. Rs 450.00 debited from a/c XX7777 on 27-09-26 towards DEMO MEDICAL. -Canara Bank")
        assertEquals(450.0, t.amount, 0.0); assertEquals("DEMO MEDICAL", t.payee)
    }

    @Test fun shopAndAppMessagesAreSkipped() {
        assertNull(SmsParser.parse("VM-SWIGGY", "Your order of Rs 250 is confirmed and paid via UPI. Track it in the app."))
        assertNull(SmsParser.parse("AD-AMAZON", "Refund of Rs 499 has been processed for your order. It will be credited in 3-5 days."))
        assertNull(SmsParser.parse("AD-HDFCBK", "Your a/c XX1234 balance is Rs 5000 as on 26-09-26."))
        assertNull(SmsParser.parse("AD-HDFCBK", "Rs 1500 will be debited from a/c XX1234 on 05-10-26 towards autopay DEMO."))
    }

    // The card's own "payment received" SMS marks that card's bill paid (made-up values).
    @Test fun cardBillPaymentReceivedIsReadAsBillPayment() {
        val icici = SmsParser.billPayment("AD-ICICIB-S", "Payment of Rs 12,345.67 has been received on your ICICI Bank Credit Card XX1234 through Bharat Bill Payment System on 08-SEP-26.")!!
        assertEquals("bill", icici.direction); assertEquals(12345.67, icici.amount, 0.001); assertEquals("1234", icici.accountHint); assertEquals("ICICI", icici.bank)
        val hdfc = SmsParser.billPayment("VM-HDFCBK", "Thank you for your payment of INR 5,000.00 towards your HDFC Bank Credit Card ending 4321.")!!
        assertEquals(5000.0, hdfc.amount, 0.001); assertEquals("4321", hdfc.accountHint)
        // Card issuers that name the card without "credit card" (e.g. "BOBCARD ending 1234").
        val bobcard = SmsParser.billPayment("CP-BOBCRD-T", "Update: Payment of Rs 1016.67 received for your BOBCARD ending 5678 on 2026-10-08. Visit bobcard app: bobcard.io/App or online card account at https://www.bobcard.co.in/ for details.")!!
        assertEquals("bill", bobcard.direction); assertEquals(1016.67, bobcard.amount, 0.001); assertEquals("5678", bobcard.accountHint)
        assertNull(SmsParser.parse("CP-BOBCRD-T", "Update: Payment of Rs 1016.67 received for your BOBCARD ending 5678 on 2026-10-08."))
        // The bank's side of the same payment, and ordinary spends, are not bill payments.
        assertNull(SmsParser.billPayment("AD-BOBSMS-S", "Rs.4000.00 debited from A/c XX1111 towards ICICI Credit Card bill payment via BBPS. Ref 123"))
        assertNull(SmsParser.billPayment("AD-SBIUPI-S", "Dear UPI user A/C X2222 debited by 3000.0 on date 08Sep26 trf to CRED Club Refno 400000000001."))
        assertNull(SmsParser.billPayment("AD-ICICIB-S", "INR 768.00 spent using ICICI Bank Card XX1234 on 25-Sep-26 on IND*DEMO FUELS. Avl Limit: INR 1,00,000."))
        assertNull(SmsParser.billPayment("AD-ICICIB-S", "Payment of Rs 5,000 is due on your ICICI Bank Credit Card XX1234 on 03-Oct-26."))
    }

    @Test fun creditCardBillPaymentsAreSkipped() {
        // Card side: the bill payment arriving on the card.
        assertNull(SmsParser.parse("AX-ICICIT-S", "Payment of Rs 12,345.67 has been received on your ICICI Bank Credit Card XX1234 through Bharat Bill Payment System on 08-SEP-26."))
        assertNull(SmsParser.parse("VM-HDFCBK", "Thank you for your payment of Rs 5,000.00 towards your HDFC Bank Credit Card ending 1234."))
        // Bank side: money leaving the account to pay the card.
        assertNull(SmsParser.parse("AD-SBIUPI", "Dear UPI user A/C X4321 debited by 5000.0 on date 08Sep26 trf to CRED Club Refno 426500000099. -SBI"))
        assertNull(SmsParser.parse("JK-BOBSMS-S", "Rs.5000.00 Dr. from A/C XXXXXX1234 and Cr. to demo.cc@cred.club. Ref:111122229999. AvlBal:Rs900.00(2026:09:08 10:00:00). Not you? Call 18005700/5000-BOB"))
        assertNull(SmsParser.parse("AD-HDFCBK", "Rs 5000 debited from a/c XX1234 on 08-09-26 towards ICICI Credit Card bill payment via BBPS."))
        // …but card purchases and card refunds still count.
        assertNotNull(SmsParser.parse("JD-ICICIT-S", "ICICI Bank Credit Card XX4321 debited for INR 70.00 on 08-Sep-26 for UPI-625100000011-DEMO. To dispute call 18001080/SMS BLOCK 4321 to 9215676766"))
        assertNotNull(SmsParser.parse("AD-HDFCBK", "Rs 499.00 credited to your HDFC Bank Credit Card XX1234 as refund from DEMO MART on 08-09-26."))
    }

    @Test fun genericFallback() {
        val t = p("VM-HDFCBK", "Rs.499.00 spent on HDFC Bank Card x1111 at DEMO MART on 2026-09-20. Not you? Call 18002586161")
        assertEquals("out", t.direction); assertEquals(499.0, t.amount, 0.0); assertEquals("1111", t.accountHint); assertTrue(t.card); assertEquals(LocalDate.of(2026, 9, 20), t.date)
    }

    @Test fun ignoresNonTransactions() {
        assertNull(SmsParser.parse("AX-ICICIT-S", "123456 is the OTP for your transaction of INR 500.00 on ICICI Bank Credit Card XX4321. Do not share."))
        assertNull(SmsParser.parse("AX-ICICIT-S", "Payment of INR 5,000.00 on your ICICI Bank Credit Card XX4321 is due on 05-Oct-26."))
        assertNull(SmsParser.parse("JK-BOBSMS-S", "DEMO has requested money of Rs.100 from you on BHIM. Ignore if not known."))
        assertNull(SmsParser.parse("AD-FEDBNK-T", "Get a pre-approved loan up to Rs 5,00,000. Apply now."))
    }

    @Test fun fdClosureCreditWithPromoLine() {
        val t = p("AX-KOTAKB-S", "Rs.2,50,000.00 is credited to your A/c XX1234 on 03-10-26 towards closure of Fixed Deposit. Get a loan against FD at attractive rates - Kotak Bank")
        assertEquals("in", t.direction); assertEquals(250000.0, t.amount, 0.0); assertEquals("1234", t.accountHint)
    }

    @Test fun proceedsTransferredToAccountIsIncoming() {
        val t = p("VM-SBIINB", "Your FD no XXXX9876 has been closed and proceeds of Rs 1,20,500.00 transferred to your A/c XX1234 on 04-10-26. -SBI")
        assertEquals("in", t.direction); assertEquals(120500.0, t.amount, 0.0); assertEquals("1234", t.accountHint)
    }

    @Test fun decideGivesReasons() {
        assertEquals("skip", SmsParser.decide("AD-FEDBNK-T", "Get a pre-approved loan up to Rs 5,00,000. Apply now.").outcome)
        assertEquals("skip", SmsParser.decide("+919000000001", "Rs 500 debited from A/c XX1234").outcome)
        assertEquals("payment", SmsParser.decide("VM-HDFCBK", "Rs.499.00 spent on HDFC Bank Card x1111 at DEMO MART on 2026-09-20.").outcome)
        val u = SmsParser.decide("VM-HDFCBK", "Your account statement for September is ready.")
        assertEquals("unknown", u.outcome); assertNull(u.txn); assertTrue(u.reason.isNotEmpty())
    }

    @Test fun senderFilter() {
        assertTrue(SmsParser.fromBank("JK-BOBSMS-S")); assertTrue(SmsParser.fromBank("AD-FEDBNK-T")); assertTrue(SmsParser.fromBank("JD-ICICIT-S"))
        assertTrue(SmsParser.fromBank("VM-HDFCBK")); assertTrue(SmsParser.fromBank("BZ-PAYTMB"))
        assertTrue(SmsParser.fromBank("JKBOBSMS")); assertTrue(SmsParser.fromBank("BOBSMS"))
        assertFalse(SmsParser.fromBank("+919000000001")); assertFalse(SmsParser.fromBank("90000 00001")); assertFalse(SmsParser.fromBank(null))
    }

    @Test fun cooperativeBankDebitMentioningTheCreditedAccount() {
        // "debited … and credited to a/c no." is a payment this account made, not money in.
        val a = p("VM-DEMOCB-S", "Your a/c no. XXXXXXXX1111 is debited for Rs.210.00 on 10-11-26 and credited to a/c no. XXXXX2222 (UPI Ref no 600000000001). DEMOCB")
        assertEquals("out", a.direction); assertEquals(210.0, a.amount, 0.0); assertEquals("1111", a.accountHint)
        assertEquals("600000000001", a.ref); assertEquals(LocalDate.of(2026, 11, 10), a.date)
        val b = p("VM-DEMOCB-S", "Acct ending **1111 is debited by Rs.210.00 through UPI to DEMO SHOP with Ref No 600000000001 on 10-11-2026. Avl Bal Rs. 900.99. DEMOCB")
        assertEquals("out", b.direction); assertEquals(210.0, b.amount, 0.0); assertEquals("1111", b.accountHint); assertEquals("DEMO SHOP", b.payee)
        val c = p("VM-DEMOCB-S", "Your a/c no. XXXXXXXX1111 is debited for Rs.400.00 on 06-11-26 and credited to a/c no. XXXXXXXX3333 (UPI Ref no 600000000002). DEMOCB")
        assertEquals("out", c.direction); assertEquals(400.0, c.amount, 0.0)
    }

    @Test fun creditsInTheSameFamilyOfFormatsStayIncoming() {
        val t = p("JX-CENTBK-T", "A/c XX4444 credited by Rs. 5000.00 on 15092026 via UPI from DEMO PERSON via Ref No. 600000000003. -CBoI")
        assertEquals("in", t.direction); assertEquals(5000.0, t.amount, 0.0); assertEquals("4444", t.accountHint); assertEquals("DEMO PERSON", t.payee)
    }

    // Public sample formats (the Ivy Wallet "Indian Bank SMS" list), with made-up numbers.
    @Test fun publicSampleFormats() {
        data class C(val sender: String, val body: String, val dir: String, val amount: Double, val acct: String? = null, val payee: String? = null)
        val cases = listOf(
            C("AX-ICICIT-S", "INR 450.50 spent on ICICI Bank Card XX1234 on 20-Oct-22 at SHOP ONE. Avl Lmt: INR 90000.00. To dispute,call 18002662/SMS BLOCK 1234 to 9215676766", "out", 450.5, "1234", "SHOP ONE"),
            C("AX-ICICIT-S", "Dear Customer, refund of INR 300.00 from Shop One has been credited to your ICICI Bank Credit Card XX1234 on 29-SEP-22 and will be adjusted in the coming statement. For details, please call our Customer Care.", "in", 300.0, "1234"),
            C("VM-PAYTMB-S", "Rs.120.00 sent to shop@bank from BANKNAME a/c 91XX1234. UPI Ref:600000000010. Balance:<https://m.paytm.me/pbCheckBal>. Query:<http://m.p-y.tm/care>", "out", 120.0, "1234", "shop@bank"),
            C("VM-PAYTMB-S", "Paid Rs.75.00 via a/c 91XX1234 to Shop Name on 07-09-2022. Ref No: 6000000011 Check payment history at <https://m.paytm.me/msg> :PPBL", "out", 75.0, "1234", "Shop Name"),
            C("VM-PAYTMB-S", "Rs.2000.00 withdrawn at ATM NAME on 04-09-2022 using Debit Card. Avl Bal:Rs.5000. RefNo. 600000000012. Queries? Call 0120-4456456 :PPBL", "out", 2000.0),
            C("VM-PAYTMB-S", "Rs.900.00 received from Sender Name in your Paytm Payments Bank a/c 91XX01234. UPI Ref: 600000000013. Check your Avl Bal: <https://m.paytm.me/pbCheckBal>", "in", 900.0, "1234", "Sender Name"),
            C("VM-SBIINB-S", "Dear Customer, Your a/c no. XXXXXXXX0000 is debited for Rs.150.00 on 14-10-22 and a/c XXXXXXX000 credited (IMPS Ref no 600000000014).If not done by you, call 1800111109 -SBI", "out", 150.0, "0000"),
            C("VM-SBIINB-S", "Dear Customer, Thx for INB txn of Rs.2500.00 frm A/c x0000 to ICICI Bank. Ref XXXXXX1234xx on 09Sep22. If not done, fwd this SMS to 9223008333 to block INB or call 1800111109-SBI", "out", 2500.0, "0000", "ICICI Bank"),
            C("VM-SBIINB-S", "Your AC XXXXX123456 Debited INR 118.00 on 13/07/22 -Service Charge for forex trans. Avl Bal INR 9000.00.-SBI", "out", 118.0, "3456"),
            C("VM-SBIINB-S", "Dear Customer, Your A/C XXXXX123456 has a debit by transfer of Rs 60.00 on 11/03/22. Avl Bal Rs 9000.00.-SBI", "out", 60.0, "3456"),
            C("VM-SBIINB-S", "Dear SBI User, your A/c X1234-debited by Rs250.5 on 29Sep22 transfer to Shop Ref No 600000000015. If not done by u, fwd this SMS to 9223008333/Call 1800111109 or 09449112211 to block UPI -SBI", "out", 250.5, "1234", "Shop"),
            C("VM-SBIINB-S", "Rs95.5 debited@SBI UPI frm A/cX1234 on 27Sep22 RefNo 600000000016. If not done by u, fwd this SMS to 9223008333/Call 1800111109 or 09449112211 to block UPI", "out", 95.5, "1234"),
            C("VM-SBIINB-S", "Dear Customer, Your a/c no. XXXXXXXX0000 is credited by Rs.5000.00 on 18-01-22 by a/c linked to mobile 9XXXXXX999-BANK NAME (IMPS Ref no 600000000017).If not done by you, call 1800111109. -SBI", "in", 5000.0, "0000"),
            C("VM-SBIINB-S", "Dear Customer, Your A/C XXXXX123456 has a credit by Transfer of Rs 7000.00 on 13/07/22 by Bank. Avl Bal Rs 9000.00.-SBI", "in", 7000.0, "3456"),
            C("VM-SBIINB-S", "Your A/C XXXXX983974 Credited INR 650.00 on 15/03/22 -Deposit by transfer from FIRSTNAME LASTNAME. Avl Bal INR 9000.00-SBI", "in", 650.0, "3974", "FIRSTNAME LASTNAME"),
        )
        for (c in cases) {
            val t = SmsParser.parse(c.sender, c.body)
            assertNotNull(c.body, t)
            assertEquals(c.body, c.dir, t!!.direction); assertEquals(c.body, c.amount, t.amount, 0.0)
            if (c.acct != null) assertEquals(c.body, c.acct, t.accountHint)
            if (c.payee != null) assertEquals(c.body, c.payee, t.payee)
        }
    }

    @Test fun unclearReadsAskInsteadOfGuessing() {
        // Both a paid-kind and a received-kind word, nothing tying the amount to one of them: ask.
        val a = p("VM-DEMOBK-S", "Your A/c XX2222 payment of Rs 120.00 paid to SHOP ONE; cashback credited soon")
        assertFalse(a.sure); assertTrue(a.why.isNotEmpty())
        // Two different amounts and no word tying either to the payment: ask.
        val b = p("VM-DEMOBK-S", "Spent Rs 450.00 at SHOP TWO on card XX1234. Convenience fee Rs 20.00 extra")
        assertFalse(b.sure)
    }

    @Test fun clearReadsAreNotHeld() {
        // "debited for Rs.208" settles the direction even though "credited to a/c" follows.
        val a = p("VM-DEMOCB-S", "Your a/c no. XXXXXXXX1111 is debited for Rs.210.00 on 10-11-26 and credited to a/c no. XXXXX2222 (UPI Ref no 600000000001). DEMOCB")
        assertTrue(a.sure); assertEquals("out", a.direction)
        val b = p("JX-CENTBK-T", "A/c XX4444 credited by Rs. 5000.00 on 15092026 via UPI from DEMO PERSON via Ref No. 600000000003. -CBoI")
        assertTrue(b.sure); assertEquals("in", b.direction)
        val c = p("AD-FEDBNK-T", "Debited Rs 145.00 from a/c X5678 on 23Aug26 19:54 via UPI to SOME NAME. Ref 623500000001.Bal Rs 99.25. Not you? Call 18004251199 -Federal Bank")
        assertTrue(c.sure)
    }
}
