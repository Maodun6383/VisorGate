// Google Map Tiles API client + an in-memory tile store for the radar.
//
// Two sessions: a styled base roadmap (roads only) and a transparent live
// traffic overlay. Tiles are decoded once into compact per-pixel arrays
// (levels / traffic classes) so the cache stays small. Every network tile is
// counted per day, and fetching stops at the user's daily cap.

import { BASE_STYLE, baseLevels, trafficClasses } from './classify'
import { TILE } from './geo'
import type { TileSource } from './radar'

export type Layer = 'base' | 'traffic'

export type TileErrorKind = 'auth' | 'quota' | 'network' | 'http' | 'cap' | 'decode'

export class TileError extends Error {
  constructor(message: string, public kind: TileErrorKind, public status?: number) {
    super(message)
  }
}

export interface TileFetcher {
  fetch(layer: Layer, z: number, x: number, y: number): Promise<Uint8Array>
}

export interface KV {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
}

const API = 'https://tile.googleapis.com/v1'

interface Session {
  token: string
  expiry: number // ms epoch
}

export class GoogleTiles implements TileFetcher {
  private sessions = new Map<Layer, Promise<Session>>()

  constructor(private key: string, private kv: KV, private language = 'tr-TR', private region = 'TR') {}

  private sessionKey(layer: Layer): string {
    // Sessions are tied to the API key; keep a short fingerprint, never the key itself.
    let h = 0
    for (const ch of this.key) h = (h * 31 + ch.charCodeAt(0)) | 0
    return `visorgate.session.v1.${layer}.${(h >>> 0).toString(36)}`
  }

  private session(layer: Layer): Promise<Session> {
    let p = this.sessions.get(layer)
    if (!p) {
      p = this.loadOrCreate(layer)
      this.sessions.set(layer, p)
      p.catch(() => this.sessions.delete(layer))
    }
    return p.then(s => {
      if (s.expiry - Date.now() < 3600_000) {
        this.sessions.delete(layer)
        return this.session(layer)
      }
      return s
    })
  }

  private async loadOrCreate(layer: Layer): Promise<Session> {
    try {
      const raw = await this.kv.get(this.sessionKey(layer))
      if (raw) {
        const s = JSON.parse(raw) as Session
        if (s.token && s.expiry - Date.now() > 3600_000) return s
      }
    } catch { /* fall through to a new session */ }
    const body: Record<string, unknown> = {
      mapType: 'roadmap',
      language: this.language,
      region: this.region,
      imageFormat: 'png',
      scale: 'scaleFactor1x',
    }
    if (layer === 'base') body.styles = BASE_STYLE
    else { body.layerTypes = ['layerTraffic']; body.overlay = true }
    let res: Response
    try {
      res = await fetch(`${API}/createSession?key=${encodeURIComponent(this.key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
    } catch (e) {
      throw new TileError(`createSession: ${(e as Error).message}`, 'network')
    }
    if (!res.ok) throw httpError('createSession', res.status, await safeText(res))
    const j = await res.json() as { session: string; expiry: string | number }
    const s: Session = { token: j.session, expiry: Number(j.expiry) * 1000 }
    void this.kv.set(this.sessionKey(layer), JSON.stringify(s))
    return s
  }

  /** Create both sessions now (used by the settings page's "Test" button). */
  async check(): Promise<void> {
    this.sessions.clear()
    await this.session('base')
    await this.session('traffic')
  }

  async fetch(layer: Layer, z: number, x: number, y: number, retried = false): Promise<Uint8Array> {
    const s = await this.session(layer)
    let res: Response
    try {
      res = await fetch(`${API}/2dtiles/${z}/${x}/${y}?session=${encodeURIComponent(s.token)}&key=${encodeURIComponent(this.key)}`)
    } catch (e) {
      throw new TileError(`tile: ${(e as Error).message}`, 'network')
    }
    if ((res.status === 400 || res.status === 401 || res.status === 403) && !retried) {
      // Session may have been revoked; make a fresh one once.
      this.sessions.delete(layer)
      void this.kv.set(this.sessionKey(layer), '')
      return this.fetch(layer, z, x, y, true)
    }
    if (!res.ok) throw httpError('tile', res.status, await safeText(res))
    const rgba = await decode(await res.blob())
    return layer === 'base' ? baseLevels(rgba, TILE * TILE) : trafficClasses(rgba, TILE * TILE)
  }
}

function httpError(what: string, status: number, text: string): TileError {
  const kind: TileErrorKind = status === 401 || status === 403 ? 'auth' : status === 429 ? 'quota' : 'http'
  return new TileError(`${what} HTTP ${status}${text ? `: ${text.slice(0, 160)}` : ''}`, kind, status)
}

async function safeText(res: Response): Promise<string> {
  try { return (await res.text()).replace(/\s+/g, ' ').trim() } catch { return '' }
}

async function decode(blob: Blob): Promise<Uint8ClampedArray> {
  try {
    const bmp = await createImageBitmap(blob)
    const w = bmp.width
    const h = bmp.height
    const canvas: OffscreenCanvas | HTMLCanvasElement = typeof OffscreenCanvas !== 'undefined'
      ? new OffscreenCanvas(TILE, TILE)
      : Object.assign(document.createElement('canvas'), { width: TILE, height: TILE })
    const ctx = canvas.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
    ctx.clearRect(0, 0, TILE, TILE)
    ctx.drawImage(bmp, 0, 0, w, h, 0, 0, TILE, TILE)
    bmp.close?.()
    return ctx.getImageData(0, 0, TILE, TILE).data
  } catch (e) {
    throw new TileError(`decode: ${(e as Error).message}`, 'decode')
  }
}

// ── store ───────────────────────────────────────────────────────────────
interface Entry {
  data: Uint8Array
  at: number
}

export interface TileStoreOptions {
  maxTiles: number // per layer
  trafficTtlMs: number
  concurrency: number
  retryMs: number
}

export interface TileStats {
  day: string
  fetchedToday: number
  inflight: number
  cached: number
  lastError: TileError | null
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

export class TileStore implements TileSource {
  private cache: Record<Layer, Map<string, Entry>> = { base: new Map(), traffic: new Map() }
  private inflight = new Set<string>()
  private queued = new Set<string>()
  private queue: { layer: Layer; z: number; x: number; y: number; key: string }[] = []
  private failedAt = new Map<string, number>()
  private blockedUntilChange = false
  stats: TileStats = { day: today(), fetchedToday: 0, inflight: 0, cached: 0, lastError: null }
  onLoad: () => void = () => {}
  onUsage: (day: string, count: number) => void = () => {}
  dailyCap = 3000

  constructor(private fetcher: TileFetcher | null, private opts: TileStoreOptions = {
    maxTiles: 64, trafficTtlMs: 180_000, concurrency: 4, retryMs: 15_000,
  }) {}

  /** Swap the fetcher (e.g. a new API key). Cached base tiles stay valid. */
  setFetcher(f: TileFetcher | null): void {
    this.fetcher = f
    this.blockedUntilChange = false
    this.failedAt.clear()
    this.stats.lastError = null
    this.pump()
  }

  restoreUsage(day: string, count: number): void {
    if (day === today()) { this.stats.day = day; this.stats.fetchedToday = count }
  }

  base(z: number, x: number, y: number): Uint8Array | null {
    return this.peek('base', `${z}/${x}/${y}`)
  }

  traffic(z: number, x: number, y: number): Uint8Array | null {
    return this.peek('traffic', `${z}/${x}/${y}`)
  }

  private peek(layer: Layer, key: string): Uint8Array | null {
    const m = this.cache[layer]
    const e = m.get(key)
    if (!e) return null
    m.delete(key) // LRU: move to the back
    m.set(key, e)
    return e.data
  }

  /** Ask for a tile; fetched in the background if missing or (traffic) stale. */
  request(layer: Layer, z: number, x: number, y: number, now = Date.now()): void {
    const key = `${z}/${x}/${y}`
    const id = `${layer}/${key}`
    const e = this.cache[layer].get(key)
    if (e && (layer === 'base' || now - e.at < this.opts.trafficTtlMs)) return
    if (this.inflight.has(id) || this.queued.has(id)) return
    const failed = this.failedAt.get(id)
    if (failed && now - failed < this.opts.retryMs) return
    this.queued.add(id)
    this.queue.push({ layer, z, x, y, key })
    this.pump()
  }

  private pump(): void {
    while (this.fetcher && !this.blockedUntilChange && this.inflight.size < this.opts.concurrency && this.queue.length) {
      const day = today()
      if (day !== this.stats.day) { this.stats.day = day; this.stats.fetchedToday = 0 }
      if (this.stats.fetchedToday >= this.dailyCap) {
        this.stats.lastError = new TileError('daily tile cap reached', 'cap')
        this.queue.length = 0
        this.queued.clear()
        return
      }
      const job = this.queue.shift()!
      const id = `${job.layer}/${job.key}`
      this.queued.delete(id)
      this.inflight.add(id)
      this.stats.fetchedToday++
      this.onUsage(this.stats.day, this.stats.fetchedToday)
      const fetcher = this.fetcher
      fetcher.fetch(job.layer, job.z, job.x, job.y)
        .then(data => {
          if (fetcher !== this.fetcher) return
          const m = this.cache[job.layer]
          m.delete(job.key)
          m.set(job.key, { data, at: Date.now() })
          while (m.size > this.opts.maxTiles) m.delete(m.keys().next().value as string)
          this.failedAt.delete(id)
          if (this.stats.lastError?.kind !== 'cap') this.stats.lastError = null
          this.onLoad()
        })
        .catch((err: unknown) => {
          const e = err instanceof TileError ? err : new TileError(String(err), 'network')
          this.stats.lastError = e
          this.failedAt.set(id, Date.now())
          if (e.kind === 'auth') this.blockedUntilChange = true
          this.onLoad()
        })
        .finally(() => {
          this.inflight.delete(id)
          this.stats.inflight = this.inflight.size
          this.stats.cached = this.cache.base.size + this.cache.traffic.size
          this.pump()
        })
      this.stats.inflight = this.inflight.size
    }
  }
}
