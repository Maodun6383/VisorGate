// Settings and small persisted state. Stored in the Even app's storage when
// the bridge is present (localStorage kept as a mirror), so the TomTom key
// stays on this phone only — it is never part of the build or the repository.

import type { Destination } from './nav'
import type { KV } from './vtiles'

export interface Settings {
  tomtomKey: string
  favorites: Destination[]
  traffic: boolean
  showCompass: boolean
  zoomOffset: number // -2 (far) … +2 (near), added to the speed-based zoom
  refreshMs: 1000 | 500
  dailyCap: number // TomTom traffic tiles per day; fetching stops beyond this
  simulate: boolean
}

export const DEFAULT_SETTINGS: Settings = {
  tomtomKey: '',
  favorites: [],
  traffic: true,
  showCompass: true,
  zoomOffset: 0,
  refreshMs: 1000,
  dailyCap: 3000,
  simulate: false,
}

const KEY = 'visorgate.settings.v1'
const USAGE_KEY = 'visorgate.usage.v1'

let store: KV = {
  async get(key) {
    try { return window.localStorage.getItem(key) } catch { return null }
  },
  async set(key, value) {
    try { window.localStorage.setItem(key, value) } catch { /* storage unavailable */ }
  },
}

export function kv(): KV {
  return store
}

/** Prefer the Even app's storage when the bridge is present. */
export function useBridgeStorage(bridge: {
  getLocalStorage(k: string): Promise<string>
  setLocalStorage(k: string, v: string): Promise<boolean>
}): void {
  const local = store
  store = {
    async get(key) {
      try {
        const v = await bridge.getLocalStorage(key)
        if (v) return v
      } catch { /* fall through */ }
      return local.get(key)
    },
    async set(key, value) {
      await local.set(key, value)
      try { await bridge.setLocalStorage(key, value) } catch { /* ignore */ }
    },
  }
}

export function sanitize(s: Partial<Settings>): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS, ...s }
  out.tomtomKey = typeof out.tomtomKey === 'string' ? out.tomtomKey.trim() : ''
  out.favorites = Array.isArray(out.favorites)
    ? out.favorites
      .filter(f => f && typeof f.name === 'string' && Number.isFinite(f.lat) && Number.isFinite(f.lon))
      .slice(0, 20)
      .map(f => ({ name: f.name.slice(0, 60), lat: f.lat, lon: f.lon }))
    : []
  out.traffic = out.traffic !== false
  out.showCompass = out.showCompass !== false
  out.zoomOffset = Math.max(-2, Math.min(2, Math.round(Number(out.zoomOffset) || 0)))
  out.refreshMs = out.refreshMs === 500 ? 500 : 1000
  const cap = Math.round(Number(out.dailyCap))
  out.dailyCap = Number.isFinite(cap) && cap >= 100 ? Math.min(cap, 100_000) : DEFAULT_SETTINGS.dailyCap
  out.simulate = out.simulate === true
  return out
}

export async function loadSettings(): Promise<Settings> {
  try {
    const raw = await store.get(KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    delete parsed.apiKey // v0.1 stored a Google key; no longer used
    return sanitize(parsed)
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export const saveSettings = (s: Settings) => store.set(KEY, JSON.stringify(s))

export async function loadUsage(): Promise<{ day: string; count: number } | null> {
  try {
    const raw = await store.get(USAGE_KEY)
    if (!raw) return null
    const v = JSON.parse(raw)
    return typeof v.day === 'string' ? { day: v.day, count: Number(v.count) || 0 } : null
  } catch {
    return null
  }
}

let usageTimer = 0
/** Persist the daily tile counter (debounced). */
export function saveUsage(day: string, count: number): void {
  clearTimeout(usageTimer)
  usageTimer = window.setTimeout(() => void store.set(USAGE_KEY, JSON.stringify({ day, count })), 2000)
}
