// Web Mercator math, zoom choice and heading/position smoothing.
// Pure functions only — everything here is unit-tested in Node.

export const TILE = 256
const EARTH_CIRCUMFERENCE_M = 40075016.686
const DEG = Math.PI / 180

export interface LatLon {
  lat: number
  lon: number
}

export interface Point {
  x: number
  y: number
}

/** World pixel coordinates at zoom z (256 px tiles, x east, y south). */
export function project(lat: number, lon: number, z: number): Point {
  const size = TILE * 2 ** z
  const sin = Math.min(0.9999, Math.max(-0.9999, Math.sin(lat * DEG)))
  return {
    x: ((lon + 180) / 360) * size,
    y: (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * size,
  }
}

/** Ground metres covered by one world pixel at this latitude and zoom. */
export function metersPerPixel(lat: number, z: number): number {
  return (EARTH_CIRCUMFERENCE_M * Math.cos(lat * DEG)) / (TILE * 2 ** z)
}

/** Shortest signed angle from a to b, in degrees (-180, 180]. */
export function angleDiff(a: number, b: number): number {
  let d = (((b - a) % 360) + 540) % 360 - 180
  if (d === -180) d = 180
  return d
}

export const norm360 = (a: number): number => ((a % 360) + 360) % 360

/** Initial bearing from p to q in degrees clockwise from north. */
export function bearing(p: LatLon, q: LatLon): number {
  const φ1 = p.lat * DEG
  const φ2 = q.lat * DEG
  const Δλ = (q.lon - p.lon) * DEG
  const y = Math.sin(Δλ) * Math.cos(φ2)
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ)
  return norm360(Math.atan2(y, x) / DEG)
}

/** Distance in metres (equirectangular; accurate enough below a few km). */
export function distance(p: LatLon, q: LatLon): number {
  const x = (q.lon - p.lon) * DEG * Math.cos(((p.lat + q.lat) / 2) * DEG)
  const y = (q.lat - p.lat) * DEG
  return Math.hypot(x, y) * 6371008.8
}

/** Point reached by moving `meters` from p along `heading` (small distances). */
export function offset(p: LatLon, heading: number, meters: number): LatLon {
  const R = 6371008.8
  const dLat = (meters * Math.cos(heading * DEG)) / R
  const dLon = (meters * Math.sin(heading * DEG)) / (R * Math.cos(p.lat * DEG))
  return { lat: p.lat + dLat / DEG, lon: p.lon + dLon / DEG }
}

// ── zoom ────────────────────────────────────────────────────────────────
export const MIN_ZOOM = 13
export const MAX_ZOOM = 17

/**
 * Tile zoom picked from speed: slow streets get a close view, highways a wide
 * one. `prev` adds hysteresis so the radar doesn't flip at a threshold.
 * Radar radius (64 px) ≈ 115 m at z16, 230 m at z15, 460 m at z14 (Istanbul).
 */
export function autoZoom(kmh: number | null, prev: number | null): number {
  const v = kmh ?? 0
  const pick = (s: number) => (s < 25 ? 16 : s < 75 ? 15 : 14)
  const raw = pick(v)
  if (prev == null || raw === prev) return raw
  // Only switch once we are 5 km/h past the threshold: zooming out (faster)
  // must still hold at v − 5, zooming in (slower) at v + 5.
  const nudged = pick(raw < prev ? v - 5 : v + 5)
  return nudged === prev ? prev : raw
}

export function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(z)))
}

// ── heading ─────────────────────────────────────────────────────────────
/**
 * Heading for a heading-up map. GPS course is trusted only while moving
 * (it is noise when parked); below that we hold the last value, or use the
 * phone compass if there has never been a course.
 */
export class HeadingFilter {
  value: number | null = null
  private source: 'gps' | 'compass' | null = null

  constructor(private minSpeedMps = 1.5, private alpha = 0.5) {}

  update(gpsHeading: number | null | undefined, speedMps: number | null | undefined, compass?: number | null): number | null {
    const moving = speedMps != null && speedMps >= this.minSpeedMps
    if (moving && gpsHeading != null && Number.isFinite(gpsHeading)) {
      this.blend(gpsHeading, this.source === 'gps' ? this.alpha : 1)
      this.source = 'gps'
    } else if (this.source !== 'gps' && compass != null && Number.isFinite(compass)) {
      this.blend(compass, this.source === 'compass' ? 0.3 : 1)
      this.source = 'compass'
    }
    return this.value
  }

  private blend(target: number, k: number): void {
    this.value = this.value == null ? norm360(target) : norm360(this.value + angleDiff(this.value, target) * k)
  }
}

// ── position ────────────────────────────────────────────────────────────
export interface Fix extends LatLon {
  accuracy: number | null // metres
  speed: number | null // m/s
  heading: number | null // degrees
  t: number // ms epoch
}

/**
 * Turns raw fixes into what the HUD needs: speed (measured or derived), a
 * course when the device gives none, and a dead-reckoned position between
 * fixes so the radar glides instead of jumping once a second.
 */
export class Track {
  last: Fix | null = null
  speed: number | null = null
  course: number | null = null

  push(f: Fix): void {
    const prev = this.last
    let speed = f.speed != null && f.speed >= 0 ? f.speed : null
    let course = f.heading != null && f.heading >= 0 && Number.isFinite(f.heading) ? f.heading : null
    if (prev && f.t > prev.t) {
      const d = distance(prev, f)
      const dt = (f.t - prev.t) / 1000
      if (speed == null && dt > 0 && dt < 10) speed = d / dt
      if (d > 5) {
        // Some hosts report 0 instead of "no bearing"; trust movement then.
        const derived = bearing(prev, f)
        if (course == null || (course === 0 && Math.abs(angleDiff(0, derived)) > 30)) course = derived
      }
    }
    this.speed = speed
    if (course != null) this.course = course
    this.last = f
  }

  /** Position predicted at time `now` along `heading` (max 2 s ahead). */
  predict(now: number, heading: number | null): LatLon | null {
    const f = this.last
    if (!f) return null
    if (heading == null || this.speed == null || this.speed < 1) return { lat: f.lat, lon: f.lon }
    const dt = Math.min(2, Math.max(0, (now - f.t) / 1000))
    return offset(f, heading, this.speed * dt)
  }
}

export const kmh = (mps: number | null): number | null => (mps == null ? null : mps * 3.6)

/** Normalised Web Mercator (0..1 across the world), as used by the vector tiles. */
export function toUV(lat: number, lon: number): { u: number; v: number } {
  const p = project(lat, lon, 0)
  return { u: p.x / TILE, v: p.y / TILE }
}
