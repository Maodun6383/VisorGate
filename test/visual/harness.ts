// Dev-only visual check: the real App + PreviewDisplay fed by synthetic,
// Google-coloured tiles (anti-aliased canvas drawing → classify → radar).
import '@fontsource/rajdhani/latin-500.css'
import '@fontsource/rajdhani/latin-700.css'
import { App } from '../../src/app'
import { baseLevels, trafficClasses } from '../../src/classify'
import { PreviewDisplay } from '../../src/display'
import { offset, project, TILE, type Fix } from '../../src/geo'
import type { LocationFeed, LocStatus } from '../../src/location'
import { DEFAULT_SETTINGS } from '../../src/settings'
import type { Layer, TileFetcher } from '../../src/tiles'

const HOME = { lat: 41.0665, lon: 28.995 }

function drawWorld(ctx: CanvasRenderingContext2D, layer: Layer, z: number): void {
  const c = project(HOME.lat, HOME.lon, z)
  const line = (pts: [number, number][], w: number, color: string) => {
    ctx.strokeStyle = color; ctx.lineWidth = w; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
    ctx.beginPath(); pts.forEach(([x, y], i) => (i ? ctx.lineTo(c.x + x, c.y + y) : ctx.moveTo(c.x + x, c.y + y))); ctx.stroke()
  }
  if (layer === 'base') {
    for (let k = -6; k <= 6; k++) { line([[k * 45, -600], [k * 45 + 20, 600]], 2, '#6e6e6e'); line([[-600, k * 50], [600, k * 50 - 15]], 2, '#6e6e6e') }
    line([[-600, 500], [600, -700]], 5, '#b4b4b4') // arterial, diagonal
    line([[0, 600], [0, -40], [30, -300], [60, -700]], 5, '#b4b4b4') // our road
    line([[-700, -62], [700, -48]], 7, '#ffffff') // highway across
  } else {
    line([[0, 600], [0, -40]], 3, '#63d668') // free on our road
    line([[0, -40], [30, -300]], 3, '#ff974d') // slow ahead
    line([[-700, -62], [-20, -55]], 3, '#f23c32') // jam, highway west
    line([[-20, -55], [700, -48]], 3, '#63d668') // free, highway east
    line([[-600, 500], [600, -700]], 3, '#ff974d') // slow diagonal
  }
}

const fetcher: TileFetcher = {
  async fetch(layer, z, x, y) {
    const cv = document.createElement('canvas'); cv.width = cv.height = TILE
    const ctx = cv.getContext('2d', { willReadFrequently: true })!
    if (layer === 'base') { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, TILE, TILE) }
    ctx.translate(-x * TILE, -y * TILE)
    drawWorld(ctx, layer, z)
    const d = ctx.getImageData(0, 0, TILE, TILE).data
    return layer === 'base' ? baseLevels(d, TILE * TILE) : trafficClasses(d, TILE * TILE)
  },
}

class FixedFeed implements LocationFeed {
  readonly label = 'test'
  constructor(private f: Omit<Fix, 't'>) {}
  start(onFix: (f: Fix) => void, onStatus: (s: LocStatus) => void) { onStatus('ok'); onFix({ ...this.f, t: Date.now() }) }
  stop() {}
}

async function scene(name: string, fix: Omit<Fix, 't'> | null, patch: Partial<typeof DEFAULT_SETTINGS> = {}): Promise<void> {
  const wrap = document.createElement('figure'); wrap.style.margin = '0'
  const cap = document.createElement('figcaption'); cap.textContent = name; cap.style.color = '#ccc'; cap.style.font = '14px sans-serif'
  const cv = document.createElement('canvas'); cv.dataset.scene = name; cv.style.width = '1152px'
  wrap.append(cap, cv); document.getElementById('out')!.append(wrap)
  const settings = { ...DEFAULT_SETTINGS, apiKey: 'test', ...patch }
  const feed: LocationFeed = fix ? new FixedFeed(fix) : { label: 'test', start: (_f, s) => s('waiting'), stop() {} }
  const app = new App(settings, { get: async () => null, set: async () => {} }, () => feed)
  if (settings.apiKey) app.store.setFetcher(fetcher)
  app.addDisplay(new PreviewDisplay(cv))
  app.start()
  await new Promise(r => setTimeout(r, 300))
  app.render()
  await new Promise(r => setTimeout(r, 200))
}

const p = offset(HOME, 180, 0)
await document.fonts.load('700 60px Rajdhani')
await scene('north, 47 km/h', { ...p, accuracy: 5, speed: 47 / 3.6, heading: 6 })
await scene('heading 60, 85 km/h (z14)', { ...p, accuracy: 5, speed: 85 / 3.6, heading: 60 })
await scene('heading 200, 12 km/h (z16)', { ...p, accuracy: 5, speed: 12 / 3.6, heading: 200 })
await scene('weak GPS', { ...p, accuracy: 80, speed: 30 / 3.6, heading: 20 })
await scene('no compass, traffic off', { ...p, accuracy: 5, speed: 47 / 3.6, heading: 6 }, { showCompass: false, traffic: false })
await scene('no API key', { ...p, accuracy: 5, speed: 47 / 3.6, heading: 6 }, { apiKey: '' })
await scene('waiting for GPS', null)
;(window as unknown as { done: boolean }).done = true
