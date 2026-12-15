// Dev-only visual check: the real App, PreviewDisplay and network code, with
// window.fetch answering from a synthetic world (OpenFreeMap TileJSON and
// tiles, TomTom flow tiles, a Valhalla route) built as real MVT bytes.
import '@fontsource/rajdhani/latin-500.css'
import '@fontsource/rajdhani/latin-700.css'
import { App } from '../../src/app'
import { PreviewDisplay } from '../../src/display'
import { offset, toUV, type Fix, type LatLon } from '../../src/geo'
import type { LocationFeed, LocStatus } from '../../src/location'
import { DEFAULT_SETTINGS, type Settings } from '../../src/settings'
import { CARD_H, CARD_W, paintTurnCard } from '../../src/turncard'
import { mvt, type FeatureSpec } from '../helpers/tiles'

const HOME = { lat: 41.0665, lon: 28.995 }
const at = (x: number, y: number): LatLon => offset(offset(HOME, 90, x), 0, y) // metres east / north

type Road = { pts: [number, number][]; cls: string; level?: number }
const roads: Road[] = []
for (let k = -7; k <= 7; k++) {
  roads.push({ pts: [[k * 120, -900], [k * 120 + 15, 900]], cls: 'minor' })
  roads.push({ pts: [[-900, k * 110], [900, k * 110 - 10]], cls: 'minor' })
}
roads.push({ pts: [[0, -900], [0, 250], [40, 900]], cls: 'primary' })
roads.push({ pts: [[-900, 250], [900, 262]], cls: 'secondary' })
roads.push({ pts: [[-900, -500], [900, 700]], cls: 'motorway' })
const traffic: Road[] = [
  { pts: [[0, 40], [0, 240]], cls: '', level: 0.55 }, // slow on our road
  { pts: [[150, 253], [650, 259]], cls: '', level: 0.2 }, // jam after the turn
  { pts: [[-600, -300], [-100, 33]], cls: '', level: 0.15 }, // jam on the motorway
]
const water = [[700, -900], [1200, -900], [1200, 900], [700, 900], [700, -900]] as [number, number][]

function tileFeatures(list: Road[], z: number, x: number, y: number, tags: (r: Road) => FeatureSpec['tags']): FeatureSpec[] {
  const n = 2 ** z
  return list.map(r => ({
    type: 2 as const,
    rings: [r.pts.map(([mx, my]) => {
      const p = at(mx, my)
      const { u, v } = toUV(p.lat, p.lon)
      return [Math.round((u * n - x) * 4096), Math.round((v * n - y) * 4096)] as [number, number]
    })],
    tags: tags(r),
  }))
}

const route = [at(0, -900), at(0, 0), at(0, 250), at(300, 256), at(700, 260)]
function encode6(pts: LatLon[]): string {
  let out = '', plat = 0, plon = 0
  const enc = (v: number) => { let s = v < 0 ? ~(v << 1) : v << 1, r = ''; while (s >= 0x20) { r += String.fromCharCode((0x20 | (s & 0x1f)) + 63); s >>= 5 } return r + String.fromCharCode(s + 63) }
  for (const p of pts) { const la = Math.round(p.lat * 1e6), lo = Math.round(p.lon * 1e6); out += enc(la - plat) + enc(lo - plon); plat = la; plon = lo }
  return out
}

const realFetch = window.fetch.bind(window)
window.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input)
  const bin = (b: Uint8Array) => new Response(b, { status: 200 })
  if (url === 'https://tiles.openfreemap.org/planet') return new Response(JSON.stringify({ tiles: ['https://tiles.openfreemap.org/planet/test/{z}/{x}/{y}.pbf'] }))
  let m = /openfreemap\.org\/planet\/test\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(url)
  if (m) {
    const [z, x, y] = m.slice(1).map(Number)
    const w = tileFeatures([{ pts: water, cls: '' }], z, x, y, () => ({ class: 'ocean' }))
    return bin(mvt({
      transportation: tileFeatures(roads, z, x, y, r => ({ class: r.cls })),
      water: w.map(f => ({ ...f, type: 3 as const })),
    }))
  }
  m = /tile\/flow\/relative\/(\d+)\/(\d+)\/(\d+)\.pbf/.exec(url)
  if (m) {
    const [z, x, y] = m.slice(1).map(Number)
    return bin(mvt({ 'Traffic flow': tileFeatures(traffic, z, x, y, r => ({ traffic_level: r.level!, road_type: 'Major road' })) }))
  }
  if (url.includes('valhalla1.openstreetmap.de/route')) {
    return new Response(JSON.stringify({ trip: { summary: { length: 1.85, time: 260 }, legs: [{ shape: encode6(route), maneuvers: [
      { type: 1, instruction: 'Kuzeye gidin.', street_names: ['Büyükdere Cd.'], length: 1.15, time: 150, begin_shape_index: 0 },
      { type: 10, instruction: 'Halaskargazi Cd. üzerinde sağa dönün.', street_names: ['Halaskargazi Cd.'], length: 0.7, time: 110, begin_shape_index: 2 },
      { type: 4, instruction: 'Hedefe vardınız.', length: 0, time: 0, begin_shape_index: 4 },
    ] }] } }))
  }
  return realFetch(input)
}) as typeof fetch

class FixedFeed implements LocationFeed {
  readonly label = 'test'
  constructor(private f: Omit<Fix, 't'> | null) {}
  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void) {
    if (!this.f) { onStatus('waiting'); return }
    onStatus('ok'); onFix({ ...this.f, t: Date.now() })
  }
  stop() {}
}

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
const out = document.getElementById('out')!
function frame(name: string, w = 576, h = 288): HTMLCanvasElement {
  const wrap = document.createElement('figure'); wrap.style.margin = '0'
  const cap = document.createElement('figcaption'); cap.textContent = name; cap.style.cssText = 'color:#ccc;font:14px sans-serif'
  const cv = document.createElement('canvas'); cv.dataset.scene = name; cv.width = w; cv.height = h
  wrap.append(cap, cv); out.append(wrap)
  return cv
}

async function scene(name: string, fix: Omit<Fix, 't'> | null, patch: Partial<Settings> = {}, navTo?: LatLon): Promise<void> {
  const cv = frame(name)
  const settings: Settings = { ...DEFAULT_SETTINGS, tomtomKey: 'test', ...patch }
  const mem = new Map<string, string>()
  const app = new App(settings, { get: async k => mem.get(k) ?? null, set: async (k, v) => { mem.set(k, v) } }, () => new FixedFeed(fix))
  app.addDisplay(new PreviewDisplay(cv))
  app.start()
  await sleep(150)
  if (navTo) await app.navigate({ ...navTo, name: 'Halaskargazi' })
  await sleep(250)
  app.render()
  await sleep(100)
  app.render()
  await sleep(150)
}

await document.fonts.load('700 60px Rajdhani')
const p = (x: number, y: number) => at(x, y)
await scene('serbest sürüş, kuzey, 47 km/h', { ...p(0, -150), accuracy: 5, speed: 47 / 3.6, heading: 2 })
await scene('serbest sürüş, TomTom anahtarı yok', { ...p(0, -150), accuracy: 5, speed: 47 / 3.6, heading: 2 }, { tomtomKey: '' })
await scene('navigasyon, dönüşe ~420 m', { ...p(0, -170), accuracy: 5, speed: 45 / 3.6, heading: 0 }, {}, route[4])
await scene('navigasyon, dönüşe ~120 m', { ...p(0, 120), accuracy: 5, speed: 30 / 3.6, heading: 0 }, {}, route[4])
await scene('GPS zayıf, otoyol 90 km/h', { ...p(-300, -130), accuracy: 80, speed: 90 / 3.6, heading: 54 })

// Turn-card gallery.
const gallery = frame('dönüş kartları', CARD_W * 3, CARD_H * 3)
const g = gallery.getContext('2d')!
const cards: [number, number | null, number, string][] = [
  [9, null, 600, 'Hafif sağ'], [15, null, 220, 'Sola dön'], [11, null, 90, 'Keskin sağ'],
  [12, null, 300, 'U dönüşü'], [20, null, 1400, 'Sağdan çık'], [24, null, 500, 'Solda kal'],
  [26, 2, 180, 'Göbek: 2. çıkış'], [26, 3, 60, 'Göbek: 3. çıkış'], [4, null, 40, 'Varış'],
]
cards.forEach(([type, exitCount, d, label], i) => {
  const c = document.createElement('canvas'); c.width = CARD_W; c.height = CARD_H
  paintTurnCard(c, { type, exitCount, toManeuver: d, label })
  g.drawImage(c, (i % 3) * CARD_W, Math.floor(i / 3) * CARD_H)
})
g.globalCompositeOperation = 'multiply'; g.fillStyle = '#7dff9b'; g.fillRect(0, 0, gallery.width, gallery.height)
;(window as unknown as { done: boolean }).done = true
