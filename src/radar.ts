// Heading-up radar map renderer — the map part only (ring, arrow and labels
// are drawn on top in hud.ts). Vector tiles in, 4-bit levels out.
//
// Traffic encoding on a one-colour display (approved design):
//   free flow → plain road (no mark)
//   slow      → dashed line, medium brightness
//   jam       → thick solid line, full brightness
// With a route, the road ahead becomes a hollow tube the traffic marks fill.

import { Congestion, RoadKind, type BaseTile, type Line, type TrafficTile } from './mvt'
import { Raster } from './raster'

export const RADAR_SIZE = 144
export const RADAR_CENTER = 72 // ring centre (x and y)
export const RADAR_RADIUS = 64 // map is clipped to this circle
export const CAR_X = 72
export const CAR_Y = 82 // car sits a little low: more road ahead than behind

export const LEVEL_SLOW = 10
export const LEVEL_JAM = 15
export const LEVEL_ROUTE = 12
const DASH = { period: 10, on: 6 }

/** Road look at zoom 16: [level, width px]. Widths scale with zoom. */
const ROAD_STYLE: Record<RoadKind, [number, number]> = {
  [RoadKind.Motorway]: [6, 4.2],
  [RoadKind.Trunk]: [6, 4],
  [RoadKind.Primary]: [5, 3.4],
  [RoadKind.Secondary]: [5, 3],
  [RoadKind.Tertiary]: [4, 2.6],
  [RoadKind.Minor]: [3, 2],
  [RoadKind.Service]: [2, 1.4],
  [RoadKind.Water]: [2, 1],
}

export interface RadarView {
  z: number // view zoom (fractional allowed)
  u: number // car, normalised Mercator
  v: number
  heading: number // degrees clockwise from north; screen-up points here
}

export interface RadarLayers {
  base: BaseTile[]
  traffic: TrafficTile[] | null
  /** Route ahead of the car, normalised Mercator pairs. */
  route?: Float64Array | null
}

/** Tile coordinates (at zoom tz) the radar needs for this view. */
export function tilesFor(view: RadarView, tz: number): { x: number; y: number }[] {
  const S = 256 * 2 ** view.z
  const reach = (RADAR_RADIUS + Math.hypot(CAR_X - RADAR_CENTER, CAR_Y - RADAR_CENTER) + 4) / S
  const n = 2 ** tz
  const x0 = Math.floor((view.u - reach) * n)
  const x1 = Math.floor((view.u + reach) * n)
  const y0 = Math.max(0, Math.floor((view.v - reach) * n))
  const y1 = Math.min(n - 1, Math.floor((view.v + reach) * n))
  const out: { x: number; y: number }[] = []
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) out.push({ x: ((x % n) + n) % n, y })
  return out
}

/** Screen transform for a view: normalised Mercator → radar pixels. */
export function projector(view: RadarView) {
  const S = 256 * 2 ** view.z
  const θ = (view.heading * Math.PI) / 180
  const c = Math.cos(θ)
  const s = Math.sin(θ)
  const reach = (RADAR_RADIUS + 20) / S
  return {
    S,
    x: (u: number, v: number) => CAR_X + ((u - view.u) * c + (v - view.v) * s) * S,
    y: (u: number, v: number) => CAR_Y + (-(u - view.u) * s + (v - view.v) * c) * S,
    visible: (l: Line) => l.maxU >= view.u - reach && l.minU <= view.u + reach && l.maxV >= view.v - reach && l.minV <= view.v + reach,
  }
}

const zoomScale = (z: number) => Math.max(0.45, 2 ** ((z - 16) * 0.5))

export function renderRadar(view: RadarView, layers: RadarLayers): Uint8Array {
  const r = new Raster(RADAR_SIZE)
  const P = projector(view)
  const k = zoomScale(view.z)

  const draw = (pts: Float64Array, width: number, level: number, mode: 'max' | 'clear' = 'max', dashed = false) => {
    let along = 0
    let px = P.x(pts[0], pts[1])
    let py = P.y(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) {
      const qx = P.x(pts[i], pts[i + 1])
      const qy = P.y(pts[i], pts[i + 1])
      const len = Math.hypot(qx - px, qy - py)
      // Skip segments that are nowhere near the radar.
      if (Math.max(px, qx) > -8 && Math.min(px, qx) < RADAR_SIZE + 8 && Math.max(py, qy) > -8 && Math.min(py, qy) < RADAR_SIZE + 8) {
        r.segment(px, py, qx, qy, width, level, mode, dashed ? { start: along, ...DASH } : undefined)
      }
      along += len
      px = qx
      py = qy
    }
  }

  // Base roads, minor first so major roads sit on top.
  const roads = layers.base.flatMap(t => t.roads).filter(P.visible).sort((a, b) => b.kind - a.kind)
  for (const l of roads) {
    const [lvl, w] = ROAD_STYLE[l.kind]
    const width = l.kind === RoadKind.Water ? 1 : Math.max(1, w * k * (l.ramp ? 0.8 : 1))
    draw(l.pts, width, l.tunnel ? Math.max(1, lvl - 2) : lvl)
  }

  // Route: a bright hollow tube along the road ahead.
  if (layers.route && layers.route.length >= 4) {
    draw(layers.route, Math.max(6, 7 * k), LEVEL_ROUTE)
    draw(layers.route, Math.max(2.5, 3.2 * k), 0, 'clear')
  }

  // Traffic on top: jam solid and thick, slow dashed.
  if (layers.traffic) {
    for (const l of layers.traffic.flatMap(t => t.lines).filter(P.visible)) {
      const base = (l.major ? 3.6 : 2.6) * k
      if (l.cls === Congestion.Jam) draw(l.pts, Math.max(3.5, base + 2), LEVEL_JAM)
      else draw(l.pts, Math.max(3, base + 1), LEVEL_SLOW, 'max', true)
    }
  }

  r.clipCircle(RADAR_CENTER, RADAR_CENTER, RADAR_RADIUS)
  return r.levels
}
