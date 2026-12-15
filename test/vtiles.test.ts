import { describe, expect, it } from 'vitest'
import type { BaseTile, TrafficTile } from '../src/mvt'
import { TileError, TileStore, type Fetchers } from '../src/vtiles'

const flush = () => new Promise(r => setTimeout(r, 0))
const opts = { maxTiles: 3, trafficTtlMs: 1000, concurrency: 2, retryMs: 500 }

function fetchers(trafficFail?: () => TileError | null) {
  const calls: string[] = []
  const f: Fetchers = {
    base: async (z, x, y) => { calls.push(`base/${z}/${x}/${y}`); return { roads: [] } as BaseTile },
    traffic: async (z, x, y) => {
      calls.push(`traffic/${z}/${x}/${y}`)
      const e = trafficFail?.()
      if (e) throw e
      return { lines: [] } as TrafficTile
    },
  }
  return { f, calls }
}

describe('TileStore', () => {
  it('fetches each tile once and caches it', async () => {
    const { f, calls } = fetchers()
    const s = new TileStore(f, opts)
    s.request('base', 1, 2); s.request('base', 1, 2)
    await flush()
    s.request('base', 1, 2)
    expect(calls).toEqual(['base/14/1/2'])
    expect(s.getBase(1, 2)).not.toBeNull()
  })
  it('refreshes traffic after its TTL', async () => {
    const { f, calls } = fetchers()
    const s = new TileStore(f, opts)
    const t0 = Date.now()
    s.request('traffic', 1, 1, t0)
    await flush()
    s.request('traffic', 1, 1, t0 + 5000)
    await flush()
    expect(calls.filter(c => c.startsWith('traffic')).length).toBe(2)
  })
  it('counts and caps only the metered traffic tiles', async () => {
    const { f, calls } = fetchers()
    const s = new TileStore(f, opts)
    s.dailyCap = 2
    for (const x of [1, 2, 3]) { s.request('traffic', x, 0); s.request('base', x, 0) }
    await flush(); await flush(); await flush()
    expect(calls.filter(c => c.startsWith('traffic')).length).toBe(2)
    expect(calls.filter(c => c.startsWith('base')).length).toBe(3)
    expect(s.stats.trafficToday).toBe(2)
    expect(s.stats.trafficError?.kind).toBe('cap')
  })
  it('stops traffic after an auth error until the key changes, map keeps going', async () => {
    const { f, calls } = fetchers(() => new TileError('denied', 'auth', 403))
    const s = new TileStore(f, opts)
    s.request('traffic', 1, 0)
    await flush()
    s.request('traffic', 2, 0)
    s.request('base', 2, 0)
    await flush()
    expect(calls).toEqual(['traffic/15/1/0', 'base/14/2/0'])
    expect(s.stats.trafficError?.kind).toBe('auth')
    s.setTraffic(async () => ({ lines: [] }))
    s.request('traffic', 2, 0)
    await flush()
    expect(s.getTraffic(2, 0)).not.toBeNull()
  })
  it('without a key, never asks for traffic', async () => {
    const { f, calls } = fetchers()
    const s = new TileStore({ ...f, traffic: null }, opts)
    s.request('traffic', 1, 1)
    await flush()
    expect(calls).toEqual([])
  })
})
