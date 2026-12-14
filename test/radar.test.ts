import { describe, expect, it } from 'vitest'
import { Traffic } from '../src/classify'
import { TILE } from '../src/geo'
import { CAR_X, CAR_Y, LEVEL_JAM, LEVEL_SLOW, neededTiles, RADAR_CENTER, RADAR_RADIUS, RADAR_SIZE, renderRadarMap, type TileSource } from '../src/radar'

const Z = 15

/** A fake world: one tile-sized pattern repeated everywhere, defined by a function of world px. */
function world(base: (x: number, y: number) => number, traffic: (x: number, y: number) => number = () => 0): TileSource & { calls: number } {
  const mk = (f: (x: number, y: number) => number, tx: number, ty: number) => {
    const a = new Uint8Array(TILE * TILE)
    for (let y = 0; y < TILE; y++) for (let x = 0; x < TILE; x++) a[y * TILE + x] = f(tx * TILE + x, ty * TILE + y)
    return a
  }
  const src = {
    calls: 0,
    base(_z: number, x: number, y: number) { src.calls++; return mk(base, x, y) },
    traffic(_z: number, x: number, y: number) { return mk(traffic, x, y) },
  }
  return src
}

const at = (levels: Uint8Array, x: number, y: number) => levels[y * RADAR_SIZE + x]
// Car in the middle of a tile so a few px of road width stay inside one tile.
const CAR = { x: 1000 * TILE + 128.5, y: 2000 * TILE + 128.5 }

describe('renderRadarMap', () => {
  it('draws a north–south road straight up the screen when heading north', () => {
    const src = world((x) => (Math.abs(x - CAR.x) < 2 ? 6 : 0))
    const { levels, missingBase } = renderRadarMap(src, { z: Z, car: CAR, heading: 0, traffic: false })
    expect(missingBase).toBe(0)
    expect(at(levels, CAR_X, CAR_Y - 40)).toBe(6)
    expect(at(levels, CAR_X, CAR_Y + 20)).toBe(6)
    expect(at(levels, CAR_X + 10, CAR_Y - 40)).toBe(0)
  })

  it('turns the same road sideways when heading east', () => {
    const src = world((x) => (Math.abs(x - CAR.x) < 2 ? 6 : 0))
    const { levels } = renderRadarMap(src, { z: Z, car: CAR, heading: 90, traffic: false })
    // Heading east, a north–south road crosses the screen left → right through the car.
    expect(at(levels, CAR_X - 40, CAR_Y)).toBe(6)
    expect(at(levels, CAR_X + 40, CAR_Y)).toBe(6)
    expect(at(levels, CAR_X, CAR_Y - 30)).toBe(0)
  })

  it('leaves everything outside the circle dark', () => {
    const src = world(() => 6)
    const { levels } = renderRadarMap(src, { z: Z, car: CAR, heading: 0, traffic: false })
    expect(at(levels, 0, 0)).toBe(0)
    expect(at(levels, RADAR_SIZE - 1, RADAR_SIZE - 1)).toBe(0)
    expect(at(levels, RADAR_CENTER, RADAR_CENTER - RADAR_RADIUS + 2)).toBe(6)
  })

  it('counts missing base tiles', () => {
    const src: TileSource = { base: () => null, traffic: () => null }
    const { missingBase } = renderRadarMap(src, { z: Z, car: CAR, heading: 0, traffic: true })
    expect(missingBase).toBeGreaterThan(Math.PI * RADAR_RADIUS * RADAR_RADIUS * 0.9)
  })

  it('draws a jam thick and at full brightness', () => {
    // East–west road 3 px wide, 30 px north of the car, jammed.
    const road = (_x: number, y: number) => Math.abs(y - (CAR.y - 30)) < 1.5
    const src = world((x, y) => (road(x, y) ? 4 : 0), (x, y) => (road(x, y) ? Traffic.Jam : 0))
    const { levels } = renderRadarMap(src, { z: Z, car: CAR, heading: 0, traffic: true })
    let col = 0
    for (let y = 0; y < RADAR_SIZE; y++) if (at(levels, CAR_X + 20, y) === LEVEL_JAM) col++
    expect(col).toBeGreaterThanOrEqual(4) // 3 px road + 1 px either side
  })

  it('dashes slow traffic along the road, in any direction', () => {
    for (const heading of [0, 30, 90, 135, 200]) {
      // Diagonal road through the car, slow.
      const road = (x: number, y: number) => Math.abs((x - CAR.x) - (y - CAR.y)) / Math.SQRT2 < 1.5
      const src = world((x, y) => (road(x, y) ? 3 : 0), (x, y) => (road(x, y) ? Traffic.Slow : 0))
      const { levels } = renderRadarMap(src, { z: Z, car: CAR, heading, traffic: true })
      // Walk the road's centre line on screen and look at the on/off runs.
      const θ = (heading * Math.PI) / 180
      const c = Math.cos(θ), s = Math.sin(θ)
      const seq: boolean[] = []
      for (let t = -45; t <= 45; t++) {
        const wx = t / Math.SQRT2, wy = t / Math.SQRT2
        const x = Math.round(CAR_X - 0.5 + wx * c + wy * s)
        const y = Math.round(CAR_Y - 0.5 - wx * s + wy * c)
        if (x < 0 || y < 0 || x >= RADAR_SIZE || y >= RADAR_SIZE) continue
        if (Math.hypot(x - RADAR_CENTER, y - RADAR_CENTER) > RADAR_RADIUS - 2) continue
        seq.push(at(levels, x, y) === LEVEL_SLOW)
      }
      let runsOn = 0, runsOff = 0
      for (let i = 0; i < seq.length; i++) {
        if (i === 0 || seq[i] !== seq[i - 1]) seq[i] ? runsOn++ : runsOff++
      }
      const frac = seq.filter(Boolean).length / seq.length
      expect(runsOn, `heading ${heading}`).toBeGreaterThanOrEqual(4)
      expect(runsOff, `heading ${heading}`).toBeGreaterThanOrEqual(4)
      expect(frac, `heading ${heading}`).toBeGreaterThan(0.4)
      expect(frac, `heading ${heading}`).toBeLessThan(0.8)
    }
  })

  it('keeps free-flowing roads plain', () => {
    const road = (x: number) => Math.abs(x - CAR.x) < 1.5
    const src = world((x) => (road(x) ? 4 : 0), (x) => (road(x) ? Traffic.Free : 0))
    const { levels } = renderRadarMap(src, { z: Z, car: CAR, heading: 0, traffic: true })
    expect(at(levels, CAR_X, CAR_Y - 30)).toBe(4)
  })
})

describe('neededTiles', () => {
  it('asks for 1–9 tiles around the car', () => {
    const tiles = neededTiles({ z: Z, car: CAR, heading: 0, traffic: true })
    expect(tiles.length).toBeGreaterThanOrEqual(1)
    expect(tiles.length).toBeLessThanOrEqual(9)
    expect(tiles.some(t => t.x === 1000 && t.y === 2000)).toBe(true)
  })
})
