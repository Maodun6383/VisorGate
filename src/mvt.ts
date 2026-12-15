// Mapbox Vector Tile parsing for the two layers the radar draws:
//  • OpenFreeMap (OpenMapTiles schema): roads from `transportation`,
//    shorelines from `water`
//  • TomTom vector flow tiles: congested roads from `Traffic flow`
//
// Geometry is stored in normalised Web Mercator units (0..1 across the world)
// so tiles of any zoom can be drawn at any radar zoom.

import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'

export interface Line {
  pts: Float64Array // u0, v0, u1, v1, … (normalised Mercator)
  minU: number
  minV: number
  maxU: number
  maxV: number
}

export const enum RoadKind {
  Motorway,
  Trunk,
  Primary,
  Secondary,
  Tertiary,
  Minor,
  Service,
  Water, // shoreline
}

export interface RoadLine extends Line {
  kind: RoadKind
  tunnel: boolean
  ramp: boolean
}

export const enum Congestion {
  Slow = 2,
  Jam = 3,
}

export interface TrafficLine extends Line {
  cls: Congestion
  major: boolean // motorway / international / major road
}

export interface BaseTile {
  roads: RoadLine[]
}

export interface TrafficTile {
  lines: TrafficLine[]
}

const ROAD_CLASSES: Record<string, RoadKind> = {
  motorway: RoadKind.Motorway,
  trunk: RoadKind.Trunk,
  primary: RoadKind.Primary,
  secondary: RoadKind.Secondary,
  tertiary: RoadKind.Tertiary,
  minor: RoadKind.Minor,
  service: RoadKind.Service,
}

/** traffic_level (relative style) = current speed ÷ free-flow speed. */
export const JAM_BELOW = 0.4
export const SLOW_BELOW = 0.75

export function congestionOf(level: number | undefined, closed: boolean): Congestion | null {
  if (closed) return Congestion.Jam
  if (level == null || !Number.isFinite(level)) return null
  if (level < JAM_BELOW) return Congestion.Jam
  if (level < SLOW_BELOW) return Congestion.Slow
  return null
}

function toLine(ring: { x: number; y: number }[], extent: number, z: number, x: number, y: number, skipTileEdges: boolean): Line[] {
  const n = 2 ** z
  const out: Line[] = []
  let cur: number[] = []
  const flush = () => {
    if (cur.length >= 4) {
      const pts = Float64Array.from(cur)
      let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity
      for (let i = 0; i < pts.length; i += 2) {
        if (pts[i] < minU) minU = pts[i]
        if (pts[i] > maxU) maxU = pts[i]
        if (pts[i + 1] < minV) minV = pts[i + 1]
        if (pts[i + 1] > maxV) maxV = pts[i + 1]
      }
      out.push({ pts, minU, minV, maxU, maxV })
    }
    cur = []
  }
  const edge = (a: { x: number; y: number }, b: { x: number; y: number }) =>
    (a.x <= 0 && b.x <= 0) || (a.x >= extent && b.x >= extent) || (a.y <= 0 && b.y <= 0) || (a.y >= extent && b.y >= extent)
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]
    // A polygon edge along the tile border is not a real shoreline: leave
    // it out and start a new line at this point.
    if (skipTileEdges && i > 0 && edge(ring[i - 1], p)) flush()
    cur.push((x + p.x / extent) / n, (y + p.y / extent) / n)
  }
  flush()
  return out
}

export function parseBaseTile(buf: ArrayBuffer | Uint8Array, z: number, x: number, y: number): BaseTile {
  const tile = new VectorTile(new PbfReader(buf instanceof Uint8Array ? buf : new Uint8Array(buf)))
  const roads: RoadLine[] = []
  const tr = tile.layers.transportation
  if (tr) {
    for (let i = 0; i < tr.length; i++) {
      const f = tr.feature(i)
      if (f.type !== 2) continue
      const kind = ROAD_CLASSES[String(f.properties.class)]
      if (kind === undefined) continue
      const tunnel = f.properties.brunnel === 'tunnel'
      const ramp = f.properties.ramp === 1 || f.properties.ramp === true
      for (const ring of f.loadGeometry()) {
        for (const l of toLine(ring, tr.extent, z, x, y, false)) roads.push({ ...l, kind, tunnel, ramp })
      }
    }
  }
  const water = tile.layers.water
  if (water) {
    for (let i = 0; i < water.length; i++) {
      const f = water.feature(i)
      if (f.type !== 3) continue
      for (const ring of f.loadGeometry()) {
        for (const l of toLine(ring, water.extent, z, x, y, true)) roads.push({ ...l, kind: RoadKind.Water, tunnel: false, ramp: false })
      }
    }
  }
  return { roads }
}

const MAJOR = new Set(['Motorway', 'International road', 'Major road'])

export function parseTrafficTile(buf: ArrayBuffer | Uint8Array, z: number, x: number, y: number): TrafficTile {
  const tile = new VectorTile(new PbfReader(buf instanceof Uint8Array ? buf : new Uint8Array(buf)))
  const lines: TrafficLine[] = []
  const layer = tile.layers['Traffic flow']
  if (!layer) return { lines }
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i)
    if (f.type !== 2) continue
    const cls = congestionOf(Number(f.properties.traffic_level), f.properties.road_closure === true)
    if (cls == null) continue // free flow: nothing to draw
    const major = MAJOR.has(String(f.properties.road_type))
    for (const ring of f.loadGeometry()) {
      for (const l of toLine(ring, layer.extent, z, x, y, false)) lines.push({ ...l, cls, major })
    }
  }
  return { lines }
}
