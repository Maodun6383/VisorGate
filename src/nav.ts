// Turn-by-turn navigation: Valhalla (FOSSGIS public server, OpenStreetMap
// data) for the route, then GPS tracking along it on the phone: progress,
// next manoeuvre, off-route → reroute, arrival, and congestion ahead from
// the TomTom traffic tiles.

import { distance, toUV, type LatLon } from './geo'
import { Congestion, type TrafficLine } from './mvt'

export const VALHALLA = 'https://valhalla1.openstreetmap.de'

export interface Destination extends LatLon {
  name: string
}

export interface Maneuver {
  type: number // Valhalla maneuver type
  instruction: string
  street: string | null
  at: number // metres from route start where it happens
  timeAt: number // seconds from route start
  exitCount: number | null
}

export interface Route {
  pts: LatLon[]
  cum: number[] // metres from start at each point
  total: number // metres
  duration: number // seconds (no live traffic)
  maneuvers: Maneuver[]
  uv: Float64Array // pts in normalised Mercator, for drawing
}

/** Google/Valhalla encoded polyline with 6-digit precision. */
export function decodePolyline6(s: string): LatLon[] {
  const out: LatLon[] = []
  let i = 0, lat = 0, lon = 0
  const next = () => {
    let result = 0, shift = 0, b: number
    do {
      b = s.charCodeAt(i++) - 63
      result |= (b & 0x1f) << shift
      shift += 5
    } while (b >= 0x20)
    return result & 1 ? ~(result >> 1) : result >> 1
  }
  while (i < s.length) {
    lat += next()
    lon += next()
    out.push({ lat: lat / 1e6, lon: lon / 1e6 })
  }
  return out
}

interface ValhallaManeuver {
  type: number
  instruction: string
  street_names?: string[]
  begin_street_names?: string[]
  length: number // km
  time: number // s
  begin_shape_index: number
  roundabout_exit_count?: number
}

interface ValhallaResponse {
  trip: {
    legs: { shape: string; maneuvers: ValhallaManeuver[] }[]
    summary: { length: number; time: number }
  }
}

export function buildRoute(resp: ValhallaResponse): Route {
  const leg = resp.trip.legs[0]
  const pts = decodePolyline6(leg.shape)
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + distance(pts[i - 1], pts[i]))
  const total = cum[cum.length - 1] ?? 0
  let t = 0
  const maneuvers: Maneuver[] = leg.maneuvers.map(m => {
    const mm: Maneuver = {
      type: m.type,
      instruction: m.instruction,
      street: m.street_names?.[0] ?? m.begin_street_names?.[0] ?? null,
      at: cum[Math.min(m.begin_shape_index, cum.length - 1)] ?? 0,
      timeAt: t,
      exitCount: m.roundabout_exit_count ?? null,
    }
    t += m.time
    return mm
  })
  const uv = new Float64Array(pts.length * 2)
  pts.forEach((p, i) => { const q = toUV(p.lat, p.lon); uv[i * 2] = q.u; uv[i * 2 + 1] = q.v })
  return { pts, cum, total, duration: resp.trip.summary.time, maneuvers, uv }
}

export async function fetchRoute(from: LatLon, to: LatLon, heading: number | null): Promise<Route> {
  const origin: Record<string, number> = { lat: from.lat, lon: from.lon }
  if (heading != null) { origin.heading = Math.round(heading); origin.heading_tolerance = 60 }
  const req = {
    locations: [origin, { lat: to.lat, lon: to.lon }],
    costing: 'auto',
    units: 'kilometers',
    language: 'tr-TR',
  }
  // GET with ?json= keeps it a simple CORS request (no preflight).
  let res: Response
  try {
    res = await fetch(`${VALHALLA}/route?json=${encodeURIComponent(JSON.stringify(req))}`)
  } catch (e) {
    throw new Error(`Rota sunucusuna ulaşılamadı: ${(e as Error).message}`)
  }
  if (!res.ok) {
    let msg = `HTTP ${res.status}`
    try { msg = ((await res.json()) as { error?: string }).error ?? msg } catch { /* keep */ }
    throw new Error(`Rota bulunamadı: ${msg}`)
  }
  return buildRoute(await res.json() as ValhallaResponse)
}

// ── tracking ────────────────────────────────────────────────────────────
export interface Progress {
  along: number // metres travelled along the route
  offBy: number // metres from the route line
  segment: number // index of the route segment we are on
}

/** Local flat projection around `o`, metres. */
const meters = (o: LatLon) => {
  const kx = 111_320 * Math.cos((o.lat * Math.PI) / 180)
  return (p: LatLon) => ({ x: (p.lon - o.lon) * kx, y: (p.lat - o.lat) * 110_574 })
}

/**
 * Where on the route are we? Searches near the last known segment first
 * (routes can pass the same place twice), then the whole route.
 */
export function locate(route: Route, pos: LatLon, hint: number): Progress {
  const m = meters(pos)
  const best = { d: Infinity, along: 0, seg: hint }
  const scan = (from: number, to: number) => {
    for (let i = Math.max(0, from); i < Math.min(route.pts.length - 1, to); i++) {
      const a = m(route.pts[i])
      const b = m(route.pts[i + 1])
      const dx = b.x - a.x, dy = b.y - a.y
      const len2 = dx * dx + dy * dy
      let t = len2 > 0 ? -(a.x * dx + a.y * dy) / len2 : 0
      t = Math.max(0, Math.min(1, t))
      const d = Math.hypot(a.x + t * dx, a.y + t * dy)
      if (d < best.d) { best.d = d; best.seg = i; best.along = route.cum[i] + t * (route.cum[i + 1] - route.cum[i]) }
    }
  }
  scan(hint - 3, hint + 80)
  if (best.d > 60) scan(0, route.pts.length)
  return { along: best.along, offBy: best.d, segment: best.seg }
}

export interface NavState {
  maneuver: Maneuver | null // the next one to do
  toManeuver: number // metres
  remaining: number // metres
  remainingTime: number // seconds
  arrived: boolean
  offRoute: boolean
}

export class Navigator {
  route: Route | null = null
  dest: Destination | null = null
  private hint = 0
  private offSince: number | null = null
  private lastReroute = -Infinity
  progress: Progress | null = null
  onReroute: () => void = () => {}

  set(route: Route, dest: Destination): void {
    this.route = route
    this.dest = dest
    this.hint = 0
    this.offSince = null
    this.progress = null
  }

  clear(): void {
    this.route = null
    this.dest = null
    this.progress = null
  }

  update(pos: LatLon, accuracy: number | null, speed: number | null, now: number): NavState | null {
    const r = this.route
    if (!r || !this.dest) return null
    const p = locate(r, pos, this.hint)
    this.hint = p.segment
    this.progress = p
    const remaining = Math.max(0, r.total - p.along)
    const arrived = distance(pos, this.dest) < 30 || remaining < 20
    // Off route: well away from the line for a few seconds while moving.
    const limit = Math.max(35, (accuracy ?? 0) * 1.5)
    const away = p.offBy > limit && (speed ?? 0) > 1
    if (away) this.offSince ??= now
    else this.offSince = null
    const offRoute = this.offSince != null && now - this.offSince > 4000
    if (offRoute && !arrived && now - this.lastReroute > 15_000) {
      this.lastReroute = now
      this.onReroute()
    }
    const maneuver = r.maneuvers.find(m => m.at > p.along + 3) ?? r.maneuvers[r.maneuvers.length - 1] ?? null
    const toManeuver = maneuver ? Math.max(0, maneuver.at - p.along) : remaining
    return { maneuver, toManeuver, remaining, remainingTime: remainingTime(r, p.along), arrived, offRoute }
  }

  /** The route from here on, as normalised Mercator pairs for the radar. */
  ahead(): Float64Array | null {
    const r = this.route
    const p = this.progress
    if (!r || !p) return null
    const i = p.segment
    const a = r.pts[i]
    const b = r.pts[i + 1] ?? a
    const segLen = r.cum[i + 1] - r.cum[i] || 1
    const t = Math.max(0, Math.min(1, (p.along - r.cum[i]) / segLen))
    const start = toUV(a.lat + (b.lat - a.lat) * t, a.lon + (b.lon - a.lon) * t)
    const rest = r.uv.subarray((i + 1) * 2)
    const out = new Float64Array(rest.length + 2)
    out[0] = start.u
    out[1] = start.v
    out.set(rest, 2)
    return out
  }
}

/** Time left, interpolated between manoeuvres (Valhalla's estimates). */
export function remainingTime(r: Route, along: number): number {
  const ms = r.maneuvers
  if (!ms.length) return r.duration * (1 - along / Math.max(1, r.total))
  let i = 0
  while (i + 1 < ms.length && ms[i + 1].at <= along) i++
  const cur = ms[i]
  const next = ms[i + 1]
  const endAt = next ? next.at : r.total
  const endT = next ? next.timeAt : r.duration
  const span = Math.max(1, endAt - cur.at)
  const k = Math.max(0, Math.min(1, (along - cur.at) / span))
  const tNow = cur.timeAt + k * (endT - cur.timeAt)
  return Math.max(0, r.duration - tNow)
}

// ── congestion ahead ────────────────────────────────────────────────────
export interface Ahead {
  cls: Congestion
  inM: number // metres until it starts
  lengthM: number
}

/**
 * First congested stretch on the route within `lookM` metres, found by
 * sampling the route every 20 m and looking for TomTom slow/jam lines
 * within ~15 m. Short blips (< 80 m) are ignored.
 */
export function congestionAhead(r: Route, along: number, lines: TrafficLine[], lookM = 3000): Ahead | null {
  if (!lines.length) return null
  const step = 20
  const near = 15
  const end = Math.min(r.total, along + lookM)
  let i = 0
  let found: Ahead | null = null
  for (let s = along; s <= end; s += step) {
    while (i + 1 < r.cum.length - 1 && r.cum[i + 1] < s) i++
    const a = r.pts[i]
    const b = r.pts[i + 1] ?? a
    const seg = r.cum[i + 1] - r.cum[i] || 1
    const t = Math.max(0, Math.min(1, (s - r.cum[i]) / seg))
    const p = { lat: a.lat + (b.lat - a.lat) * t, lon: a.lon + (b.lon - a.lon) * t }
    const cls = congestionAt(p, lines, near)
    if (cls != null) {
      if (!found) found = { cls, inM: s - along, lengthM: 0 }
      found.lengthM += step
      if (cls === Congestion.Jam) found.cls = Congestion.Jam
    } else if (found) {
      if (found.lengthM >= 80) return found
      found = null
    }
  }
  return found && found.lengthM >= 80 ? found : null
}

function congestionAt(p: LatLon, lines: TrafficLine[], nearM: number): Congestion | null {
  const { u, v } = toUV(p.lat, p.lon)
  const mPerUnit = 40075016.686 * Math.cos((p.lat * Math.PI) / 180)
  const r = nearM / mPerUnit
  const r2 = r * r
  let best: Congestion | null = null
  for (const l of lines) {
    if (l.maxU < u - r || l.minU > u + r || l.maxV < v - r || l.minV > v + r) continue
    const q = l.pts
    for (let k = 0; k + 3 < q.length; k += 2) {
      const ax = q[k] - u, ay = q[k + 1] - v
      const dx = q[k + 2] - q[k], dy = q[k + 3] - q[k + 1]
      const len2 = dx * dx + dy * dy
      let t = len2 > 0 ? -(ax * dx + ay * dy) / len2 : 0
      t = Math.max(0, Math.min(1, t))
      const ex = ax + t * dx, ey = ay + t * dy
      if (ex * ex + ey * ey <= r2) {
        if (l.cls === Congestion.Jam) return Congestion.Jam
        best = Congestion.Slow
        break
      }
    }
  }
  return best
}
