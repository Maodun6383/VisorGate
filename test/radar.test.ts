import { describe, expect, it } from 'vitest'
import { Congestion, RoadKind, type RoadLine, type TrafficLine } from '../src/mvt'
import { CAR_X, CAR_Y, LEVEL_JAM, LEVEL_ROUTE, LEVEL_SLOW, RADAR_SIZE, renderRadar, tilesFor, type RadarView } from '../src/radar'
import { Raster } from '../src/raster'

const Z = 16
const S = 256 * 2 ** Z
// Car somewhere around Istanbul, in normalised Mercator.
const view = (heading = 0): RadarView => ({ z: Z, u: 0.5805, v: 0.3747, heading })
const px = (n: number) => n / S // radar pixels → normalised units at Z

function line(points: [number, number][], extra: Partial<RoadLine> = {}): RoadLine {
  const pts = Float64Array.from(points.flat())
  const us = points.map(p => p[0]), vs = points.map(p => p[1])
  return { pts, minU: Math.min(...us), maxU: Math.max(...us), minV: Math.min(...vs), maxV: Math.max(...vs), kind: RoadKind.Primary, tunnel: false, ramp: false, ...extra }
}
const at = (levels: Uint8Array, x: number, y: number) => levels[Math.round(y) * RADAR_SIZE + Math.round(x)]

describe('Raster', () => {
  it('draws thick anti-aliased lines with round ends', () => {
    const r = new Raster(20)
    r.segment(2, 10, 18, 10, 3, 10)
    expect(r.levels[10 * 20 + 10]).toBe(10)
    expect(r.levels[8 * 20 + 10]).toBe(5) // anti-aliased edge
    expect(r.levels[7 * 20 + 10]).toBe(0)
    expect(r.levels[10 * 20 + 0]).toBeLessThan(5) // round cap fades out
  })
  it('dashes along the line', () => {
    const r = new Raster(40)
    r.segment(0, 20, 40, 20, 2, 10, 'max', { start: 0, period: 10, on: 6 })
    const row = Array.from(r.levels.subarray(20 * 40, 21 * 40)).map(v => (v > 5 ? 1 : 0))
    expect(row.slice(0, 10).join('')).toBe('1111110000')
    expect(row.slice(10, 20).join('')).toBe('1111110000')
  })
})

describe('renderRadar', () => {
  const v0 = view()
  const northSouth = line([[v0.u, v0.v - px(200)], [v0.u, v0.v + px(200)]])

  it('draws a north–south road up the screen when heading north', () => {
    const lv = renderRadar(view(0), { base: [{ roads: [northSouth] }], traffic: null })
    expect(at(lv, CAR_X, CAR_Y - 40)).toBe(5)
    expect(at(lv, CAR_X + 10, CAR_Y - 40)).toBe(0)
  })

  it('turns it sideways when heading east', () => {
    const lv = renderRadar(view(90), { base: [{ roads: [northSouth] }], traffic: null })
    expect(at(lv, CAR_X - 40, CAR_Y)).toBe(5)
    expect(at(lv, CAR_X, CAR_Y - 30)).toBe(0)
  })

  it('keeps everything inside the circle', () => {
    const big = line([[v0.u - px(300), v0.v - px(300)], [v0.u + px(300), v0.v + px(300)]], { kind: RoadKind.Motorway })
    const lv = renderRadar(view(0), { base: [{ roads: [big] }], traffic: null })
    expect(at(lv, 0, 0)).toBe(0)
    expect(at(lv, RADAR_SIZE - 1, RADAR_SIZE - 1)).toBe(0)
  })

  it('draws jams thick and bright, slow traffic dashed', () => {
    const jam: TrafficLine = { ...northSouth, cls: Congestion.Jam, major: true }
    const lv = renderRadar(view(0), { base: [{ roads: [northSouth] }], traffic: [{ lines: [jam] }] })
    let wide = 0
    for (let x = CAR_X - 6; x <= CAR_X + 6; x++) if (at(lv, x, CAR_Y - 30) === LEVEL_JAM) wide++
    expect(wide).toBeGreaterThanOrEqual(4)

    const slow: TrafficLine = { ...northSouth, cls: Congestion.Slow, major: false }
    const lv2 = renderRadar(view(0), { base: [{ roads: [northSouth] }], traffic: [{ lines: [slow] }] })
    const col: number[] = []
    for (let y = 20; y < 120; y++) col.push(at(lv2, CAR_X, y) === LEVEL_SLOW ? 1 : 0)
    const runs = col.join('').split(/0+/).filter(Boolean)
    expect(runs.length).toBeGreaterThanOrEqual(6) // dashes, not one solid line
    expect(Math.max(...runs.map(r => r.length))).toBeLessThanOrEqual(8)
  })

  it('draws the route as a hollow tube that traffic fills', () => {
    const route = Float64Array.from([v0.u, v0.v, v0.u, v0.v - px(200)])
    const lv = renderRadar(view(0), { base: [{ roads: [northSouth] }], traffic: null, route })
    // Edges bright, centre hollow.
    const row = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map(dx => at(lv, CAR_X + dx - 0.5, CAR_Y - 30))
    expect(Math.max(...row)).toBe(LEVEL_ROUTE)
    expect(row[4]).toBe(0)
    const jam: TrafficLine = { ...northSouth, cls: Congestion.Jam, major: true }
    const lv2 = renderRadar(view(0), { base: [{ roads: [northSouth] }], traffic: [{ lines: [jam] }], route })
    expect(at(lv2, CAR_X - 0.5, CAR_Y - 30)).toBe(LEVEL_JAM)
  })
})

describe('tilesFor', () => {
  it('needs 1–4 tiles at the base zoom', () => {
    const t = tilesFor(view(), 14)
    expect(t.length).toBeGreaterThanOrEqual(1)
    expect(t.length).toBeLessThanOrEqual(4)
  })
})
