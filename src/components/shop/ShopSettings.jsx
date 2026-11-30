import { useCallback, useEffect, useState } from 'react'
import { supabase } from '../../lib/supabase'
import { useDialog } from '../../lib/dialog'
import { DAY_NAMES, durLabel, rs } from '../../lib/shop'
import { Appearance, Collapsible, FingerprintCard, SecurityCard, SignOutCard } from '../Settings'
import { Chips, Sheet, SheetActions } from './ui'
import { uploadShopImage } from '../../lib/media'
import Passkeys from '../Passkeys'
import { PinSettings } from '../PinLock'
import { newPairCode, pairCodeHash, pairIntentUrl } from '../../lib/bankPhone'
import ProductsAdmin from './ProductsAdmin'
import { disablePush, enablePush, isIos, isStandalone, pushState, testPush } from '../../lib/push'

// Shop ⚙: systems and the rate card (admin), then the per-login cards everyone has.
export default function ShopSettings({ shop, householdId, admin, email, member, appLock, vault, pinLock, toast, portal }) {
  const site = admin && !portal // the admin portal shows these under Website
  return (
    <section className="gx-split even">
      {admin && <div className="gx-col">
        <Systems shop={shop} householdId={householdId} toast={toast} />
        <Rates shop={shop} householdId={householdId} toast={toast} />
      </div>}
      <div className="gx-col">
      {site && <HomePage shop={shop} householdId={householdId} toast={toast} />}
      {site && <ProductsAdmin shop={shop} householdId={householdId} toast={toast} />}
      {site && <OnlineBooking shop={shop} householdId={householdId} toast={toast} />}
      {admin && <BankPhone householdId={householdId} toast={toast} />}
      <PaymentAlerts toast={toast} />
      {admin && <Payments shop={shop} householdId={householdId} toast={toast} />}
      {admin && <LoginPassword toast={toast} />}
      {pinLock && <PinSettings lock={pinLock} Wrap={Collapsible} toast={toast} />}
      <Passkeys Wrap={Collapsible} withGoogle />
      <Appearance />
      {vault?.status === 'unlocked' && <SecurityCard vault={vault} member={member} />}
      {member && appLock && <FingerprintCard appLock={appLock} />}
      <SignOutCard email={email} member={member} appLock={appLock} />
      </div>
    </section>
  )
}

// Screen link = the system's name, lower case (owner, 17 Oct: easy to read — /#screen/pc1).
const screenSlug = (name) => name.toLowerCase().replace(/[^a-z0-9]/g, '')
function Systems({ shop, householdId, toast }) {
  const dialog = useDialog()
  const [all, setAll] = useState(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('shop_systems').select('*').eq('household_id', householdId).order('sort').order('name')
    setAll(data || [])
  }, [householdId])
  useEffect(() => { load() }, [load])
  if (all === null) return null

  async function add() {
    const name = await dialog.prompt({ title: 'New system', label: 'Name (e.g. PC6, PS5-2)', confirmLabel: 'Next' })
    if (!name?.trim()) return
    const ps = await dialog.confirm({ title: `${name.trim()}: what is it?`, message: 'PlayStation systems use the PS rates, PCs the PC rates.', confirmLabel: 'PlayStation', cancelLabel: 'PC', danger: false })
    const { error } = await supabase.from('shop_systems').insert({ household_id: householdId, name: name.trim(), kind: ps ? 'PS' : 'PC', sort: all.length + 1, screen_token: screenSlug(name) })
    if (error) toast(error.message); else { load(); shop.reload() }
  }
  async function toggle(s) {
    const { error } = await supabase.from('shop_systems').update({ active: !s.active }).eq('id', s.id)
    if (error) toast(error.message); else { load(); shop.reload() }
  }
  async function rename(s) {
    const name = await dialog.prompt({ title: 'Rename', label: 'Name', defaultValue: s.name, confirmLabel: 'Save' })
    if (!name?.trim() || name.trim() === s.name) return
    const { error } = await supabase.from('shop_systems').update({ name: name.trim(), screen_token: screenSlug(name) }).eq('id', s.id)
    if (error) toast(error.message); else { load(); shop.reload() }
  }
  return (
    <Collapsible id="gx-systems" title="Systems" summary={`${all.filter((s) => s.active).length} on the floor`}>
      {all.map((s) => (
        <div key={s.id} className="line">
          <button type="button" className="btn link" style={{ padding: 0 }} onClick={() => rename(s)}>{s.name}</button>
          <span className="muted small grow">{s.kind === 'PS' ? 'PlayStation' : 'PC'}</span>
          <button className="btn small ghost" onClick={() => toggle(s)}>{s.active ? 'On floor' : 'Off'}</button>
        </div>
      ))}
      {/* Owner, 17 Oct: open each link once on that PC and bookmark it — its timer shows when staff press Start, no code. */}
      <div className="caps muted" style={{ marginTop: 8 }}>PC screen links · open on that PC, bookmark it</div>
      {all.filter((s) => s.active && s.screen_token).map((s) => {
        const url = `${location.origin}/#screen/${s.screen_token}`
        return (
          <div key={`scr-${s.id}`} className="line">
            <b>{s.name}</b>
            <span className="muted small grow gx-ellipsis mono">{url.replace(/^https?:\/\//, '')}</span>
            <button type="button" className="btn small ghost" onClick={async () => { try { await navigator.clipboard.writeText(url); toast(`${s.name} screen link copied`) } catch { toast(url) } }}>Copy</button>
            <a className="btn small ghost" href={url} target="_blank" rel="noreferrer">Open</a>
          </div>
        )
      })}
      <button className="btn small" onClick={add}>+ Add system</button>
    </Collapsible>
  )
}

function Rates({ shop, householdId, toast }) {
  const [adding, setAdding] = useState(null) // null | { happy }
  async function remove(r) {
    const { error } = await supabase.from('shop_rates').delete().eq('id', r.id)
    if (error) toast(error.message); else shop.reload()
  }
  async function toggleDay(d) {
    const days = shop.settings?.happy_days || [3, 4, 5]
    const next = days.includes(d) ? days.filter((x) => x !== d) : [...days, d].sort()
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, happy_days: next, updated_at: new Date().toISOString() })
    if (error) toast(error.message); else shop.reload()
  }
  const kinds = [...new Set(['PC', 'PS', ...shop.rates.map((r) => r.kind)])]
  const happyDays = shop.settings?.happy_days || [3, 4, 5]
  // Owner, 29 Nov: PS5 prices per group size (per head / duo / trio / squad) — one list per kind and group.
  const GROUP = { 1: 'per head', 2: 'duo', 3: 'trio', 4: 'squad' }
  const table = (happy) => kinds.flatMap((k) => [...new Set(shop.rates.filter((r) => r.kind === k).map((r) => r.players || 1))].sort().map((n) => {
    const rows = shop.rates.filter((r) => r.kind === k && !!r.happy === happy && (r.players || 1) === n).sort((a, b) => a.minutes - b.minutes)
    if (!rows.length) return null
    return (
      <div key={k + happy + n}>
        <div className="caps muted">{k === 'PS' ? 'PS5' : k} · {GROUP[n] || `${n} players`}{n > 1 ? ' · total' : ''}</div>
        {rows.map((r) => (
          <div key={r.id} className="line">
            <span>{durLabel(r.minutes)}</span><b className="grow" style={{ textAlign: 'right' }}>{rs(r.price)}</b>
            <button className="btn small ghost" aria-label="Remove rate" onClick={() => remove(r)}>✕</button>
          </div>
        ))}
      </div>
    )
  }))
  return (
    <Collapsible id="gx-rates" title="Rates" summary={`Happy hours: ${happyDays.map((d) => DAY_NAMES[d]).join(', ') || 'none'}`}>
      <p className="muted small" style={{ marginTop: 0 }}>Per head rates × players, unless a duo / trio / squad price is set (that's the total for the group). Longer times use the cheapest mix (4 hr pack + 1 hr; duo 1 hr + 2 × 30 min per head). Old bills keep the price they had.</p>
      <h4 className="gx-sub">Normal days</h4>
      {table(false)}
      <button className="btn small" onClick={() => setAdding({ happy: false })}>+ Add rate</button>
      <h4 className="gx-sub">Happy hours · full day</h4>
      <div className="chips">
        {DAY_NAMES.map((n, d) => <button key={n} type="button" className={`chip chip-btn ${happyDays.includes(d) ? 'on' : ''}`} onClick={() => toggleDay(d)}>{n}</button>)}
      </div>
      {table(true)}
      <button className="btn small" onClick={() => setAdding({ happy: true })}>+ Add happy-hour rate</button>
      <HourPacks shop={shop} householdId={householdId} toast={toast} />
      {adding && <RateSheet householdId={householdId} happy={adding.happy} onClose={() => setAdding(null)} onDone={() => { setAdding(null); shop.reload() }} />}
    </Collapsible>
  )
}

// Owner, 29 Nov: "10 hours · 2 days validity" — packs bought once and played over N days (sold in Slots → Members →
// + Add member, kept like a membership: hours left, ends by itself). Stored in shop_settings.hour_packs.
function HourPacks({ shop, householdId, toast }) {
  const packs = shop.settings?.hour_packs || []
  const [edit, setEdit] = useState(null) // { i, pack } — i = -1 for a new one
  async function store(next) {
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, hour_packs: next, updated_at: new Date().toISOString() })
    if (error) { toast(error.message); return false }
    shop.reload(); return true
  }
  return (<>
    <h4 className="gx-sub">Hour packs · play over days</h4>
    {packs.length === 0 ? <div className="muted small">None. A pack is bought once and played over a few days (e.g. 10 hours · 2 days).</div> : packs.map((x, i) => (
      <button key={i} type="button" className="line gx-linebtn" onClick={() => setEdit({ i, pack: x })}>
        <span>{x.name} <span className="muted small">· {x.kind === 'PS' ? 'PS5' : 'PC'} · {Number(x.hours)} h · {Number(x.days) > 0 ? `${Number(x.days)} day${Number(x.days) === 1 ? '' : 's'}` : 'no expiry'}</span></span>
        <b>{rs(x.price)}{Number(x.happy_price) ? <span className="muted small"> · happy {rs(x.happy_price)}</span> : null}</b>
      </button>
    ))}
    <button className="btn small" onClick={() => setEdit({ i: -1, pack: { name: '', kind: 'PC', hours: 10, days: 2, price: '', happy_price: '' } })}>+ Add hour pack</button>
    {edit && <HourPackSheet pack={edit.pack} isNew={edit.i < 0} onClose={() => setEdit(null)}
      onDelete={async () => { if (await store(packs.filter((_, j) => j !== edit.i))) { setEdit(null); toast('Pack removed') } }}
      onSave={async (pk) => { const next = edit.i < 0 ? [...packs, pk] : packs.map((x, j) => (j === edit.i ? pk : x)); if (await store(next)) { setEdit(null); toast('Pack saved') } }} />}
  </>)
}

function HourPackSheet({ pack, isNew, onClose, onSave, onDelete }) {
  const [f, setF] = useState({ ...pack })
  const num = (k) => (e) => setF({ ...f, [k]: e.target.value.replace(/\D/g, '') })
  const ok = f.name.trim() && Number(f.hours) > 0 && Number(f.price) > 0
  return (
    <Sheet title={isNew ? 'New hour pack' : 'Hour pack'} sub="Sold in Slots → Members → + Add member; hours come off as they play; it ends after the days, or never if days is empty." onClose={onClose}
      onSubmit={() => ok && onSave({ name: f.name.trim(), kind: f.kind, hours: Number(f.hours), days: Math.max(0, Number(f.days) || 0), price: Number(f.price), happy_price: Number(f.happy_price) || null })}>
      <label>Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. 10 hour pack" /></label>
      <Chips options={[['PC', 'PC'], ['PS', 'PS5']]} value={f.kind} onChange={(v) => setF({ ...f, kind: v })} />
      <div className="grid2">
        <label>Hours<input inputMode="numeric" value={f.hours} onChange={num('hours')} /></label>
        <label>Valid for (days · empty or 0 = no expiry)<input inputMode="numeric" value={f.days || ''} placeholder="no expiry" onChange={num('days')} /></label>
        <label>Price (₹)<input inputMode="numeric" value={f.price} onChange={num('price')} /></label>
        <label>Happy-day price (₹, optional)<input inputMode="numeric" value={f.happy_price ?? ''} onChange={num('happy_price')} /></label>
      </div>
      {!isNew && <button type="button" className="btn danger-ghost" onClick={onDelete}>Delete pack</button>}
      <SheetActions onClose={onClose} disabled={!ok} label="Save pack" />
    </Sheet>
  )
}

function RateSheet({ householdId, happy, onClose, onDone }) {
  const [kind, setKind] = useState('PC')
  const [minutes, setMinutes] = useState(60)
  const [players, setPlayers] = useState(1)
  const [price, setPrice] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function save() {
    setBusy(true)
    const { error } = await supabase.from('shop_rates').upsert({ household_id: householdId, kind, minutes, price: Number(price), happy, players: kind === 'PS' ? players : 1 }, { onConflict: 'household_id,kind,minutes,happy,players' })
    setBusy(false)
    if (error) setError(error.message); else onDone()
  }
  return (
    <Sheet title={happy ? 'Happy-hour rate' : 'Rate'} sub="Per head. Adding a time that already has a rate replaces it." onClose={onClose} onSubmit={save}>
      {error && <div className="alert error">{error}</div>}
      <Chips options={[['PC', 'PC'], ['PS', 'PS5']]} value={kind} onChange={setKind} />
      {kind === 'PS' && <Chips options={[[1, 'Per head'], [2, 'Duo'], [3, 'Trio'], [4, 'Squad']]} value={players} onChange={setPlayers} />}
      <Chips options={[[30, '30 min'], [60, '1 hr'], [120, '2 hr'], [180, '3 hr'], [240, '4 hr'], [300, '5 hr'], [480, '8 hr'], [600, '10 hr']]} value={minutes} onChange={setMinutes} />
      <label>{kind === 'PS' && players > 1 ? 'Price for the whole group (₹)' : 'Price per head (₹)'}<input autoFocus inputMode="numeric" value={price} onChange={(e) => setPrice(e.target.value.replace(/\D/g, ''))} /></label>
      <SheetActions onClose={onClose} busy={busy} disabled={!price} label="Save rate" />
    </Sheet>
  )
}

// Online booking: the public page /#book (linked from the home page), its on/off switch
// and shop hours (booking times run from opening to closing), plus the printable banner /#poster.
// The public home page (the café's own link): owner's photo behind "Welcome to GRANDXGAMER", booking,
// events (pictures are set per event in Events) and jobs.
export function HomePage({ shop, householdId, toast }) {
  const hero = shop.settings?.hero_url
  const [busy, setBusy] = useState(false)
  const link = `${location.origin}/`
  async function pick(e) {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    setBusy(true)
    try {
      const url = await uploadShopImage(householdId, file, 'home')
      const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, hero_url: url, updated_at: new Date().toISOString() })
      if (error) throw error
      toast('Home page picture saved'); shop.reload()
    } catch (err) { toast(err.message) }
    setBusy(false)
  }
  async function remove() {
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, hero_url: null, updated_at: new Date().toISOString() })
    if (error) toast(error.message); else { toast('Picture removed'); shop.reload() }
  }
  return (
    <Collapsible id="gx-home" title="Home page" summary={hero ? 'Your picture is on' : 'Standard photo'}>
      <p className="muted small" style={{ marginTop: 0 }}>What customers see at {link.replace(/^https?:\/\//, '')}: your picture behind “Welcome to GRANDXGAMER”, Book your slots, events and job openings. Event pictures are set in Events → Edit.</p>
      <img className="gx-hero-preview" src={hero || '/brand/hero.jpg'} alt="" />
      <div className="gx-btns">
        <label className={`btn small primary ${busy ? 'disabled' : ''}`}>{busy ? 'Uploading…' : hero ? 'Change picture' : 'Add picture'}<input type="file" accept="image/*" hidden onChange={pick} disabled={busy} /></label>
        {hero && <button className="btn small ghost" onClick={remove}>Remove</button>}
        <a className="btn small ghost" href={link} target="_blank" rel="noreferrer">Open home page</a>
      </div>
      <SocialLinks shop={shop} householdId={householdId} toast={toast} />
    </Collapsible>
  )
}

// Owner (13 Oct): Instagram / Facebook / YouTube / WhatsApp community icons in the home page's top corner; empty = hidden.
function SocialLinks({ shop, householdId, toast }) {
  const st = shop.settings || {}
  const [v, setV] = useState({ contact_phone: st.contact_phone || '', instagram_url: st.instagram_url || '', facebook_url: st.facebook_url || '', youtube_url: st.youtube_url || '', whatsapp_url: st.whatsapp_url || '' })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setV({ ...v, [k]: e.target.value })
  const fix = (u) => { u = u.trim(); return !u ? null : /^https?:\/\//i.test(u) ? u : `https://${u}` }
  async function save(e) {
    e.preventDefault(); setBusy(true)
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, contact_phone: v.contact_phone.replace(/[^\d+ ]/g, '').trim() || null, instagram_url: fix(v.instagram_url), facebook_url: fix(v.facebook_url), youtube_url: fix(v.youtube_url), whatsapp_url: fix(v.whatsapp_url), updated_at: new Date().toISOString() })
    setBusy(false)
    if (error) toast(error.message); else { toast('Saved'); shop.reload() }
  }
  return (
    <form className="stack" onSubmit={save} style={{ marginTop: 14 }}>
      <div className="caps muted">Contact number · Call for price on products</div>
      <label>Shop mobile<input value={v.contact_phone} onChange={set('contact_phone')} placeholder="10 digits" inputMode="tel" /></label>
      <div className="caps muted">Social links · icons on the home page</div>
      <label>Instagram<input value={v.instagram_url} onChange={set('instagram_url')} placeholder="instagram.com/grandxgamer" inputMode="url" /></label>
      <label>Facebook<input value={v.facebook_url} onChange={set('facebook_url')} placeholder="facebook.com/…" inputMode="url" /></label>
      <label>YouTube<input value={v.youtube_url} onChange={set('youtube_url')} placeholder="youtube.com/@…" inputMode="url" /></label>
      <label>WhatsApp community<input value={v.whatsapp_url} onChange={set('whatsapp_url')} placeholder="chat.whatsapp.com/… (invite link)" inputMode="url" /></label>
      <button className="btn small primary" style={{ justifySelf: 'start' }} disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
    </form>
  )
}

// Phone alerts (owner, 13 Oct): lock-screen notifications even when the app is closed — 5 min left, time up,
// new online bookings / payments to check (web push, lib/push.js → push-alerts function every 30 s).
// The in-app beep + toast still work while the app is open.
function PaymentAlerts({ toast }) {
  const [state, setState] = useState(null) // on | off | blocked | unsupported
  const [busy, setBusy] = useState(false)
  useEffect(() => { pushState().then(setState).catch(() => setState('unsupported')) }, [])
  const needsInstall = isIos() && !isStandalone()
  async function turn(on) {
    setBusy(true)
    try { if (on) await enablePush(); else await disablePush(); toast(on ? 'Lock-screen alerts are on for this phone' : 'Lock-screen alerts are off for this phone') }
    catch (e) { toast(e.message) }
    setState(await pushState().catch(() => 'unsupported')); setBusy(false)
  }
  return (
    <Collapsible id="gx-alerts" title="Phone alerts" summary={state === 'on' ? 'Lock-screen alerts on for this phone' : 'Off for this phone'}>
      <p className="muted small" style={{ marginTop: 0 }}>On the lock screen, even with the app closed: <b>5 minutes left</b> and <b>time up</b> for every PC and PS5 controller, and <b>new online bookings / payments to check</b>. Turn it on on each staff phone.</p>
      {state === 'on' ? (<>
        <div className="small pos">On for this phone.</div>
        <div className="gx-btns">
          <button className="btn small" disabled={busy} onClick={() => testPush().then(() => toast('Test sent — lock the phone to see it')).catch((e) => toast(e.message))}>Send a test alert</button>
          <button className="btn small ghost" disabled={busy} onClick={() => turn(false)}>Turn off on this phone</button>
        </div>
      </>) : needsInstall ? <div className="small muted">On iPhone: open the site in Safari → Share → <b>Add to Home Screen</b>, open GRANDXGAMER from the home screen, then turn this on.</div>
        : state === 'unsupported' ? <div className="small muted">This browser can’t show lock-screen alerts. Use Chrome on Android.</div>
        : state === 'blocked' ? <div className="small neg">Notifications are blocked for this site. Allow them in the browser's site settings, then come back.</div>
        : <button className="btn small primary" disabled={busy || state === null} onClick={() => turn(true)}>{busy ? 'Turning on…' : 'Turn on lock-screen alerts'}</button>}
    </Collapsible>
  )
}

// Owner, 19 Oct: the café's Android phone gets the bank's SMS — the GRANDXGAMER app on it reads "money received"
// and the shop matches each payment to a booking / session (supabase/functions/bank-sms). Pair it here once.
function BankPhone({ householdId, toast }) {
  const dialog = useDialog()
  const [phones, setPhones] = useState(null)
  const [code, setCode] = useState(null)
  const load = useCallback(async () => {
    const { data } = await supabase.from('shop_bank_phones').select('id, name, paired_at, last_seen_at, app_version, pair_expires, token_hash').eq('household_id', householdId).order('created_at')
    setPhones(data || [])
  }, [householdId])
  useEffect(() => { load() }, [load])
  async function pair() {
    const c = newPairCode()
    const { error } = await supabase.from('shop_bank_phones').insert({ household_id: householdId, pair_code_hash: await pairCodeHash(c), pair_expires: new Date(Date.now() + 10 * 60_000).toISOString() })
    if (error) { toast(error.message); return }
    setCode(c); load()
  }
  async function remove(p) {
    if (!await dialog.confirm({ title: `Remove ${p.name}?`, message: 'It stops sending bank payments. Payments already read stay.', confirmLabel: 'Remove', danger: true })) return
    const { error } = await supabase.from('shop_bank_phones').delete().eq('id', p.id)
    if (error) toast(error.message); else load()
  }
  const paired = (phones || []).filter((p) => p.paired_at)
  const ago = (t) => { const m = Math.round((Date.now() - new Date(t)) / 60_000); return m < 2 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago` }
  return (
    <Collapsible id="gx-bankphone" title="Bank SMS phone" summary={paired.length ? `${paired.length} phone${paired.length === 1 ? '' : 's'} reading bank SMS` : 'Not set up'}>
      <p className="muted small" style={{ marginTop: 0 }}>The café phone that gets the bank's SMS reads every "money received" and the shop matches it: online bookings and event advances are marked received by themselves, counter payments show ✓ seen in bank, the rest wait in Cash → UPI received. Only the amount, time, payer and UPI ref are sent — never the SMS.</p>
      {paired.map((p) => (
        <div key={p.id} className="line">
          <div className="grow"><b>{p.name}</b><div className="muted small">{p.last_seen_at ? `seen ${ago(p.last_seen_at)}` : 'paired'}{p.app_version ? ` · app ${p.app_version}` : ''}</div></div>
          <button type="button" className="btn small ghost" onClick={() => remove(p)}>Remove</button>
        </div>
      ))}
      {code ? (
        <div className="gx-box" style={{ textAlign: 'center' }}>
          <div className="muted small">On the shop phone: install the app, open it and type this code (10 minutes)</div>
          <div className="mono" style={{ fontSize: 28, fontWeight: 700, letterSpacing: 3, margin: '8px 0' }}>{code.slice(0, 4)}-{code.slice(4)}</div>
          <div className="gx-btns"><a className="btn small" href={pairIntentUrl(code)}>Pair this phone</a><a className="btn small ghost" href="/download/" target="_blank" rel="noreferrer">Download the app</a></div>
        </div>
      ) : <button type="button" className="btn small" onClick={pair}>{paired.length ? '+ Pair another phone' : 'Pair the shop phone'}</button>}
    </Collapsible>
  )
}

export function OnlineBooking({ shop, householdId, toast }) {
  const st = shop.settings || {}
  const [open, setOpen] = useState((st.open_time || '10:00').slice(0, 5))
  const [close, setClose] = useState((st.close_time || '23:00').slice(0, 5))
  const on = st.online_booking !== false
  const link = `${location.origin}/#book`
  async function save(patch, msg) {
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, ...patch, updated_at: new Date().toISOString() })
    if (error) toast(error.message); else { toast(msg); shop.reload() }
  }
  return (
    <Collapsible id="gx-booking" title="Online booking" summary={on ? `On · ${open}–${close}` : "Off"}>
      <p className="muted small" style={{ marginTop: 0 }}>Customers scan the banner at the shop, pick a PC or PS5 for today or tomorrow, pay by UPI and send a request. It shows in Slots to confirm.</p>
      <div className="grid2">
        <label>Opens<input type="time" value={open} onChange={(e) => setOpen(e.target.value)} /></label>
        <label>Closes<input type="time" value={close} onChange={(e) => setClose(e.target.value)} /></label>
      </div>
      <div className="gx-btns" style={{ marginTop: 8 }}>
        <button className="btn small" onClick={() => save({ open_time: open, close_time: close }, 'Shop hours saved')}>Save hours</button>
        <button className={`btn small ${on ? 'ghost' : 'primary'}`} onClick={() => save({ online_booking: !on }, on ? 'Online booking is off' : 'Online booking is on')}>{on ? 'Turn off' : 'Turn on'}</button>
      </div>
      <div className="line"><span className="grow small mono gx-ellipsis">{link.replace(/^https?:\/\//, '')}</span>
        <button className="btn small ghost" onClick={() => navigator.clipboard?.writeText(link).then(() => toast('Booking link copied'), () => toast(link))}>Copy</button>
        <a className="btn small ghost" href={link} target="_blank" rel="noreferrer">Open</a>
      </div>
      <a className="btn block" href={`${location.origin}/#poster`} target="_blank" rel="noreferrer">Print the counter banner</a>
    </Collapsible>
  )
}

// The shop's UPI ID: Floor, deposits and event advances show a QR with the amount filled in.
function Payments({ shop, householdId, toast }) {
  const [upi, setUpi] = useState(shop.settings?.upi_id || '')
  const [name, setName] = useState(shop.settings?.upi_name || 'GRANDXGAMER')
  const [busy, setBusy] = useState(false)
  const valid = /^[\w.\-]{2,}@[a-zA-Z][\w.\-]{1,}$/.test(upi.trim())
  async function save(e) {
    e.preventDefault()
    setBusy(true)
    const { error } = await supabase.from('shop_settings').upsert({ household_id: householdId, upi_id: upi.trim() || null, upi_name: name.trim() || null, updated_at: new Date().toISOString() })
    setBusy(false)
    if (error) toast(error.message); else { toast('UPI ID saved'); shop.reload() }
  }
  return (
    <Collapsible id="gx-payments" title="Payments" summary={shop.settings?.upi_id ? `UPI QR · ${shop.settings.upi_id}` : 'Add the UPI ID for QR codes'} defaultOpen={!shop.settings?.upi_id}>
      <form className="stack" onSubmit={save}>
        <p className="muted small" style={{ margin: 0 }}>Online payments in Slots, deposits and event advances show a QR with the amount filled in. Customers scan it with any UPI app.</p>
        <label>UPI ID<input value={upi} onChange={(e) => setUpi(e.target.value)} placeholder="e.g. shopname@okicici" autoCapitalize="none" spellCheck={false} /></label>
        <label>Name shown to the customer<input value={name} onChange={(e) => setName(e.target.value)} /></label>
        {upi.trim() && !valid && <div className="alert error" style={{ margin: 0 }}>That doesn’t look like a UPI ID (name@bank).</div>}
        <button className="btn primary" disabled={busy || (upi.trim() && !valid)}>{busy ? 'Saving…' : 'Save'}</button>
      </form>
    </Collapsible>
  )
}

// Admin's own sign-in password (staff use PINs the admin resets in Staff). Checks the current one first.
function LoginPassword({ toast }) {
  const [cur, setCur] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  async function save(e) {
    e.preventDefault()
    setError(null)
    if (next.length < 8) { setError('Use at least 8 characters.'); return }
    if (next !== again) { setError('The two new passwords don’t match.'); return }
    setBusy(true)
    const { data: { user } } = await supabase.auth.getUser()
    const check = await supabase.auth.signInWithPassword({ email: user.email, password: cur })
    if (check.error) { setBusy(false); setError('The current password is wrong.'); return }
    const { error } = await supabase.auth.updateUser({ password: next })
    setBusy(false)
    if (error) { setError(error.message); return }
    setCur(''); setNext(''); setAgain('')
    toast('Password changed')
  }
  return (
    <Collapsible id="gx-password" title="Sign-in password" summary="Change the admin password">
      <form className="stack" onSubmit={save}>
        {error && <div className="alert error">{error}</div>}
        <label>Current password<input type="password" autoComplete="current-password" value={cur} onChange={(e) => setCur(e.target.value)} required /></label>
        <label>New password<input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} required /></label>
        <label>New password again<input type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} required /></label>
        <button className="btn primary" disabled={busy || !cur || !next}>{busy ? 'Saving…' : 'Change password'}</button>
      </form>
    </Collapsible>
  )
}
