import { describe, expect, it } from 'vitest'
import { parseDestination } from '../src/places'

const dest = (s: string) => {
  const r = parseDestination(s)
  if (!r.ok) throw new Error(r.reason)
  return r.dest
}

describe('parseDestination', () => {
  it('reads a bare coordinate pair', () => {
    expect(dest('41.0687, 29.0083')).toMatchObject({ lat: 41.0687, lon: 29.0083 })
    expect(dest('41.0687,29.0083')).toMatchObject({ lat: 41.0687, lon: 29.0083 })
  })
  it('prefers the exact place pin in a Google Maps link and takes the name', () => {
    const d = dest('https://www.google.com/maps/place/Zorlu+Center/@41.0670,29.0130,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x0!8m2!3d41.0672!4d29.0158')
    expect(d).toMatchObject({ lat: 41.0672, lon: 29.0158, name: 'Zorlu Center' })
  })
  it('reads ?q= / destination= / OSM / geo: forms', () => {
    expect(dest('https://maps.google.com/?q=41.05,28.99')).toMatchObject({ lat: 41.05, lon: 28.99 })
    expect(dest('https://www.google.com/maps/dir/?api=1&destination=41.1,29.02')).toMatchObject({ lat: 41.1, lon: 29.02 })
    expect(dest('https://www.openstreetmap.org/?mlat=41.03&mlon=28.97#map=17/41.03/28.97')).toMatchObject({ lat: 41.03, lon: 28.97 })
    expect(dest('geo:41.2,29.1')).toMatchObject({ lat: 41.2, lon: 29.1 })
  })
  it('explains short links and rejects text without coordinates', () => {
    expect(parseDestination('https://maps.app.goo.gl/AbCdEf')).toEqual({ ok: false, reason: 'short-link' })
    expect(parseDestination('Taksim')).toEqual({ ok: false, reason: 'not-found' })
    expect(parseDestination('123, 456')).toEqual({ ok: false, reason: 'not-found' })
  })
})
