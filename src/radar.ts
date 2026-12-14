// Heading-up radar map renderer — the map part only (ring, arrow and labels
// are drawn on top in hud.ts). Pure: tile arrays in, 4-bit levels out.
//
// Traffic encoding on a one-colour display (approved design):
//   free flow → plain road (no mark)
//   slow      → dashed line, medium brightness
//   jam       → thick solid line, full brightness

import { BASE_MAX_LEVEL, Traffic } from './classify'
import { TILE, type Point } from './geo'

export const RADAR_SIZE = 144
export const RADAR_CENTER = 72 // ring centre (x and y)
export const RADAR_RADIUS = 64 // map is clipped to this circle
export const CAR_X = 72
export const CAR_Y = 82 // car sits a little low: more road ahead than behind

export const LEVEL_SLOW = 10
export const LEVEL_JAM = 15
const DASH_PERIOD = 10 // px along the road
const DASH_ON = 6

export interface TileSource {
  /** Brightness levels (0..BASE_MAX_LEVEL) for a 256×256 tile, or null if not loaded. */
  base(z: number, x: number, y: number): Uint8Array | null
  /** Traffic classes for a 256×256 tile, or null if not loaded / traffic off. */
  traffic(z: number, x: number, y: number): Uint8Array | null
}

export interface RadarView {
  z: number
  car: Point // world pixels at zoom z
  heading: number // degrees clockwise from north; screen-up points here
  traffic: boolean
}

export interface RadarResult {
  levels: Uint8Array // RADAR_SIZE², 0..15, 0 outside the circle
  missingBase: number // samples whose base tile was not loaded
}

/** Tiles the radar needs for this view (base layer keys "z/x/y"). */
export function neededTiles(view: RadarView): { z: number; x: number; y: number }[] {
  const reach = RADAR_RADIUS + Math.hypot(CAR_X - RADAR_CENTER, CAR_Y - RADAR_CENTER) + 2
  const n = 2 ** view.z
  const x0 = Math.floor((view.car.x - reach) / TILE)
  const x1 = Math.floor((view.car.x + reach) / TILE)
  const y0 = Math.max(0, Math.floor((view.car.y - reach) / TILE))
  const y1 = Math.min(n - 1, Math.floor((view.car.y + reach) / TILE))
  const out: { z: number; x: number; y: number }[] = []
  for (let ty = y0; ty <= y1; ty++) {
    for (let tx = x0; tx <= x1; tx++) out.push({ z: view.z, x: ((tx % n) + n) % n, y: ty })
  }
  return out
}

export function renderRadarMap(src: TileSource, view: RadarView): RadarResult {
  const S = RADAR_SIZE
  const levels = new Uint8Array(S * S)
  const cls = new Uint8Array(S * S)
  const inside = new Uint8Array(S * S)
  const θ = (view.heading * Math.PI) / 180
  const c = Math.cos(θ)
  const s = Math.sin(θ)
  const n = 2 ** view.z
  const r2 = RADAR_RADIUS * RADAR_RADIUS
  let missingBase = 0

  // Tiny per-call cache so we don't hit the store 20 000 times.
  let lastKey = -1
  let lastBase: Uint8Array | null = null
  let lastTraffic: Uint8Array | null = null

  for (let py = 0; py < S; py++) {
    for (let px = 0; px < S; px++) {
      const i = py * S + px
      const ox = px + 0.5 - RADAR_CENTER
      const oy = py + 0.5 - RADAR_CENTER
      if (ox * ox + oy * oy > r2) continue
      inside[i] = 1
      // Screen offset from the car → world offset (screen-up = heading).
      const dx = px + 0.5 - CAR_X
      const dy = py + 0.5 - CAR_Y
      const wx = view.car.x + dx * c - dy * s
      const wy = view.car.y + dx * s + dy * c
      const ty = Math.floor(wy / TILE)
      if (ty < 0 || ty >= n) continue
      const txRaw = Math.floor(wx / TILE)
      const tx = ((txRaw % n) + n) % n
      const key = ty * n + tx
      if (key !== lastKey) {
        lastKey = key
        lastBase = src.base(view.z, tx, ty)
        lastTraffic = view.traffic ? src.traffic(view.z, tx, ty) : null
      }
      const lx = Math.floor(wx - txRaw * TILE)
      const ly = Math.floor(wy - ty * TILE)
      const j = ly * TILE + lx
      if (lastBase) levels[i] = Math.min(BASE_MAX_LEVEL, lastBase[j])
      else missingBase++
      if (lastTraffic) cls[i] = lastTraffic[j]
    }
  }

  if (view.traffic) applyTraffic(levels, cls, inside)
  return { levels, missingBase }
}

function applyTraffic(levels: Uint8Array, cls: Uint8Array, inside: Uint8Array): void {
  const S = RADAR_SIZE
  // Both traffic marks are widened by a pixel each side so they read as
  // lines on top of the road rather than specks inside it.
  const jam = dilate(cls, Traffic.Jam)
  const slow = dilate(cls, Traffic.Slow)
  const R = 4
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const i = y * S + x
      if (!inside[i]) continue
      if (jam[i]) { levels[i] = LEVEL_JAM; continue }
      if (!slow[i]) continue
      // Slow: dashes along the road. The road's local direction is the
      // principal axis of nearby slow pixels.
      let k = 0, mx = 0, my = 0, sxx = 0, syy = 0, sxy = 0
      for (let yy = Math.max(0, y - R); yy <= Math.min(S - 1, y + R); yy++) {
        for (let xx = Math.max(0, x - R); xx <= Math.min(S - 1, x + R); xx++) {
          if (cls[yy * S + xx] !== Traffic.Slow) continue
          const ex = xx - x
          const ey = yy - y
          k++; mx += ex; my += ey; sxx += ex * ex; syy += ey * ey; sxy += ex * ey
        }
      }
      let on = true
      if (k >= 3) {
        mx /= k; my /= k
        const φ = 0.5 * Math.atan2(2 * (sxy / k - mx * my), sxx / k - mx * mx - (syy / k - my * my))
        // Distance along the road, measured from the car on screen. Anchoring
        // to the car keeps direction noise small (its effect grows with
        // distance from the anchor) and keeps the dashes still between 1 Hz
        // updates instead of hopping along the road.
        const phase = (x + 0.5 - CAR_X) * Math.cos(φ) + (y + 0.5 - CAR_Y) * Math.sin(φ)
        // The axis has no sign (φ and φ+180° are the same road), so the
        // pattern is symmetric around 0: dashes centred on multiples of the
        // period look the same whichever way the projection runs.
        const m = ((phase % DASH_PERIOD) + DASH_PERIOD) % DASH_PERIOD
        on = m < DASH_ON / 2 || m > DASH_PERIOD - DASH_ON / 2
      }
      if (on) levels[i] = LEVEL_SLOW
    }
  }
}

/** Pixels of class `c`, grown by one pixel in every direction. */
function dilate(cls: Uint8Array, c: number): Uint8Array {
  const S = RADAR_SIZE
  const out = new Uint8Array(S * S)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (cls[y * S + x] !== c) continue
      for (let yy = Math.max(0, y - 1); yy <= Math.min(S - 1, y + 1); yy++) {
        for (let xx = Math.max(0, x - 1); xx <= Math.min(S - 1, x + 1); xx++) out[yy * S + xx] = 1
      }
    }
  }
  return out
}
