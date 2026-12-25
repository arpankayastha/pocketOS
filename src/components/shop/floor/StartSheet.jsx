import { useState } from 'react'
import { supabase } from '../../../lib/supabase'
import { advanceModeLabel, balanceFor, customerKey, eventHoursPrice, duesByCustomer, hoursLabel2, memberCover, memberFor, DURATIONS, durLabel, inr, priceFor, rs, shareOut, startPayments, timeLabel } from '../../../lib/shop'
import { Chips, Sheet, SumRow } from '../ui'
import { UpiQrButton } from '../UpiQr'
import CustomerFields from '../CustomerFields'
import { depLabel, FNB, useDepositPick } from './common'

const GROUP_NAMES = { 2: 'duo', 3: 'trio', 4: 'squad' }

// Start one PC, or one or more PS5 controllers together (each controller = one customer, one timer, priced
// per head). A booking's amount is split across its controllers as already paid online.
export function StartSheet({ system: first, seats, freeOf, systems, booking, memberLock = null, eventBooking = null, next = null, dues, deposits = [], members = [], rates, settings, happy, householdId, onClose, onDone, breaks = [], onResumeBreak = null }) {
  // Owner: "booked PC2 but sat at PC4" — any free system of the same kind can be picked here.
  const [system, setSystem] = useState(first)
  const free = freeOf(system)
  const others = systems.filter((x) => x.kind === first.kind && freeOf(x).length > 0)
  const [picked, setPicked] = useState(seats || [free[0]])
  const [cashPart, setCashPart] = useState('')
  // Owner, 11 Nov: a GTA VI (event) booking's Arrived opens this sheet — the event's price (first hour, then each
  // extra hour; any part-hour at the normal rate card), never happy hours, and the advance paid when booking off.
  const evb = eventBooking?.b, ev = eventBooking?.ev
  const evMins = evb ? (evb.hours || 1) * ev.slot_minutes : 0
  const [name, setName] = useState(booking?.customer_name || evb?.customer_name || memberLock?.name || '')
  const [phone, setPhone] = useState(booking?.customer_phone || evb?.customer_phone || memberLock?.phone || '')
  const [mins, setMins] = useState(booking?.minutes || evMins || 60)
  const [fnb, setFnb] = useState(0)
  const [fnbOther, setFnbOther] = useState('') // owner: type any F&B amount, not only the chips
  // PS5: a name for each extra controller (owner, 14 Oct), keyed by controller. A booking's "With: A, B" note (website
  // group booking, or + Book's optional player names — owner, 25 Dec) fills controllers 2 and 3.
  const [names, setNames] = useState(() => {
    const m = /With:\s*([^·]+)/.exec(booking?.note || '')
    const list = m ? m[1].split(',').map((x) => x.replace(/[\d+\s]+$/, '').trim()).filter(Boolean) : []
    const seatsIn = seats || []
    return Object.fromEntries(list.slice(0, Math.max(0, seatsIn.length - 1)).map((n, i) => [seatsIn[i + 1], n]))
  })
  const online = booking && booking.source !== 'counter' // online bookings are paid in full by UPI
  // Owner, 19 + 22 Oct: a + Book advance is the customer's deposit — it's always taken off this bill at Start
  // (staff used to mark the full bill paid and the advance was counted twice); Payment only covers the rest.
  const advance = booking && !online ? Number(booking.paid) || 0 : 0
  const advDep = advance > 0 ? balanceFor(deposits, booking.customer_name, booking.customer_phone) : null
  const [payPick, setPay] = useState(online ? 'booked' : 'end')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const multi = (system.seats || 1) > 1
  const count = picked.length
  const happyNow = evb ? (ev.happy_first_price != null && happy) : happy
  const each = priceFor(rates, system.kind, mins, happyNow)
  const bookedSame = booking && !memberLock && mins === booking.minutes && count === (booking.players || 1)
  // Membership hours (owner, 3 Nov): a member's time comes off their plan first; only time past it is charged.
  // Owner, 3 Nov: a friend can play on a member's hours, like a shared deposit — "Use a membership" + whose.
  // Owner, 4 Nov ("employee galati na kare"): a member's entry starts only from Slots → Members (memberLock) — same
  // sheet, the plan already picked and no Payment choice (time past the plan and F&B are collected at End).
  // A normal Start never uses a membership; it only warns when the name / mobile belongs to a member.
  const own = !online && !memberLock && !evb ? memberFor(members, name, phone, system.kind) : null
  const member = memberLock
  const friendMember = !!member && customerKey(name, null) !== customerKey(member.name, null)
  const useMember = !!member
  const cover = member && useMember && !bookedSame ? memberCover(picked.map(() => mins), member.left_minutes) : picked.map(() => 0)
  // Owner, 29 Nov: several PS5 controllers started together pay the duo / trio / squad price, shared across them.
  const groupRows = !member && count > 1 ? shareOut(priceFor(rates, system.kind, mins, happyNow, count), count) : null
  const gameRows = groupRows || picked.map((_, i) => (cover[i] ? (mins > cover[i] ? priceFor(rates, system.kind, mins - cover[i], happy) : 0) : each))
  const covered = cover.reduce((a, c) => a + c, 0)
  // Owner, 11 Nov: on happy days the event's happy prices (GTA VI ₹150 + ₹80/hr) and a part-hour at the happy rate card.
  const evHappy = !!evb && ev.happy_first_price != null && happy
  const evGame = (m) => {
    const slots = Math.floor(m / ev.slot_minutes), rest = m - slots * ev.slot_minutes
    const first = Number(evHappy ? ev.happy_first_price : ev.first_hour_price ?? ev.price) || 0
    const next = Number(evHappy ? ev.happy_next_price ?? ev.next_hour_price ?? ev.price : ev.next_hour_price ?? ev.price) || 0
    return (slots > 0 ? eventHoursPrice(first, next, slots, ev.hour_packs, !!happy) : 0) + (rest > 0 ? (slots > 0 ? priceFor(rates, system.kind, rest, evHappy) : first) : 0)
  }
  // Owner, 1 Dec: GTA VI with a friend on one controller = the event's friend price per hour (any part-hour pro rata by the hour).
  const evFriend = !!evb?.with_friend && ev.friend_price != null
  const evCalc = (m) => evFriend ? Math.round(Number(ev.friend_price) * m / ev.slot_minutes) : evGame(m) * count
  const evTotal = evb ? (mins === evMins && count === (evb.players || 1) ? Number(evb.amount) : evCalc(mins)) : 0
  const evAdv = evb && evb.payment_ok !== false ? Math.min(Number(evb.advance_paid) || 0, evTotal) : 0
  const gaming = evb ? evTotal - evAdv : bookedSame ? Number(booking.amount) : gameRows.reduce((a, g) => a + g, 0)
  const bill = gaming + fnb
  const advUse = advDep ? Math.min(advance, advDep.balance, bill) : 0
  const total = bill - advUse // what the Payment choice covers
  const prepaid = advUse > 0 || evAdv > 0 // booking advance / event payment already covers part of the bill
  const pay = prepaid && total <= 0 ? 'end' : payPick // fully paid by the advance → nothing to pick
  const key = customerKey(name, phone)
  const owes = key.length > 2 ? duesByCustomer(dues).find((d) => d.key === key) : null
  // Owner, 14 Oct: regulars play on dues (pay days later) or from their deposit.
  const pick = useDepositPick(deposits, name, phone)
  // With an advance taken, "From deposit" is only what's left in the same customer's deposit (one deposit per Start).
  const advLeft = advDep ? { ...advDep, balance: advDep.balance - advUse } : null
  const anyDep = advUse > 0 ? advLeft.balance > 0.5 : pick.any
  const ownDep = advUse > 0 ? advLeft : pick.own
  const dep = advUse > 0 ? advLeft : pick.dep
  const friend = advUse > 0 ? false : pick.friend
  const depPicker = advUse > 0 ? null : pick.picker
  const [part, setPart] = useState('') // owner, 15 Oct: type how much goes to dues / comes from the deposit; the rest at the end
  const partOf = (max) => (part === '' ? max : Math.min(max, Number(part) || 0))
  const fromDep = pay === 'deposit' && dep ? partOf(Math.min(dep.balance, total)) : 0
  const dueNow = pay === 'due' ? partOf(total) : 0
  const toggle = (n) => setPicked((p) => (p.includes(n) ? (p.length > 1 ? p.filter((x) => x !== n) : p) : [...p, n].sort()))

  // later = the owner's "details first": the entry holds the PC, its clock starts from the row's ▶ Start timer.
  async function save(later = false) {
    if (pay === 'due' && name.trim().length < 2) { setError('Add the customer’s name to keep it as dues.'); return }
    setBusy(true); setError(null)
    const t0 = new Date().toISOString()
    // A booking's amount and the cash part are shared across the timers so they add up exactly (money.js).
    const games = evb ? shareOut(evTotal - evAdv, count) : bookedSame ? shareOut(Number(booking.amount), count) : gameRows
    const pays = startPayments(picked.map((_, i) => ({ g: games[i], f: i === 0 ? fnb : 0 })), { pay, cashPart, fromDep, dueNow, advance: advUse, booked: pay === 'booked' ? Number(booking.amount) : 0 })
    const rows = picked.map((seat, i) => {
      const g = games[i], f = i === 0 ? fnb : 0
      const { paid_cash, paid_online, paid_deposit: d, owed: o } = pays[i]
      return {
        household_id: householdId, system_id: system.id, system_name: system.name, seat,
        customer_name: i > 0 && (names[seat] || '').trim() ? names[seat].trim() : (name.trim() || 'Walk-in') + (count > 1 ? ` (${i + 1}/${count})` : ''), customer_phone: phone.trim() || null,
        base_minutes: mins, minutes: mins, gaming_amount: g, fnb_before: f, players: 1, happy: happyNow, booking_id: booking?.id || null, event_booking_id: evb?.id || null,
        paid_cash, paid_online,
        membership_id: cover[i] ? member.id : null, member_minutes: cover[i],
        owed: o, paid_deposit: d, note: [cover[i] && `Membership ${member.plan_name}${friendMember ? ` (${member.name}’s)` : ''}: ${hoursLabel2(cover[i])}`, o && `Due: ${f ? `game + F&B` : 'game'} ${inr(o)}`, d && friend && `From ${dep.name}’s deposit ${inr(d)}`, i === 0 && advUse > 0 && `Booking advance ${inr(advUse)} from deposit`, i === 0 && evb && `${ev.name}${evFriend ? ` · with ${evb.friend_name || 'a friend'}` : ''}${evAdv ? ` · ${inr(evAdv)} advance paid when booking` : ''}`].filter(Boolean).join(' · ') || null,
        ...(later ? { waiting: true, paused_at: t0 } : {}),
      }
    })
    // One call: the timers, the deposit each one uses and the booking marked arrived (rpc shop_start_sessions).
    const { error } = await supabase.rpc('shop_start_sessions', { p_rows: rows, p_booking: booking?.id || null, p_deposit: dep ? { name: dep.name, phone: dep.phone || null } : null })
    setBusy(false)
    if (error) { setError(error.code === '23505' ? (multi ? `Another controller on ${system.name} can’t start until the database update for controllers is approved. Start one at a time for now.` : `${system.name} is already running.`) : error.message); return }
    const where = `${system.name}${multi ? ` · controller${count > 1 ? 's' : ''} ${picked.join(', ')}` : ''}`
    onDone(later ? `${where} saved for ${name.trim() || 'walk-in'} · press ▶ Start timer when they sit down`
      : `${where} started for ${name.trim() || 'walk-in'} · ends ${timeLabel(new Date(Date.now() + mins * 60_000))}`)
  }

  return (
    <Sheet title={`${system.name} · ${evb ? ev.name : member ? `★ ${member.name}` : 'new customer'}`} sub={`${durLabel(mins)}${happyNow ? ' · happy hours' : ''} · save now, start the clock when they sit down`} onClose={onClose} onSubmit={() => save(true)}>
      {error && <div className="alert error">{error}</div>}
      {others.length > 1 && (<>
        <div className="caps muted">{first.kind === 'PS' ? 'Console' : 'PC'} · where they sit</div>
        <Chips scroll options={others.map((x) => [x.id, x.name])} value={system.id} onChange={(id) => { const x = others.find((o) => o.id === id); setSystem(x); setPicked(freeOf(x).slice(0, Math.max(1, picked.length))) }} />
      </>)}
      {multi && !ev?.single_player && (<>
        <div className="caps muted">Controllers · one customer each, charged per head</div>
        <div className="chips">{free.map((n) => <button type="button" key={n} className={`chip chip-btn ${picked.includes(n) ? 'on' : ''}`} onClick={() => toggle(n)}>🎮 {n}</button>)}</div>
      </>)}
      <CustomerFields householdId={householdId} name={name} setName={setName} phone={phone} setPhone={setPhone} />
      {count > 1 && picked.slice(1).map((seat) => (
        <label key={seat}>Controller {seat} · player name<input value={names[seat] || ''} onChange={(e) => setNames({ ...names, [seat]: e.target.value })} placeholder={`Optional · else ${(name.trim() || 'Walk-in')} (${picked.indexOf(seat) + 1}/${count})`} /></label>
      ))}
      {/* Owner, 23 Dec: "2 ghante baad aaye to naam dalne pe 8 hour ka remaining select kar sake" — a customer on break
          (Slots → Break time) is offered their remaining time here instead of a new entry. */}
      {(() => {
        const key = customerKey(name, phone)
        const b = onResumeBreak && name.trim().length >= 2 && breaks.find((s) => (s.system_name?.startsWith('PS') ? 'PS' : 'PC') === system.kind
          && (customerKey(s.customer_name, s.customer_phone) === key || s.customer_name.trim().toLowerCase() === name.trim().toLowerCase()))
        if (!b) return null
        const left = Math.max(0, Math.round((new Date(b.started_at).getTime() + (Number(b.minutes) + Number(b.paused_minutes || 0)) * 60_000 - new Date(b.paused_at).getTime()) / 60_000))
        return (
          <div className="gx-box">
            <div><b>{b.customer_name} is on break</b> · {durLabel(left)} left of their {durLabel(b.minutes)} (was on {b.system_name})</div>
            <button type="button" className="btn primary block" style={{ marginTop: 8 }} onClick={() => onResumeBreak(b, system, picked[0])}>Continue their {durLabel(left)} on {system.name}{(system.seats || 1) > 1 ? ` · C${picked[0]}` : ''}</button>
            <div className="muted small" style={{ marginTop: 6 }}>Already paid · valid today only · or start a new entry below.</div>
          </div>
        )
      })()}
      {owes && <div className="alert error" style={{ margin: 0 }}>{owes.name} owes {rs(owes.total)} from before · collect it in Cash → Customer dues</div>}
      <div className="caps muted">Time</div>
      {next && !booking && !eventBooking && Date.now() + mins * 60_000 > new Date(next.starts_at).getTime() && (
        <div className="alert error" style={{ margin: 0 }}>{system.name} is booked at {timeLabel(next.starts_at)} ({next.customer_name}{next.ev ? ` · ${next.ev}` : ''}) — {durLabel(mins)} from now runs into it. Pick a shorter time.</div>
      )}
      <Chips options={DURATIONS.map((m) => [m, durLabel(m)])} value={mins} onChange={setMins} />
      <div className="caps muted">F&amp;B before gaming</div>
      <Chips scroll options={FNB} value={fnbOther ? null : fnb} onChange={(v) => { setFnb(v); setFnbOther('') }} />
      <input className="gx-other" inputMode="numeric" value={fnbOther} placeholder="Other amount ₹"
        onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 5); setFnbOther(v); setFnb(Number(v) || 0) }} />
      {own && <div className="alert error" style={{ margin: 0 }}>★ {own.name} has a {own.plan_name} membership ({hoursLabel2(own.left_minutes)} left). To use it, Cancel and start from Slots → Members → {own.name}.</div>}
      {member ? (
        <div className="gx-box member-box">
          <b>★ Paid from {friendMember ? `${member.name}’s ` : ''}{member.plan_name} membership</b>
          <div className="small muted">{hoursLabel2(covered)} from the plan · {hoursLabel2(member.left_minutes - covered)} left after{covered < mins * count || fnb > 0 ? ` · ${rs(bill)} (${[covered < mins * count && `${hoursLabel2(mins * count - covered)} over the plan`, fnb > 0 && 'F&B'].filter(Boolean).join(' + ')}) collected at End` : ' · nothing to pay'}</div>
        </div>
      ) : (<>
      <div className="caps muted">Payment</div>
      {advUse > 0 && <div className="small"><b className="pos">{rs(advUse)} advance</b> <span className="muted">paid when booking · taken off this bill automatically.{total > 0 ? ` Pick how the rest ${rs(total)} is paid.` : ''}</span></div>}
      {advance > 0 && !advUse && <div className="small muted">The {rs(advance)} booking advance isn’t in {booking.customer_name}’s deposit any more, so it can’t be taken off.</div>}
      {/* Owner, 6 Nov: a booking already paid by its advance shows no Payment choice until F&B (or more time) is added. */}
      {prepaid && total <= 0 ? <div className="small pos"><b>✓ Fully paid when booking</b> · nothing to collect now. Add F&amp;B or more time and the payment choice appears.</div> : (<>
      <Chips options={[...(online ? [['booked', `Paid online · ${rs(booking.amount)}`]] : []), ['end', 'At the end'], ['cash', 'Paid now · cash'], ['online', 'Paid now · online'], ['split', 'Cash + online'], ['due', 'Due · pays later'], ...(anyDep ? [['deposit', depLabel(ownDep)]] : [])]} value={pay} onChange={(v) => { setPay(v); setPart('') }} />
      {pay === 'deposit' && depPicker}
      {(pay === 'due' || (pay === 'deposit' && dep)) && <label>{pay === 'due' ? 'Amount into dues' : 'Amount from deposit'} (₹)<input inputMode="numeric" value={part} onChange={(e) => setPart(e.target.value.replace(/\D/g, ''))} placeholder={`${rs(pay === 'due' ? total : Math.min(dep.balance, total))} · all`} /></label>}
      {pay === 'due' && <div className="small muted">{rs(dueNow)} goes into Cash → Customer dues under {name.trim() || 'their name'}{total > dueNow ? ` · ${rs(total - dueNow)} to collect at the end` : ''}.</div>}
      {pay === 'deposit' && dep && <div className="small muted">{rs(fromDep)} from {dep.name}’s deposit{total > fromDep ? ` · ${rs(total - fromDep)} to collect at the end` : ''} · {rs(dep.balance - fromDep)} left after.</div>}
      {pay === 'split' && <label>Cash part<input inputMode="numeric" value={cashPart} onChange={(e) => setCashPart(e.target.value.replace(/\D/g, ''))} placeholder={`of ${rs(total)} — rest is online`} /></label>}
      {(pay === 'online' || pay === 'split') && <UpiQrButton settings={settings} amount={pay === 'split' ? Math.max(0, total - (Number(cashPart) || 0)) : total} note={`${system.name} · ${name.trim() || 'Walk-in'}`} />}
      </>)}
      </>)}
      <div className="gx-box">
        {evb ? (<>
          <SumRow label={`${ev.name} · ${durLabel(mins)}${evFriend ? ` · with ${evb.friend_name || 'a friend'}` : count > 1 ? ` × ${count}` : ''}${evHappy && !evFriend ? ' · happy day' : ''}`} value={rs(evTotal)} />
          {evAdv > 0 && <SumRow label={`Advance paid when booking (${advanceModeLabel(evb, rs) || 'paid'})`} value={`−${rs(evAdv)}`} />}
        </>) : <SumRow label={`Gaming · ${durLabel(mins)}${count > 1 ? (groupRows ? ` · ${GROUP_NAMES[count] || `${count} players`}` : ` × ${count}`) : ''}${happy ? ' · happy hours' : ''}`} value={rs(gaming)} />}
        {covered > 0 && <SumRow label={`From ${member.plan_name} membership`} value={hoursLabel2(covered)} />}
        {fnb > 0 && <SumRow label="F&B" value={rs(fnb)} />}
        {advUse > 0 && <SumRow label="Booking advance (from deposit)" value={`−${rs(advUse)}`} />}
        <SumRow strong label={prepaid && total <= 0 ? 'Left to pay' : pay === 'end' ? 'Total so far' : pay === 'booked' ? 'Paid when booking' : pay === 'due' ? 'Into their dues' : pay === 'deposit' ? 'From deposit' : 'Paid now'} value={rs(pay === 'booked' ? Number(booking.amount) : pay === 'deposit' ? fromDep : pay === 'due' ? dueNow : total)} />
        {pay === 'split' && <SumRow label={`Cash ${rs(Math.min(Number(cashPart) || 0, total))} · online`} value={rs(Math.max(0, total - (Number(cashPart) || 0)))} />}
      </div>
      {/* Owner: several customers at once — save each entry first, start the clock when they sit down. */}
      <div className="actions gx-start-actions">
        <button type="button" className="btn ghost" onClick={onClose}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save · start later'}</button>
      </div>
    </Sheet>
  )
}
