// Pure shop money and time rules — no React, no Supabase — so `npm test` can check them in node.
// shop.js re-exports everything here; components keep importing from lib/shop.

// Every half hour up to 5 h, then every hour up to 10 h (owner: 2 h 30 m, 4 h, 5 h; then "up to 10 hours").
export const DURATIONS = [30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 360, 420, 480, 540, 600]
const MIN = 60_000

export const durLabel = (m) => {
  m = Math.max(0, Math.round(m))
  const h = Math.floor(m / 60), r = m % 60
  return h ? `${h}h${r ? ` ${r}m` : ''}` : `${r} min`
}
export const hoursLabel = (m) => `${(m / 60).toFixed(1)} h`
export const timeLabel = (d) => new Date(d).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' }).replace(' ', ' ')
export const dayLabel = (d) => new Date(d).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
export const dayStart = (d = new Date()) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x }
export const addDays = (d, n) => { const x = new Date(d); x.setDate(x.getDate() + n); return x }

// Cheapest way to cover `minutes` with the rate card for this kind of system (e.g. PC: 30 min ₹50,
// 1 hr ₹80 → 90 min = ₹130, 2 hr = ₹160). Covering, not exact: a kind with only a 1-hr rate charges
// 30 min as 1 hr. `happy` uses the happy-hour rates (falls back to normal ones if the kind has none).
// Per head: multiply by the number of players. No rates for the kind → 0.
// Owner, 29 Nov: rate items can be for a group (`players` 2 = duo, 3 = trio, 4 = squad on PS5); a group's price is the
// cheapest mix of its own items and the per-head items × players (duo 1.5 h = duo 1 h + 2 × 30 min). Same rule as
// private.shop_price_n in the database.
export function priceFor(rates, kind, minutes, happy = false, players = 1) {
  const np = Math.max(1, players || 1)
  const pick = (h) => rates.filter((r) => r.kind === kind && r.minutes > 0 && !!r.happy === !!h && ((r.players || 1) === 1 || (r.players || 1) === np))
  let items = pick(happy)
  if (!items.length && happy) items = pick(false)
  if (!items.length || minutes <= 0) return 0
  const unit = items.map((r) => ({ minutes: r.minutes, price: (r.players || 1) === 1 ? Number(r.price) * np : Number(r.price) }))
  // Owner, 12 Dec ("3h 30m duo = 3 × ₹150 + 2 × ₹60 = ₹570, not ₹560"): items must add up to the time exactly, so an hour
  // pack (4 h ₹560) is used only once the time reaches it. Only when no exact mix exists (an odd time like 45 min) does the
  // cheapest mix that covers the time apply.
  const exact = new Array(minutes + 1).fill(Infinity)
  exact[0] = 0
  for (let m = 1; m <= minutes; m++) {
    for (const it of unit) if (it.minutes <= m) exact[m] = Math.min(exact[m], exact[m - it.minutes] + it.price)
  }
  if (exact[minutes] < Infinity) return exact[minutes]
  const cost = new Array(minutes + 1).fill(Infinity)
  cost[0] = 0
  for (let m = 1; m <= minutes; m++) {
    for (const it of unit) cost[m] = Math.min(cost[m], cost[Math.max(0, m - it.minutes)] + it.price)
  }
  return cost[minutes]
}

// When a session ends: its minutes plus any time it was paused (technical failure). While paused the end keeps
// moving, so the customer never loses time. Same rule as private.session_end in the database.
export function sessionEnd(s, now = Date.now()) {
  const base = new Date(s.started_at).getTime() + (Number(s.minutes) + Number(s.paused_minutes || 0)) * MIN
  return new Date(s.paused_at ? now + (base - new Date(s.paused_at).getTime()) : base)
}
// Minutes a session has been paused so far (owner, 17 Oct: shown next to the end time, which moves by this much).
export const pausedMinutes = (s, now = Date.now()) => Math.round(Number(s.paused_minutes || 0) + (s.paused_at && !s.waiting ? (now - new Date(s.paused_at).getTime()) / MIN : 0))
// The code a customer types on the PC / phone timer (#timer): first 6 characters of the id, like booking codes.
export const shortCode = (id) => String(id || '').replace(/-/g, '').slice(0, 6).toUpperCase()
export const sessionTotal = (s) => Number(s.gaming_amount) + Number(s.extend_amount) + Number(s.fnb_before) + Number(s.fnb_while) - Number(s.discount)
export const sessionPaid = (s) => Number(s.paid_cash) + Number(s.paid_online) + Number(s.paid_deposit || 0)

// Happy hours: full days of the week from shop_settings.happy_days (0 = Sunday; default Wed–Fri).
export const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const isHappyDay = (settings, d = new Date()) => (settings?.happy_days || [3, 4, 5]).includes(new Date(d).getDay())

// Deposits count within the month they were paid (Indian date) and lapse after it.
export const monthStart = (d = new Date()) => { const x = new Date(d); return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-01` }
export const customerKey = (name, phone) => (phone || '').replace(/\D/g, '').slice(-10) || (name || '').trim().toLowerCase()
export function depositBalances(deposits) {
  const m = new Map()
  for (const d of deposits) {
    const k = customerKey(d.customer_name, d.customer_phone)
    const row = m.get(k) || { key: k, name: d.customer_name, phone: d.customer_phone, balance: 0 }
    row.balance += (d.kind === 'add' ? 1 : -1) * Number(d.amount)
    if (d.customer_phone) row.phone = d.customer_phone
    m.set(k, row)
  }
  return [...m.values()].filter((r) => r.balance > 0.5).sort((a, b) => a.name.localeCompare(b.name))
}
export const balanceFor = (deposits, name, phone) => {
  const k = customerKey(name, phone)
  return depositBalances(deposits).find((r) => r.key === k || (!phone && r.name.trim().toLowerCase() === (name || '').trim().toLowerCase()))
}
export const minutesLeft = (s, now = Date.now()) => (sessionEnd(s, now).getTime() - now) / MIN

// What a GTA VI (event) session's customer paid when booking — saved in its note at Start ("… · ₹200 advance paid when
// booking"); the session's own bill holds only the rest (owner, 12 Dec: "usne 200 ka khela, sirf 10 dikha raha").
export const eventPrepaid = (s) => {
  if (!s?.event_booking_id) return 0
  const m = /₹\s?([\d,]+(?:\.\d+)?) advance paid when booking/.exec(s.note || '')
  return m ? Number(m[1].replace(/,/g, '')) : 0
}
// How an event booking was paid when booking, for labels: "cash", "online" or "₹100 cash + ₹200 online".
export const advanceModeLabel = (b, rs = (n) => `₹${Math.round(n)}`) => b?.advance_mode === 'split'
  ? `${rs(Number(b.advance_cash) || 0)} cash + ${rs((Number(b.advance_paid) || 0) - (Number(b.advance_cash) || 0))} online`
  : b?.advance_mode === 'due' ? 'in dues' : b?.advance_mode === 'deposit' ? 'from deposit' : b?.advance_mode || ''
// One day's money from sessions, event advances, deposits paid in, dues paid back and the cash drawer (default: today).
// A deposit is money in on the day it's paid; using it later on a session isn't counted again.
export function dayTotals({ sessions, cash, advances, deposits = [], duesPaid = [], memberships = [] }, from = dayStart()) {
  const t = { cash: 0, online: 0, owed: 0, sessions: 0, fnb: 0, minutes: 0, out: 0, in: 0, open: null, count: null }
  for (const s of sessions) {
    if (new Date(s.started_at) < from) continue
    t.cash += Number(s.paid_cash); t.online += Number(s.paid_online); t.owed += Number(s.owed)
    t.fnb += Number(s.fnb_before) + Number(s.fnb_while)
    if (s.status === 'closed') { t.sessions++; t.minutes += s.minutes }
  }
  for (const b of advances) {
    if (b.advance_mode === 'due' || b.advance_mode === 'deposit') continue // owner, 12 Dec: not money in today (dues later / deposit earlier)
    const p = Number(b.advance_paid) || 0
    // owner, 9 Dec: an event booking paid cash + online — advance_cash is the cash part, the rest is online
    if (b.advance_mode === 'split') { const c = Math.min(p, Number(b.advance_cash) || 0); t.cash += c; t.online += p - c }
    else if (b.advance_mode === 'online') t.online += p; else t.cash += p
  }
  const to = addDays(from, 1)
  for (const d of deposits) {
    if ((d.kind !== 'add' && d.kind !== 'refund') || new Date(d.created_at) < from || new Date(d.created_at) >= to) continue
    // A deposit returned (owner, 19 Oct) is money out that day, from the drawer or online.
    const v = (d.kind === 'refund' ? -1 : 1) * Number(d.amount)
    if (d.mode === 'online') t.online += v; else t.cash += v
    if (d.kind === 'refund') t.refunds = (t.refunds || 0) + Number(d.amount)
    else t.deposits = (t.deposits || 0) + Number(d.amount)
  }
  // Membership plans paid (owner, 3 Nov), on the day the customer paid, once the shop confirmed it.
  for (const m of memberships) {
    if (m.status !== 'active' || new Date(m.created_at) < from || new Date(m.created_at) >= to) continue
    if (m.pay_mode === 'cash') t.cash += Number(m.amount); else t.online += Number(m.amount)
    t.members = (t.members || 0) + Number(m.amount)
  }
  for (const p of duesPaid) {
    if (new Date(p.created_at) < from || new Date(p.created_at) >= to) continue
    if (p.mode === 'online') t.online += Number(p.amount); else t.cash += Number(p.amount)
    t.duesIn = (t.duesIn || 0) + Number(p.amount)
  }
  for (const c of cash) {
    if (c.kind === 'out') t.out += Number(c.amount)
    else if (c.kind === 'in') t.in += Number(c.amount)
    else if (c.kind === 'open' && t.open === null) t.open = c // newest first
    else if (c.kind === 'count' && t.count === null) t.count = c
  }
  t.drawer = Number(t.open?.amount || 0) + t.cash + t.in - t.out
  return t
}

// Open customer dues grouped by customer (same key as deposits), oldest session first.
export function duesByCustomer(dues = []) {
  const m = new Map()
  for (const s of dues) {
    const k = customerKey(s.customer_name, s.customer_phone)
    const row = m.get(k) || { key: k, name: s.customer_name, phone: s.customer_phone, total: 0, sessions: [] }
    row.total += Number(s.owed); row.sessions.push(s)
    if (s.customer_phone) row.phone = s.customer_phone
    m.set(k, row)
  }
  return [...m.values()].sort((a, b) => b.total - a.total)
}
// Rupees for saved text (session notes): never masked, unlike rs() on screen.
export const inr = (n) => `₹${Math.round(Number(n) || 0).toLocaleString('en-IN')}`

// What a session still owes before End & collect: the bill, what's paid, what's already in their dues.
export const dueOf = (s) => Math.max(0, sessionTotal(s) - sessionPaid(s) - Number(s.owed || 0))

// Why a customer owes: the "Due: …" parts of the session note, else the parts of the bill (older dues).
export function dueReason(x) {
  const notes = (x.note || '').split(' · ').filter((t) => t.startsWith('Due:')).map((t) => t.slice(5))
  if (notes.length) return notes.join(' · ')
  return [Number(x.gaming_amount) && 'game', Number(x.extend_amount) && 'extend', (Number(x.fnb_before) + Number(x.fnb_while)) && 'F&B'].filter(Boolean).join(' + ')
}

// Share `total` over n parts in paise so they add up exactly (₹200 over 3 → 66.67, 66.67, 66.66).
export function shareOut(total, n) {
  const p = Math.round(Number(total) * 100), base = Math.floor(p / n)
  return Array.from({ length: n }, (_, i) => (base + (i < p - base * n ? 1 : 0)) / 100)
}

// Start: how each new timer (one per PC / PS5 controller) is paid. items = [{ g, f }] (game, F&B before).
// pay: end | cash | online | split (cash part typed, rest online) | due | deposit | booked (online booking:
// `booked` = what was paid online, shared across the timers; F&B is collected at the end).
// Dues and the deposit fill the first timers first; the split's cash part and a booking's amount add up exactly.
export function startPayments(items, { pay, cashPart = 0, fromDep = 0, dueNow = 0, booked = 0, advance = 0 }) {
  // advance = a + Book advance (their deposit): always taken off first (owner, 22 Oct — it was counted twice when
  // staff marked the full bill paid); the payment choice only covers what's left.
  let advLeft = Math.max(0, Number(advance) || 0)
  const adv = items.map(({ g, f }) => { const a = Math.min(advLeft, g + f); advLeft -= a; return a })
  const total = items.reduce((t, x, i) => t + x.g + x.f - adv[i], 0)
  const cashTotal = pay === 'split' ? Math.min(Math.max(0, Number(cashPart) || 0), total) : 0
  let depLeft = fromDep, dueLeft = dueNow, cashLeft = cashTotal
  const bookedShare = shareOut(booked, items.length)
  return items.map(({ g, f }, i) => {
    const line = g + f - adv[i]
    const c = i === items.length - 1 ? cashLeft : Math.min(cashLeft, Math.round(total ? (line * cashTotal) / total : 0)); cashLeft -= c
    const d = Math.min(depLeft, line); depLeft -= d
    const o = Math.min(dueLeft, line); dueLeft -= o
    return {
      paid_cash: pay === 'cash' ? line : pay === 'split' ? c : 0,
      paid_online: pay === 'online' ? line : pay === 'split' ? line - c : pay === 'booked' ? bookedShare[i] : 0,
      paid_deposit: adv[i] + d, owed: o,
    }
  })
}

// End & collect: what's left after what's paid and what's already in their dues, the deposit used, and how
// the rest is taken (cash / online / split / owes = into their dues).
export function endBill(s, { discount = 0, deposit = 0, useDeposit = false, mode = 'cash', cashPart = 0 } = {}) {
  const total = sessionTotal(s) - discount
  const paid = sessionPaid(s)
  const owedBefore = Number(s.owed || 0)
  const before = Math.max(0, total - paid - owedBefore)
  const fromDep = useDeposit ? Math.min(deposit, before) : 0
  const due = before - fromDep
  const cash = mode === 'cash' ? due : mode === 'split' ? Math.min(due, Number(cashPart) || 0) : 0
  const online = mode === 'online' ? due : mode === 'split' ? due - cash : 0
  const owed = mode === 'owes' ? due : 0
  return { total, paid, owedBefore, before, fromDep, due, cash, online, owed }
}

// Owner, 22 Oct: F&B / Extend paid now partly in cash, the rest online. The cash part is capped at the amount.
export function cashOnline(value, cashPart) {
  const v = Math.max(0, Number(value) || 0), cash = Math.min(v, Math.max(0, Math.round(Number(cashPart) || 0)))
  return { cash, online: v - cash }
}

// Membership hours (owner, 3 Nov: show hours played and what's left with the customer's name).
// The customer's active plan for this kind (PC / PS) with minutes left, matched like deposits (mobile, else name).
export function memberFor(members = [], name, phone, kind, today = new Date().toLocaleDateString('en-CA')) {
  const k = customerKey(name, phone)
  if (!k || k === 'walk-in') return null
  return members.find((m) => m.status === 'active' && m.kind === kind && m.left_minutes > 0 && (!m.ends_on || m.ends_on >= today)
    && (customerKey(m.name, m.phone) === k || customerKey(m.name, null) === k)) || null
}
// Minutes each timer takes from a membership with `left` minutes: in order, until it runs out.
export function memberCover(minutesEach, left) {
  let rest = Math.max(0, left)
  return minutesEach.map((m) => { const c = Math.min(m, rest); rest -= c; return c })
}
export const hoursLabel2 = (min) => { const h = Math.floor(min / 60), m = Math.round(min % 60); return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m` }

// Collect while playing: dues from this session first (lowering owed), then the rest of the bill.
export function collectSplit(s, amount) {
  const owed = Number(s.owed || 0), due = dueOf(s) + owed
  const value = Math.min(Math.max(0, Number(amount) || 0), due)
  return { due, value, fromDues: Math.min(owed, value) }
}

// Event price per head for N hours (owner, 30 Nov: hour packs set per event, a normal and a happy-day price each —
// GTA VI 4h ₹400 / 8h ₹650, happy 4h ₹320 / 8h ₹500). The cheapest of: first + (N−1) × next, or one or more packs
// with any hours left over at next. On happy days a pack's happy_price is used (empty = its normal price).
// Same rule as private.event_amount in SQL.
export function eventHoursPrice(first, next, hours, packs = [], happy = false) {
  const n = Number(next) || 0, H = Math.max(0, Math.floor(hours))
  if (!H) return 0
  const items = (packs || []).map((p) => {
    const pr = happy && p?.happy_price !== '' && p?.happy_price != null ? p.happy_price : p?.price
    return { h: Math.floor(Number(p?.hours)), pr: pr === '' || pr == null ? NaN : Number(pr) }
  }).filter((k) => k.h >= 1 && Number.isFinite(k.pr))
  const g = [0] // g[r] = cheapest r hours after the first block (extra hours at next, or packs)
  for (let r = 1; r <= H; r++) g[r] = Math.min(g[r - 1] + n, ...items.filter((k) => k.h <= r).map((k) => k.pr + g[r - k.h]))
  return Math.min(Number(first) + g[H - 1], ...items.filter((k) => k.h <= H).map((k) => k.pr + g[H - k.h]))
}

// Owner, 30 Nov ("10 hour package, 2 day validity — aaj 5 hour khela, baaki kal"): a member / hour-pack session ended
// early gives its unplayed time back to the plan. Played = from start to now (or the planned end) less pauses;
// the minutes back are taken off member_minutes (never more than the plan covered in this session).
export function memberGiveBack(s, now = Date.now()) {
  const covered = Number(s?.member_minutes || 0)
  if (!s?.membership_id || covered <= 0 || s.waiting) return { played: 0, back: 0 }
  const stop = Math.min(now, sessionEnd(s, now).getTime())
  const played = Math.max(0, Math.floor((stop - new Date(s.started_at).getTime()) / MIN - pausedMinutes(s, now)))
  return { played, back: Math.max(0, Math.min(covered, Number(s.minutes) - played)) }
}
