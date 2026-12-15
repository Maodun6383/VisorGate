// Builds real MVT bytes for tests (and the visual harness) with vt-pbf.
// @ts-expect-error vt-pbf ships no types
import vtpbf from 'vt-pbf'

export interface FeatureSpec {
  type: 2 | 3 // line / polygon
  rings: [number, number][][] // tile-extent coordinates (0..4096)
  tags: Record<string, string | number | boolean>
}

export function mvt(layers: Record<string, FeatureSpec[]>): Uint8Array {
  const tile: Record<string, { features: { type: number; geometry: [number, number][][]; tags: Record<string, unknown> }[]; extent: number; version: number }> = {}
  for (const [name, feats] of Object.entries(layers)) {
    tile[name] = { version: 2, extent: 4096, features: feats.map(f => ({ type: f.type, geometry: f.rings, tags: f.tags })) }
  }
  return vtpbf.fromGeojsonVt(tile, { version: 2 })
}
