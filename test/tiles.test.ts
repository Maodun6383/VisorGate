import { describe, expect, it } from 'vitest'
import { TileError, TileStore, type Layer, type TileFetcher } from '../src/tiles'

const flush = () => new Promise(r => setTimeout(r, 0))

function fake(fail?: (layer: Layer) => TileError | null): TileFetcher & { calls: string[] } {
  const f = {
    calls: [] as string[],
    async fetch(layer: Layer, z: number, x: number, y: number) {
      f.calls.push(`${layer}/${z}/${x}/${y}`)
      const e = fail?.(layer)
      if (e) throw e
      return new Uint8Array([z, x, y])
    },
  }
  return f
}

const opts = { maxTiles: 3, trafficTtlMs: 1000, concurrency: 2, retryMs: 500 }

describe('TileStore', () => {
  it('fetches once and caches', async () => {
    const f = fake()
    const s = new TileStore(f, opts)
    s.request('base', 15, 1, 2)
    s.request('base', 15, 1, 2)
    await flush()
    s.request('base', 15, 1, 2)
    expect(f.calls).toEqual(['base/15/1/2'])
    expect(Array.from(s.base(15, 1, 2)!)).toEqual([15, 1, 2])
  })

  it('refreshes traffic after its TTL but keeps base tiles', async () => {
    const f = fake()
    const s = new TileStore(f, opts)
    const t0 = Date.now()
    s.request('traffic', 15, 1, 1, t0)
    s.request('base', 15, 1, 1, t0)
    await flush()
    s.request('traffic', 15, 1, 1, t0 + 5000)
    s.request('base', 15, 1, 1, t0 + 5000)
    await flush()
    expect(f.calls.filter(c => c.startsWith('traffic')).length).toBe(2)
    expect(f.calls.filter(c => c.startsWith('base')).length).toBe(1)
  })

  it('evicts the least recently used tile', async () => {
    const s = new TileStore(fake(), opts)
    for (const x of [1, 2, 3]) s.request('base', 15, x, 0)
    await flush()
    s.base(15, 1, 0) // touch 1 so 2 is the oldest
    s.request('base', 15, 4, 0)
    await flush()
    expect(s.base(15, 2, 0)).toBeNull()
    expect(s.base(15, 1, 0)).not.toBeNull()
  })

  it('stops at the daily cap', async () => {
    const f = fake()
    const s = new TileStore(f, opts)
    s.dailyCap = 2
    for (const x of [1, 2, 3, 4]) s.request('base', 15, x, 0)
    await flush()
    await flush()
    expect(f.calls.length).toBe(2)
    expect(s.stats.lastError?.kind).toBe('cap')
  })

  it('stops after an auth error until the key changes', async () => {
    const s = new TileStore(fake(() => new TileError('denied', 'auth', 403)), opts)
    s.request('base', 15, 1, 0)
    await flush()
    s.request('base', 15, 2, 0, Date.now() + 10_000)
    await flush()
    expect(s.stats.lastError?.kind).toBe('auth')
    const good = fake()
    s.setFetcher(good)
    s.request('base', 15, 2, 0)
    await flush()
    expect(good.calls).toEqual(['base/15/2/0'])
  })

  it('waits before retrying a failed tile', async () => {
    const f = fake(() => new TileError('offline', 'network'))
    const s = new TileStore(f, opts)
    const t0 = Date.now()
    s.request('base', 15, 1, 0, t0)
    await flush()
    s.request('base', 15, 1, 0, t0 + 100)
    await flush()
    expect(f.calls.length).toBe(1)
    s.request('base', 15, 1, 0, t0 + 10_000)
    await flush()
    expect(f.calls.length).toBe(2)
  })
})
