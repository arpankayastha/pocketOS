// Run: npm test — the counter's money and time rules (lib/money.js). Made-up customers only.
import assert from 'node:assert/strict'
import {
  memberFor, memberCover,
  cashOnline,
  priceFor, sessionEnd, pausedMinutes, sessionTotal, sessionPaid, depositBalances, balanceFor, customerKey,
  dayTotals, duesByCustomer, dueOf, dueReason, shareOut, startPayments, endBill, collectSplit,
} from './money.js'

const sum = (a) => Math.round(a.reduce((t, x) => t + x, 0) * 100) / 100
const rates = [
  { kind: 'PC', minutes: 30, price: 50 }, { kind: 'PC', minutes: 60, price: 80 },
  { kind: 'PS', minutes: 30, price: 60 }, { kind: 'PS', minutes: 60, price: 100 },
  { kind: 'PC', minutes: 30, price: 30, happy: true }, { kind: 'PC', minutes: 60, price: 60, happy: true },
]
const S = (o = {}) => ({ gaming_amount: 0, extend_amount: 0, fnb_before: 0, fnb_while: 0, discount: 0, paid_cash: 0, paid_online: 0, paid_deposit: 0, owed: 0, ...o })

// --- Rate card: cheapest mix that covers the time (the owner's old sheet) ---
assert.equal(priceFor(rates, 'PC', 30), 50)
assert.equal(priceFor(rates, 'PC', 60), 80)
assert.equal(priceFor(rates, 'PC', 90), 130)
assert.equal(priceFor(rates, 'PC', 120), 160)
assert.equal(priceFor(rates, 'PS', 60), 100)
assert.equal(priceFor(rates, 'PS', 90), 160)
assert.equal(priceFor(rates, 'PC', 60, true), 60)        // happy hours
assert.equal(priceFor(rates, 'PS', 60, true), 100)       // no happy PS rates here → normal ones
assert.equal(priceFor(rates, 'PC', 0), 0)
assert.equal(priceFor(rates, 'XB', 60), 0)               // no rates for the kind

// --- Time: pause adds to the end, so nobody loses time ---
const t0 = Date.parse('2026-10-17T10:00:00Z')
const run = { started_at: '2026-10-17T10:00:00Z', minutes: 60, paused_minutes: 15 }
assert.equal(sessionEnd(run).toISOString(), '2026-10-17T11:15:00.000Z')
const paused = { ...run, paused_minutes: 0, paused_at: '2026-10-17T10:30:00Z' }
assert.equal(sessionEnd(paused, t0 + 40 * 60_000).toISOString(), '2026-10-17T11:10:00.000Z') // paused 10 min so far
assert.equal(pausedMinutes(paused, t0 + 40 * 60_000), 10)
assert.equal(pausedMinutes({ ...paused, waiting: true }, t0 + 40 * 60_000), 0) // a saved entry isn't "paused"

// --- Bill ---
const bill = S({ gaming_amount: 80, extend_amount: 80, fnb_while: 20, discount: 10, paid_cash: 50, paid_online: 30, paid_deposit: 20, owed: 40 })
assert.equal(sessionTotal(bill), 170)
assert.equal(sessionPaid(bill), 100)
assert.equal(dueOf(bill), 30)

// --- Share out: parts always add up ---
assert.deepEqual(shareOut(200, 3), [66.67, 66.67, 66.66])
assert.equal(sum(shareOut(100, 3)), 100)
assert.equal(sum(shareOut(0, 2)), 0)

// --- Start: one row per timer ---
const two = [{ g: 80, f: 20 }, { g: 80, f: 0 }]
let p = startPayments(two, { pay: 'cash' })
assert.deepEqual(p.map((x) => x.paid_cash), [100, 80])
p = startPayments(two, { pay: 'split', cashPart: 55 })                 // ₹55 cash, rest online
assert.equal(sum(p.map((x) => x.paid_cash)), 55)
assert.equal(sum(p.map((x) => x.paid_online)), 125)
p = startPayments(two, { pay: 'split', cashPart: 999 })                // more cash than the bill → all cash
assert.equal(sum(p.map((x) => x.paid_cash)), 180)
assert.equal(sum(p.map((x) => x.paid_online)), 0)
p = startPayments(two, { pay: 'deposit', fromDep: 150 })               // deposit fills the first timer first
assert.deepEqual(p.map((x) => x.paid_deposit), [100, 50])
p = startPayments(two, { pay: 'due', dueNow: 120 })
assert.deepEqual(p.map((x) => x.owed), [100, 20])
p = startPayments([{ g: 66.67, f: 0 }, { g: 66.67, f: 0 }, { g: 66.66, f: 20 }], { pay: 'booked', booked: 200 })
assert.equal(sum(p.map((x) => x.paid_online)), 200)                    // F&B left to collect at the end
p = startPayments(two, { pay: 'end' })
assert.ok(p.every((x) => x.paid_cash + x.paid_online + x.paid_deposit + x.owed === 0))

// --- End & collect ---
// 17 Oct: 2 h ₹160, first hour paid online ₹80, extend hour put in dues → nothing more to collect at the end.
let e = endBill(S({ gaming_amount: 80, extend_amount: 80, paid_online: 80, owed: 80 }), { mode: 'cash' })
assert.equal(e.due, 0); assert.equal(e.owedBefore, 80)
// Playing from a ₹150 deposit on a ₹160 bill → ₹10 to collect.
e = endBill(S({ gaming_amount: 160 }), { deposit: 150, useDeposit: true, mode: 'online' })
assert.equal(e.fromDep, 150); assert.equal(e.due, 10); assert.equal(e.online, 10)
e = endBill(S({ gaming_amount: 160 }), { deposit: 500, useDeposit: true })   // deposit bigger than the bill
assert.equal(e.fromDep, 160); assert.equal(e.due, 0)
e = endBill(S({ gaming_amount: 160 }), { deposit: 150, useDeposit: false, mode: 'owes' })
assert.equal(e.owed, 160); assert.equal(e.cash + e.online, 0)
e = endBill(S({ gaming_amount: 130 }), { mode: 'split', cashPart: 50 })
assert.equal(e.cash, 50); assert.equal(e.online, 80)
e = endBill(S({ gaming_amount: 130 }), { mode: 'split', cashPart: 500 })      // cash part capped at what's due
assert.equal(e.cash, 130); assert.equal(e.online, 0)
e = endBill(S({ gaming_amount: 80, paid_cash: 100 }), {})                     // overpaid never goes negative
assert.equal(e.due, 0)
e = endBill(S({ gaming_amount: 80 }), { discount: 20 })
assert.equal(e.due, 60)

// --- Collect while playing: dues first ---
let c = collectSplit(S({ gaming_amount: 160, owed: 160 }), 160)          // started on "Due", paid in full later
assert.deepEqual(c, { due: 160, value: 160, fromDues: 160 })
c = collectSplit(S({ gaming_amount: 160, extend_amount: 50, owed: 50 }), 100)
assert.deepEqual(c, { due: 210, value: 100, fromDues: 50 })
c = collectSplit(S({ gaming_amount: 80 }), 500)                           // never more than is due
assert.equal(c.value, 80)

// --- Deposits: balance per customer (mobile, else name), carried until used ---
assert.equal(customerKey('Test One', '+91 98000 00001'), '9800000001')
assert.equal(customerKey('Test One', ''), 'test one')
const deps = [
  { customer_name: 'TEST ONE', customer_phone: '9800000001', kind: 'add', amount: 150 },
  { customer_name: 'TEST ONE', customer_phone: '9800000001', kind: 'use', amount: 80 },
  { customer_name: 'Test Two', customer_phone: null, kind: 'add', amount: 100 },
]
assert.deepEqual(depositBalances(deps).map((r) => [r.name, r.balance]), [['TEST ONE', 70], ['Test Two', 100]])
assert.equal(balanceFor(deps, 'Test One', '98000 00001').balance, 70)
assert.equal(balanceFor(deps, 'test two', '').balance, 100)               // name only
assert.equal(balanceFor([...deps, { customer_name: 'TEST ONE', customer_phone: '9800000001', kind: 'use', amount: 70 }], 'TEST ONE', '9800000001'), undefined)

// --- Dues ---
const dues = [
  { customer_name: 'Test One', customer_phone: '9800000001', owed: 80, note: 'Due: extend 1h ₹80' },
  { customer_name: 'TEST ONE', customer_phone: '9800000001', owed: 30, gaming_amount: 30 },
  { customer_name: 'Test Two', customer_phone: null, owed: 50, fnb_while: 50 },
]
assert.deepEqual(duesByCustomer(dues).map((d) => [d.key, d.total, d.sessions.length]), [['9800000001', 110, 2], ['test two', 50, 1]])
assert.equal(dueReason(dues[0]), 'extend 1h ₹80')
assert.equal(dueReason(dues[1]), 'game')
assert.equal(dueReason({ note: 'Due: game ₹30 · From X’s deposit ₹20 · Due: extend 30 min ₹50' }), 'game ₹30 · extend 30 min ₹50')

// --- One day's money: a deposit counts the day it's paid, not again when it's used ---
const day = new Date('2026-10-17T00:00:00')
const at = (h) => new Date(day.getTime() + h * 3_600_000).toISOString()
const t = dayTotals({
  sessions: [
    S({ started_at: at(13), status: 'closed', minutes: 120, gaming_amount: 80, extend_amount: 80, paid_online: 80, paid_deposit: 80 }),
    S({ started_at: at(14), status: 'closed', minutes: 120, gaming_amount: 160, paid_online: 80, paid_deposit: 70 }),
    S({ started_at: at(15), status: 'running', minutes: 60, gaming_amount: 80, paid_cash: 80, fnb_before: 20 }),
  ],
  cash: [{ kind: 'open', amount: 500 }, { kind: 'out', amount: 120 }, { kind: 'in', amount: 30 }],
  advances: [{ advance_mode: 'online', advance_paid: 100 }],
  deposits: [
    { kind: 'add', amount: 150, mode: 'online', created_at: at(13) },
    { kind: 'use', amount: 80, created_at: at(16) }, { kind: 'use', amount: 70, created_at: at(16) },
    { kind: 'add', amount: 300, mode: 'cash', created_at: at(-5) },          // yesterday: not today's money
  ],
  duesPaid: [{ amount: 10, mode: 'online', created_at: at(16) }, { amount: 60, mode: 'cash', created_at: at(12) }],
}, day)
assert.equal(t.online, 80 + 80 + 100 + 150 + 10)
assert.equal(t.cash, 80 + 60)
assert.equal(t.deposits, 150)
assert.equal(t.duesIn, 70)
assert.equal(t.sessions, 2)
assert.equal(t.minutes, 240)
assert.equal(t.fnb, 20)
assert.equal(t.drawer, 500 + 140 + 30 - 120)

// A deposit returned (₹100 in, ₹50 used, ₹50 back) lowers the balance and is money out that day.
const back = [
  { customer_name: 'Test Three', customer_phone: '9800000003', kind: 'add', amount: 100, mode: 'cash', created_at: at(10) },
  { customer_name: 'Test Three', customer_phone: '9800000003', kind: 'use', amount: 50, created_at: at(11) },
  { customer_name: 'Test Three', customer_phone: '9800000003', kind: 'refund', amount: 50, mode: 'cash', created_at: at(12) },
]
assert.equal(balanceFor(back, 'Test Three', '9800000003'), undefined)        // nothing left
const t2 = dayTotals({ sessions: [], cash: [], advances: [], deposits: back }, day)
assert.equal(t2.cash, 50); assert.equal(t2.deposits, 100); assert.equal(t2.refunds, 50)

// F&B / Extend split: cash part capped, rest online
assert.deepEqual(cashOnline(100, 40), { cash: 40, online: 60 })
assert.deepEqual(cashOnline(100, 250), { cash: 100, online: 0 })
assert.deepEqual(cashOnline(100, ''), { cash: 0, online: 100 })

// + Book advance always comes off first; the payment choice covers the rest (Amit: ₹130 bill, ₹80 advance, rest cash)
assert.deepEqual(startPayments([{ g: 130, f: 0 }], { pay: 'cash', advance: 80 }), [{ paid_cash: 50, paid_online: 0, paid_deposit: 80, owed: 0 }])
// two controllers, ₹200 advance covers both, nothing else paid
assert.deepEqual(startPayments([{ g: 100, f: 0 }, { g: 100, f: 0 }], { pay: 'online', advance: 200 }).map((x) => [x.paid_online, x.paid_deposit]), [[0, 100], [0, 100]])
// advance + split of the rest
const sp = startPayments([{ g: 160, f: 20 }], { pay: 'split', cashPart: 30, advance: 100 })
assert.equal(sp[0].paid_cash + sp[0].paid_online + sp[0].paid_deposit, 180); assert.equal(sp[0].paid_cash, 30)

// membership paid: money in on the day it was paid, only once confirmed
const mday = new Date(2026, 10, 3), mAt = new Date(2026, 10, 3, 12).toISOString()
const mt = dayTotals({ sessions: [], cash: [], advances: [], memberships: [{ status: 'active', amount: 750, pay_mode: 'online', created_at: mAt }, { status: 'requested', amount: 1500, created_at: mAt }, { status: 'active', amount: 300, pay_mode: 'cash', created_at: mAt }] }, mday)
assert.equal(mt.online, 750); assert.equal(mt.cash, 300); assert.equal(mt.members, 1050)

// memberships: matched by mobile (or name), right kind, minutes left, not ended; minutes covered in order
const mems = [{ id: 'a', status: 'active', kind: 'PC', name: 'Test Ray', phone: '9800000077', left_minutes: 120, ends_on: '2026-11-30' },
  { id: 'b', status: 'active', kind: 'PS', name: 'Test Ray', phone: '9800000077', left_minutes: 0, ends_on: '2026-11-30' }]
assert.equal(memberFor(mems, 'Ray', '98000 00077', 'PC', '2026-11-03').id, 'a')
assert.equal(memberFor(mems, 'Test Ray', '', 'PC', '2026-11-03').id, 'a')
assert.equal(memberFor(mems, 'Test Ray', '9800000077', 'PS', '2026-11-03'), null)     // no minutes left
assert.equal(memberFor(mems, 'Test Ray', '9800000077', 'PC', '2026-12-01'), null)     // ended
assert.equal(memberFor(mems, 'Walk-in', '', 'PC', '2026-11-03'), null)
assert.deepEqual(memberCover([60, 60, 60], 150), [60, 60, 30])

console.log('money rules: all good')

// Owner, 29 Nov: group prices (rate posters) — PS5 per head / duo / trio / squad, PC packs.
{
  const r = [
    { kind: 'PS', minutes: 30, price: 60 }, { kind: 'PS', minutes: 60, price: 100 }, { kind: 'PS', minutes: 240, price: 320 }, { kind: 'PS', minutes: 480, price: 600 },
    { kind: 'PS', minutes: 60, price: 150, players: 2 }, { kind: 'PS', minutes: 240, price: 560, players: 2 }, { kind: 'PS', minutes: 480, price: 1000, players: 2 },
    { kind: 'PS', minutes: 60, price: 300, players: 4 }, { kind: 'PS', minutes: 240, price: 1100, players: 4 },
    { kind: 'PC', minutes: 30, price: 50 }, { kind: 'PC', minutes: 60, price: 80 }, { kind: 'PC', minutes: 240, price: 240 }, { kind: 'PC', minutes: 600, price: 500 },
  ]
  const eq = (a, b, what) => { if (a !== b) { console.error('FAIL', what, a, '!=', b); process.exitCode = 1 } }
  eq(priceFor(r, 'PS', 60, false, 1), 100, 'PS 1h single')
  eq(priceFor(r, 'PS', 240, false, 1), 320, 'PS 4h single')
  eq(priceFor(r, 'PS', 60, false, 2), 150, 'PS 1h duo')
  eq(priceFor(r, 'PS', 90, false, 2), 270, 'PS 1.5h duo = duo 1h + 2 × 30 min')
  eq(priceFor(r, 'PS', 480, false, 2), 1000, 'PS 8h duo')
  eq(priceFor(r, 'PS', 60, false, 3), 300, 'PS 1h trio with no trio items = 3 × per head')
  eq(priceFor(r, 'PS', 240, false, 4), 1100, 'PS 4h squad')
  eq(priceFor(r, 'PC', 300, false), 320, 'PC 5h = 4h pack + 1h')
  eq(priceFor(r, 'PC', 600, false), 500, 'PC 10h pack')
  console.log('group prices: all good')
}

{ // event hour packs (owner, 30 Nov: normal 4h ₹400 / 8h ₹650, happy 4h ₹320 / 8h ₹500; first ₹200 + ₹100, happy ₹150 + ₹80)
  const { eventHoursPrice } = await import('./money.js')
  const packs = [{ hours: 4, price: 400, happy_price: 320 }, { hours: 8, price: 650, happy_price: 500 }]
  const normal = { 1: 200, 2: 300, 3: 400, 4: 400, 5: 500, 8: 650, 9: 750, 10: 850, 12: 1050 }
  for (const [h, v] of Object.entries(normal)) { const got = eventHoursPrice(200, 100, Number(h), packs); if (got !== v) throw new Error(`normal ${h}h = ${got}, want ${v}`) }
  const happy = { 1: 150, 3: 310, 4: 320, 5: 400, 8: 500, 9: 580, 12: 820 }
  for (const [h, v] of Object.entries(happy)) { const got = eventHoursPrice(150, 80, Number(h), packs, true); if (got !== v) throw new Error(`happy ${h}h = ${got}, want ${v}`) }
  if (eventHoursPrice(150, 80, 4, [{ hours: 4, price: 400 }], true) !== 390) throw new Error('happy with no happy_price uses the normal pack price only if cheaper')
  if (eventHoursPrice(200, 100, 3, []) !== 400) throw new Error('no packs')
  console.log('event packs: all good')
}

{ // member / hour-pack time given back when ended early (owner, 30 Nov)
  const { memberGiveBack } = await import('./money.js')
  const t0 = Date.parse('2026-11-30T12:00:00Z'), M = 60_000
  const s = { membership_id: 'm', member_minutes: 600, minutes: 600, started_at: new Date(t0).toISOString(), paused_minutes: 0 }
  let r = memberGiveBack(s, t0 + 300 * M); if (r.played !== 300 || r.back !== 300) throw new Error(`5h of 10h: ${JSON.stringify(r)}`)
  r = memberGiveBack({ ...s, paused_minutes: 30 }, t0 + 330 * M); if (r.back !== 300) throw new Error(`pause not counted: ${JSON.stringify(r)}`)
  r = memberGiveBack({ ...s, member_minutes: 240 }, t0 + 300 * M); if (r.back !== 240) throw new Error(`back capped at covered: ${JSON.stringify(r)}`)
  r = memberGiveBack(s, t0 + 700 * M); if (r.back !== 0) throw new Error('ended after time up gives nothing back')
  r = memberGiveBack({ ...s, membership_id: null }, t0 + 60 * M); if (r.back !== 0) throw new Error('not a member')
  console.log('member give-back: all good')
}

{
  const { dayTotals, advanceModeLabel } = await import('./money.js')
  const day = new Date('2026-12-09T00:00:00')
  const t = dayTotals({ sessions: [], cash: [], advances: [{ advance_paid: 300, advance_mode: 'split', advance_cash: 100 }, { advance_paid: 200, advance_mode: 'online' }, { advance_paid: 50, advance_mode: 'cash' }] }, day)
  if (t.cash !== 150 || t.online !== 400) throw new Error(`split advance: cash ${t.cash} online ${t.online}`)
  if (advanceModeLabel({ advance_paid: 300, advance_mode: 'split', advance_cash: 100 }) !== '₹100 cash + ₹200 online') throw new Error('split label')
  console.log('event cash + online: all good')
}

{
  const { eventPrepaid } = await import('./money.js')
  if (eventPrepaid({ event_booking_id: 'x', note: 'GTA VI launch · ₹1,200 advance paid when booking' }) !== 1200) throw new Error('eventPrepaid')
  if (eventPrepaid({ note: '₹200 advance paid when booking' }) !== 0) throw new Error('eventPrepaid no event')
  console.log('event prepaid: all good')
}

{
  const { dayTotals } = await import('./money.js')
  const t = dayTotals({ sessions: [], cash: [], advances: [{ advance_paid: 300, advance_mode: 'due' }, { advance_paid: 200, advance_mode: 'deposit' }, { advance_paid: 50, advance_mode: 'cash' }] }, new Date('2026-12-12T00:00:00'))
  if (t.cash !== 50 || t.online !== 0) throw new Error(`due / deposit event bookings counted as money: ${t.cash} ${t.online}`)
  console.log('event due / deposit: all good')
}

{
  const { priceFor } = await import('./money.js')
  const ps = [[30, 60, 1], [60, 100, 1], [240, 320, 1], [60, 150, 2], [240, 560, 2]].map(([minutes, price, players]) => ({ kind: 'PS', minutes, price, players, happy: false }))
  const got = priceFor(ps, 'PS', 210, false, 2)
  if (got !== 570) throw new Error(`duo 3h30 = ${got}, want 570 (no 4h pack for 3h30)`)
  if (priceFor(ps, 'PS', 240, false, 2) !== 560) throw new Error('duo 4h = pack 560')
  if (priceFor(ps, 'PS', 30, false, 2) !== 120) throw new Error('duo 30 min = 2 × 60')
  if (priceFor(ps, 'PS', 45, false, 1) !== 100) throw new Error('45 min (no exact mix) falls back to covering: 1h ₹100')
  console.log('exact mix (no pack overshoot): all good')
}
