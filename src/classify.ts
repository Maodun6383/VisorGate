// Turns Google tile pixels into what the radar draws.
//  • base tiles  → a brightness level per pixel (roads only, see BASE_STYLE)
//  • traffic overlay tiles → a traffic class per pixel
// Pure functions on RGBA arrays, so they run (and are tested) without a DOM.

export const LEVELS = 16 // G2: 4-bit greyscale, "16 levels of green"
export const BASE_MAX_LEVEL = 6 // roads stay dim so traffic stands out

export const enum Traffic {
  None = 0,
  Free = 1,
  Slow = 2,
  Jam = 3,
}

/**
 * Map Tiles API style for the base layer: black ground, no labels, no POIs,
 * roads in three greys by importance. The radar maps grey → green level.
 */
export const BASE_STYLE = [
  { featureType: 'all', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'all', elementType: 'geometry', stylers: [{ color: '#000000' }] },
  { featureType: 'administrative', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#000000' }] },
  { featureType: 'road', elementType: 'geometry.stroke', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.local', elementType: 'geometry.fill', stylers: [{ color: '#6e6e6e' }] },
  { featureType: 'road.arterial', elementType: 'geometry.fill', stylers: [{ color: '#b4b4b4' }] },
  { featureType: 'road.highway', elementType: 'geometry.fill', stylers: [{ color: '#ffffff' }] },
]

/** RGBA (styled base tile) → brightness level 0..BASE_MAX_LEVEL per pixel. */
export function baseLevels(rgba: ArrayLike<number>, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels)
  for (let i = 0, p = 0; p < pixels; p++, i += 4) {
    const a = rgba[i + 3] / 255
    const lum = (0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]) * a
    out[p] = Math.round((lum / 255) * BASE_MAX_LEVEL)
  }
  return out
}

/**
 * Classify one traffic-overlay pixel by hue. Google draws traffic as
 * green (free), orange/yellow (slow), red and dark red (jam); grey casings
 * and faint anti-aliased edges are ignored.
 */
export function classifyTraffic(r: number, g: number, b: number, a: number): Traffic {
  if (a < 96) return Traffic.None
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  if (max < 40) return Traffic.None
  const sat = (max - min) / max
  if (sat < 0.3) return Traffic.None
  let h: number
  const d = max - min
  if (max === r) h = ((g - b) / d) % 6
  else if (max === g) h = (b - r) / d + 2
  else h = (r - g) / d + 4
  h *= 60
  if (h < 0) h += 360
  if (h >= 70 && h <= 170) return Traffic.Free
  if (h >= 18 && h < 70) return Traffic.Slow
  if (h < 18 || h >= 330) return Traffic.Jam
  return Traffic.None
}

/** RGBA (traffic overlay tile) → Traffic class per pixel. */
export function trafficClasses(rgba: ArrayLike<number>, pixels: number): Uint8Array {
  const out = new Uint8Array(pixels)
  for (let i = 0, p = 0; p < pixels; p++, i += 4) {
    out[p] = classifyTraffic(rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3])
  }
  return out
}
