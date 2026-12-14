import { describe, expect, it } from 'vitest'
import { angleDiff, autoZoom, bearing, distance, HeadingFilter, metersPerPixel, offset, project, Track } from '../src/geo'

describe('projection', () => {
  it('maps 0,0 to the centre of the world', () => {
    const p = project(0, 0, 0)
    expect(p.x).toBeCloseTo(128, 6)
    expect(p.y).toBeCloseTo(128, 6)
  })
  it('puts north up (smaller y) and east right', () => {
    const a = project(41, 29, 15)
    const north = project(41.001, 29, 15)
    const east = project(41, 29.001, 15)
    expect(north.y).toBeLessThan(a.y)
    expect(east.x).toBeGreaterThan(a.x)
  })
  it('agrees with metersPerPixel over a short hop', () => {
    const p = { lat: 41.05, lon: 29.0 }
    const q = offset(p, 90, 500)
    const z = 15
    const dx = project(q.lat, q.lon, z).x - project(p.lat, p.lon, z).x
    expect(dx * metersPerPixel(p.lat, z)).toBeCloseTo(500, -1)
  })
})

describe('angles and distances', () => {
  it('angleDiff takes the short way round', () => {
    expect(angleDiff(350, 10)).toBe(20)
    expect(angleDiff(10, 350)).toBe(-20)
    expect(angleDiff(0, 180)).toBe(180)
  })
  it('bearing north and east', () => {
    expect(bearing({ lat: 41, lon: 29 }, { lat: 41.01, lon: 29 })).toBeCloseTo(0, 3)
    expect(bearing({ lat: 41, lon: 29 }, { lat: 41, lon: 29.01 })).toBeCloseTo(90, 0)
  })
  it('offset and distance round-trip', () => {
    const p = { lat: 41.05, lon: 29.0 }
    const q = offset(p, 37, 250)
    expect(distance(p, q)).toBeCloseTo(250, 0)
    expect(bearing(p, q)).toBeCloseTo(37, 0)
  })
})

describe('autoZoom', () => {
  it('zooms out as speed rises', () => {
    expect(autoZoom(10, null)).toBe(16)
    expect(autoZoom(50, null)).toBe(15)
    expect(autoZoom(110, null)).toBe(14)
  })
  it('has hysteresis around thresholds', () => {
    expect(autoZoom(26, 16)).toBe(16) // just past 25: stay
    expect(autoZoom(31, 16)).toBe(15) // well past: switch
    expect(autoZoom(73, 14)).toBe(14)
    expect(autoZoom(68, 14)).toBe(15)
  })
})

describe('HeadingFilter', () => {
  it('follows GPS course while moving and holds it when stopped', () => {
    const f = new HeadingFilter()
    expect(f.update(90, 10)).toBe(90)
    f.update(100, 10)
    expect(f.value!).toBeGreaterThan(90)
    const held = f.value
    expect(f.update(270, 0.2)).toBe(held) // parked: GPS course is noise
  })
  it('uses the compass only until a GPS course exists', () => {
    const f = new HeadingFilter()
    expect(f.update(null, 0, 45)).toBe(45)
    f.update(180, 5)
    expect(f.update(null, 0, 10)).toBe(180)
  })
  it('wraps through north smoothly', () => {
    const f = new HeadingFilter()
    f.update(350, 10)
    const v = f.update(10, 10)!
    expect(v === 0 || v > 355 || v < 5).toBe(true)
  })
})

describe('Track', () => {
  it('derives speed and course when the device gives none', () => {
    const t = new Track()
    const p = { lat: 41.05, lon: 29.0 }
    const q = offset(p, 45, 20)
    t.push({ ...p, accuracy: 5, speed: null, heading: null, t: 0 })
    t.push({ ...q, accuracy: 5, speed: null, heading: null, t: 2000 })
    expect(t.speed!).toBeCloseTo(10, 0)
    expect(t.course!).toBeCloseTo(45, 0)
  })
  it('ignores a bogus 0° bearing when movement says otherwise', () => {
    const t = new Track()
    const p = { lat: 41.05, lon: 29.0 }
    const q = offset(p, 120, 30)
    t.push({ ...p, accuracy: 5, speed: 15, heading: 0, t: 0 })
    t.push({ ...q, accuracy: 5, speed: 15, heading: 0, t: 2000 })
    expect(t.course!).toBeCloseTo(120, 0)
  })
  it('dead-reckons up to 2 s ahead', () => {
    const t = new Track()
    const p = { lat: 41.05, lon: 29.0 }
    t.push({ ...p, accuracy: 5, speed: 10, heading: 0, t: 1000 })
    const one = t.predict(2000, 0)!
    const far = t.predict(9000, 0)!
    expect(distance(p, one)).toBeCloseTo(10, 0)
    expect(distance(p, far)).toBeCloseTo(20, 0)
  })
})
