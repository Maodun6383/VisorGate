import { describe, expect, it } from 'vitest'
import { distance, offset, type LatLon } from '../src/geo'
import { Congestion, type TrafficLine } from '../src/mvt'
import { buildRoute, congestionAhead, decodePolyline6, locate, Navigator, remainingTime } from '../src/nav'
import { toUV } from '../src/geo'

// Encoder (test-only) for polyline6, to build Valhalla-like responses.
function encode6(pts: LatLon[]): string {
  let out = '', plat = 0, plon = 0
  const enc = (v: number) => {
    let s = v < 0 ? ~(v << 1) : v << 1
    let r = ''
    while (s >= 0x20) { r += String.fromCharCode((0x20 | (s & 0x1f)) + 63); s >>= 5 }
    return r + String.fromCharCode(s + 63)
  }
  for (const p of pts) {
    const lat = Math.round(p.lat * 1e6), lon = Math.round(p.lon * 1e6)
    out += enc(lat - plat) + enc(lon - plon)
    plat = lat; plon = lon
  }
  return out
}

// An L-shaped route: 600 m north, then 400 m east.
const A = { lat: 41.06, lon: 28.99 }
const B = offset(A, 0, 600)
const C = offset(B, 90, 400)
const pts = [A, offset(A, 0, 300), B, offset(B, 90, 200), C]
const resp = {
  trip: {
    legs: [{
      shape: encode6(pts),
      maneuvers: [
        { type: 1, instruction: 'Kuzeye gidin.', street_names: ['Birinci Cd.'], length: 0.6, time: 60, begin_shape_index: 0 },
        { type: 10, instruction: 'İkinci Sk. üzerinde sağa dönün.', street_names: ['İkinci Sk.'], length: 0.4, time: 40, begin_shape_index: 2 },
        { type: 4, instruction: 'Hedefe vardınız.', length: 0, time: 0, begin_shape_index: 4 },
      ],
    }],
    summary: { length: 1.0, time: 100 },
  },
}

describe('polyline6', () => {
  it('round-trips', () => {
    const back = decodePolyline6(encode6(pts))
    back.forEach((p, i) => { expect(p.lat).toBeCloseTo(pts[i].lat, 6); expect(p.lon).toBeCloseTo(pts[i].lon, 6) })
  })
})

describe('route building and tracking', () => {
  const r = buildRoute(resp)
  it('places manoeuvres by distance along the route', () => {
    expect(r.total).toBeCloseTo(1000, -1)
    expect(r.maneuvers[1].at).toBeCloseTo(600, -1)
    expect(r.maneuvers[1].street).toBe('İkinci Sk.')
    expect(r.maneuvers[1].timeAt).toBe(60)
  })
  it('locates a position on the route', () => {
    const p = locate(r, offset(offset(A, 0, 250), 90, 8), 0)
    expect(p.along).toBeCloseTo(250, -1)
    expect(p.offBy).toBeCloseTo(8, 0)
  })
  it('interpolates time left between manoeuvres', () => {
    expect(remainingTime(r, 0)).toBeCloseTo(100, 0)
    expect(remainingTime(r, 300)).toBeCloseTo(70, 0)
    expect(remainingTime(r, 800)).toBeCloseTo(20, 0)
  })
  it('gives the next manoeuvre and the distance to it', () => {
    const n = new Navigator()
    n.set(r, { ...C, name: 'Hedef' })
    const s = n.update(offset(A, 0, 450), 5, 10, 0)!
    expect(s.maneuver?.type).toBe(10)
    expect(s.toManeuver).toBeCloseTo(150, -1)
    expect(s.remaining).toBeCloseTo(550, -1)
    expect(s.arrived).toBe(false)
  })
  it('reroutes only after being off the route for a while', () => {
    const n = new Navigator()
    let reroutes = 0
    n.onReroute = () => reroutes++
    n.set(r, { ...C, name: 'Hedef' })
    const off = offset(offset(A, 0, 300), 270, 120) // 120 m west of the road
    n.update(off, 5, 10, 0)
    n.update(off, 5, 10, 3000)
    expect(reroutes).toBe(0)
    const s = n.update(off, 5, 10, 5000)!
    expect(s.offRoute).toBe(true)
    expect(reroutes).toBe(1)
    n.update(off, 5, 10, 9000) // within the 15 s cooldown
    expect(reroutes).toBe(1)
  })
  it('arrives near the destination', () => {
    const n = new Navigator()
    n.set(r, { ...C, name: 'Hedef' })
    expect(n.update(offset(C, 270, 10), 5, 3, 0)!.arrived).toBe(true)
  })
  it('hands the radar the route from the car onwards', () => {
    const n = new Navigator()
    n.set(r, { ...C, name: 'Hedef' })
    n.update(offset(A, 0, 450), 5, 10, 0)
    const ahead = n.ahead()!
    const start = toUV(offset(A, 0, 450).lat, offset(A, 0, 450).lon)
    expect(ahead[0]).toBeCloseTo(start.u, 7)
    expect(ahead.length / 2).toBe(3 + 1) // the car's point + B, B+200, C
  })
})

describe('congestion ahead', () => {
  const r = buildRoute(resp)
  const lineAlong = (from: LatLon, to: LatLon, cls: Congestion): TrafficLine => {
    const a = toUV(from.lat, from.lon), b = toUV(to.lat, to.lon)
    return { pts: Float64Array.from([a.u, a.v, b.u, b.v]), minU: Math.min(a.u, b.u), maxU: Math.max(a.u, b.u), minV: Math.min(a.v, b.v), maxV: Math.max(a.v, b.v), cls, major: true }
  }
  it('finds a jam on the route and how far it is', () => {
    const jam = lineAlong(offset(B, 90, 50), offset(B, 90, 350), Congestion.Jam)
    const a = congestionAhead(r, 100, [jam])!
    expect(a.cls).toBe(Congestion.Jam)
    expect(a.inM).toBeGreaterThan(520)
    expect(a.inM).toBeLessThan(580)
    expect(a.lengthM).toBeGreaterThan(240)
  })
  it('ignores congestion on other roads and short blips', () => {
    const elsewhere = lineAlong(offset(A, 90, 200), offset(offset(A, 90, 200), 0, 500), Congestion.Jam)
    expect(congestionAhead(r, 0, [elsewhere])).toBeNull()
    const blip = lineAlong(offset(A, 0, 100), offset(A, 0, 140), Congestion.Slow)
    expect(congestionAhead(r, 0, [blip])).toBeNull()
  })
  it('only looks ahead, not behind', () => {
    const behind = lineAlong(offset(A, 0, 0), offset(A, 0, 250), Congestion.Jam)
    expect(congestionAhead(r, 400, [behind])).toBeNull()
    expect(distance(A, B)).toBeCloseTo(600, -1)
  })
})
