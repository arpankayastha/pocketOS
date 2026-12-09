import { CheckIcon, SettingsIcon, PlusIcon } from '../lib/icons'
import { householdColor } from '../lib/colors'

const HINTS = { lists: 'Shopping lists and occasions', vault: 'Passwords and secure notes', will: 'The will' }

// "More" (phones): the household you are in, the other modules and Settings — what used to sit in the top bar.
export default function More({ households, activeId, onSwitch, onCreate, onManage, modules, openModule, openSettings, waiting, member }) {
  const active = households.find((h) => h.id === activeId)
  return (
    <section className="more fade-in">
      <h1 className="more-title">More</h1>
      {households.length > 0 && (
        <div className="card more-hh">
          <div className="more-hh-head">
            <span className="home-av" style={{ background: householdColor(active, households) }}>{(active?.name || '?').trim().slice(0, 1).toUpperCase()}</span>
            <div className="grow">
              <b>{active?.name || 'Household'}</b>
              <div className="muted small">{member ? 'Household login' : households.length > 1 ? `${households.length} households` : 'Your household'}</div>
            </div>
          </div>
          {!member && households.length > 1 && (
            <div className="more-hh-list" role="radiogroup" aria-label="Household">
              {households.map((h) => (
                <button key={h.id} type="button" role="radio" aria-checked={h.id === activeId} className={h.id === activeId ? 'on' : ''} onClick={() => onSwitch(h.id)}>
                  <span className="home-av" style={{ background: householdColor(h, households) }}>{h.name.trim().slice(0, 1).toUpperCase()}</span>
                  <span className="grow ellipsis">{h.name}</span>{h.id === activeId && <CheckIcon />}
                </button>
              ))}
            </div>
          )}
          {!member && (
            <div className="more-hh-actions">
              <button type="button" className="chip chip-btn" onClick={onCreate}><PlusIcon /> New household</button>
              <button type="button" className="chip chip-btn" onClick={onManage}>Manage</button>
            </div>
          )}
        </div>
      )}
      <div className="more-grid">
        {modules.filter((m) => m.id !== 'budget').map((m) => (
          <button key={m.id} type="button" className="more-tile" onClick={() => openModule(m.id)}>
            <span className="more-ic"><m.icon /></span>
            <b>{m.label}</b><span className="muted small">{HINTS[m.id] || ''}</span>
          </button>
        ))}
        <button type="button" className="more-tile" onClick={openSettings}>
          <span className="more-ic"><SettingsIcon />{waiting > 0 && <i className="more-dot" aria-label={`${waiting} waiting for approval`} />}</span>
          <b>Settings</b><span className="muted small">{waiting > 0 ? `${waiting} waiting for approval` : 'Accounts, look, phone'}</span>
        </button>
      </div>
    </section>
  )
}
