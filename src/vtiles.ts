// Vector tile sources and an in-memory store for the radar.
//  • base    — OpenFreeMap (OpenStreetMap data): free, no key, no limits.
//              Tiles stop at z14; the radar over-zooms the vectors.
//  • traffic — TomTom vector flow tiles (relative style): needs the user's
//              free TomTom key; counted per day and stopped at a daily cap.

import { parseBaseTile, parseTrafficTile, type BaseTile, type TrafficTile } from './mvt'

export type Layer = 'base' | 'traffic'
export type TileErrorKind = 'auth' | 'quota' | 'network' | 'http' | 'cap' | 'decode'

export class TileError extends Error {
  constructor(message: string, public kind: TileErrorKind, public status?: number) {
    super(message)
  }
}

export interface KV {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
}

export const BASE_ZOOM = 14
export const TRAFFIC_ZOOM = 15

export interface Fetchers {
  base(z: number, x: number, y: number): Promise<BaseTile>
  traffic: ((z: number, x: number, y: number) => Promise<TrafficTile>) | null
}

async function getBytes(url: string, what: string): Promise<ArrayBuffer> {
  let res: Response
  try {
    res = await fetch(url)
  } catch (e) {
    throw new TileError(`${what}: ${(e as Error).message}`, 'network')
  }
  if (!res.ok) {
    const kind: TileErrorKind = res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'quota' : 'http'
    throw new TileError(`${what} HTTP ${res.status}`, kind, res.status)
  }
  return res.arrayBuffer()
}

// ── OpenFreeMap ─────────────────────────────────────────────────────────
const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet'
const OFM_CACHE = 'visorgate.ofm.tilejson.v1'

/** Resolves OpenFreeMap's versioned tile URL from its TileJSON (cached a day). */
export class OpenFreeMap {
  private template: Promise<string> | null = null

  constructor(private kv: KV) {}

  private async resolve(force: boolean): Promise<string> {
    if (!force) {
      try {
        const raw = await this.kv.get(OFM_CACHE)
        if (raw) {
          const c = JSON.parse(raw) as { url: string; at: number }
          if (c.url && Date.now() - c.at < 86_400_000) return c.url
        }
      } catch { /* refetch */ }
    }
    let res: Response
    try {
      res = await fetch(OFM_TILEJSON)
    } catch (e) {
      throw new TileError(`OpenFreeMap: ${(e as Error).message}`, 'network')
    }
    if (!res.ok) throw new TileError(`OpenFreeMap TileJSON HTTP ${res.status}`, 'http', res.status)
    const j = await res.json() as { tiles?: string[] }
    const url = j.tiles?.[0]
    if (!url) throw new TileError('OpenFreeMap TileJSON has no tiles', 'decode')
    void this.kv.set(OFM_CACHE, JSON.stringify({ url, at: Date.now() }))
    return url
  }

  async tile(z: number, x: number, y: number): Promise<BaseTile> {
    this.template ??= this.resolve(false)
    let tpl: string
    try {
      tpl = await this.template
    } catch (e) {
      this.template = null
      throw e
    }
    const url = tpl.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y))
    try {
      return parseBaseTile(await getBytes(url, 'OpenFreeMap'), z, x, y)
    } catch (e) {
      // A new planet build retires old URLs: refresh the TileJSON once.
      if (e instanceof TileError && e.status === 404) {
        this.template = this.resolve(true)
        const fresh = await this.template
        return parseBaseTile(await getBytes(fresh.replace('{z}', String(z)).replace('{x}', String(x)).replace('{y}', String(y)), 'OpenFreeMap'), z, x, y)
      }
      throw e
    }
  }
}

// ── TomTom ──────────────────────────────────────────────────────────────
export function tomtomTrafficUrl(key: string, z: number, x: number, y: number): string {
  return `https://api.tomtom.com/traffic/map/4/tile/flow/relative/${z}/${x}/${y}.pbf?key=${encodeURIComponent(key)}&margin=0`
}

export const tomtomTraffic = (key: string) => async (z: number, x: number, y: number): Promise<TrafficTile> =>
  parseTrafficTile(await getBytes(tomtomTrafficUrl(key, z, x, y), 'TomTom'), z, x, y)

/** Check a TomTom key with one tile over central Istanbul. */
export async function checkTomTomKey(key: string): Promise<void> {
  await getBytes(tomtomTrafficUrl(key, 15, 19022, 12278), 'TomTom')
}

// ── store ───────────────────────────────────────────────────────────────
interface Entry<T> {
  data: T
  at: number
}

export interface StoreOptions {
  maxTiles: number // per layer
  trafficTtlMs: number
  concurrency: number
  retryMs: number
}

export interface TileStats {
  day: string
  trafficToday: number // metered TomTom tiles fetched today
  inflight: number
  lastError: TileError | null
  trafficError: TileError | null
}

const today = () => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

type Job = { layer: Layer; z: number; x: number; y: number; key: string }

export class TileStore {
  private base = new Map<string, Entry<BaseTile>>()
  private traffic = new Map<string, Entry<TrafficTile>>()
  private inflight = new Set<string>()
  private queued = new Set<string>()
  private queue: Job[] = []
  private failedAt = new Map<string, number>()
  private trafficBlocked = false
  stats: TileStats = { day: today(), trafficToday: 0, inflight: 0, lastError: null, trafficError: null }
  onLoad: () => void = () => {}
  onUsage: (day: string, count: number) => void = () => {}
  dailyCap = 3000

  constructor(private fetchers: Fetchers, private opts: StoreOptions = {
    maxTiles: 48, trafficTtlMs: 120_000, concurrency: 4, retryMs: 15_000,
  }) {}

  /** Swap the traffic fetcher (new key, or none). */
  setTraffic(f: Fetchers['traffic']): void {
    this.fetchers = { ...this.fetchers, traffic: f }
    this.trafficBlocked = false
    this.stats.trafficError = null
    for (const k of [...this.failedAt.keys()]) if (k.startsWith('traffic/')) this.failedAt.delete(k)
    if (!f) this.traffic.clear()
    this.pump()
  }

  restoreUsage(day: string, count: number): void {
    if (day === today()) { this.stats.day = day; this.stats.trafficToday = count }
  }

  getBase(x: number, y: number): BaseTile | null {
    return this.touch(this.base, `${BASE_ZOOM}/${x}/${y}`)
  }

  getTraffic(x: number, y: number): TrafficTile | null {
    return this.touch(this.traffic, `${TRAFFIC_ZOOM}/${x}/${y}`)
  }

  private touch<T>(m: Map<string, Entry<T>>, key: string): T | null {
    const e = m.get(key)
    if (!e) return null
    m.delete(key)
    m.set(key, e)
    return e.data
  }

  /** Ask for a tile; fetched in the background if missing or (traffic) stale. */
  request(layer: Layer, x: number, y: number, now = Date.now()): void {
    if (layer === 'traffic' && (!this.fetchers.traffic || this.trafficBlocked)) return
    const z = layer === 'base' ? BASE_ZOOM : TRAFFIC_ZOOM
    const key = `${z}/${x}/${y}`
    const id = `${layer}/${key}`
    const e = layer === 'base' ? this.base.get(key) : this.traffic.get(key)
    if (e && (layer === 'base' || now - e.at < this.opts.trafficTtlMs)) return
    if (this.inflight.has(id) || this.queued.has(id)) return
    const failed = this.failedAt.get(id)
    if (failed && now - failed < this.opts.retryMs) return
    this.queued.add(id)
    // Base tiles first: a map without traffic beats traffic without a map.
    if (layer === 'base') this.queue.unshift({ layer, z, x, y, key })
    else this.queue.push({ layer, z, x, y, key })
    this.pump()
  }

  private pump(): void {
    while (this.inflight.size < this.opts.concurrency && this.queue.length) {
      const job = this.queue.shift()!
      const id = `${job.layer}/${job.key}`
      this.queued.delete(id)
      const fetchTraffic = this.fetchers.traffic
      if (job.layer === 'traffic') {
        if (!fetchTraffic || this.trafficBlocked) continue
        const day = today()
        if (day !== this.stats.day) { this.stats.day = day; this.stats.trafficToday = 0 }
        if (this.stats.trafficToday >= this.dailyCap) {
          this.stats.trafficError = new TileError('daily traffic tile cap reached', 'cap')
          continue
        }
        this.stats.trafficToday++
        this.onUsage(this.stats.day, this.stats.trafficToday)
      }
      this.inflight.add(id)
      const p: Promise<BaseTile | TrafficTile> = job.layer === 'base'
        ? this.fetchers.base(job.z, job.x, job.y)
        : fetchTraffic!(job.z, job.x, job.y)
      p.then(data => {
        if (job.layer === 'traffic' && fetchTraffic !== this.fetchers.traffic) return
        const m = (job.layer === 'base' ? this.base : this.traffic) as Map<string, Entry<BaseTile | TrafficTile>>
        m.delete(job.key)
        m.set(job.key, { data, at: Date.now() })
        while (m.size > this.opts.maxTiles) m.delete(m.keys().next().value as string)
        this.failedAt.delete(id)
        if (job.layer === 'base') this.stats.lastError = null
        else if (this.stats.trafficError?.kind !== 'cap') this.stats.trafficError = null
        this.onLoad()
      }).catch((err: unknown) => {
        const e = err instanceof TileError ? err : new TileError(String(err), 'decode')
        this.failedAt.set(id, Date.now())
        if (job.layer === 'base') this.stats.lastError = e
        else {
          this.stats.trafficError = e
          if (e.kind === 'auth') this.trafficBlocked = true
        }
        this.onLoad()
      }).finally(() => {
        this.inflight.delete(id)
        this.stats.inflight = this.inflight.size
        this.pump()
      })
      this.stats.inflight = this.inflight.size
    }
  }
}
