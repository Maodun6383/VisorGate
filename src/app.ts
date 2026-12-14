// The HUD loop: position → radar/speed/compass images + time/status text,
// sent to every display (glasses and the phone preview).

import { autoZoom, clampZoom, HeadingFilter, kmh, project, Track, type Fix } from './geo'
import { canvasHash, canvasToPng, COMPASS_H, COMPASS_W, makeCanvas, paintCompass, paintRadar, paintSpeed, SPEED_H, SPEED_W } from './hud'
import type { Display, ImageSlot, Layout, TextBox } from './display'
import type { LocationFeed, LocStatus } from './location'
import { neededTiles, RADAR_SIZE, renderRadarMap } from './radar'
import type { Settings } from './settings'
import { GoogleTiles, TileStore, type KV } from './tiles'

export type Gesture = 'tap' | 'double' | 'up' | 'down' | 'long'

const RADAR: ImageSlot = { id: 2, name: 'radar', x: 432, y: 144, w: RADAR_SIZE, h: RADAR_SIZE }
const SPEED: ImageSlot = { id: 3, name: 'speed', x: 432, y: 0, w: SPEED_W, h: SPEED_H }
const COMPASS: ImageSlot = { id: 4, name: 'compass', x: 168, y: 4, w: COMPASS_W, h: COMPASS_H }

const WEAK_ACCURACY_M = 40
const STALE_FIX_MS = 6000

export interface Snapshot {
  locStatus: LocStatus
  feed: string
  fix: Fix | null
  fixAgeMs: number | null
  rawSpeed: number | null // as reported by the device, m/s
  speedKmh: number | null
  heading: number | null
  zoom: number | null
  tilesToday: number
  dailyCap: number
  lastError: string | null
  status: string
}

export class App {
  private displays: Display[] = []
  private track = new Track()
  private headingF = new HeadingFilter()
  private compass: number | null = null
  private autoZ: number | null = null
  private zoom: number | null = null
  private locStatus: LocStatus = 'waiting'
  private feed: LocationFeed | null = null
  private timer = 0
  private flash: { text: string; until: number } | null = null
  private hashes = new Map<number, number>()
  private radar = makeCanvas(RADAR_SIZE, RADAR_SIZE)
  private speed = makeCanvas(SPEED_W, SPEED_H)
  private compassCanvas = makeCanvas(COMPASS_W, COMPASS_H)
  private lastStatus = ''
  readonly store = new TileStore(null)
  onSnapshot: (s: Snapshot) => void = () => {}
  onSettingsChanged: (s: Settings) => void = () => {}
  onExitRequested: () => void = () => {}

  constructor(public settings: Settings, private kv: KV, private makeFeed: (sim: boolean) => LocationFeed) {
    this.store.onLoad = () => this.render()
    this.applyKey()
  }

  addDisplay(d: Display): void {
    this.displays.push(d)
    this.hashes.clear()
    this.render()
  }

  start(): void {
    this.restartFeed()
    this.restartTimer()
    this.render()
  }

  setCompass(deg: number | null): void {
    this.compass = deg
    if (!this.track.last) this.headingF.update(null, null, deg)
  }

  update(patch: Partial<Settings>): void {
    const prev = this.settings
    this.settings = { ...prev, ...patch }
    if (patch.apiKey !== undefined && patch.apiKey !== prev.apiKey) this.applyKey()
    if (patch.simulate !== undefined && patch.simulate !== prev.simulate) this.restartFeed()
    if (patch.refreshMs !== undefined && patch.refreshMs !== prev.refreshMs) this.restartTimer()
    this.store.dailyCap = this.settings.dailyCap
    this.onSettingsChanged(this.settings)
    this.render()
  }

  /** Check the API key by creating both tile sessions. */
  async testKey(key: string): Promise<string | null> {
    try {
      await new GoogleTiles(key, this.kv).check()
      return null
    } catch (e) {
      return (e as Error).message
    }
  }

  input(g: Gesture): void {
    if (g === 'double') { this.onExitRequested(); return }
    let off = this.settings.zoomOffset
    if (g === 'up') off = Math.min(2, off + 1)
    else if (g === 'down') off = Math.max(-2, off - 1)
    else if (g === 'tap') off = 0
    else return
    this.flash = { text: off === 0 ? 'Yakınlık: otomatik' : `Yakınlık: ${off > 0 ? '+' : ''}${off}`, until: Date.now() + 2000 }
    this.update({ zoomOffset: off })
  }

  private applyKey(): void {
    this.store.setFetcher(this.settings.apiKey ? new GoogleTiles(this.settings.apiKey, this.kv) : null)
    this.store.dailyCap = this.settings.dailyCap
  }

  private restartFeed(): void {
    this.feed?.stop()
    this.track = new Track()
    this.headingF = new HeadingFilter()
    this.locStatus = 'waiting'
    this.feed = this.makeFeed(this.settings.simulate)
    this.feed.start(
      f => {
        this.track.push(f)
        this.headingF.update(this.track.course, this.track.speed, this.compass)
        this.render()
      },
      s => { this.locStatus = s; this.render() },
    )
  }

  private restartTimer(): void {
    clearInterval(this.timer)
    this.timer = window.setInterval(() => this.render(), this.settings.refreshMs)
  }

  private layout(texts: TextBox[]): Layout {
    const images = [RADAR, SPEED]
    if (this.settings.showCompass) images.push(COMPASS)
    return { key: `v1|compass:${this.settings.showCompass}`, texts, images }
  }

  render(): void {
    const now = Date.now()
    const fix = this.track.last
    const fixAge = fix ? now - fix.t : null
    const stale = fixAge == null || fixAge > STALE_FIX_MS
    const heading = this.headingF.value
    const pos = stale ? (fix ? { lat: fix.lat, lon: fix.lon } : null) : this.track.predict(now, heading)
    const speedKmh = stale ? null : kmh(this.track.speed)

    this.autoZ = autoZoom(speedKmh, this.autoZ)
    this.zoom = clampZoom(this.autoZ + this.settings.zoomOffset)

    let levels: Uint8Array | null = null
    let missing = 0
    if (pos) {
      const view = { z: this.zoom, car: project(pos.lat, pos.lon, this.zoom), heading: heading ?? 0, traffic: this.settings.traffic }
      for (const t of neededTiles(view)) {
        this.store.request('base', t.z, t.x, t.y, now)
        if (view.traffic) this.store.request('traffic', t.z, t.x, t.y, now)
      }
      const r = renderRadarMap(this.store, view)
      levels = r.levels
      missing = r.missingBase
    }
    const weakGps = !fix || stale || (fix.accuracy != null && fix.accuracy > WEAK_ACCURACY_M)
    paintRadar(this.radar, { levels, heading: heading ?? 0, weakGps, noFix: !pos })
    paintSpeed(this.speed, speedKmh)
    if (this.settings.showCompass) paintCompass(this.compassCanvas, heading)

    const status = this.statusLine(!!pos, weakGps, missing)
    const d = new Date()
    const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
    const texts: TextBox[] = [
      { id: 5, name: 'time', x: 6, y: 4, w: 150, h: 34, content: time, color: 3 },
      { id: 6, name: 'status', x: 6, y: 250, w: 410, h: 34, content: status.text, color: status.color },
    ]
    const layout = this.layout(texts)
    for (const disp of this.displays) disp.apply(layout)
    this.push(RADAR.id, this.radar)
    this.push(SPEED.id, this.speed)
    if (this.settings.showCompass) this.push(COMPASS.id, this.compassCanvas)
    this.lastStatus = status.text

    this.onSnapshot({
      locStatus: this.locStatus,
      feed: this.feed?.label ?? '',
      fix,
      fixAgeMs: fixAge,
      rawSpeed: fix?.speed ?? null,
      speedKmh,
      heading,
      zoom: this.zoom,
      tilesToday: this.store.stats.fetchedToday,
      dailyCap: this.settings.dailyCap,
      lastError: this.store.stats.lastError?.message ?? null,
      status: this.lastStatus,
    })
  }

  private push(id: number, canvas: HTMLCanvasElement): void {
    const h = canvasHash(canvas)
    if (this.hashes.get(id) === h) return
    this.hashes.set(id, h)
    // Snapshot now: the live canvas is redrawn on the next tick, while the
    // glasses may encode this frame later (they send one image at a time).
    const snap = makeCanvas(canvas.width, canvas.height)
    snap.getContext('2d')!.drawImage(canvas, 0, 0)
    let png: Promise<Uint8Array> | null = null
    const encode = () => (png ??= canvasToPng(snap))
    for (const d of this.displays) d.image(id, snap, encode)
  }

  private statusLine(hasPos: boolean, weakGps: boolean, missing: number): { text: string; color: TextBox['color'] } {
    const sim = this.settings.simulate ? 'Simülasyon · ' : ''
    if (this.flash && this.flash.until > Date.now()) return { text: this.flash.text, color: 3 }
    if (!this.settings.apiKey) return { text: 'API anahtarı yok · telefondan gir', color: 4 }
    if (this.locStatus === 'denied') return { text: 'Konum izni yok', color: 4 }
    if (!hasPos) return { text: 'GPS bekleniyor…', color: 3 }
    const err = this.store.stats.lastError
    if (err?.kind === 'auth') return { text: 'API anahtarı reddedildi', color: 4 }
    if (err?.kind === 'cap') return { text: 'Günlük karo sınırı doldu', color: 4 }
    if (err?.kind === 'quota') return { text: 'Google kotası doldu', color: 4 }
    if (err?.kind === 'network') return { text: `${sim}Bağlantı yok · harita eski olabilir`, color: 3 }
    if (missing > RADAR_SIZE * RADAR_SIZE * 0.25) return { text: `${sim}Harita yükleniyor…`, color: 2 }
    if (weakGps) return { text: `${sim}GPS zayıf`, color: 3 }
    return { text: `${sim}Serbest sürüş`, color: 1 }
  }
}
