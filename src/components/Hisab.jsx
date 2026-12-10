import SwipeToSave from './SwipeToSave'
import { useSwipeSave } from '../lib/swipeSave'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { calendarDays } from '../lib/hisabCalendar'
import { currentMonth, money, moneyShort, monthLabel, shiftMonth, today } from '../lib/format'
import { SOURCES, addCategory, entryTime, loadCategories, colorFor, deleteBook, deleteEntry, evaluate, iconFor, loadBooks, loadEntries, saveBook, saveEntry } from '../lib/hisab'
import { useBackAction } from '../lib/backNav'
import { useMonthSwipe, useSwipe } from '../lib/useSwipe'
import { useDialog } from '../lib/dialog'
import { BookIcon, PencilIcon, TrashIcon } from '../lib/icons'
import { MonthPicker } from './Transactions'
import SwipeRow from './SwipeRow'
import HisabSearch from './HisabSearch'
import SplitSheet from './HisabSplit'
import { paise } from '../lib/splitLogic'
import { SearchIcon } from '../lib/icons'
import { supabase } from '../lib/supabase'
import { instrumentLabel } from '../lib/instruments'
import { SkeletonRows } from './Skeleton'
import AmountInput from './AmountInput'
import { groupExpr } from '../lib/amount'

const dayHead = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })
const shortDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })
const sum = (rows, dir) => rows.filter((e) => e.direction === dir).reduce((s, e) => s + Number(e.amount), 0)

// Budget → Hisab: cash books that don't touch Budget totals. The tab opens straight on the Daily
// book (what's used every day); occasion books (Diwali, a wedding…) sit behind the "Occasions"
// button, with recently used ones as chips under the month total. `addSignal` bumps when the
// floating + is tapped on this tab: it adds to the open book.
export default function Hisab({ activeHouseholdId, accounts = [], addSignal }) {
  const [books, setBooks] = useState(null)
  // An occasion book; null = Daily. Kept for this tab only, so a reload / pull-to-refresh stays on the
  // open book, while opening the app fresh starts on Daily.
  const [bookId, setBookIdState] = useState(() => {
    try { const v = JSON.parse(sessionStorage.getItem('pocketos.hisabBook') || 'null'); return v?.hid === activeHouseholdId ? v.id : null } catch { return null }
  })
  const setBookId = (id) => {
    setBookIdState(id)
    try { if (id) sessionStorage.setItem('pocketos.hisabBook', JSON.stringify({ hid: activeHouseholdId, id })); else sessionStorage.removeItem('pocketos.hisabBook') } catch { /* private mode */ }
  }
  const [addReq, setAddReq] = useState(0)
  const [searching, setSearching] = useState(false)
  const [jump, setJump] = useState(null) // an entry picked in search: open its book and the entry
  const [showOccasions, setShowOccasions] = useState(false)
  const [editingBook, setEditingBook] = useState(null) // {} new, or a book
  const [error, setError] = useState(null)
  const [categories, setCategories] = useState([])
  const lastSignal = useRef(addSignal)
  useEffect(() => { if (activeHouseholdId) loadCategories(activeHouseholdId).then(setCategories).catch((err) => setError(err.message)) }, [activeHouseholdId])

  const load = useCallback(async () => {
    if (!activeHouseholdId) return
    try { setBooks(await loadBooks(activeHouseholdId)); setError(null) } catch (err) { setError(err.message) }
  }, [activeHouseholdId])
  useEffect(() => { load() }, [load])

  useEffect(() => {
    if (addSignal === lastSignal.current || !books) return
    lastSignal.current = addSignal
    setShowOccasions(false)
    setAddReq((n) => n + 1)
  }, [addSignal, books])

  useBackAction(!!bookId, () => setBookId(null), 3)
  const daily = books?.find((b) => b.kind === 'daily')
  const occasions = books?.filter((b) => b.kind !== 'daily') || []
  const book = books?.find((b) => b.id === bookId) || daily
  const open = (id) => { setShowOccasions(false); setBookId(id) }

  if (!book) return <section>{error ? <div className="alert error">{error}</div> : <div className="card"><SkeletonRows rows={4} /></div>}</section>
  return (
    <>
      <BookView key={book.id} book={book} books={books} accounts={accounts} categories={categories} addReq={addReq} occasions={occasions}
        onSearch={() => setSearching(true)} jump={jump} onJumped={() => setJump(null)}
        onCategoryAdded={() => loadCategories(activeHouseholdId).then(setCategories)}
        onOccasions={() => setShowOccasions(true)} onOpenBook={open}
        onBack={() => setBookId(null)} onChanged={load} onEdit={() => setEditingBook(book)} />
      {searching && (
        <HisabSearch householdId={activeHouseholdId} books={books} onClose={() => setSearching(false)}
          onPick={(e) => { setSearching(false); setJump(e); setBookId(e.book_id === daily?.id ? null : e.book_id) }} />
      )}
      {showOccasions && <OccasionsSheet occasions={occasions} onOpen={open} onClose={() => setShowOccasions(false)}
        onNew={() => { setShowOccasions(false); setEditingBook({}) }} />}
      {editingBook && <BookForm book={editingBook.id ? editingBook : null} householdId={activeHouseholdId} onClose={() => setEditingBook(null)}
        onSaved={(b) => { setEditingBook(null); load(); setBookId(b.id) }} onDeleted={() => { setEditingBook(null); setBookId(null); load() }} />}
    </>
  )
}

// Occasions used in the last 30 days (or just made) show as chips under Daily's total.
const RECENT_MS = 30 * 86400_000
const isRecent = (b) => Date.now() - new Date(b.last ? `${b.last}T00:00:00` : b.created_at).getTime() < RECENT_MS

function OccasionCard({ b, onOpen }) {
  return (
    <button className="card hb-card" onClick={() => onOpen(b.id)}>
      <div className="hb-top">
        <span className="hb-icon">📒</span>
        <div className="grow">
          <div className="hb-name">{b.name}</div>
          <div className="muted small">{b.first ? `${shortDate(b.first)}${b.last !== b.first ? ` – ${shortDate(b.last)}` : ''}` : 'no entries yet'} · {b.count} entr{b.count === 1 ? 'y' : 'ies'}</div>
        </div>
        <div className="hb-amt"><b className="amt neg">{money(b.out)}</b>{b.in > 0 && <span className="small pos">+{money(b.in)} in</span>}</div>
      </div>
      {b.target && <TargetBar spent={b.out} target={b.target} />}
    </button>
  )
}

function OccasionsSheet({ occasions, onOpen, onClose, onNew }) {
  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="card modal hb-occ-sheet" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Occasions</h3>
        <p className="muted small">A separate book for Diwali, a wedding or a trip — every bill of it in one place, outside Daily and your Budget totals.</p>
        {occasions.length === 0
          ? <div className="hb-occ-empty muted small"><BookIcon /> No occasion books yet</div>
          : <div className="hb-list">{occasions.map((b) => <OccasionCard key={b.id} b={b} onOpen={onOpen} />)}</div>}
        <div className="actions">
          <button type="button" className="btn" onClick={onClose}>Close</button>
          <div className="spacer" />
          <button type="button" className="btn primary" onClick={onNew}>+ New book</button>
        </div>
      </div>
    </div>
  )
}

function TargetBar({ spent, target }) {
  const pct = spent / target
  return (
    <div className="hb-target">
      <div className="bar"><div className={`fill ${pct > 1 ? 'over' : pct > 0.85 ? 'warn' : 'ok'}`} style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>
      <span className="muted small">{Math.round(pct * 100)}% of {moneyShort(target)} · {spent > target ? `over by ${moneyShort(spent - target)}` : `${moneyShort(target - spent)} left`}</span>
    </div>
  )
}

function BookView({ book, books, accounts, categories, onCategoryAdded, addReq, occasions, onOccasions, onOpenBook, onBack, onChanged, onEdit, onSearch, jump, onJumped }) {
  const [entries, setEntries] = useState(null)
  const [view, setView] = useState('daily') // daily | calendar | summary
  const [month, setMonth] = useState(currentMonth)
  const [calMonth, setCalMonth] = useState(null)
  const [sheet, setSheet] = useState(null) // {} new, or an entry
  const [error, setError] = useState(null)
  const lastAdd = useRef(addReq)
  const isDaily = book.kind === 'daily'

  const load = useCallback(async () => {
    try { setEntries(await loadEntries(book.id)); setError(null) } catch (err) { setError(err.message) }
  }, [book.id])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    if (addReq !== lastAdd.current) { lastAdd.current = addReq; setSheet({}) }
  }, [addReq])

  // Arrived from a search result: show that entry (its month, if this is the Daily book) and open it.
  useEffect(() => {
    if (!jump || !entries || jump.book_id !== book.id) return
    const hit = entries.find((x) => x.id === jump.id)
    if (hit) { if (isDaily) setMonth(hit.occurred_on.slice(0, 7)); setView('daily'); setSheet(hit) }
    onJumped()
  }, [jump, entries, book.id, isDaily, onJumped])

  const changed = () => { load(); onChanged() }
  const dialog = useDialog()
  // Swipe an entry left: Edit · Delete (asks first, like the button inside the entry).
  async function removeEntry(e) {
    if (!await dialog.confirm({ title: 'Delete this entry?', message: `${e.category || 'Entry'} · ${money(e.amount)}${e.note ? ` · ${e.note}` : ''}. This can't be undone.`, confirmLabel: 'Delete' })) return
    try { await deleteEntry(e.id); changed() } catch (err) { dialog.alert(err.message || String(err)) }
  }
  const shown = useMemo(() => (entries || []).filter((e) => !isDaily || e.occurred_on.startsWith(month)), [entries, isDaily, month])
  const out = sum(shown, 'out'), inn = sum(shown, 'in')
  // Most-used first, for the category/source pickers.
  const used = useMemo(() => {
    const count = (key) => Object.entries((entries || []).reduce((m, e) => (e[key] ? { ...m, [e[key]]: (m[e[key]] || 0) + 1 } : m), {})).sort((a, b) => b[1] - a[1]).map(([k]) => k)
    return { categories: count('category'), sources: count('source') }
  }, [entries])
  // Swipe the month card to change month; swipe anywhere below to go Daily ↔ Calendar ↔ Summary.
  const swipe = useMonthSwipe(month, setMonth)
  const VIEWS = ['daily', 'calendar', 'summary']
  const viewSwipe = useSwipe({
    onLeft: () => setView((v) => VIEWS[Math.min(VIEWS.length - 1, VIEWS.indexOf(v) + 1)]),
    onRight: () => setView((v) => VIEWS[Math.max(0, VIEWS.indexOf(v) - 1)]),
  })
  const cal = isDaily ? month : calMonth || (entries?.[0]?.occurred_on.slice(0, 7) ?? currentMonth())
  // Daily's summary line: today (this month only), received, and the balance when something came in.
  const now = currentMonth()
  const todayOut = month === now ? sum(shown.filter((e) => e.occurred_on === today()), 'out') : null
  const recent = (occasions || []).filter(isRecent)

  return (
    <section>
      {isDaily ? (
        <div className="card hb-hero" {...swipe}>
          <div className="hb-hero-top">
            <MonthPicker month={month} setMonth={setMonth} />
            <button className="chip chip-btn hb-occ-btn" onClick={onOccasions}>📒 Occasions{occasions?.length ? <span className="hb-occ-count">{occasions.length}</span> : null}</button>
          </div>
          <div className="muted small">Spent</div>
          {entries ? <div className="hb-hero-num neg">{money(out)}</div> : <div className="skel" style={{ height: 34, width: '60%' }} />}
          <div className="hb-hero-stats">
            {todayOut !== null && <div><span className="muted small">Today</span><b>{money(todayOut)}</b></div>}
            <div><span className="muted small">Received</span><b className="pos">{money(inn)}</b></div>
            {/* Money received this month (shagun, cash in…) minus what was spent. */}
            {entries && inn > 0 && (
              <div className="hb-balance">
                <span className="muted small">Balance</span>
                <b className={inn - out >= 0 ? 'pos' : 'neg'}>{inn - out >= 0 ? '+' : '−'}{money(Math.abs(inn - out))}</b>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="card hb-hero">
          <div className="hb-hero-top">
            <button className="btn icon" aria-label="Back to Daily" onClick={onBack}>‹</button>
            <h2 className="grow hb-book-name">📒 {book.name}</h2>
            <button className="btn icon" aria-label="Edit book" onClick={onEdit}><PencilIcon /></button>
          </div>
          <div className="muted small">Spent</div>
          {entries ? <div className="hb-hero-num neg">{money(out)}</div> : <div className="skel" style={{ height: 34, width: '60%' }} />}
          {book.target && entries && <TargetBar spent={out} target={book.target} />}
          <div className="hb-hero-stats">
            <div><span className="muted small">Today</span><b>{money(sum(shown.filter((e) => e.occurred_on === today()), 'out'))}</b></div>
            <div><span className="muted small">Received</span><b className="pos">{money(inn)}</b></div>
            {entries && inn > 0 && (
              <div><span className="muted small">Balance</span>
                <b className={inn - out >= 0 ? 'pos' : 'neg'}>{inn - out >= 0 ? '+' : '−'}{money(Math.abs(inn - out))}</b></div>
            )}
          </div>
        </div>
      )}
      {error && <div className="alert error">{error}</div>}
      {isDaily && recent.length > 0 && (
        <div className="hb-recent">
          {recent.map((b) => (
            <button key={b.id} className="chip chip-btn" onClick={() => onOpenBook(b.id)}>📒 {b.name} <b className="amt">{moneyShort(b.out)}</b> ›</button>
          ))}
        </div>
      )}

      <div className="hb-swipe" {...viewSwipe}>
      <div className="hb-viewrow">
        <div className="seg seg3 hb-views">
          {[['daily', 'Daily'], ['calendar', 'Calendar'], ['summary', 'Summary']].map(([id, label]) => (
            <button key={id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label}</button>
          ))}
        </div>
        <button type="button" className="btn icon hb-searchbtn" aria-label="Search Hisab" title="Search Hisab" onClick={onSearch}><SearchIcon /></button>
      </div>

      {!entries ? <div className="card"><SkeletonRows rows={4} /></div> : view === 'daily' ? (
        shown.length === 0 ? (
          <div className="card empty-module"><BookIcon /><b>Nothing logged{isDaily ? ` in ${monthLabel(month)}` : ' yet'}</b><p className="muted small">Tap + to add your first entry.</p></div>
        ) : <DayGroups entries={shown} onOpen={setSheet} onDelete={removeEntry} />
      ) : view === 'calendar' ? (
        <CalendarView month={cal} setMonth={isDaily ? setMonth : setCalMonth} entries={entries} onOpen={setSheet} isDaily={isDaily} />
      ) : <SummaryView entries={shown} />}
      </div>

      {sheet && <EntrySheet book={book} books={books} accounts={accounts} categories={categories} onCategoryAdded={onCategoryAdded} entry={sheet.id ? sheet : null} used={used}
        defaultDate={isDaily && month !== currentMonth() ? `${month}-01` : today()}
        onClose={() => setSheet(null)} onSaved={changed} />}
    </section>
  )
}

function DayGroups({ entries, onOpen, onDelete }) {
  const days = []
  for (const e of entries) {
    const last = days[days.length - 1]
    if (last?.date === e.occurred_on) last.rows.push(e); else days.push({ date: e.occurred_on, rows: [e] })
  }
  return (
    <div className="card hb-days">
      {days.map((d) => {
        const out = sum(d.rows, 'out'), inn = sum(d.rows, 'in')
        return (
          <div className="hb-day" key={d.date}>
            <div className="hb-day-head">
              <b>{dayHead(d.date)}</b>
              <span className="small">{out > 0 && <span className="neg">−{money(out)}</span>}{inn > 0 && <span className="pos"> +{money(inn)}</span>}</span>
            </div>
            {d.rows.map((e) => <EntryRow key={e.id} e={e} onOpen={onOpen} onDelete={onDelete} />)}
          </div>
        )
      })}
    </div>
  )
}

function EntryRow({ e, onOpen, onDelete }) {
  return (
    <SwipeRow right={[{ key: 'edit', label: 'Edit', icon: <PencilIcon />, tone: 'accent', run: () => onOpen(e) }, onDelete && { key: 'del', label: 'Delete', icon: <TrashIcon />, tone: 'neg', run: () => onDelete(e) }]}>
    <button className="hb-entry" onClick={() => onOpen(e)}>
      <span className="hb-cat">{iconFor(e.category)}</span>
      <div className="grow">
        <div className="hb-entry-name">{e.category || 'Other'}</div>
        {(e.note || e.source) && <div className="muted small hb-entry-sub">{[e.note, e.source].filter(Boolean).join(' · ')}</div>}
      </div>
      <div className="hb-entry-amt">
        <b className={`amt ${e.direction === 'out' ? 'neg' : 'pos'}`}>{e.direction === 'out' ? '−' : '+'}{money(e.amount)}</b>
        {entryTime(e) && <span className="muted small">{entryTime(e)}</span>}
      </div>
    </button>
    </SwipeRow>
  )
}

// The month as bubbles (the user's pick from the Spend Map look): a bigger bubble is a bigger spending day, coloured by that
// day's biggest category; a ring means a Plan commitment was paid that day; a green circle is a day with no spending.
function CalendarView({ month, setMonth, entries, onOpen, isDaily }) {
  const [picked, setPicked] = useState(null)
  const [y, m] = month.split('-').map(Number)
  const lead = (new Date(y, m - 1, 1).getDay() + 6) % 7 // Monday first
  const todayStr = today()
  const { days, quiet } = useMemo(() => calendarDays({ month, entries, today: todayStr, trackQuiet: isDaily }), [month, entries, todayStr, isDaily])
  // Colours follow the month's biggest categories first, like the Summary.
  const order = useMemo(() => {
    const t = {}
    for (const e of entries) if (e.direction === 'out' && e.occurred_on.startsWith(month)) t[e.category || 'Other'] = (t[e.category || 'Other'] || 0) + Number(e.amount)
    return Object.entries(t).sort((a, b) => b[1] - a[1]).map(([c]) => c)
  }, [entries, month])
  const pickedDate = picked && `${month}-${String(picked).padStart(2, '0')}`
  const live = month === currentMonth()
  return (
    <>
      <div className="card hb-cal">
        <div className="hb-cal-nav">
          <button className="btn icon" aria-label="Previous month" onClick={() => { setMonth(shiftMonth(month, -1)); setPicked(null) }}>‹</button>
          <b>{monthLabel(month)}</b>
          <button className="btn icon" aria-label="Next month" onClick={() => { setMonth(shiftMonth(month, 1)); setPicked(null) }}>›</button>
        </div>
        <div className="hb-cal-grid">
          {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => <span key={i} className="hb-cal-dow">{d}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
          {days.map((d) => (
            <button key={d.day} className={`hb-cal-day ${picked === d.day ? 'on' : ''} ${d.date === todayStr ? 'today' : ''}`} onClick={() => setPicked(picked === d.day ? null : d.day)}
              aria-label={`${d.day} ${monthLabel(month)}${d.out ? `, spent ${money(d.out)}${d.bill ? ', a bill was paid' : ''}` : d.quiet ? ', no spending' : d.future ? '' : ', nothing logged'}${d.in ? `, received ${money(d.in)}` : ''}`}>
              <span className="hb-cal-num">{d.day}</span>
              <span className="hb-cal-slot">
                {d.out > 0 ? <i className={`hb-bubble ${d.bill ? 'bill' : ''}`} style={{ width: d.size, height: d.size, background: colorFor(d.top, order) }} />
                  : d.quiet ? <i className="hb-quietdot" /> : null}
              </span>
              {d.in > 0 && <span className="hb-cal-in" aria-hidden="true">+</span>}
            </button>
          ))}
        </div>
        <div className="hb-cal-key muted small">Bigger bubble, bigger day{isDaily && ' · green circle: no spending'} · ring: a bill was paid</div>
      </div>
      {isDaily && quiet > 0 && (
        <div className="hb-quiet" role="status">🌱 <span>{quiet} {quiet === 1 ? 'day' : 'days'} with no spending {live ? 'so far this month' : 'this month'}</span></div>
      )}
      {pickedDate && (() => {
        const rows = entries.filter((e) => e.occurred_on === pickedDate)
        return rows.length ? <DayGroups entries={rows} onOpen={onOpen} /> : <div className="muted small pad">Nothing on {dayHead(pickedDate)}.</div>
      })()}
    </>
  )
}

function SummaryView({ entries }) {
  const [all, setAll] = useState(false)
  const outs = entries.filter((e) => e.direction === 'out')
  const group = (rows, key) => Object.entries(rows.reduce((m, e) => ({ ...m, [e[key] || 'Other']: (m[e[key] || 'Other'] || 0) + Number(e.amount) }), {}))
    .map(([name, value]) => ({ name, value })).sort((a, b) => b.value - a.value)
  const byCat = group(outs, 'category')
  const order = byCat.map((c) => c.name)
  const bySource = group(outs, 'source')
  const inByCat = group(entries.filter((e) => e.direction === 'in'), 'category')
  const total = byCat.reduce((s, c) => s + c.value, 0)
  // The bar names the top three; the rest are one grey slice, opened with a tap.
  const top = byCat.slice(0, 3), rest = byCat.slice(3), restTotal = rest.reduce((s, c) => s + c.value, 0)
  if (!entries.length) return <div className="card muted pad">No entries to sum up yet.</div>
  return (
    <>
      {total > 0 && (
        <div className="card">
          <h3>Where it went</h3>
          <div className="hb-total"><b>{money(total)}</b> <span className="muted small">out</span></div>
          <div className="hb-stack" role="img" aria-label={`${top.map((c) => `${c.name} ${Math.round((c.value / total) * 100)} percent`).join(', ')}${rest.length ? `, everything else ${Math.round((restTotal / total) * 100)} percent` : ''}`}>
            {top.map((c) => <i key={c.name} style={{ width: `${(c.value / total) * 100}%`, background: colorFor(c.name, order) }} />)}
            {rest.length > 0 && <i style={{ width: `${(restTotal / total) * 100}%`, background: 'var(--line)' }} />}
          </div>
          <div className="muted small hb-stack-note">{top[0].name} is the most this month, about {Math.round((top[0].value / total) * 100)}%.</div>
          {(all ? byCat : top).map((c) => (
            <div className="line" key={c.name}>
              <span><span className="dot" style={{ background: colorFor(c.name, order) }} />{iconFor(c.name)} {c.name}</span>
              <span><b>{money(c.value)}</b> <span className="muted small">{Math.round((c.value / total) * 100)}%</span></span>
            </div>
          ))}
          {rest.length > 0 && !all && (
            <button type="button" className="line hb-more" onClick={() => setAll(true)}>
              <span>{rest.length} more</span><span><b>{money(restTotal)}</b> <span className="muted small">{Math.round((restTotal / total) * 100)}% ›</span></span>
            </button>
          )}
        </div>
      )}
      {bySource.length > 0 && total > 0 && (
        <div className="card">
          <h3>Paid from</h3>
          {bySource.map((s) => (
            <div className="line" key={s.name}><span>{s.name}</span><b>{money(s.value)}</b></div>
          ))}
        </div>
      )}
      {inByCat.length > 0 && (
        <div className="card">
          <h3>Received</h3>
          {inByCat.map((c) => (
            <div className="line" key={c.name}><span>{iconFor(c.name)} {c.name}</span><b className="pos">{money(c.value)}</b></div>
          ))}
        </div>
      )}
    </>
  )
}

const KEYS = ['7', '8', '9', '⌫', '4', '5', '6', '+', '1', '2', '3', '−', '.', '0', '00', '×']

function EntrySheet({ book, books, accounts = [], categories, onCategoryAdded, entry, used, defaultDate, onClose, onSaved }) {
  const dialog = useDialog()
  const [target, setTarget] = useState(book) // the book it's saved in; changing it moves the entry
  // Paid with which card / bank account (card spends build that card's bill in Plan).
  const instruments = accounts.filter((a) => ['bank', 'card', 'wallet'].includes(a.type))
  const [accountId, setAccountId] = useState(entry?.account_id || '')
  // A Plan commitment this spend pays (SIP, LIC…), so it isn't counted twice.
  const [planItems, setPlanItems] = useState([])
  const [planId, setPlanId] = useState(entry?.recurring_item_id || '')
  useEffect(() => {
    supabase.from('recurring_items').select('id, name, expected_amount').eq('household_id', book.household_id)
      .eq('active', true).eq('kind', 'expense').eq('auto_card', false).order('name')
      .then(({ data }) => setPlanItems(data || []))
  }, [book.household_id])
  const [dir, setDir] = useState(entry?.direction || 'out')
  const [expr, setExpr] = useState(entry ? String(Number(entry.amount)) : '')
  const [category, setCategory] = useState(entry?.category || '')
  const [source, setSource] = useState(entry?.source ?? used.sources[0] ?? '')
  const [date, setDate] = useState(entry?.occurred_on || defaultDate)
  const [note, setNote] = useState(entry?.note || '')
  const [extraSources, setExtraSources] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [saved, setSaved] = useState(null) // last "Save & next" summary
  const [swipeSave] = useSwipeSave()
  const amount = evaluate(expr)
  // A split of the amount across categories ([{ category, amount }]); it only counts while it still adds up to the amount typed.
  const [split, setSplit] = useState(null)
  const [splitOpen, setSplitOpen] = useState(false)
  const parts = split && amount && split.reduce((t, r) => t + paise(r.amount), 0) === paise(amount) ? split : null
  const hasOps = /[+−×]/.test(expr)

  // The household's managed list (⚙ → Hisab categories); an entry's own category stays pickable when editing.
  const [extraCats, setExtraCats] = useState([]) // added from this sheet, until the list reloads
  const cats = [...categories, ...extraCats.filter((x) => !categories.some((c) => c.direction === x.direction && c.name === x.name))]
    .filter((c) => c.direction === dir)
  if (entry?.category && !cats.some((c) => c.name === entry.category)) cats.push({ name: entry.category, icon: iconFor(entry.category) })
  const sources = [...new Set([...SOURCES, ...used.sources, ...extraSources, ...(source ? [source] : [])])]

  function press(k) {
    setError(null)
    setExpr((x) => {
      if (k === '⌫') return x.slice(0, -1)
      const last = x.slice(-1)
      if (/[+−×]/.test(k)) return !x ? x : /[+−×.]/.test(last) ? x.slice(0, -1) + k : x + k
      if (k === '.') { const cur = x.split(/[+−×]/).pop(); return cur.includes('.') ? x : x + (cur ? '.' : '0.') }
      const cur = x.split(/[+−×]/).pop()
      if (cur.includes('.') && cur.split('.')[1].length >= 2) return x
      if (x.length >= 40) return x
      return cur === '0' && k !== '.' ? x.slice(0, -1) + (k === '00' ? '0' : k) : x + k
    })
  }

  // Physical keyboard on desktop (ignored while typing in the note/date fields).
  function onKeyDown(e) {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return
    const map = { Backspace: '⌫', '+': '+', '-': '−', '*': '×', x: '×', '.': '.' }
    const k = /^\d$/.test(e.key) ? e.key : map[e.key]
    if (k) { e.preventDefault(); press(k) } else if (e.key === 'Enter') { e.preventDefault(); save(false) }
  }

  async function addSource() {
    const s = await dialog.prompt({ title: 'New source', label: 'Paid from / by', placeholder: 'e.g. Papa, HDFC card', confirmLabel: 'Add' })
    if (s?.trim()) { setExtraSources((x) => [...x, s.trim()]); setSource(s.trim()) }
  }

  async function save(next) {
    if (!amount || amount <= 0) return setError('Enter an amount.')
    setBusy(true); setError(null)
    try {
      // A split saves one entry per category, all with the same date, note and way of paying.
      for (const part of parts || [{ category: category || 'Other', amount }]) {
        await saveEntry(target, { id: parts ? undefined : entry?.id, direction: dir, amount: part.amount, occurredOn: date, category: part.category, source, note: note.trim(), accountId, recurringItemId: planId })
      }
      onSaved()
      if (next) { setSaved(`${money(amount)} · ${parts ? `split in ${parts.length}` : category || 'Other'}${target.id !== book.id ? ` → ${target.name}` : ''}`); setExpr(''); setNote(''); setSplit(null); setBusy(false) }
      else onClose()
    } catch (err) { setError(err.message); setBusy(false) }
  }

  async function remove() {
    if (!await dialog.confirm({ title: 'Delete this entry?', message: `${money(entry.amount)} · ${entry.category || 'Other'} on ${dayHead(entry.occurred_on)}`, confirmLabel: 'Delete' })) return
    try { await deleteEntry(entry.id); onSaved(); onClose() } catch (err) { setError(err.message) }
  }

  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="card modal hb-sheet" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKeyDown} tabIndex={-1}>
        {/* Everything fits on one phone screen with the keypad in view: amount beside Spent / Received,
            payment chips and the Plan link in one scrolling row. */}
        <div className="hb-sheet-top">
          <div className="seg hb-dir">
            <button type="button" className={dir === 'out' ? 'on expense' : ''} onClick={() => { setDir('out'); setCategory(''); setSplit(null) }}>Spent</button>
            <button type="button" className={dir === 'in' ? 'on income' : ''} onClick={() => { setDir('in'); setCategory(''); setSplit(null) }}>Received</button>
          </div>
          <div className={`hb-display ${dir === 'out' ? 'neg' : 'pos'}`} aria-live="polite">
            <span className="hb-expr"><span>{expr ? `₹${groupExpr(expr)}` : <span className="muted">₹0</span>}</span></span>
            {hasOps && amount !== null && <span className="hb-result">= {money(amount)}</span>}
          </div>
          {entry && <button type="button" className="btn icon" aria-label="Delete entry" onClick={remove}><TrashIcon /></button>}
        </div>

        {books?.length > 1 && (
          <div className="hb-books" role="radiogroup" aria-label="Book">
            {books.map((b) => (
              <button type="button" key={b.id} role="radio" aria-checked={target.id === b.id} className={`chip chip-btn ${target.id === b.id ? 'on' : ''}`}
                onClick={() => setTarget(b)}>{b.kind === 'daily' ? '🗓️' : '📒'} {b.name}</button>
            ))}
          </div>
        )}
        {entry && target.id !== book.id && <div className="muted small">Moves this entry to <b>{target.name}</b></div>}

        {parts ? (
          <div className="hb-splitline">
            <span className="grow">✂ Split in {parts.length}: {parts.map((r) => `${r.category} ${money(r.amount)}`).join(' · ')}</span>
            <button type="button" className="btn small" onClick={() => setSplitOpen(true)}>Edit</button>
            <button type="button" className="btn small ghost" onClick={() => setSplit(null)}>Undo</button>
          </div>
        ) : (
          <CategoryPicker cats={cats} used={used.categories} value={category} onChange={setCategory}
            onAdd={async (name) => {
              const row = await addCategory(book.household_id, dir, name, categories)
              setExtraCats((x) => [...x, { ...row, direction: dir }]); setCategory(row.name); onCategoryAdded?.()
            }} />
        )}

        <div className="hb-sources" aria-label="Paid with">
          {sources.map((s) => (
            <button type="button" key={s} className={`chip chip-btn ${source === s ? 'on' : ''}`} onClick={() => setSource(source === s ? '' : s)}>{s}</button>
          ))}
          <button type="button" className="chip chip-btn" onClick={addSource}>+ Other</button>
          {!entry && <button type="button" className={`chip chip-btn ${parts ? 'on' : ''}`} disabled={!amount || amount <= 0 || !!planId} onClick={() => setSplitOpen(true)}
            title={planId ? 'A payment linked to a Plan line can’t be split' : 'Divide this bill across categories'}>✂ {parts ? `Split · ${parts.length}` : 'Split'}</button>}
          {instruments.length > 0 && <span className="hb-sep" aria-hidden="true" />}
          {instruments.map((a) => (
            <button type="button" key={a.id} role="radio" aria-checked={accountId === a.id} className={`chip chip-btn ${accountId === a.id ? 'on' : ''}`}
              onClick={() => {
                const on = accountId === a.id
                setAccountId(on ? '' : a.id)
                if (!on && (!source || ['Cash', 'UPI', 'Card'].includes(source))) setSource(a.type === 'card' ? 'Card' : 'UPI')
              }}>
              {a.type === 'card' ? '💳' : '🏦'} {instrumentLabel(a)}
            </button>
          ))}
        </div>

        <div className={`hb-meta ${dir === 'out' && planItems.length ? 'with-plan' : ''}`}>
          <input type="date" aria-label="Date" value={date} onChange={(e) => setDate(e.target.value)} />
          <input aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
          {dir === 'out' && planItems.length > 0 && (
            <select aria-label="Plan payment" className={planId ? 'on' : ''} value={planId} onChange={(e) => setPlanId(e.target.value)}>
              <option value="">Plan: —</option>
              {planItems.map((p) => <option key={p.id} value={p.id}>{p.name.trim()} · {money(p.expected_amount)}</option>)}
            </select>
          )}
        </div>
        {entry && entryTime(entry) && <div className="muted small hb-when">🕒 {entryTime(entry)}{entry.occurred_on !== date ? ` on ${dayHead(entry.occurred_on)}` : ''}</div>}

        <div className="hb-keys">
          {KEYS.map((k) => (
            <button type="button" key={k} className={/[+−×⌫]/.test(k) ? 'op' : ''} onClick={() => press(k)}>{k}</button>
          ))}
        </div>

        {error && <div className="alert error">{error}</div>}
        {saved && !error && <div className="muted small hb-saved">✓ Saved {saved} — add the next one</div>}
        <div className="actions">
          {!entry && <button type="button" className="btn" disabled={busy} onClick={() => save(true)}>Save &amp; next</button>}
          {swipeSave
            ? <SwipeToSave label={entry ? 'Slide to save' : 'Slide to save & close'} busy={busy} onConfirm={() => save(false)} />
            : <button type="button" className="btn primary" disabled={busy} onClick={() => save(false)}>{busy ? 'Saving…' : entry ? 'Save' : 'Save & close'}</button>}
        </div>
      </div>
      {splitOpen && amount > 0 && (
        <SplitSheet total={amount} dir={dir} cats={cats} picked={category} initial={parts} onClose={() => setSplitOpen(false)}
          onDone={(rows) => {
            setSplitOpen(false)
            if (rows.length === 1) { setSplit(null); setCategory(rows[0].category) } else { setSplit(rows); setCategory('') }
          }} />
      )}
    </div>
  )
}

// Category: a "search or add" box over a swipeable two-row strip of chips, most used first. Typing
// filters the chips; a name that doesn't exist yet shows "+ Add" (Enter does the same), which adds it
// to the household's list and picks it.
function CategoryPicker({ cats, used, value, onChange, onAdd }) {
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(null)
  // The picked one first (so it's always in view), then most used, then the household's order.
  const rank = (name) => { if (name === value) return -1; const i = used.indexOf(name); return i < 0 ? 1e6 : i }
  const order = cats.map((c, i) => ({ ...c, i })).sort((a, b) => rank(a.name) - rank(b.name) || a.i - b.i)
  const term = q.trim().toLowerCase()
  const shown = term ? order.filter((c) => c.name.toLowerCase().includes(term)) : order
  const exact = term && cats.find((c) => c.name.toLowerCase() === term)
  const stripRef = useRef(null)
  useEffect(() => { stripRef.current?.scrollTo({ left: 0 }) }, [term])

  function pick(name) { onChange(value === name ? '' : name); setQ('') }
  async function add() {
    if (!term || busy) return
    if (exact) return pick(exact.name)
    setBusy(true); setErr(null)
    try { await onAdd(q); setQ('') } catch (e) { setErr(e.message) } finally { setBusy(false) }
  }

  return (
    <div className="hb-catpick">
      <div className="hb-catq">
        <span aria-hidden="true">{value ? iconFor(value) : '🔍'}</span>
        <input aria-label="Search or add category" placeholder={value ? `${value} · type to change` : 'Search or add category'} value={q}
          enterKeyHint="done" onChange={(e) => { setQ(e.target.value); setErr(null) }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (shown.length === 1 && !exact) pick(shown[0].name); else add() } }} />
        {q && <button type="button" className="hb-catq-x" aria-label="Clear" onClick={() => setQ('')}>×</button>}
      </div>
      <div className="hb-chipstrip" ref={stripRef} role="radiogroup" aria-label="Category">
        {term && !exact && (
          <button type="button" className="chip chip-btn hb-addcat" disabled={busy} onClick={add}>+ Add “{q.trim()}”</button>
        )}
        {shown.map((c) => (
          <button type="button" key={c.name} role="radio" aria-checked={value === c.name} className={`chip chip-btn ${value === c.name ? 'on' : ''}`}
            onClick={() => pick(c.name)}>{c.icon} {c.name}</button>
        ))}
      </div>
      {err && <div className="alert error">{err}</div>}
    </div>
  )
}

function BookForm({ book, householdId, onClose, onSaved, onDeleted }) {
  const dialog = useDialog()
  const [name, setName] = useState(book?.name || '')
  const [target, setTarget] = useState(book?.target ? String(book.target) : '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)

  async function save(e) {
    e.preventDefault()
    setBusy(true); setError(null)
    try { onSaved(await saveBook({ id: book?.id, householdId, name, target: Number(target) || null })) } catch (err) { setError(err.message); setBusy(false) }
  }

  async function remove() {
    if (!await dialog.confirm({ title: `Delete "${book.name}"?`, message: `All ${book.count} entr${book.count === 1 ? 'y' : 'ies'} in it are deleted. Your Budget isn't affected.`, confirmLabel: 'Delete' })) return
    try { await deleteBook(book.id); onDeleted() } catch (err) { setError(err.message) }
  }

  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <form className="card modal" onSubmit={save} onMouseDown={(e) => e.stopPropagation()}>
        <h3>{book ? 'Edit book' : 'New occasion book'}</h3>
        <label>Name<input required autoFocus={!book} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Diwali 2026, Cousin's wedding" /></label>
        <label>Target amount <span className="muted">(optional)</span>
          <AmountInput min="1" step="1" value={target} onChange={(e) => setTarget(e.target.value)} placeholder="How much you plan to spend" />
        </label>
        {error && <div className="alert error">{error}</div>}
        <div className="actions">
          {book && <button type="button" className="btn icon" aria-label="Delete book" onClick={remove}><TrashIcon /></button>}
          <div className="spacer" />
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : book ? 'Save' : 'Create'}</button>
        </div>
      </form>
    </div>
  )
}
