// The HUD loop: position → radar/speed/compass (free drive) or turn card
// (navigation) images + text lines, sent to every display (glasses and the
// phone preview).

import { autoZoom, bearing, clampZoom, HeadingFilter, kmh, Track, toUV, type Fix, type LatLon } from './geo'
import { canvasHash, canvasToPng, COMPASS_H, COMPASS_W, makeCanvas, paintCompass, paintRadar, paintSpeed, SPEED_H, SPEED_W } from './hud'
import type { Display, ImageSlot, Layout, TextBox } from './display'
import type { LocationFeed, LocStatus } from './location'
import { congestionAhead, fetchRoute, Navigator, type Ahead, type Destination, type NavState } from './nav'
import { Congestion, type TrafficTile } from './mvt'
import { projector, RADAR_CENTER, RADAR_RADIUS, RADAR_SIZE, renderRadar, tilesFor } from './radar'
import type { Settings } from './settings'
import { CARD_H, CARD_W, etaLine, formatDistance, maneuverLabel, paintTurnCard } from './turncard'
import { BASE_ZOOM, checkTomTomKey, OpenFreeMap, TileStore, tomtomTraffic, TRAFFIC_ZOOM, type KV } from './vtiles'

export type Gesture = 'tap' | 'double' | 'up' | 'down' | 'long'

const RADAR: ImageSlot = { id: 2, name: 'radar', x: 432, y: 144, w: RADAR_SIZE, h: RADAR_SIZE }
const SPEED: ImageSlot = { id: 3, name: 'speed', x: 432, y: 0, w: SPEED_W, h: SPEED_H }
const COMPASS: ImageSlot = { id: 4, name: 'compass', x: 168, y: 4, w: COMPASS_W, h: COMPASS_H }
const CARD: ImageSlot = { id: 7, name: 'turn', x: 0, y: 0, w: CARD_W, h: CARD_H }

const WEAK_ACCURACY_M = 40
const STALE_FIX_MS = 6000
const AHEAD_EVERY_MS = 10_000

export type NavPhase = 'idle' | 'routing' | 'active' | 'arrived' | 'error'

export interface Snapshot {
  locStatus: LocStatus
  feed: string
  fix: Fix | null
  fixAgeMs: number | null
  rawSpeed: number | null // as reported by the device, m/s
  speedKmh: number | null
  heading: number | null
  zoom: number | null
  trafficToday: number
  dailyCap: number
  mapError: string | null
  trafficError: string | null
  status: string
  nav: {
    phase: NavPhase
    dest: Destination | null
    message: string | null
    eta: string | null
    next: string | null
  }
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
  private card = makeCanvas(CARD_W, CARD_H)
  private lastStatus = ''
  readonly nav = new Navigator()
  private navPhase: NavPhase = 'idle'
  private navMessage: string | null = null
  private ahead: Ahead | null = null
  private aheadAt = 0
  private arrivedAt = 0
  private routingSeq = 0
  readonly store: TileStore
  onSnapshot: (s: Snapshot) => void = () => {}
  onSettingsChanged: (s: Settings) => void = () => {}
  onExitRequested: () => void = () => {}

  constructor(public settings: Settings, kv: KV, private makeFeed: (sim: boolean) => LocationFeed) {
    const ofm = new OpenFreeMap(kv)
    this.store = new TileStore({ base: (z, x, y) => ofm.tile(z, x, y), traffic: null })
    this.store.onLoad = () => this.render()
    this.nav.onReroute = () => { void this.route(true) }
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
    if ((patch.tomtomKey !== undefined && patch.tomtomKey !== prev.tomtomKey) || (patch.traffic !== undefined && patch.traffic !== prev.traffic)) this.applyKey()
    if (patch.simulate !== undefined && patch.simulate !== prev.simulate) this.restartFeed()
    if (patch.refreshMs !== undefined && patch.refreshMs !== prev.refreshMs) this.restartTimer()
    this.store.dailyCap = this.settings.dailyCap
    this.onSettingsChanged(this.settings)
    this.render()
  }

  /** Check a TomTom key with one traffic tile. */
  async testKey(key: string): Promise<string | null> {
    try {
      await checkTomTomKey(key)
      return null
    } catch (e) {
      return (e as Error).message
    }
  }

  get position(): LatLon | null {
    const f = this.track.last
    return f ? { lat: f.lat, lon: f.lon } : null
  }

  // ── navigation ─────────────────────────────────────────────────────
  async navigate(dest: Destination): Promise<void> {
    this.nav.clear()
    this.nav.dest = dest
    this.ahead = null
    await this.route(false)
  }

  stopNav(): void {
    this.routingSeq++
    this.nav.clear()
    this.navPhase = 'idle'
    this.navMessage = null
    this.ahead = null
    this.render()
  }

  private async route(reroute: boolean): Promise<void> {
    const dest = this.nav.dest
    if (!dest) return
    const seq = ++this.routingSeq
    const from = this.position
    if (!from) {
      this.navPhase = 'error'
      this.navMessage = 'Konum yok: GPS gelince tekrar dene.'
      this.render()
      return
    }
    if (!reroute) this.navPhase = 'routing'
    this.navMessage = reroute ? 'Yeni rota hesaplanıyor…' : 'Rota hesaplanıyor…'
    this.render()
    try {
      const moving = (this.track.speed ?? 0) > 2
      const r = await fetchRoute(from, dest, moving ? this.headingF.value : null)
      if (seq !== this.routingSeq) return
      this.nav.set(r, dest)
      this.navPhase = 'active'
      this.navMessage = null
      this.aheadAt = 0
    } catch (e) {
      if (seq !== this.routingSeq) return
      if (!reroute) { this.navPhase = 'error'; this.nav.clear(); this.nav.dest = dest }
      this.navMessage = (e as Error).message
    }
    this.render()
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
    const on = this.settings.traffic && !!this.settings.tomtomKey
    this.store.setTraffic(on ? tomtomTraffic(this.settings.tomtomKey) : null)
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

  private trafficTiles(view: { z: number; u: number; v: number; heading: number }): TrafficTile[] | null {
    if (!this.settings.traffic || !this.settings.tomtomKey) return null
    const out: TrafficTile[] = []
    for (const t of tilesFor(view, TRAFFIC_ZOOM)) {
      const tile = this.store.getTraffic(t.x, t.y)
      if (tile) out.push(tile)
    }
    return out
  }

  render(): void {
    const now = Date.now()
    const fix = this.track.last
    const fixAge = fix ? now - fix.t : null
    const stale = fixAge == null || fixAge > STALE_FIX_MS
    const heading = this.headingF.value
    const pos = stale ? (fix ? { lat: fix.lat, lon: fix.lon } : null) : this.track.predict(now, heading)
    const speedKmh = stale ? null : kmh(this.track.speed)

    // Navigation progress.
    let ns: NavState | null = null
    if (this.navPhase === 'active' && pos) {
      ns = this.nav.update(pos, fix?.accuracy ?? null, stale ? null : this.track.speed, now)
      if (ns?.arrived) {
        this.navPhase = 'arrived'
        this.arrivedAt = now
      }
    }
    if (this.navPhase === 'arrived' && now - this.arrivedAt > 15_000) this.stopNav()
    const navigating = this.navPhase === 'active' || this.navPhase === 'arrived'

    // Zoom: from speed, one step closer near a turn.
    this.autoZ = autoZoom(speedKmh, this.autoZ)
    let z = this.autoZ + this.settings.zoomOffset
    if (ns && ns.toManeuver < 200 && this.settings.zoomOffset === 0) z += 1
    this.zoom = clampZoom(z)

    let levels: Uint8Array | null = null
    let missing = false
    let destDot: { x: number; y: number } | null = null
    let destBearing: number | null = null
    if (pos) {
      const { u, v } = toUV(pos.lat, pos.lon)
      const view = { z: this.zoom, u, v, heading: heading ?? 0 }
      const base = []
      for (const t of tilesFor(view, BASE_ZOOM)) {
        this.store.request('base', t.x, t.y, now)
        const tile = this.store.getBase(t.x, t.y)
        if (tile) base.push(tile)
        else missing = true
      }
      if (this.settings.traffic && this.settings.tomtomKey) {
        for (const t of tilesFor(view, TRAFFIC_ZOOM)) this.store.request('traffic', t.x, t.y, now)
      }
      const route = navigating ? this.nav.ahead() : null
      levels = renderRadar(view, { base, traffic: this.trafficTiles(view), route })
      if (navigating && this.nav.dest) {
        const P = projector(view)
        const d = toUV(this.nav.dest.lat, this.nav.dest.lon)
        const x = P.x(d.u, d.v), y = P.y(d.u, d.v)
        if (Math.hypot(x - RADAR_CENTER, y - RADAR_CENTER) < RADAR_RADIUS - 4) destDot = { x, y }
        else destBearing = bearing(pos, this.nav.dest)
      }
      if (ns && now - this.aheadAt > AHEAD_EVERY_MS) this.updateAhead()
    }
    const weakGps = !fix || stale || (fix.accuracy != null && fix.accuracy > WEAK_ACCURACY_M)
    paintRadar(this.radar, {
      levels, heading: heading ?? 0, weakGps, noFix: !pos,
      trafficCredit: this.settings.traffic && !!this.settings.tomtomKey, destDot, destBearing,
    })
    paintSpeed(this.speed, speedKmh)

    const texts: TextBox[] = []
    const images: ImageSlot[] = [RADAR, SPEED]
    let layoutKey: string
    const status = this.statusLine(!!pos, weakGps, missing)
    if (navigating && (ns || this.navPhase === 'arrived')) {
      layoutKey = 'nav'
      images.push(CARD)
      const m = ns?.maneuver
      const arrived = this.navPhase === 'arrived'
      paintTurnCard(this.card, arrived
        ? { type: 4, exitCount: null, toManeuver: 0, label: 'Vardınız' }
        : { type: m?.type ?? 8, exitCount: m?.exitCount ?? null, toManeuver: ns?.toManeuver ?? 0, label: m ? maneuverLabel(m.type, m.exitCount) : 'Devam' })
      const street = arrived ? (this.nav.dest?.name ?? '') : (m?.street ?? m?.instruction ?? '')
      texts.push({ id: 5, name: 'street', x: 6, y: 150, w: 420, h: 34, content: street, color: 4 })
      texts.push({ id: 8, name: 'warn', x: 6, y: 196, w: 420, h: 34, content: this.warnLine(ns, status), color: 4 })
      texts.push({ id: 6, name: 'eta', x: 6, y: 250, w: 420, h: 34, content: ns ? etaLine(new Date(), ns.remainingTime, ns.remaining) : '', color: 3 })
    } else {
      layoutKey = `free|compass:${this.settings.showCompass}`
      if (this.settings.showCompass) {
        images.push(COMPASS)
        paintCompass(this.compassCanvas, heading)
      }
      const d = new Date()
      const time = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
      texts.push({ id: 5, name: 'time', x: 6, y: 4, w: 150, h: 34, content: time, color: 3 })
      texts.push({ id: 6, name: 'status', x: 6, y: 250, w: 410, h: 34, content: status.text, color: status.color })
    }
    const layout: Layout = { key: `v2|${layoutKey}`, texts, images }
    for (const disp of this.displays) disp.apply(layout)
    this.push(RADAR.id, this.radar)
    this.push(SPEED.id, this.speed)
    if (images.includes(COMPASS)) this.push(COMPASS.id, this.compassCanvas)
    if (images.includes(CARD)) this.push(CARD.id, this.card)
    this.lastStatus = status.text

    const m = ns?.maneuver
    this.onSnapshot({
      locStatus: this.locStatus,
      feed: this.feed?.label ?? '',
      fix,
      fixAgeMs: fixAge,
      rawSpeed: fix?.speed ?? null,
      speedKmh,
      heading,
      zoom: this.zoom,
      trafficToday: this.store.stats.trafficToday,
      dailyCap: this.settings.dailyCap,
      mapError: this.store.stats.lastError?.message ?? null,
      trafficError: this.store.stats.trafficError?.message ?? null,
      status: this.lastStatus,
      nav: {
        phase: this.navPhase,
        dest: this.nav.dest,
        message: this.navMessage,
        eta: ns ? etaLine(new Date(), ns.remainingTime, ns.remaining) : null,
        next: m ? `${maneuverLabel(m.type, m.exitCount)} · ${formatDistance(ns!.toManeuver).value} ${formatDistance(ns!.toManeuver).unit}${m.street ? ` · ${m.street}` : ''}` : null,
      },
    })
  }

  /** Congestion on the route ahead, from TomTom tiles along the next 3 km. */
  private updateAhead(): void {
    this.aheadAt = Date.now()
    const r = this.nav.route
    const p = this.nav.progress
    if (!r || !p || !this.settings.traffic || !this.settings.tomtomKey) { this.ahead = null; return }
    const n = 2 ** TRAFFIC_ZOOM
    const seen = new Set<string>()
    const lines = []
    for (let i = p.segment; i < r.pts.length && r.cum[i] - p.along < 3000; i++) {
      const { u, v } = toUV(r.pts[i].lat, r.pts[i].lon)
      const x = Math.floor(u * n), y = Math.floor(v * n)
      const key = `${x}/${y}`
      if (seen.has(key)) continue
      seen.add(key)
      this.store.request('traffic', x, y)
      const t = this.store.getTraffic(x, y)
      if (t) lines.push(...t.lines)
    }
    this.ahead = congestionAhead(r, p.along, lines)
  }

  private warnLine(ns: NavState | null, status: { text: string; color: number }): string {
    if (this.navMessage) return this.navMessage
    if (this.navPhase === 'arrived') return 'Vardınız'
    if (ns?.offRoute) return 'Rotadan çıkıldı'
    if (status.color === 4) return status.text // key/GPS problems still matter
    const a = this.ahead
    if (a && ns) {
      const inM = Math.max(0, a.inM)
      const d = formatDistance(inM)
      const what = a.cls === Congestion.Jam ? 'sıkışık' : 'yavaş'
      const len = formatDistance(a.lengthM)
      return inM < 60 ? `Trafik ${what} · ${len.value} ${len.unit}` : `${d.value} ${d.unit} sonra ${what} · ${len.value} ${len.unit}`
    }
    return ''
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

  private statusLine(hasPos: boolean, weakGps: boolean, missing: boolean): { text: string; color: TextBox['color'] } {
    const sim = this.settings.simulate ? 'Simülasyon · ' : ''
    if (this.flash && this.flash.until > Date.now()) return { text: this.flash.text, color: 3 }
    if (this.locStatus === 'denied') return { text: 'Konum izni yok', color: 4 }
    if (!hasPos) return { text: 'GPS bekleniyor…', color: 3 }
    const err = this.store.stats.lastError
    if (err?.kind === 'network') return { text: `${sim}Bağlantı yok · harita eski olabilir`, color: 3 }
    if (missing) return { text: `${sim}Harita yükleniyor…`, color: 2 }
    const terr = this.store.stats.trafficError
    if (this.settings.traffic && !this.settings.tomtomKey) return { text: `${sim}Trafik kapalı · TomTom anahtarı yok`, color: 2 }
    if (terr?.kind === 'auth') return { text: 'TomTom anahtarı reddedildi', color: 4 }
    if (terr?.kind === 'cap') return { text: 'Günlük trafik sınırı doldu', color: 3 }
    if (terr?.kind === 'quota') return { text: 'TomTom kotası doldu', color: 3 }
    if (weakGps) return { text: `${sim}GPS zayıf`, color: 3 }
    return { text: `${sim}Serbest sürüş`, color: 1 }
  }
}
