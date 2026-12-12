import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useDialog } from '../../lib/dialog'
import { RANKS, advanceModeLabel, cashOnline, durLabel, eventHoursPrice, eventImage, isHappyDay, timeLabel, rs } from '../../lib/shop'
import { ActionGrid, ActionSheet, Chips, Sheet, SheetActions, SumRow } from './ui'
import { PhoneIcon, TrashIcon, XIcon } from '../../lib/icons'
import { UpiQrButton } from './UpiQr'
import { useSwipe } from '../../lib/useSwipe'
import { uploadShopImage } from '../../lib/media'
import CustomerFields from './CustomerFields'
import { SplitPay } from './floor/common'
import { downloadCsv } from '../admin/MonthPicker'

// Events with bookable slots — GTA VI launch now, anything later. Everything about an event (dates,
// hours, slot length, how many per slot, price, advance) is set here by the admin; staff book slots
// for walk-ins and phone calls; customers book from the home page (advance by UPI, checked on the Floor).
// Tournaments (Valorant) take entries instead: name, mobile, rank, entry fee.

const ymd = (d) => d.toLocaleDateString('en-CA')
function eventDays(ev) {
  const out = []
  if (!ev.starts_on || !ev.ends_on) return out
  for (let d = new Date(`${ev.starts_on}T00:00`); ymd(d) <= ev.ends_on; d.setDate(d.getDate() + 1)) out.push(ymd(d))
  return out
}
function daySlots(ev, day) {
  const [oh, om] = ev.open_time.split(':').map(Number)
  const [ch, cm] = ev.close_time.split(':').map(Number)
  const start = new Date(`${day}T00:00`); start.setHours(oh, om)
  const end = new Date(`${day}T00:00`); end.setHours(ch, cm)
  if (end <= start) end.setDate(end.getDate() + 1) // closes after midnight
  const out = []
  for (let t = start.getTime(); t + ev.slot_minutes * 60_000 <= end.getTime(); t += ev.slot_minutes * 60_000) out.push(new Date(t))
  return out
}
// Owner's pricing: first hour at the event price, each later hour at the normal price (GTA VI: ₹200 then
// ₹100/hr), per head. Older events without first/next prices charge `price` per slot.
const firstPrice = (ev) => Number(ev.first_hour_price ?? ev.price) || 0
const nextPrice = (ev) => Number(ev.next_hour_price ?? ev.price) || 0
// Owner, 11 Nov: GTA VI on the shop's happy days = its happy prices (₹150 first hour, ₹80 each extra) when set.
const happyOn = (ev, settings, day) => ev.happy_first_price != null && isHappyDay(settings, day)
// Owner, 1 Dec: a single-player event (GTA VI) is one controller per booking; "+ friend" on that controller = friend_price per hour.
const withFriend = (ev, friend) => !!friend && ev.single_player && ev.friend_price != null
const friendTag = (b) => b.with_friend ? <span className="muted"> + {b.friend_name || 'friend'}</span> : b.players > 1 ? <span className="muted"> +{b.players - 1}</span> : ''
const eventPrice = (ev, hours, players = 1, settings, day, friend = false) => {
  if (withFriend(ev, friend)) return Number(ev.friend_price) * hours
  const h = day && happyOn(ev, settings, day)
  const first = h ? Number(ev.happy_first_price) : firstPrice(ev), next = h ? Number(ev.happy_next_price ?? ev.next_hour_price ?? ev.price) || 0 : nextPrice(ev)
  return eventHoursPrice(first, next, hours, ev.hour_packs, !!day && isHappyDay(settings, day)) * players // owner, 30 Nov: hour packs, normal + happy price
}
const covers = (ev, b, t) => { const s0 = new Date(b.slot_start).getTime(); return t >= s0 && t < s0 + (b.hours || 1) * ev.slot_minutes * 60_000 }
const dayChip = (day) => !day ? 'Date TBA' : new Date(`${day}T00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })

export default function Events({ householdId, admin, settings, toast, onArrived }) {
  const dialog = useDialog()
  const [events, setEvents] = useState(null)
  const [eventId, setEventId] = useState(null)
  const [day, setDay] = useState(null)
  const [allBookings, setAllBookings] = useState([]) // cancelled ones too (their paid advance is kept)
  const [evSessions, setEvSessions] = useState([]) // the Slots sessions started from this event's bookings
  const [sheet, setSheet] = useState(null)
  const [error, setError] = useState(null)

  const loadEvents = useCallback(async () => {
    const { data, error } = await supabase.from('shop_events').select('*').eq('household_id', householdId).order('starts_on', { nullsFirst: false }).order('created_at')
    if (error) { setError(error.message); return }
    setEvents(data)
    setEventId((cur) => (data.some((e) => e.id === cur) ? cur : (data.find((e) => e.active && (!e.ends_on || e.ends_on >= ymd(new Date()))) || data[0])?.id || null))
  }, [householdId])
  useEffect(() => { loadEvents() }, [loadEvents])

  const ev = events?.find((e) => e.id === eventId)
  const loadBookings = useCallback(async () => {
    if (!eventId || events?.find((e) => e.id === eventId)?.format === 'tournament') return
    const { data, error } = await supabase.from('shop_event_bookings').select('*').eq('event_id', eventId).order('slot_start')
    if (error) { setError(error.message); return }
    setAllBookings(data)
    const ids = data.map((b) => b.id)
    const { data: ss } = ids.length ? await supabase.from('shop_sessions').select('id, event_booking_id, status, paid_cash, paid_online, paid_deposit, owed, started_at, ended_at').in('event_booking_id', ids) : { data: [] }
    const sids = (ss || []).map((x) => x.id)
    const { data: dp } = sids.length ? await supabase.from('shop_dues_paid').select('session_id, amount').in('session_id', sids) : { data: [] }
    const back = {}; for (const d of dp || []) back[d.session_id] = (back[d.session_id] || 0) + Number(d.amount)
    setEvSessions((ss || []).map((x) => ({ ...x, dues_back: back[x.id] || 0 })))
  }, [eventId, events])
  const bookings = allBookings.filter((b) => b.status !== 'cancelled')
  useEffect(() => { loadBookings() }, [loadBookings])
  useEffect(() => {
    if (!ev) return
    const days = eventDays(ev), today = ymd(new Date())
    setDay((cur) => (days.includes(cur) ? cur : days.find((d) => d >= today) || days[0]))
  }, [ev])

  const allDays = ev ? eventDays(ev) : []
  const di = allDays.indexOf(day)
  const daySwipe = useSwipe({
    ignore: '.gx-scroll',
    onLeft: () => { if (di >= 0 && di < allDays.length - 1) setDay(allDays[di + 1]) },
    onRight: () => { if (di > 0) setDay(allDays[di - 1]) },
  })
  if (events === null) return <div className="card muted small">Loading…</div>

  const slots = ev && day ? daySlots(ev, day) : []
  const totalSlots = ev ? eventDays(ev).reduce((a, d) => a + daySlots(ev, d).length * ev.capacity, 0) : 0
  const advance = bookings.reduce((a, b) => a + (b.advance_mode === 'due' ? 0 : Number(b.advance_paid)), 0)
  // Owner, 12 Dec: "Rahul ne khel liya hai to aise kyu dikha raha" — an arrived booking says played / playing from its session.
  const sessOfB = (b) => evSessions.filter((x) => x.event_booking_id === b.id && x.status !== 'cancelled')
  const played = (b) => { const ss = sessOfB(b); return ss.length > 0 && ss.every((x) => x.status === 'closed') }
  const playedLine = (b) => { const ss = sessOfB(b); const more = ss.reduce((a, x) => a + sessionPaid(x), 0)
    return !ss.length ? 'arrived' : played(b) ? `played ✓${more ? ` · +${rs(more)} at the counter` : ''}` : 'playing now' }
  const done = (msg) => { setSheet(null); toast(msg); loadBookings(); loadEvents() }

  async function received(b) {
    const { error } = await supabase.from('shop_event_bookings').update({ payment_ok: true }).eq('id', b.id)
    setSheet(null); toast(error ? error.message : 'Advance received'); loadBookings()
  }
  // Owner, 11 Nov: Arrived on a slot event (GTA VI) opens the Start sheet on the console in Slots — the event's price,
  // the advance taken off, timer + End & collect as usual (Floor takes it from pendingArrival).
  const arrive = (b) => { if (onArrived && ev?.format !== 'tournament') { setSheet(null); onArrived({ b, ev }) } else setStatus(b, 'arrived') }
  // Owner, 1 Dec ("delete entry ka option — jiska time start hua ho uska bhi, pagal log aa rahe hain"): a wrong / fake
  // booking goes as if it never happened — cancelled with nothing paid, and the timer it started cancelled too (no bill;
  // any money taken on it comes off the day, like Cancel entry).
  async function removeBooking(b) {
    const started = !!b.session_id
    if (!await dialog.confirm({ title: `Delete ${b.customer_name}’s booking?`, danger: true, confirmLabel: 'Delete', cancelLabel: 'Keep',
      message: `It's removed as a mistake${Number(b.advance_paid) ? ` — the ${rs(b.advance_paid)} paid when booking no longer counts as money in` : ''}${started ? ', and the timer it started is cancelled (no bill)' : ''}.` })) return
    if (started) {
      const { error: e1 } = await supabase.from('shop_sessions').update({ status: 'cancelled', ended_at: new Date().toISOString() }).eq('id', b.session_id)
      if (e1) { toast(e1.message); return }
    }
    const { error } = await supabase.from('shop_event_bookings').update({ status: 'cancelled', advance_paid: 0, amount: 0 }).eq('id', b.id)
    setSheet(null)
    if (error) { toast(error.message); return }
    // Owner, 12 Dec: a booking put into dues / taken from a deposit — the due is cleared and the deposit given back.
    let undo = null
    if (b.advance_mode === 'due') undo = (await supabase.from('shop_dues_added').update({ owed: 0, reason: 'Booking deleted (no dues)' }).eq('event_booking_id', b.id)).error
    if (b.advance_mode === 'deposit') undo = (await supabase.from('shop_deposits').delete().eq('event_booking_id', b.id)).error
    toast(undo ? `Booking deleted, but ${b.advance_mode === 'due' ? 'its dues' : 'its deposit'} couldn't be undone: ${undo.message}` : `${b.customer_name}’s booking deleted`); loadBookings()
  }
  async function setStatus(b, status) {
    if (status === 'cancelled' && !await dialog.confirm({ title: `Cancel ${b.customer_name}’s booking?`, message: Number(b.advance_paid) ? `The ${rs(b.advance_paid)} advance is non-refundable. The hours open up for someone else.` : 'The hours open up for someone else.', confirmLabel: 'Cancel booking', cancelLabel: 'Keep', danger: true })) return
    const { error } = await supabase.from('shop_event_bookings').update({ status }).eq('id', b.id)
    setSheet(null)
    if (error) toast(error.message); else { toast(status === 'arrived' ? `${b.customer_name} arrived` : 'Booking cancelled'); loadBookings() }
  }

  return (
    <section className="gx-split side-first">
      <div className="gx-col">
      {error && <div className="alert error">{error}</div>}
      {events.length > 1 && <Chips scroll options={events.map((e) => [e.id, e.name + (e.active ? '' : ' (off)')])} value={eventId} onChange={setEventId} />}
      {!ev ? (
        <div className="card"><p className="muted" style={{ margin: 0 }}>No events yet.{admin ? ' Add one for a game launch or a tournament day.' : ''}</p></div>
      ) : ev.format === 'tournament' ? (<>
        <TournamentHead ev={ev} admin={admin} onEdit={() => setSheet({ kind: 'event', event: ev })} />
        {admin && <button className="btn block gx-new-event" style={{ order: 9 }} onClick={() => setSheet({ kind: 'event', event: null })}>+ New event</button>}
      </>) : (<>
        <div className="card gx-event">
          <div className="card-head">
            <span className={`pill gx-pill ${ev.system_kind === 'PS' ? 'ps' : ''}`}>{ev.system_kind === 'PS' ? 'PS5' : 'PC'} · {dayChip(ev.starts_on)} – {dayChip(ev.ends_on)}</span>
            {admin && <button className="btn small ghost" onClick={() => setSheet({ kind: 'event', event: ev })}>Edit</button>}
          </div>
          {eventImage(ev) && <img className="gx-event-img" src={eventImage(ev)} alt="" />}
          <div className="gx-event-name">{ev.name}</div>
          {ev.description && <div className="small">{ev.description}</div>}
          <div className="muted small">{rs(firstPrice(ev))} first {durLabel(ev.slot_minutes)} · {rs(nextPrice(ev))} each extra{ev.happy_first_price != null ? ` · happy days ${rs(ev.happy_first_price)} + ${rs(ev.happy_next_price ?? nextPrice(ev))}` : ''}{(ev.hour_packs || []).map((k) => ` · ${durLabel(k.hours * ev.slot_minutes)} ${rs(k.price)}${k.happy_price != null ? ` (happy ${rs(k.happy_price)})` : ''}`).join('')} · up to {ev.max_hours || 1} · {ev.single_player ? `one controller${ev.friend_price != null ? `, + friend ${rs(ev.friend_price)}/hr` : ''}` : 'per head'} · {rs(ev.advance)} advance, non-refundable · {ev.capacity} at a time{ev.active ? '' : ' · switched off'}</div>
          <div className="gx-kpis" style={{ marginTop: 12 }}>
            <div className="gx-kpi"><b>{bookings.length} / {totalSlots}</b><span>Booked</span></div>
            {admin && <div className="gx-kpi"><b>{rs(advance)}</b><span>Advances</span></div>}{/* owner, 6 Dec: collection totals for the admin only */}
          </div>
        </div>
        <EventSummary ev={ev} admin={admin} bookings={allBookings} sessions={evSessions} onOpen={(b) => setSheet({ kind: 'booking', booking: b })} />
        {admin && <button className="btn block gx-new-event" style={{ order: 9 }} onClick={() => setSheet({ kind: 'event', event: null })}>+ New event</button>}
      </>)}
      </div>
      <div className="gx-col">
      {ev?.format === 'tournament' && <Entries ev={ev} admin={admin} settings={settings} householdId={householdId} toast={toast} />}
      {ev && ev.format !== 'tournament' && (<>
        {/* Owner, 26 Nov ("jo date chali gayi hai woh kyu dikha raha hai"): only today and later days; once the
            event is over, its days stay as history under an "Event ended" note. */}
        {/* Owner, 1 Dec: a booking from an earlier day that never came (past days are hidden) — show it on top with Arrived. */}
        {(() => {
          const today = ymd(new Date())
          const earlier = bookings.filter((b) => b.status !== 'arrived' && ymd(new Date(b.slot_start)) < today)
          if (!earlier.length) return null
          return (
            <div className="card gx-bookings">
              <div className="card-head"><h3>Earlier days · not come yet <span className="muted">{earlier.length}</span></h3></div>
              {earlier.map((b) => (
                <div key={b.id} className="gx-brow" role="button" tabIndex={0} onClick={() => setSheet({ kind: 'booking', booking: b })}>
                  <span className="gx-badge sm ev">{new Date(b.slot_start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
                  <div className="gx-run-main">
                    <div className="gx-name">{b.customer_name}{friendTag(b)}</div>
                    <div className="muted small">{timeLabel(b.slot_start)} · {durLabel((b.hours || 1) * ev.slot_minutes)} · {Number(b.advance_paid) ? `${rs(b.advance_paid)} paid` : 'not paid'}{!b.payment_ok ? <span className="gx-due"> · check payment</span> : ''}</div>
                  </div>
                  {b.payment_ok ? <button className="btn small primary" onClick={(e) => { e.stopPropagation(); arrive(b) }}>Arrived</button> : <span className="pill gx-pill ending">check</span>}
                </div>
              ))}
            </div>
          )
        })()}
        {(() => {
          const today = ymd(new Date()), all = eventDays(ev), ahead = all.filter((d) => d >= today)
          return (<>
            {!ahead.length && all.length > 0 && <div className="alert" style={{ margin: 0 }}>Event ended on {dayChip(all[all.length - 1])} · past days shown as history{admin ? ' · Edit the dates to run it again' : ''}</div>}
            <Chips scroll options={(ahead.length ? ahead : all).map((d) => [d, dayChip(d)])} value={day} onChange={setDay} />
          </>)
        })()}
        {(() => {
          // Owner, 14 Oct (too many buttons): the day's hours as a grid of tiles (tap a free one to book),
          // then the people booked that day as rows with one action; the rest is in each booking's sheet.
          const dayBookings = bookings.filter((b) => slots.some((t) => covers(ev, b, t.getTime())))
          return (<>
            <div className="card gx-freecard gx-dateswipe" {...daySwipe}>
              <div className="card-head"><h3>Slots</h3><span className="muted small">{ev.active ? 'Tap a free hour to book' : 'Bookings closed'}</span></div>
              <div className="gx-freegrid">
                {slots.map((t) => {
                  const left = ev.capacity - bookings.filter((b) => covers(ev, b, t.getTime())).length
                  const over = t.getTime() + ev.slot_minutes * 60_000 <= Date.now() // this hour has already gone
                  return (
                    <button key={t.toISOString()} type="button" className={`gx-freetile ${left <= 0 || over ? 'full' : ''}`} disabled={left <= 0 || over || !ev.active} onClick={() => setSheet({ kind: 'book', slot: t })}>
                      <b>{timeLabel(t)}</b><span>{over ? 'Over' : left <= 0 ? 'Full' : `${left} of ${ev.capacity} free`}</span>
                    </button>
                  )
                })}
              </div>
              {ev.active && <TypedTime day={day} onPick={(t) => setSheet({ kind: 'book', slot: t })} toast={toast} />}
            </div>
            <div className="card gx-bookings">
              <div className="card-head"><h3>Booked <span className="muted">{dayBookings.length}</span></h3></div>
              {dayBookings.length === 0 ? <div className="muted small">Nobody booked this day yet.</div> : dayBookings.map((b) => (
                <div key={b.id} className="gx-brow" role="button" tabIndex={0} onClick={() => setSheet({ kind: 'booking', booking: b })}>
                  <span className="gx-badge sm ev">{timeLabel(b.slot_start).replace(/:00| /g, '')}</span>
                  <div className="gx-run-main">
                    <div className="gx-name">{b.customer_name}{friendTag(b)}</div>
                    <div className="muted small">{durLabel((b.hours || 1) * ev.slot_minutes)} · {Number(b.advance_paid) ? `${rs(b.advance_paid)} ${advanceModeLabel(b, rs)}` : 'no advance'}{!b.payment_ok ? <span className="gx-due"> · check payment</span> : b.status === 'arrived' ? ` · ${playedLine(b)}` : ''}</div>
                  </div>
                  {!b.payment_ok ? <button className="btn small primary" onClick={(e) => { e.stopPropagation(); received(b) }}>Received</button>
                    : b.status !== 'arrived' ? <button className="btn small" onClick={(e) => { e.stopPropagation(); arrive(b) }}>Arrived</button>
                    : <span className={`pill gx-pill ${played(b) ? '' : 'free'}`}>{played(b) ? 'Done' : 'Playing'}</span>}
                </div>
              ))}
            </div>
          </>)
        })()}
      </>)}
      {!ev && admin && <button className="btn block" onClick={() => setSheet({ kind: 'event', event: null })}>+ New event</button>}
      </div>
      {sheet?.kind === 'booking' && (() => {
        const b = sheet.booking
        return (
          <ActionSheet title={b.customer_name} sub={`${timeLabel(b.slot_start)} – ${timeLabel(new Date(b.slot_start).getTime() + (b.hours || 1) * ev.slot_minutes * 60_000)}${b.with_friend ? ` · with ${b.friend_name || 'a friend'}` : b.players > 1 ? ` · ${b.players} players` : ''}`} onClose={() => setSheet(null)}
            primary={b.status === 'cancelled' ? null : !b.payment_ok ? <button type="button" className="btn primary" onClick={() => received(b)}>Received</button> : b.status !== 'arrived' ? <button type="button" className="btn primary" onClick={() => arrive(b)}>Arrived</button> : null}>
            <div className="gx-details">
              {[['Amount', rs(b.amount)], [Number(b.advance_paid) >= Number(b.amount) ? 'Paid in full' : 'Advance', Number(b.advance_paid) ? `${rs(b.advance_paid)} · ${advanceModeLabel(b, rs)}` : 'none'], ['Payment', b.payment_ok ? 'checked' : 'to check'],
                ['UPI ref', b.upi_ref], ['Mobile', b.customer_phone], ['Booked', b.source === 'online' ? 'online' : `by ${b.entered_by || '—'}`], ['Checked by', b.handled_by], ['Status', b.status === 'cancelled' ? 'cancelled' : null],
                ['Paid at the counter', (() => { const p = evSessions.filter((x) => x.event_booking_id === b.id && x.status !== 'cancelled').reduce((a, x) => a + sessionPaid(x), 0); return p ? rs(p) : null })()]]
                .filter(([, v]) => v).map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}
            </div>
            <ActionGrid items={[
              b.customer_phone && { label: 'Call', icon: <PhoneIcon />, href: `tel:${b.customer_phone}` },
              b.status !== 'cancelled' && b.status !== 'arrived' && { label: 'Cancel booking', icon: <XIcon />, onClick: () => setStatus(b, 'cancelled'), danger: true },
              { label: 'Delete booking', icon: <TrashIcon />, onClick: () => removeBooking(b), danger: true },
            ]} />
          </ActionSheet>
        )
      })()}
      {sheet?.kind === 'book' && <BookSheet ev={ev} slot={sheet.slot} settings={settings} householdId={householdId} onClose={() => setSheet(null)} onDone={done}
        freeHours={(() => { // how many hours in a row are free from this start (any typed time too), up to the event's max
          const sm = ev.slot_minutes * 60_000, last = slots.length ? slots[slots.length - 1].getTime() + sm : 0
          let n = 0
          while (n < (ev.max_hours || 1)) {
            const w0 = sheet.slot.getTime() + n * sm, w1 = w0 + sm
            if (last && w1 > last) break
            const busy = bookings.filter((b) => { const b0 = new Date(b.slot_start).getTime(); return b0 < w1 && b0 + (b.hours || 1) * sm > w0 }).length
            if (busy >= ev.capacity) break
            n++
          }
          return Math.max(1, n)
        })()} />}
      {sheet?.kind === 'event' && <EventSheet event={sheet.event} householdId={householdId} onClose={() => setSheet(null)}
        onDone={(msg, id) => { if (id) setEventId(id); done(msg) }} />}
    </section>
  )
}

// Owner, 29 Nov ("GTA 6 ki booking jitni ho rahi hai uska session list kaha dikhega / total collection sirf GTA 6 ka"):
// every booking of this event across all its days, and the money for this event only — paid when booking
// (advance / full, cancelled ones' kept too) + what was collected at the counter on the sessions it started.
function sessionPaid(s) { return s ? Number(s.paid_cash || 0) + Number(s.paid_online || 0) + Number(s.paid_deposit || 0) + Number(s.dues_back || 0) : 0 }
function EventSummary({ ev, admin, bookings, sessions, onOpen }) {
  const [all, setAll] = useState(false)
  const sessOf = (b) => sessions.filter((s) => s.event_booking_id === b.id && s.status !== 'cancelled')
  const live = bookings.filter((b) => b.status !== 'cancelled')
  const advOk = (b) => (b.payment_ok && b.advance_mode !== 'due' ? Number(b.advance_paid) || 0 : 0) // a due isn't money in until collected
  const atBooking = bookings.reduce((a, b) => a + advOk(b), 0)
  const atCounter = live.reduce((a, b) => a + sessOf(b).reduce((x, s) => x + sessionPaid(s), 0), 0)
  const dues = live.reduce((a, b) => a + sessOf(b).reduce((x, s) => x + Number(s.owed || 0), 0), 0)
  const players = live.reduce((a, b) => a + (b.players || 1), 0)
  const hours = live.reduce((a, b) => a + (b.hours || 1) * (b.players || 1) * ev.slot_minutes / 60, 0)
  const cancelled = bookings.length - live.length
  // Owner, 6 Dec: staff see only today's collection — paid when booking today + collected at the counter today.
  const day0 = new Date(new Date().setHours(0, 0, 0, 0))
  const todayAtBooking = bookings.filter((b) => new Date(b.created_at) >= day0).reduce((a, b) => a + advOk(b), 0)
  const todayAtCounter = live.reduce((a, b) => a + sessOf(b).filter((s) => new Date(s.started_at) >= day0).reduce((x, s) => x + sessionPaid(s), 0), 0)
  const statusOf = (b) => {
    if (b.status === 'cancelled') return advOk(b) ? `cancelled · ${rs(advOk(b))} kept` : 'cancelled'
    if (!b.payment_ok) return 'payment to check'
    const ss = sessOf(b)
    if (ss.some((s) => s.status === 'running')) return 'playing'
    if (ss.length) return `done · ${rs(advOk(b) + ss.reduce((x, s) => x + sessionPaid(s), 0))} paid${ss.some((s) => Number(s.owed)) ? ` · ${rs(ss.reduce((x, s) => x + Number(s.owed || 0), 0))} due` : ''}`
    if (b.status === 'arrived') return 'arrived'
    return new Date(new Date(b.slot_start).getTime() + (b.hours || 1) * ev.slot_minutes * 60_000) < new Date() ? 'not come' : 'booked'
  }
  const rows = [...bookings].sort((a, b) => new Date(a.slot_start) - new Date(b.slot_start))
  const shown = all ? rows : rows.slice(0, 8)
  const exportCsv = () => downloadCsv(`${ev.name} bookings`, [
    [(b) => new Date(b.slot_start).toLocaleDateString('en-IN'), 'Date'], [(b) => timeLabel(b.slot_start), 'Time'],
    ['customer_name', 'Name'], ['customer_phone', 'Mobile'], [(b) => b.players || 1, 'Players'], [(b) => b.hours || 1, 'Hours'],
    [(b) => Number(b.amount) || 0, 'Amount'], [(b) => advOk(b), 'Paid when booking'], [(b) => advanceModeLabel(b), 'Mode'],
    [(b) => sessOf(b).reduce((x, s) => x + sessionPaid(s), 0), 'Paid at counter'], [(b) => sessOf(b).reduce((x, s) => x + Number(s.owed || 0), 0), 'Dues'],
    [statusOf, 'Status'], [(b) => (b.source === 'online' ? 'online' : b.entered_by || ''), 'Booked by'],
  ], rows)
  return (
    <div className="card gx-ev-summary">
      <div className="card-head"><h3>All bookings <span className="muted">{live.length}</span></h3>{admin && rows.length > 0 && <button type="button" className="btn small ghost" onClick={exportCsv}>Excel</button>}</div>
      <div className="gx-kpis">
        {admin ? <div className="gx-kpi"><b>{rs(atBooking + atCounter)}</b><span>Collected</span></div>
          : <div className="gx-kpi"><b>{rs(todayAtBooking + todayAtCounter)}</b><span>Collected today</span></div>}
        <div className="gx-kpi"><b>{players}</b><span>Players · {Math.round(hours * 10) / 10} h</span></div>
      </div>
      {(admin || cancelled > 0) && <div className="gx-details" style={{ marginTop: 10 }}>
        {admin && <div><span>Paid when booking</span><b>{rs(atBooking)}</b></div>}
        {admin && <div><span>Collected at the counter</span><b>{rs(atCounter)}</b></div>}
        {admin && dues > 0 && <div><span>Still in dues</span><b>{rs(dues)}</b></div>}
        {cancelled > 0 && <div><span>Cancelled</span><b>{cancelled}</b></div>}
      </div>}
      {rows.length === 0 ? <div className="muted small" style={{ marginTop: 10 }}>No bookings yet.</div> : <div style={{ marginTop: 10 }}>
        {shown.map((b) => (
          <div key={b.id} className="gx-brow" role="button" tabIndex={0} onClick={() => onOpen(b)}>
            <span className="gx-badge sm ev">{new Date(b.slot_start).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</span>
            <div className="gx-run-main">
              <div className="gx-name">{b.customer_name}{friendTag(b)}</div>
              <div className="muted small">{timeLabel(b.slot_start)} · {durLabel((b.hours || 1) * ev.slot_minutes)} · {statusOf(b)}</div>
            </div>
            <b>{rs(b.amount)}</b>
          </div>
        ))}
        {rows.length > 8 && <button type="button" className="btn small ghost block" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${rows.length}`}</button>}
      </div>}
    </div>
  )
}

// Owner, 26 Nov: "8:30 ka karna hoga book ya 8:20 ka" — any start time, not only the hour tiles.
function TypedTime({ day, onPick, toast }) {
  const [time, setTime] = useState('')
  const go = () => {
    if (!time) return
    const t = new Date(`${day}T${time}`)
    if (t.getTime() < Date.now() - 15 * 60_000) { toast?.('That time has already gone'); return }
    onPick(t)
  }
  return (
    <div className="gx-typed-time">
      <label>Or type a start time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      <button type="button" className="btn" disabled={!time} onClick={go}>Book at {time || '…'}</button>
    </div>
  )
}

function BookSheet({ ev, slot, freeHours, settings, householdId, onClose, onDone }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [players, setPlayers] = useState(1)
  const [friend, setFriend] = useState(false)
  const [friendName, setFriendName] = useState('')
  const pair = withFriend(ev, friend)
  const [pick, setPick] = useState(1) // an hour chip, or 'other' (owner, 30 Nov: "custom option" — any number of hours)
  const [typed, setTyped] = useState('')
  const hours = pick === 'other' ? Math.min(12, Math.max(1, Math.floor(Number(typed)) || 1)) : pick
  const tooLong = pick === 'other' && hours > freeHours
  const total = eventPrice(ev, hours, ev.single_player ? 1 : players, settings, slot, friend)
  const end = slot.getTime() + hours * ev.slot_minutes * 60_000
  const [mode, setMode] = useState(Number(ev.advance) ? 'online' : 'none')
  // Owner, 14 Nov: some pay the whole amount when booking — "Advance ₹100" or "Full ₹300".
  const full = true // owner, 14 Nov: "advance wala option hata de — hum full payment hi le rahe" (counter takes the full amount)
  const paid = mode === 'none' ? 0 : full ? total : Math.min(Number(ev.advance) || 0, total)
  const [cashPart, setCashPart] = useState('') // owner, 9 Dec: cash + online
  // Owner, 12 Dec: "Due" (into the customer's dues, paid later) and "From deposit" (taken from their deposit now).
  const [depBal, setDepBal] = useState(null)
  useEffect(() => {
    setDepBal(null)
    if (name.trim().length < 2) return
    let live = true
    const t = setTimeout(() => supabase.rpc('shop_deposit_balance', { p_household: householdId, p_name: name.trim(), p_phone: phone.replace(/\D/g, '').slice(-10) || null })
      .then(({ data }) => { if (live) setDepBal(Number(data) || 0) }), 300)
    return () => { live = false; clearTimeout(t) }
  }, [name, phone, householdId])
  const split = cashOnline(paid, cashPart)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function save() {
    if (mode === 'split' && cashPart === '') { setError('Type the cash part — the rest is online.'); return }
    if (mode === 'due' && name.trim().length < 2) { setError('Add the customer’s name to keep it as dues.'); return }
    if (mode === 'deposit' && (depBal ?? 0) + 0.5 < total) { setError(`Only ${rs(depBal || 0)} in their deposit.`); return }
    setBusy(true); setError(null)
    // One call (rpc shop_event_book_counter): the booking, and for Due / From deposit the dues or deposit row with it.
    const { error } = await supabase.rpc('shop_event_book_counter', { p_booking: {
      household_id: householdId, event_id: ev.id, slot_start: slot.toISOString(),
      customer_name: name.trim(), customer_phone: phone.trim() || null, players: ev.single_player ? 1 : players, hours, amount: total,
      with_friend: pair, friend_name: pair ? friendName.trim() || null : null,
    }, p_mode: mode === 'none' ? null : mode, p_cash: mode === 'split' ? split.cash : null })
    setBusy(false)
    if (error) { setError(/full/i.test(error.message) ? 'Someone just took this slot.' : error.message); return }
    onDone(`${name.trim()} booked for ${timeLabel(slot)}`)
  }
  return (
    <Sheet title={`Book · ${ev.name}`} sub={`${dayChip(ymd(slot))} · ${timeLabel(slot)} – ${timeLabel(end)}`} onClose={onClose} onSubmit={save}>
      {error && <div className="alert error">{error}</div>}
      <CustomerFields householdId={householdId} name={name} setName={setName} phone={phone} setPhone={setPhone} autoFocus required phonePlaceholder="For reminders" />
      <div className="caps muted">How long</div>
      <Chips options={[...Array.from({ length: freeHours }, (_, i) => [i + 1, durLabel((i + 1) * ev.slot_minutes)]), ['other', 'Other']]} value={pick} onChange={setPick} />
      {pick === 'other' && (
        <label>{ev.slot_minutes === 60 ? 'Hours' : `Slots of ${durLabel(ev.slot_minutes)}`} (1–12)<input inputMode="numeric" autoFocus value={typed} placeholder="e.g. 5" onChange={(e) => setTyped(e.target.value.replace(/\D/g, '').slice(0, 2))} />
          {tooLong && <span className="small neg">Only {durLabel(freeHours * ev.slot_minutes)} free from {timeLabel(slot)} — it may not save if someone is booked after that.</span>}
        </label>
      )}
      {ev.single_player ? (<>
        <div className="caps muted">One controller · single-player game</div>
        {ev.friend_price != null && <Chips options={[[false, 'Alone'], [true, `+ Friend · ${rs(ev.friend_price)}/hr`]]} value={friend} onChange={setFriend} />}
        {pair && <label>Friend’s name<input value={friendName} onChange={(e) => setFriendName(e.target.value)} placeholder="Optional" /></label>}
      </>) : (<>
        <div className="caps muted">Players · charged per head</div>
        <Chips options={Array.from({ length: ev.system_kind === 'PS' ? 3 : 1 }, (_, i) => [i + 1, String(i + 1)])} value={players} onChange={setPlayers} />
      </>)}
      <div className="caps muted">Full payment {rs(total)} · non-refundable once paid</div>
      <Chips options={[['online', 'Online / scanner'], ['cash', 'Cash'], ['split', 'Cash + online'], ['due', 'Due · pays later'], ...(depBal > 0.5 ? [['deposit', `From deposit · ${rs(depBal)}`]] : []), ['none', 'Not paid yet']]} value={mode === 'deposit' && !(depBal > 0.5) ? 'none' : mode} onChange={setMode} />
      {mode === 'due' && <div className="small muted">{rs(total)} goes into Cash → Customer dues under {name.trim() || 'their name'} · no money in today.</div>}
      {mode === 'deposit' && depBal > 0.5 && <div className={`small ${depBal + 0.5 < total ? 'neg' : 'muted'}`}>{depBal + 0.5 < total ? `Only ${rs(depBal)} in the deposit — pick another way for ${rs(total)}.` : `${rs(total)} comes off ${name.trim()}’s deposit now · ${rs(depBal - total)} left after.`}</div>}
      {mode === 'split' && <SplitPay value={paid} cashPart={cashPart} setCashPart={setCashPart} settings={settings} note={`${ev.name} payment · ${name.trim() || 'customer'}`} />}
      {mode === 'online' && <UpiQrButton settings={settings} amount={paid} note={`${ev.name} ${full ? 'payment' : 'advance'} · ${name.trim() || 'customer'}`} />}
      <div className="gx-box">
        {pair ? <SumRow label={`With a friend · ${durLabel(hours * ev.slot_minutes)} × ${rs(ev.friend_price)}`} value={rs(total)} /> : (() => {
          const h = happyOn(ev, settings, slot), f = h ? Number(ev.happy_first_price) : firstPrice(ev), n = h ? Number(ev.happy_next_price ?? nextPrice(ev)) : nextPrice(ev)
          const pack = total < (f + (hours - 1) * n) * players // an hour pack is cheaper (owner, 30 Nov: 5h ₹500, 10h ₹800)
          return pack ? <SumRow label={`${durLabel(hours * ev.slot_minutes)} · pack price${players > 1 ? ` × ${players}` : ''}`} value={rs(total)} /> : (<>
            <SumRow label={`First ${durLabel(ev.slot_minutes)}${players > 1 ? ` × ${players}` : ''}${h ? ' · happy day' : ''}`} value={rs(f * players)} />
            {hours > 1 && <SumRow label={`${hours - 1} more × ${rs(n)}${players > 1 ? ` × ${players}` : ''}`} value={rs((hours - 1) * n * players)} />}
          </>)
        })()}
        <SumRow strong label="Total" value={rs(total)} />
        <SumRow label={mode === 'due' ? 'Into their dues' : mode === 'deposit' ? 'From deposit' : full && mode !== 'none' ? 'Paid now (full)' : 'Advance now'} value={`−${rs(paid)}`} />
        {total - paid > 0 ? <SumRow strong label="Left to pay at the counter" value={rs(total - paid)} /> : <SumRow strong label="✓ Fully paid" value={rs(total)} />}
      </div>
      <SheetActions onClose={onClose} busy={busy} disabled={!name.trim() || (pick === 'other' && !Number(typed))} label={`Book ${durLabel(hours * ev.slot_minutes)}`} />
    </Sheet>
  )
}

function EventSheet({ event, householdId, onClose, onDone }) {
  const today = ymd(new Date())
  const [f, setF] = useState(() => event ? { ...event, open_time: event.open_time.slice(0, 5), close_time: event.close_time.slice(0, 5), starts_on: event.starts_on || '', ends_on: event.ends_on || '' }
    : { format: 'slots', name: '', system_kind: 'PS', starts_on: today, ends_on: today, open_time: '10:00', close_time: '22:00', slot_minutes: 60, capacity: 1, first_hour_price: 200, next_hour_price: 100, max_hours: 3, advance: 100, active: true, description: '', image_url: null, entry_fee: '', max_entries: '' })
  const [busy, setBusy] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState(null)
  const set = (k) => (e) => setF({ ...f, [k]: e?.target ? e.target.value : e })
  const tour = f.format === 'tournament'
  async function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setUploading(true); setError(null)
    try { setF((x) => ({ ...x, image_url: null })); const url = await uploadShopImage(householdId, file, 'event'); setF((x) => ({ ...x, image_url: url })) } catch (err) { setError(err.message) }
    setUploading(false)
  }
  async function save() {
    if (!tour && (!f.starts_on || !f.ends_on)) { setError('Pick the first and last day.'); return }
    if (f.starts_on && f.ends_on && f.ends_on < f.starts_on) { setError('The last day is before the first day.'); return }
    setBusy(true); setError(null)
    const common = { name: f.name.trim(), format: f.format, system_kind: f.system_kind, open_time: f.open_time, close_time: f.close_time, active: f.active,
      description: (f.description || '').trim() || null, image_url: f.image_url || null }
    const row = tour
      ? { ...common, starts_on: f.starts_on || null, ends_on: f.starts_on || null, entry_fee: f.entry_fee === '' || f.entry_fee === null ? null : Number(f.entry_fee),
          max_entries: Number(f.max_entries) || null, max_hours: 1, advance: 0 }
      : { ...common, starts_on: f.starts_on, ends_on: f.ends_on,
          slot_minutes: Number(f.slot_minutes), capacity: Number(f.capacity) || 1, advance: Number(f.advance) || 0,
          first_hour_price: Number(f.first_hour_price ?? f.price) || 0, next_hour_price: Number(f.next_hour_price ?? f.price) || 0,
          price: Number(f.first_hour_price ?? f.price) || 0, max_hours: Number(f.max_hours) || 1,
          happy_first_price: f.happy_first_price === '' || f.happy_first_price == null ? null : Number(f.happy_first_price),
          happy_next_price: f.happy_next_price === '' || f.happy_next_price == null ? null : Number(f.happy_next_price),
          single_player: !!f.single_player, friend_price: f.single_player && f.friend_price !== '' && f.friend_price != null ? Number(f.friend_price) : null,
          hour_packs: (f.hour_packs || []).filter((k) => Number(k.hours) >= 1 && k.price !== '' && k.price != null)
            .map((k) => ({ hours: Number(k.hours), price: Number(k.price), happy_price: k.happy_price === '' || k.happy_price == null ? null : Number(k.happy_price) })).sort((x, y) => x.hours - y.hours) }
    const res = event ? await supabase.from('shop_events').update(row).eq('id', event.id).select().single()
      : await supabase.from('shop_events').insert({ ...row, household_id: householdId }).select().single()
    setBusy(false)
    if (res.error) { setError(res.error.message); return }
    onDone(event ? 'Event saved' : `${row.name} added`, res.data.id)
  }
  return (
    <Sheet title={event ? 'Edit event' : 'New event'} sub={tour ? 'Customers enter from the home page: name, mobile, rank and the entry fee by UPI.' : 'Slots are made from these settings. Existing bookings keep their times.'} onClose={onClose} onSubmit={save}>
      {error && <div className="alert error">{error}</div>}
      {!event && <Chips options={[['slots', 'Slot booking'], ['tournament', 'Tournament']]} value={f.format} onChange={set('format')} />}
      <label>Name<input required value={f.name} onChange={set('name')} placeholder={tour ? 'e.g. Valorant Tournament' : 'e.g. GTA VI launch'} /></label>
      <label>About it (home page)<textarea rows={2} value={f.description || ''} onChange={set('description')} placeholder={tour ? 'Format, prizes, rules' : 'What customers get'} /></label>
      <div className="caps muted">Picture (home page)</div>
      {f.image_url && <img className="gx-hero-preview" src={f.image_url} alt="" />}
      <div className="gx-btns">
        <label className={`btn small ${uploading ? 'disabled' : ''}`}>{uploading ? 'Uploading…' : f.image_url ? 'Change picture' : 'Add picture'}<input type="file" accept="image/*" hidden onChange={pick} disabled={uploading} /></label>
        {f.image_url && <button type="button" className="btn small ghost" onClick={() => setF({ ...f, image_url: null })}>Remove</button>}
      </div>
      <div className="caps muted">On</div>
      <Chips options={[['PS', 'PS5'], ['PC', 'PC']]} value={f.system_kind} onChange={set('system_kind')} />
      {tour ? (
        <div className="grid2">
          <label>Date (empty = coming soon)<input type="date" value={f.starts_on || ''} onChange={set('starts_on')} /></label>
          <label>Starts at<input type="time" required value={f.open_time} onChange={set('open_time')} /></label>
          <label>Entry fee (₹, empty = TBA)<input inputMode="numeric" value={f.entry_fee ?? ''} onChange={(e) => setF({ ...f, entry_fee: e.target.value.replace(/\D/g, '') })} /></label>
          <label>Most entries (empty = no limit)<input inputMode="numeric" value={f.max_entries ?? ''} onChange={(e) => setF({ ...f, max_entries: e.target.value.replace(/\D/g, '') })} /></label>
          <label>Entries<select value={f.active ? 'on' : 'off'} onChange={(e) => setF({ ...f, active: e.target.value === 'on' })}><option value="on">Open · on home page</option><option value="off">Closed · hidden</option></select></label>
        </div>
      ) : (<>
        <div className="grid2">
          <label>First day<input type="date" required value={f.starts_on} onChange={set('starts_on')} /></label>
          <label>Last day<input type="date" required value={f.ends_on} onChange={set('ends_on')} /></label>
          <label>Opens<input type="time" required value={f.open_time} onChange={set('open_time')} /></label>
          <label>Closes<input type="time" required value={f.close_time} onChange={set('close_time')} /></label>
        </div>
        <div className="caps muted">Slot length</div>
        <Chips options={[[60, '1 hr'], [30, '30 min'], [120, '2 hr']]} value={Number(f.slot_minutes)} onChange={set('slot_minutes')} />
        <div className="grid2">
          <label>Price · first {Number(f.slot_minutes) === 60 ? 'hour' : 'slot'}, per player (₹)<input inputMode="numeric" value={f.first_hour_price ?? f.price ?? ''} onChange={set('first_hour_price')} /></label>
          <label>Price · each extra {Number(f.slot_minutes) === 60 ? 'hour' : 'slot'} (₹)<input inputMode="numeric" value={f.next_hour_price ?? f.price ?? ''} onChange={set('next_hour_price')} /></label>
          <label>Happy days · first {Number(f.slot_minutes) === 60 ? 'hour' : 'slot'} (₹, empty = same)<input inputMode="numeric" value={f.happy_first_price ?? ''} onChange={set('happy_first_price')} placeholder="e.g. 150" /></label>
          <label>Happy days · each extra {Number(f.slot_minutes) === 60 ? 'hour' : 'slot'} (₹)<input inputMode="numeric" value={f.happy_next_price ?? ''} onChange={set('happy_next_price')} placeholder="e.g. 80" /></label>
          <div style={{ gridColumn: '1 / -1' }}>
            {/* Owner, 30 Nov: fully his to set — any hours, a normal and a happy-day price each (empty happy = normal price). */}
            <div className="caps muted">Hour packs · per player · normal and happy-day price</div>
            {(f.hour_packs || []).map((k, i) => {
              const put = (key) => (e) => setF({ ...f, hour_packs: f.hour_packs.map((x, j) => j === i ? { ...x, [key]: e.target.value.replace(/\D/g, '') } : x) })
              return (
                <div key={i} style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 0.8fr) minmax(0, 1fr) minmax(0, 1fr) auto', gap: 6, alignItems: 'end', marginTop: 6 }}>
                  <label>{Number(f.slot_minutes) === 60 ? 'Hours' : 'Slots'}<input inputMode="numeric" value={k.hours ?? ''} onChange={put('hours')} placeholder="4" /></label>
                  <label>Normal ₹<input inputMode="numeric" value={k.price ?? ''} onChange={put('price')} placeholder="400" /></label>
                  <label>Happy ₹<input inputMode="numeric" value={k.happy_price ?? ''} onChange={put('happy_price')} placeholder="same" /></label>
                  <button type="button" className="btn small ghost" aria-label="Remove pack" onClick={() => setF({ ...f, hour_packs: f.hour_packs.filter((_, j) => j !== i) })}>✕</button>
                </div>
              )
            })}
            <div className="muted small" style={{ marginTop: 4 }}>Other hours are worked out: the cheapest of the hourly price or packs + extra hours.</div>
            <button type="button" className="btn small ghost" style={{ marginTop: 6 }} onClick={() => setF({ ...f, hour_packs: [...(f.hour_packs || []), { hours: '', price: '', happy_price: '' }] })}>+ Add hour pack</button>
          </div>
          <label className="check" style={{ gridColumn: '1 / -1' }}><input type="checkbox" checked={!!f.single_player} onChange={(e) => setF({ ...f, single_player: e.target.checked })} /> Single-player game · one controller per booking (no 2–3 players)</label>
          {f.single_player && <label style={{ gridColumn: '1 / -1' }}>With a friend on the same controller · ₹ per {Number(f.slot_minutes) === 60 ? 'hour' : 'slot'} (empty = no friend option)<input inputMode="numeric" value={f.friend_price ?? ''} onChange={(e) => setF({ ...f, friend_price: e.target.value.replace(/\D/g, '') })} placeholder="e.g. 300" /></label>}
          <label>Most {Number(f.slot_minutes) === 60 ? 'hours' : 'slots'} per booking<input inputMode="numeric" value={f.max_hours ?? 1} onChange={set('max_hours')} /></label>
          <label>Systems at a time<input inputMode="numeric" value={f.capacity} onChange={set('capacity')} /></label>
          <label>Advance, non-refundable (₹)<input inputMode="numeric" value={f.advance} onChange={set('advance')} /></label>
          <label>Bookings<select value={f.active ? 'on' : 'off'} onChange={(e) => setF({ ...f, active: e.target.value === 'on' })}><option value="on">Open · on home page</option><option value="off">Closed · hidden</option></select></label>
        </div>
      </>)}
      <SheetActions onClose={onClose} busy={busy || uploading} disabled={!f.name.trim()} label={event ? 'Save' : 'Add event'} />
    </Sheet>
  )
}

// Tournament (Valorant): entries come from the home page (fee by UPI, checked on the Floor or here) or the counter.
function TournamentHead({ ev, admin, onEdit }) {
  return (
    <div className="card gx-event">
      <div className="card-head">
        <span className="pill gx-pill">🏆 Tournament · {ev.system_kind === 'PS' ? 'PS5' : 'PC'} · {ev.starts_on ? `${dayChip(ev.starts_on)} ${timeLabel(`${ev.starts_on}T${ev.open_time}`)}` : 'date coming soon'}</span>
        {admin && <button className="btn small ghost" onClick={onEdit}>Edit</button>}
      </div>
      {ev.image_url && <img className="gx-event-img" src={ev.image_url} alt="" />}
      <div className="gx-event-name">{ev.name}</div>
      {ev.description && <div className="small">{ev.description}</div>}
      <div className="muted small">{ev.entry_fee === null ? 'Entry fee not set yet' : `Entry fee ${rs(ev.entry_fee)} per player`}{ev.max_entries ? ` · up to ${ev.max_entries} players` : ''}{ev.active ? ' · entries open' : ' · entries closed'}</div>
    </div>
  )
}

function Entries({ ev, admin, settings, householdId, toast }) {
  const dialog = useDialog()
  const [rows, setRows] = useState(null)
  const [adding, setAdding] = useState(false)
  const load = useCallback(async () => {
    const { data, error } = await supabase.from('shop_entries').select('*').eq('event_id', ev.id).neq('status', 'cancelled').order('created_at')
    if (error) toast(error.message); else setRows(data)
  }, [ev.id, toast])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const ch = supabase.channel(`entries:${ev.id}`).on('postgres_changes', { event: '*', schema: 'public', table: 'shop_entries', filter: `event_id=eq.${ev.id}` }, load).subscribe()
    return () => { supabase.removeChannel(ch) }
  }, [ev.id, load])
  async function set(x, status) {
    if (status === 'cancelled' && !await dialog.confirm({ title: `Remove ${x.name}?`, message: Number(x.fee) ? 'The entry fee is non-refundable.' : 'Their place opens up.', confirmLabel: 'Remove', danger: true })) return
    const { error } = await supabase.from('shop_entries').update({ status }).eq('id', x.id)
    toast(error ? error.message : status === 'confirmed' ? `${x.name} is in` : 'Entry removed'); load()
  }
  const fees = (rows || []).filter((x) => x.status === 'confirmed').reduce((a, x) => a + Number(x.fee), 0)
  return (<>
    <div className="gx-kpis">
      <div className="gx-kpi"><b>{rows?.length ?? '…'}{ev.max_entries ? ` / ${ev.max_entries}` : ''}</b><span>Entries</span></div>
      {admin && <div className="gx-kpi"><b>{rs(fees)}</b><span>Fees received</span></div>}
    </div>
    <div className="card">
      <div className="card-head"><h3>Players</h3>{ev.active && <button className="btn small primary" onClick={() => setAdding(true)}>+ Add entry</button>}</div>
      {rows === null ? <div className="muted small">Loading…</div> : rows.length === 0 ? <div className="muted small">No entries yet. Customers enter from the home page.</div> : rows.map((x, i) => (
        <div key={x.id} className="line">
          <span className="gx-badge sm">{i + 1}</span>
          <div className="grow">
            <div>{x.name}{x.partner_name ? ` + ${x.partner_name}` : ''} · <b>{x.rank}</b> {x.status === 'requested' && <span className="pill gx-pill ending">{Number(x.fee) ? 'Check payment' : 'New'}</span>}</div>
            <div className="muted small"><a href={`tel:${x.phone}`}>{x.phone}</a>{x.partner_phone ? <> · <a href={`tel:${x.partner_phone}`}>{x.partner_phone}</a></> : ''} · {Number(x.fee) ? rs(x.fee) : 'no fee yet'}{x.upi_ref ? ` · ref ${x.upi_ref}` : ''} · {x.source === 'online' ? 'online' : `by ${x.entered_by || '—'}`}{x.handled_by ? ` · ✓ ${x.handled_by}` : ''}</div>
          </div>
          {x.status === 'requested' && <button className="btn small primary" onClick={() => set(x, 'confirmed')}>{Number(x.fee) ? 'Received' : 'Confirm'}</button>}
          <button className="btn small ghost" aria-label="Remove entry" onClick={() => set(x, 'cancelled')}>✕</button>
        </div>
      ))}
    </div>
    {adding && <EntrySheet ev={ev} settings={settings} householdId={householdId} onClose={() => setAdding(false)} onDone={(m) => { setAdding(false); toast(m); load() }} />}
  </>)
}

function EntrySheet({ ev, settings, householdId, onClose, onDone }) {
  const [name, setName] = useState('')
  const [phone, setPhone] = useState('')
  const [rank, setRank] = useState(null)
  const [pName, setPName] = useState('') // optional partner (team of 2), owner 22 Oct — fee per player
  const [pPhone, setPPhone] = useState('')
  const [mode, setMode] = useState('cash')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const pair = pName.trim().length > 0 || pPhone.trim().length > 0
  const fee = (Number(ev.entry_fee) || 0) * (pair ? 2 : 1)
  async function save() {
    const digits = phone.replace(/\D/g, '').slice(-10), pDigits = pPhone.replace(/\D/g, '').slice(-10)
    if (digits.length !== 10) { setError('Enter a 10-digit mobile number.'); return }
    if (pair && (pName.trim().length < 2 || pDigits.length !== 10)) { setError('Add the partner’s name and 10-digit mobile, or leave both empty.'); return }
    setBusy(true); setError(null)
    const { error } = await supabase.from('shop_entries').insert({ household_id: householdId, event_id: ev.id, name: name.trim(), phone: digits, rank, fee, status: 'confirmed', source: 'counter', upi_ref: fee ? mode : null,
      partner_name: pair ? pName.trim() : null, partner_phone: pair ? pDigits : null })
    setBusy(false)
    if (error) { setError(error.code === '23505' ? 'This mobile number is already entered.' : error.message); return }
    onDone(`${name.trim()}${pair ? ` + ${pName.trim()}` : ''} entered`)
  }
  return (
    <Sheet title={`Entry · ${ev.name}`} sub={fee ? `Entry fee ${rs(fee)}${pair ? ' for the pair' : ''}, non-refundable` : 'Entry fee not set yet'} onClose={onClose} onSubmit={save}>
      {error && <div className="alert error">{error}</div>}
      <CustomerFields householdId={householdId} name={name} setName={setName} phone={phone} setPhone={setPhone} autoFocus required phonePlaceholder="10 digits" />
      <div className="caps muted">Rank</div>
      <Chips options={RANKS.map((r) => [r, r])} value={rank} onChange={setRank} />
      <div className="caps muted">Partner · optional (team of 2, fee × 2)</div>
      <label>Partner’s name<input value={pName} onChange={(e) => setPName(e.target.value)} maxLength={40} placeholder="Leave empty if solo" /></label>
      <label>Partner’s mobile<input value={pPhone} onChange={(e) => setPPhone(e.target.value)} inputMode="tel" placeholder="10 digits" /></label>
      {fee > 0 && (<>
        <div className="caps muted">Fee paid by</div>
        <Chips options={[['cash', 'Cash'], ['online', 'Online / scanner']]} value={mode} onChange={setMode} />
        {mode === 'online' && <UpiQrButton settings={settings} amount={fee} note={`${ev.name} entry · ${name.trim() || 'player'}`} />}
      </>)}
      <SheetActions onClose={onClose} busy={busy} disabled={!name.trim() || !rank} label="Add entry" />
    </Sheet>
  )
}
