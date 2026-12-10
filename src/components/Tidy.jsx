import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { loadCategories as loadHisabCategories, iconFor } from '../lib/hisab'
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

function TidySheet({ rows, householdId, onClose, onChanged }) {
  const [cats, setCats] = useState([])
  const [busy, setBusy] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => { loadHisabCategories(householdId).then(setCats).catch(() => {}) }, [householdId])
  useEffect(() => { if (!rows.length) onClose() }, [rows, onClose])

  async function pick(row, name) {
    setBusy(row.id); setError(null)
    const { error: err } = await supabase.from('hisab_entries').update({ category: name }).eq('id', row.entry_id)
    setBusy(null)
    if (err) { setError(err.message); return }
    onChanged(true)
  }
  function skip(row) {
    try { const s = readHidden(householdId); s.add(row.entry_id); localStorage.setItem(hiddenKey(householdId), JSON.stringify([...s])) } catch { /* ignore */ }
    onChanged(false)
  }

  return (
    <div className="modal-bg" onMouseDown={onClose}>
      <div className="card modal tidy-sheet" onMouseDown={(e) => e.stopPropagation()}>
        <h3>Tidy up</h3>
        <p className="muted small">Added from your bank SMS as “Other”. Tap what it was — next time the same payee is filed right.</p>
        {error && <div className="alert error">{error}</div>}
        <div className="tidy-list">
          {rows.map((r) => (
            <div key={r.id} className="tidy-row">
              <div className="tidy-top">
                <b>{r.payee || r.bank}</b>
                <span className={r.dir === 'out' ? 'neg' : 'pos'}>{r.dir === 'out' ? '−' : '+'}{money(r.amount)}</span>
              </div>
              <div className="muted small">{fmtDate(r.occurred_on)}{r.account_hint ? ` · ••${r.account_hint}` : ''}</div>
              <div className="tidy-chips" role="group" aria-label="Category">
                {cats.filter((c) => c.direction === r.dir && c.name !== 'Other').map((c) => (
                  <button key={c.id || c.name} type="button" className="chip chip-btn" disabled={busy === r.id} onClick={() => pick(r, c.name)}>{iconFor(c.name)} {c.name}</button>
                ))}
                <button type="button" className="chip chip-btn" onClick={() => skip(r)}>Leave as Other</button>
              </div>
            </div>
          ))}
        </div>
        <div className="actions"><button type="button" className="btn primary" onClick={onClose}>Done</button></div>
      </div>
    </div>
  )
}
