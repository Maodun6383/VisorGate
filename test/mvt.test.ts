import { describe, expect, it } from 'vitest'
import { congestionOf, Congestion, parseBaseTile, parseTrafficTile, RoadKind } from '../src/mvt'
import { mvt } from './helpers/tiles'

describe('base tiles (OpenMapTiles schema)', () => {
  it('keeps drivable roads with their class, tunnels and ramps', () => {
    const buf = mvt({
      transportation: [
        { type: 2, rings: [[[0, 0], [4096, 4096]]], tags: { class: 'motorway' } },
        { type: 2, rings: [[[0, 100], [100, 100]]], tags: { class: 'minor', brunnel: 'tunnel' } },
        { type: 2, rings: [[[0, 200], [100, 200]]], tags: { class: 'primary', ramp: 1 } },
        { type: 2, rings: [[[0, 300], [100, 300]]], tags: { class: 'path' } },
      ],
    })
    const t = parseBaseTile(buf, 14, 9500, 6100)
    expect(t.roads.map(r => r.kind)).toEqual([RoadKind.Motorway, RoadKind.Minor, RoadKind.Primary])
    expect(t.roads[1].tunnel).toBe(true)
    expect(t.roads[2].ramp).toBe(true)
  })

  it('stores geometry in normalised Mercator for its tile', () => {
    const buf = mvt({ transportation: [{ type: 2, rings: [[[0, 0], [4096, 2048]]], tags: { class: 'primary' } }] })
    const [r] = parseBaseTile(buf, 2, 1, 3).roads
    expect(r.pts[0]).toBeCloseTo(1 / 4, 9)
    expect(r.pts[1]).toBeCloseTo(3 / 4, 9)
    expect(r.pts[2]).toBeCloseTo(2 / 4, 9)
    expect(r.pts[3]).toBeCloseTo(3.5 / 4, 9)
    expect(r.minU).toBeCloseTo(0.25, 9)
    expect(r.maxV).toBeCloseTo(0.875, 9)
  })

  it('turns water polygons into shorelines without the tile-border edges', () => {
    // A square of water that runs off the tile's right edge.
    const buf = mvt({ water: [{ type: 3, rings: [[[2000, 1000], [4096, 1000], [4096, 3000], [2000, 3000], [2000, 1000]]], tags: { class: 'ocean' } }] })
    const lines = parseBaseTile(buf, 14, 0, 0).roads.filter(r => r.kind === RoadKind.Water)
    // Expect the top, left and bottom edges, never the one on x = 4096.
    for (const l of lines) {
      for (let i = 0; i + 3 < l.pts.length; i += 2) {
        const onBorder = l.pts[i] * 2 ** 14 >= 1 - 1e-9 && l.pts[i + 2] * 2 ** 14 >= 1 - 1e-9
        expect(onBorder).toBe(false)
      }
    }
    expect(lines.length).toBeGreaterThan(0)
  })
})

describe('traffic tiles (TomTom vector flow)', () => {
  it('maps relative traffic level to slow / jam and skips free flow', () => {
    expect(congestionOf(0.2, false)).toBe(Congestion.Jam)
    expect(congestionOf(0.6, false)).toBe(Congestion.Slow)
    expect(congestionOf(0.9, false)).toBeNull()
    expect(congestionOf(0.9, true)).toBe(Congestion.Jam)
    expect(congestionOf(undefined, false)).toBeNull()
  })

  it('reads the "Traffic flow" layer', () => {
    const buf = mvt({
      'Traffic flow': [
        { type: 2, rings: [[[0, 0], [100, 0]]], tags: { traffic_level: 0.15, road_type: 'Motorway' } },
        { type: 2, rings: [[[0, 10], [100, 10]]], tags: { traffic_level: 0.55, road_type: 'Local road' } },
        { type: 2, rings: [[[0, 20], [100, 20]]], tags: { traffic_level: 0.95, road_type: 'Local road' } },
        { type: 2, rings: [[[0, 30], [100, 30]]], tags: { traffic_level: 0.95, road_type: 'Local road', road_closure: true } },
      ],
    })
    const t = parseTrafficTile(buf, 15, 0, 0)
    expect(t.lines.map(l => [l.cls, l.major])).toEqual([[Congestion.Jam, true], [Congestion.Slow, false], [Congestion.Jam, false]])
  })
})
