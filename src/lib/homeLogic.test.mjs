import assert from 'node:assert/strict'
import { greeting, greetingEmoji, firstName, greetName, pace, togoText, keptInfo, nextBill, addDays, mood, dueDateOf, weekItems, dealProgress, loanJourney, spendByHousehold, peopleSummary, pulse } from './homeLogic.js'

for (const [h, want] of [[0, 'Good night'], [1, 'Good night'], [4, 'Good night'], [5, 'Good morning'], [8, 'Good morning'], [11, 'Good morning'], [12, 'Good afternoon'], [16, 'Good afternoon'], [17, 'Good evening'], [20, 'Good evening'], [21, 'Good night'], [23, 'Good night']]) {
  assert.equal(greeting(new Date(2026, 9, 22, h)), want, `hour ${h}`)
}
assert.equal(greetingEmoji(new Date(2026, 9, 22, 1)), '🌙')
assert.equal(greetingEmoji(new Date(2026, 9, 22, 9)), '🙏')
assert.equal(greeting(new Date(2026, 9, 22, 14)), 'Good afternoon')
assert.equal(greeting(new Date(2026, 9, 22, 20)), 'Good evening')
assert.equal(firstName('arpan@alchemytech.ca'), 'Arpan')
assert.equal(firstName('pinu'), 'Pinu')
assert.equal(firstName('first.last@x.com'), 'First')
assert.equal(firstName('Vaibhav Kayasth'), 'Vaibhav')
assert.equal(firstName('vkayasth09@gmail.com'), 'Vkayasth')
assert.equal(firstName(''), '')
assert.equal(greetName('Pinu', 'Vaibhav'), 'Pinu')
assert.equal(greetName('  Mummy ', ''), 'Mummy')
assert.equal(greetName('Home', 'Vaibhav'), 'Vaibhav')
assert.equal(greetName('my home', 'Vaibhav'), 'Vaibhav')
assert.equal(greetName('', 'Vaibhav'), 'Vaibhav')
assert.equal(greetName(undefined, ''), '')
assert.equal(addDays('2026-10-28', 7), '2026-11-04')
assert.equal(addDays('2026-12-30', 3), '2027-01-02')

// Mood: gentle, never harsh.
assert.match(mood({ left: 70000, total: 100000, today: '2026-10-22' }).text, /comfortable.*9 days to go/)
assert.equal(mood({ left: 70000, total: 100000, today: '2026-10-22' }).share, 0.7)
assert.match(mood({ left: 30000, total: 100000, today: '2026-10-10' }).text, /tight|steadily/)
assert.match(mood({ left: -500, total: 100000, today: '2026-10-22' }).text, /little care/)
assert.equal(mood({ left: 0, total: 0, today: '2026-10-22' }).share, null)
assert.match(mood({ left: 5000, total: 100000, today: '2026-10-31' }).text, /last day/)
for (const t of ['2026-10-05', '2026-10-15', '2026-10-30']) assert.ok(!/owe|debt|overdue/i.test(mood({ left: 1000, total: 100000, today: t }).text))

// Due dates and "this week".
assert.equal(dueDateOf({ day_of_month: 31 }, '2026-11'), '2026-11-30') // clamped
assert.equal(dueDateOf({ auto_loan: true, loanDue: '2026-11-05' }, '2026-11'), '2026-11-05')
assert.equal(dueDateOf({ auto_card: true, bill: { due: '2026-10-24' } }, '2026-10'), '2026-10-24')
assert.equal(dueDateOf({ name: 'x' }, '2026-10'), null)
const items = {
  '2026-10': [
    { id: 'a', name: 'SIP', kind: 'expense', amount: 5000, day_of_month: 28 },
    { id: 'b', name: 'Card', kind: 'expense', amount: 12400, auto_card: true, bill: { due: '2026-10-24' } },
    { id: 'c', name: 'Paid already', kind: 'expense', amount: 900, day_of_month: 23, actual: { id: 'x' } },
    { id: 'd', name: 'Later', kind: 'expense', amount: 700, day_of_month: 30 },
    { id: 'e', name: 'Past', kind: 'expense', amount: 600, day_of_month: 20 },
  ],
  '2026-11': [{ id: 'f', name: 'EMI', kind: 'expense', amount: 47064, auto_loan: true, loanDue: '2026-11-02' }],
}
const week = weekItems(items, '2026-10-22', 7)
assert.deepEqual(week.map((r) => r.name), ['Card', 'SIP']) // sorted, unpaid, in range
assert.deepEqual(weekItems(items, '2026-10-29', 7).map((r) => r.name), ['Later', 'EMI']) // crosses into next month

// A deal as progress.
const deal = { kind: 'buy', price: 8500000, checklist: [{ label: 'Agreement', done: true }, { label: 'Registration', done: false }, { label: 'Possession', done: false }] }
const due = { entries: [{ direction: 'in', amount: 8500000 }, { direction: 'out', amount: 1500000 }] }
const p = dealProgress(deal, due)
assert.equal(p.paid, 1500000); assert.ok(Math.abs(p.pct - 1500000 / 8500000) < 1e-9); assert.equal(p.done, 1); assert.equal(p.count, 3); assert.equal(p.next, 'Registration')
assert.equal(dealProgress({ ...deal, price: null }, due).total, 8500000) // falls back to what was opened on the due
assert.equal(dealProgress(deal, null).paid, 0)
assert.equal(dealProgress({ ...deal, kind: 'sell' }, { entries: [{ direction: 'in', amount: 200000 }, { direction: 'out', amount: 1000000 }] }).paid, 200000)

// A loan as a journey.
const loan = { start_date: '2026-12-05' }
const before = loanJourney(loan, { progress: 0, paidPrincipal: 0, nextDate: '2027-01-05', emi: 47064, monthsLeft: 324 }, '2026-10-22')
assert.equal(before.begins, true); assert.equal(before.nextAmount, 47064); assert.equal(before.years, 27)
const going = loanJourney({ start_date: '2025-01-05' }, { progress: 0.0213, paidPrincipal: 130000, nextDate: '2026-11-05', emi: 47064, monthsLeft: 300 }, '2026-10-22')
assert.equal(going.pct, 2); assert.equal(going.begins, false); assert.equal(going.justBegun, false)
assert.equal(loanJourney({ start_date: '2025-01-05' }, { progress: 0.002, paidPrincipal: 9000, emi: 1, monthsLeft: 10 }, '2026-10-22').justBegun, true)
assert.equal(loanJourney(loan, { gold: true }, '2026-10-22'), null)

// Households and people.
assert.deepEqual(spendByHousehold([{ household_id: 'h1', direction: 'out', amount: 100, book_id: 'b1' }, { household_id: 'h1', direction: 'out', amount: 50, book_id: 'occ' }, { household_id: 'h2', direction: 'in', amount: 9, book_id: 'b2' }, { household_id: 'h2', direction: 'out', amount: 7, book_id: 'b2' }], new Set(['b1', 'b2'])), { h1: 100, h2: 7 })
assert.deepEqual(peopleSummary([{ id: 1, balance: 2700 }, { id: 2, balance: -120000 }, { id: 3, balance: -7000000 }, { id: 4, balance: 0 }], new Set([3])), { lent: 2700, settling: 120000, open: 2 })
// Month pulse
assert.equal(pulse(null, null), null)
assert.equal(pulse({ moneyShare: null, monthShare: 0.5 }, null), null)
assert.equal(pulse({ moneyShare: 0.6, monthShare: 0.5 }, { share: 0.42 }).score, 100)           // ahead of pace, keeping more than 30 %
assert.equal(pulse({ moneyShare: 0.25, monthShare: 0.5 }, { share: 0.15 }).score, 50)            // half the pace score (0.5) and half the keep score (0.5)
assert.equal(pulse({ moneyShare: 0.3, monthShare: 0.6 }, null).score, 50)                         // no income known: the pace alone
assert.equal(pulse({ moneyShare: 0, monthShare: 0.6 }, null).words, 'Needs a little care')
assert.equal(pulse({ moneyShare: 0.5, monthShare: 0.5 }, null).words, 'Doing well')

console.log('home logic ok')

// pace: 26 Oct has 5 days to go; ₹18,000 of ₹90,000 left is 20 % of the money against 16 % of the month
const pc = pace({ left: 18000, total: 90000, today: '2026-10-26', spentToday: 320 })
assert.equal(pc.daysLeft, 5)
assert.equal(Math.round(pc.moneyShare * 100), 20)
assert.equal(Math.round(pc.monthShare * 100), 16)
assert.equal(pc.perDay, 3600)
assert.equal(Math.round(pc.allowance), 3053)
assert.equal(Math.round(pc.leftToday), 2733)
assert.equal(pace({ left: 0, total: 0, today: '2026-10-31' }).perDay, 0)
assert.equal(pace({ left: -50, total: 100, today: '2026-10-10' }).leftToday, 0)
assert.equal(pace({ left: 100, total: 0, today: '2026-10-10' }).moneyShare, null)
assert.equal(togoText(5), '5 days to go'); assert.equal(togoText(1), '1 day to go'); assert.equal(togoText(0), 'last day of the month')

// kept: 90,000 in, 52,000 spent so far -> 38,000 kept, 42 %; last month 36 % -> 6 points more
const m = { income: 80000, received: 10000, paid: 30000, spends: 18000, oneOffs: 4000 }
const k = keptInfo(m, { income: 90000, received: 0, paid: 40000, spends: 17600, oneOffs: 0 })
assert.equal(k.kept, 38000); assert.equal(k.spent, 52000); assert.equal(Math.round(k.share * 100), 42); assert.equal(k.points, 6)
assert.equal(keptInfo(m, null).points, null)
assert.equal(keptInfo({ income: 0, received: 0, paid: 0, spends: 0, oneOffs: 0 }, null), null)
assert.equal(keptInfo({ income: 1000, received: 0, paid: 900, spends: 200, oneOffs: 0 }, null), null)

// next bill: the soonest unpaid expense, skipping income and paid lines
const nb = nextBill({ '2026-10': [{ id: 'a', name: 'Salary', kind: 'income', amount: 90000, day_of_month: 30 }, { id: 'b', name: 'Rent', kind: 'expense', amount: 25000, day_of_month: 31 }, { id: 'c', name: 'Paid', kind: 'expense', amount: 10, day_of_month: 27, actual: {} }], '2026-11': [{ id: 'd', name: 'EMI', kind: 'expense', amount: 47064, day_of_month: 2 }] }, '2026-10-26')
assert.equal(nb.name, 'Rent'); assert.equal(nb.days, 5)
assert.equal(nextBill({}, '2026-10-26'), null)
