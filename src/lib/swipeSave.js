import { useEffect, useState } from 'react'

// "Swipe to save" (optional, Settings → Appearance): in the Hisab add sheet, Save becomes a slider you drag across.
// Off by default; remembered on this phone; every open screen follows the change.
const KEY = 'pocketos.swipeSave'
const read = () => { try { return localStorage.getItem(KEY) === '1' } catch { return false } }

export function useSwipeSave() {
  const [on, setOn] = useState(read)
  useEffect(() => {
    const sync = () => setOn(read())
    window.addEventListener('swipe-save-changed', sync)
    return () => window.removeEventListener('swipe-save-changed', sync)
  }, [])
  const set = (v) => {
    try { localStorage.setItem(KEY, v ? '1' : '0') } catch { /* ignore */ }
    setOn(v)
    window.dispatchEvent(new Event('swipe-save-changed'))
  }
  return [on, set]
}

// How far the knob has to travel (0..1 of the track) before it counts as a confirm.
export const CONFIRM_AT = 0.8
export const reached = (x, max) => max > 0 && x / max >= CONFIRM_AT
