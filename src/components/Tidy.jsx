import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadCategories as loadHisabCategories, addCategory, iconFor } from '../lib/hisab'
import { money } from '../lib/format'

// Payments the phone added by itself that ended up in "Other" (it couldn't tell what they were): a chip above Home / Hisab
// opens a short list, one tap on a category fixes each — and teaches that payee, so the next one lands right.
const fmtDate = (d) => new Date(`${d}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })
const hiddenKey = (hid) => `pocketos.tidyHidden:${hid}`
const readHidden = (hid) => { try { return new Set(JSON.parse(localStorage.getItem(hiddenKey(hid)) || '[]')) } catch { return new Set() } }

export default function Tidy({ householdId, onChanged }) {
  const [rows, setRows] = useState([])
  const [open, setOpen] = useState(false)

  const load = useCallback(async () => {
    if (!householdId) return
    const since = new Date(Date.now() - 90 * 86400_000).toISOString().slice(0, 10)
    const caps = await supabase.from('captures').select('id, entry_id, payee, bank, account_hint, amount, occurred_on, direction')
      .eq('household_id', householdId).eq('status', 'filed').eq('target', 'hisab').not('entry_id', 'is', null).gte('occurred_on', since)
      .order('occurred_on', { ascending: false }).limit(200)
    if (caps.error || !caps.data?.length) { setRows([]); return }
    const ents = await supabase.from('hisab_entries').select('id, category, direction').in('id', caps.data.map((c) => c.entry_id)).eq('category', 'Other')
    if (ents.error) { setRows([]); return }
    const other = new Map(ents.data.map((e) => [e.id, e]))
    const hidden = readHidden(householdId)
    setRows(caps.data.filter((c) => other.has(c.entry_id) && !hidden.has(c.entry_id)).map((c) => ({ ...c, dir: other.get(c.entry_id).direction })))
  }, [householdId])
  useEffect(() => { load() }, [load])
  useEffect(() => {
    const onVisible = () => { if (!document.hidden) load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  if (!rows.length) return null
  return (
    <>
      <button type="button" className="capture-banner tidy-chip" onClick={() => setOpen(true)}>
        <span className="capture-dot">{rows.length}</span>
        <span className="grow">{rows.length === 1 ? 'Payment needs a category' : 'Payments need a category'}</span>
        <span className="muted small">Tidy up ›</span>
      </button>
      {open && <TidySheet rows={rows} householdId={householdId} onClose={() => setOpen(false)} onChanged={(changed) => { load(); if (changed) onChanged?.() }} />}
    </>
  )
}

// Same payee (and direction) = one line: tapping a category fixes every payment to that payee at once.
function groupRows(rows) {
  const map = new Map()
  for (const r of rows) {
    const key = r.payee?.trim() ? `${r.dir}|${r.payee.trim().toLowerCase()}` : `one|${r.id}`
    const g = map.get(key) || { key, dir: r.dir, payee: r.payee, bank: r.bank, items: [] }
    g.items.push(r)
    map.set(key, g)
  }
  return [...map.values()].map((g) => ({
    ...g, id: g.key, count: g.items.length, amount: g.items.reduce((n, r) => n + Number(r.amount), 0),
    latest: g.items.reduce((d, r) => (r.occurred_on > d ? r.occurred_on : d), ''), account_hint: g.items[0].account_hint,
  }))
}

function TidySheet({ rows, householdId, onClose, onChanged }) {
  const groups = groupRows(rows)
  const [cats, setCats] = useState([])
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { loadHisabCategories(householdId).then(setCats).catch(() => {}) }, [householdId])
  useEffect(() => { if (!rows.length) onClose() }, [rows, onClose])

  const [typed, setTyped] = useState({}) // what's typed in each row's own box
  // Typed by hand: a name the household already has is used as spelled there, a new one is added to its categories first.
  async function pickTyped(row) {
    const name = (typed[row.id] || '').trim().replace(/\s+/g, ' ')
    if (!name) return
    setBusy(row.id); setError(null)
    try {
      const known = cats.find((c) => c.direction === row.dir && c.name.toLowerCase() === name.toLowerCase())
      const finalName = known ? known.name : (await addCategory(householdId, row.dir, name, cats)).name
      if (!known) setCats((cs) => [...cs, { direction: row.dir, name: finalName }])
      setTyped((t) => ({ ...t, [row.id]: '' }))
      await pick(row, finalName)
    } catch (e) { setBusy(null); setError(e.message || 'Could not add that category') }
  }
  async function pick(row, name) {
    setBusy(row.id); setError(null)
    const { error: err } = await supabase.from('hisab_entries').update({ category: name }).in('id', row.items.map((r) => r.entry_id))
    setBusy(null)
    if (err) { setError(err.message); return }
    onChanged(true)
  }
  function skip(row) { leave(row.items) }
  function leaveAll() { leave(rows) }
  function leave(list) {
    try { const s = readHidden(householdId); list.forEach((r) => s.add(r.entry_id)); localStorage.setItem(hiddenKey(householdId), JSON.stringify([...s])) } catch { /* ignore */ }
    onChanged(false)
  }

  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="card modal tidy-sheet" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Tidy up</h3>
        <p className="muted small">Added from your bank SMS as “Other”. Tap what it was — every payment to the same payee is fixed together, and the next one is filed right.</p>
        {error && <div className="alert error">{error}</div>}
        <div className="tidy-list">
          {groups.map((r) => (
            <div key={r.id} className="tidy-row">
              <div className="tidy-top">
                <b>{r.payee || r.bank}</b>
                <span className={r.dir === 'out' ? 'neg' : 'pos'}>{r.dir === 'out' ? '−' : '+'}{money(r.amount)}</span>
              </div>
              <div className="muted small">{r.count > 1 ? `${r.count} payments · latest ${fmtDate(r.latest)}` : fmtDate(r.latest)}{r.account_hint && r.count === 1 ? ` · ••${r.account_hint}` : ''}</div>
              <div className="tidy-chips" role="group" aria-label="Category">
                {cats.filter((c) => c.direction === r.dir && c.name !== 'Other').map((c) => (
                  <button key={c.id || c.name} type="button" className="chip chip-btn" disabled={busy === r.id} onClick={() => pick(r, c.name)}>{iconFor(c.name)} {c.name}</button>
                ))}
                <button type="button" className="chip chip-btn" onClick={() => skip(r)}>Leave as Other</button>
              </div>
              <form className="tidy-own" onSubmit={(e) => { e.preventDefault(); pickTyped(r) }}>
                <input value={typed[r.id] || ''} maxLength={40} placeholder="Or type a category…" aria-label={`Category for ${r.payee || r.bank}`}
                  onChange={(e) => setTyped((t) => ({ ...t, [r.id]: e.target.value }))} />
                <button type="submit" className="btn" disabled={busy === r.id || !(typed[r.id] || '').trim()}>Set</button>
              </form>
            </div>
          ))}
        </div>
        <div className="actions">
          {rows.length > 1 && <button type="button" className="btn" onClick={leaveAll}>Leave all as Other</button>}
          <button type="button" className="btn primary" onClick={onClose}>Done</button>
        </div>
      </div>
    </div>
  )
}
