// Position feeds: the Even app (SDK location API), the browser's
// geolocation (handy when testing the page in a normal browser), and a
// simulated drive for trying the radar without getting in the car.

import { AppLocationAccuracy, type AppLocation, type EvenAppBridge } from '@evenrealities/even_hub_sdk'
import { bearing, distance, type Fix, type LatLon } from './geo'

export type LocStatus = 'waiting' | 'ok' | 'denied' | 'unavailable'

export interface LocationFeed {
  readonly label: string
  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void): void
  stop(): void
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

export class BridgeFeed implements LocationFeed {
  readonly label = 'Even uygulaması'
  private unsub: (() => void) | null = null

  constructor(private bridge: EvenAppBridge) {}

  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void): void {
    const toFix = (l: AppLocation): Fix => ({
      lat: l.latitude,
      lon: l.longitude,
      accuracy: num(l.accuracy),
      speed: num(l.speed),
      heading: num(l.heading),
      t: Date.now(),
    })
    this.unsub = this.bridge.onAppLocationChanged(l => {
      if (!l || !Number.isFinite(l.latitude)) return
      onStatus('ok')
      onFix(toFix(l))
    })
    void (async () => {
      try {
        const first = await this.bridge.getAppLocation({ accuracy: AppLocationAccuracy.High, timeoutMs: 8000 })
        if (first) { onStatus('ok'); onFix(toFix(first)) }
        const ok = await this.bridge.startAppLocationUpdates({ accuracy: AppLocationAccuracy.High, intervalMs: 1000, distanceFilter: 0 })
        if (!ok && !first) onStatus('denied')
      } catch {
        onStatus('unavailable')
      }
    })()
  }

  stop(): void {
    this.unsub?.()
    this.unsub = null
    void this.bridge.stopAppLocationUpdates().catch(() => {})
  }
}

export class BrowserFeed implements LocationFeed {
  readonly label = 'Tarayıcı konumu'
  private watch: number | null = null

  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void): void {
    if (!('geolocation' in navigator)) { onStatus('unavailable'); return }
    this.watch = navigator.geolocation.watchPosition(
      p => {
        onStatus('ok')
        onFix({
          lat: p.coords.latitude,
          lon: p.coords.longitude,
          accuracy: num(p.coords.accuracy),
          speed: num(p.coords.speed),
          heading: num(p.coords.heading),
          t: Date.now(),
        })
      },
      e => onStatus(e.code === e.PERMISSION_DENIED ? 'denied' : 'unavailable'),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 },
    )
  }

  stop(): void {
    if (this.watch != null) navigator.geolocation.clearWatch(this.watch)
    this.watch = null
  }
}

/**
 * A drive along Büyükdere Caddesi (Taksim → Maslak and back), a busy road
 * where live traffic usually shows. Waypoints are approximate, so the arrow
 * may sit beside the road now and then; it is for testing tiles and traffic.
 */
export const SIM_ROUTE: (LatLon & { kmh: number })[] = [
  { lat: 41.0369, lon: 28.9858, kmh: 30 }, // Taksim
  { lat: 41.0455, lon: 28.9877, kmh: 40 }, // Harbiye
  { lat: 41.0530, lon: 28.9875, kmh: 40 }, // Osmanbey
  { lat: 41.0600, lon: 28.9878, kmh: 45 }, // Şişli
  { lat: 41.0665, lon: 28.9950, kmh: 50 }, // Mecidiyeköy
  { lat: 41.0690, lon: 29.0080, kmh: 60 }, // Zincirlikuyu
  { lat: 41.0810, lon: 29.0100, kmh: 70 }, // Levent
  { lat: 41.0860, lon: 29.0070, kmh: 70 }, // 4. Levent
  { lat: 41.1100, lon: 29.0210, kmh: 80 }, // Maslak
]

export class SimFeed implements LocationFeed {
  readonly label = 'Simülasyon'
  private timer = 0
  private route: (LatLon & { kmh: number })[]

  constructor(route = SIM_ROUTE) {
    this.route = [...route, ...route.slice(0, -1).reverse()]
  }

  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void): void {
    let seg = 0
    let along = 0 // metres into the current segment
    let last = Date.now()
    onStatus('ok')
    const step = () => {
      const now = Date.now()
      const dt = Math.min(3, (now - last) / 1000)
      last = now
      along += (this.route[seg].kmh / 3.6) * dt
      for (;;) {
        const len = Math.max(1, distance(this.route[seg], this.route[seg + 1]))
        if (along < len) break
        along -= len
        seg = (seg + 1) % (this.route.length - 1)
      }
      const p = this.route[seg]
      const q = this.route[seg + 1]
      const k = along / Math.max(1, distance(p, q))
      onFix({
        lat: p.lat + (q.lat - p.lat) * k,
        lon: p.lon + (q.lon - p.lon) * k,
        accuracy: 5,
        speed: p.kmh / 3.6,
        heading: bearing(p, q),
        t: now,
      })
    }
    step()
    this.timer = window.setInterval(step, 1000)
  }

  stop(): void {
    clearInterval(this.timer)
  }
}
