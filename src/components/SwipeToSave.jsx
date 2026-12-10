import { useRef, useState } from 'react'
import { reached } from '../lib/swipeSave'

// A slider that confirms when the knob is dragged most of the way across. Touch / mouse via pointer events;
// keyboard: Enter or Space confirms, so it never traps anyone who can't drag.
export default function SwipeToSave({ label, busyLabel = 'Saving…', busy, disabled, onConfirm }) {
  const track = useRef(null)
  const [x, setX] = useState(0)
  const [drag, setDrag] = useState(false)
  const start = useRef(0)
  const KNOB = 52
  const max = () => Math.max(0, (track.current?.clientWidth || 0) - KNOB - 8)

  function down(e) {
    if (busy || disabled) return
    e.currentTarget.setPointerCapture?.(e.pointerId)
    start.current = e.clientX - x
    setDrag(true)
  }
  function move(e) {
    if (!drag) return
    setX(Math.min(max(), Math.max(0, e.clientX - start.current)))
  }
  function up() {
    if (!drag) return
    setDrag(false)
    if (reached(x, max())) { setX(max()); onConfirm() } else setX(0)
  }
  // After a save that keeps the sheet open the parent re-renders with busy=false: bring the knob home.
  if (!busy && !drag && x !== 0 && !reached(x, max())) setX(0)
  const pct = max() ? x / max() : 0

  return (
    <div ref={track} className={`sts ${disabled ? 'off' : ''}`} role="button" tabIndex={disabled ? -1 : 0}
      aria-label={label} aria-disabled={disabled || busy}
      onKeyDown={(e) => { if ((e.key === 'Enter' || e.key === ' ') && !busy && !disabled) { e.preventDefault(); onConfirm() } }}>
      <div className="sts-fill" style={{ width: x + KNOB + 4 }} />
      <span className="sts-label" style={{ opacity: 1 - pct * 1.3 }}>{busy ? busyLabel : label}</span>
      <div className={`sts-knob ${drag ? 'drag' : ''}`} style={{ transform: `translateX(${x}px)` }}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} aria-hidden="true">›››</div>
    </div>
  )
}
