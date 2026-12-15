// Finding a destination: Photon search (OpenStreetMap data), or a pasted
// coordinate / map link. Reading a link only extracts the coordinates in
// its text; no map service is contacted for that.

import type { LatLon } from './geo'
import type { Destination } from './nav'

export const PHOTON = 'https://photon.komoot.io'

export interface Place extends Destination {
  detail: string // street / district / city line
}

interface PhotonFeature {
  geometry: { coordinates: [number, number] }
  properties: Record<string, string | undefined>
}

export async function searchPlaces(q: string, near: LatLon | null): Promise<Place[]> {
  const params = new URLSearchParams({ q, limit: '8' })
  if (near) { params.set('lat', near.lat.toFixed(5)); params.set('lon', near.lon.toFixed(5)) }
  const res = await fetch(`${PHOTON}/api/?${params}`)
  if (!res.ok) throw new Error(`Arama HTTP ${res.status}`)
  const j = await res.json() as { features?: PhotonFeature[] }
  return (j.features ?? []).map(f => {
    const p = f.properties
    const street = [p.street, p.housenumber].filter(Boolean).join(' ')
    const area = [p.district, p.city ?? p.county, p.state].filter(Boolean)
    const name = p.name ?? (street || area[0] || 'Konum')
    const detail = [street && street !== name ? street : null, ...area].filter(Boolean).slice(0, 3).join(', ')
    return { name, detail, lat: f.geometry.coordinates[1], lon: f.geometry.coordinates[0] }
  })
}

export type Parsed =
  | { ok: true; dest: Destination }
  | { ok: false; reason: 'short-link' | 'not-found' }

const num = '(-?\\d{1,3}(?:\\.\\d+)?)'
const valid = (lat: number, lon: number) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180

/** Coordinates from "41.07, 29.01", geo: URIs, or Google/OSM/Apple map links. */
export function parseDestination(text: string): Parsed {
  const s = text.trim()
  if (/(maps\.app\.goo\.gl|goo\.gl\/maps)/i.test(s)) return { ok: false, reason: 'short-link' }
  let decoded = s
  try { decoded = decodeURIComponent(s.replace(/\+/g, ' ')) } catch { /* keep raw */ }
  const name = /\/place\/([^/@]+)/.exec(decoded)?.[1]?.trim()
  const patterns = [
    new RegExp(`!3d${num}!4d${num}`), // Google place pin (most exact)
    new RegExp(`[?&](?:q|ll|query|destination|daddr|center)=${num},\\s*${num}`),
    new RegExp(`@${num},${num}`), // Google map centre
    new RegExp(`mlat=${num}&mlon=${num}`), // OpenStreetMap marker
    new RegExp(`#map=\\d+/${num}/${num}`), // OpenStreetMap view
    new RegExp(`geo:${num},${num}`),
    new RegExp(`^${num}\\s*,\\s*${num}$`), // bare "lat, lon"
  ]
  for (const re of patterns) {
    const m = re.exec(decoded)
    if (!m) continue
    const lat = Number(m[1])
    const lon = Number(m[2])
    if (!valid(lat, lon)) continue
    return { ok: true, dest: { lat, lon, name: name || `${lat.toFixed(5)}, ${lon.toFixed(5)}` } }
  }
  return { ok: false, reason: 'not-found' }
}
