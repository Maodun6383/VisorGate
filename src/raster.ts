// A tiny anti-aliased thick-line rasteriser for 4-bit levels. Pure, so the
// radar can be rendered and tested without a canvas.

export interface Dash {
  start: number // length along the line at the segment's first point (px)
  period: number
  on: number
}

export class Raster {
  readonly levels: Uint8Array

  constructor(readonly size: number) {
    this.levels = new Uint8Array(size * size)
  }

  /**
   * Draw segment a→b. `mode` 'max' keeps the brighter of old and new;
   * 'clear' blanks covered pixels (used to hollow out the route tube).
   */
  segment(ax: number, ay: number, bx: number, by: number, width: number, level: number, mode: 'max' | 'clear' = 'max', dash?: Dash): void {
    const S = this.size
    const half = width / 2
    const pad = half + 1
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad))
    const x1 = Math.min(S - 1, Math.ceil(Math.max(ax, bx) + pad))
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad))
    const y1 = Math.min(S - 1, Math.ceil(Math.max(ay, by) + pad))
    if (x0 > x1 || y0 > y1) return
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const len = Math.sqrt(len2)
    const L = this.levels
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const cx = px + 0.5 - ax
        const cy = py + 0.5 - ay
        let t = len2 > 0 ? (cx * dx + cy * dy) / len2 : 0
        if (t < 0) t = 0
        else if (t > 1) t = 1
        const ex = cx - t * dx
        const ey = cy - t * dy
        const d = Math.sqrt(ex * ex + ey * ey)
        let cov = half + 0.5 - d
        if (cov <= 0) continue
        if (cov > 1) cov = 1
        if (dash) {
          const along = dash.start + t * len
          const m = ((along % dash.period) + dash.period) % dash.period
          if (m >= dash.on) continue
        }
        const i = py * S + px
        if (mode === 'clear') {
          if (cov > 0.5) L[i] = 0
        } else {
          const v = Math.round(level * cov)
          if (v > L[i]) L[i] = v
        }
      }
    }
  }

  /** Zero everything outside a circle. */
  clipCircle(cx: number, cy: number, r: number): void {
    const S = this.size
    const r2 = r * r
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        const ox = x + 0.5 - cx
        const oy = y + 0.5 - cy
        if (ox * ox + oy * oy > r2) this.levels[y * S + x] = 0
      }
    }
  }
}
