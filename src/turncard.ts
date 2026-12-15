// The navigation turn card (288×144 image): manoeuvre arrow, distance and a
// short Turkish label; in the last ~150 m the frame brightens and a bar
// fills toward the turn. Text helpers are pure and unit-tested.

import { lv } from './hud'

export const CARD_W = 288
export const CARD_H = 144
export const APPROACH_M = 150

const FONT = 'Rajdhani, "Arial Narrow", sans-serif'

/** Short Turkish label for a Valhalla manoeuvre type. */
export function maneuverLabel(type: number, exitCount: number | null): string {
  switch (type) {
    case 1: case 2: case 3: return 'Yola çık'
    case 4: return 'Varış'
    case 5: return 'Hedef sağda'
    case 6: return 'Hedef solda'
    case 7: case 8: case 22: case 17: return 'Düz devam'
    case 9: return 'Hafif sağ'
    case 10: return 'Sağa dön'
    case 11: return 'Keskin sağ'
    case 12: case 13: return 'U dönüşü'
    case 14: return 'Keskin sol'
    case 15: return 'Sola dön'
    case 16: return 'Hafif sol'
    case 18: return 'Sağdan rampaya'
    case 19: return 'Soldan rampaya'
    case 20: return 'Sağdan çık'
    case 21: return 'Soldan çık'
    case 23: return 'Sağda kal'
    case 24: return 'Solda kal'
    case 25: return 'Birleş'
    case 37: return 'Sağdan birleş'
    case 38: return 'Soldan birleş'
    case 26: return exitCount ? `Göbek: ${exitCount}. çıkış` : 'Göbeğe gir'
    case 27: return 'Göbekten çık'
    case 28: return 'Feribota bin'
    case 29: return 'Feribottan in'
    default: return 'Devam'
  }
}

/** "350 m", "1,2 km", "12 km" — Turkish decimal comma, rounded for a glance. */
export function formatDistance(m: number): { value: string; unit: string } {
  if (m < 1000) {
    const r = m < 100 ? Math.round(m / 5) * 5 : Math.round(m / 10) * 10
    return { value: String(Math.max(0, r)), unit: 'm' }
  }
  const km = m / 1000
  return { value: km < 10 ? km.toFixed(1).replace('.', ',') : String(Math.round(km)), unit: 'km' }
}

/** "14:52 · 18 dk · 12,4 km" */
export function etaLine(now: Date, remainingS: number, remainingM: number): string {
  const at = new Date(now.getTime() + remainingS * 1000)
  const hhmm = `${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
  const mins = Math.max(1, Math.round(remainingS / 60))
  const dur = mins < 60 ? `${mins} dk` : `${Math.floor(mins / 60)} sa ${mins % 60} dk`
  const d = remainingM < 1000
    ? formatDistance(remainingM)
    : { value: remainingM < 100_000 ? (remainingM / 1000).toFixed(1).replace(/\.0$/, '').replace('.', ',') : String(Math.round(remainingM / 1000)), unit: 'km' }
  return `${hhmm} · ${dur} · ${d.value} ${d.unit}`
}

type Ctx = CanvasRenderingContext2D

function shaftTo(ctx: Ctx, pts: [number, number][], w: number, level: number): void {
  ctx.strokeStyle = lv(level)
  ctx.lineWidth = w
  ctx.lineJoin = 'round'
  ctx.lineCap = 'butt'
  ctx.beginPath()
  pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
  ctx.stroke()
}

function head(ctx: Ctx, x: number, y: number, angleDeg: number, size: number, level: number): void {
  const a = (angleDeg * Math.PI) / 180
  const fx = Math.sin(a), fy = -Math.cos(a) // forward
  const sx = -fy, sy = fx // side
  ctx.fillStyle = lv(level)
  ctx.beginPath()
  ctx.moveTo(x + fx * size, y + fy * size)
  ctx.lineTo(x + sx * size * 0.75, y + sy * size * 0.75)
  ctx.lineTo(x - sx * size * 0.75, y - sy * size * 0.75)
  ctx.closePath()
  ctx.fill()
}

/** Arrow for a manoeuvre, drawn in a box centred at (cx, cy) of side ~100 px. */
export function drawManeuver(ctx: Ctx, type: number, exitCount: number | null, cx: number, cy: number): void {
  const W = 13 // shaft width
  const H = 15 // head size
  const bottom = cy + 46
  const turn = (deg: number) => {
    // Up to the turn point, then off at `deg` (0 = straight, 90 = right).
    const tx = cx, ty = cy + 6
    const a = (deg * Math.PI) / 180
    const len = deg === 0 ? 46 : 34
    const ex = tx + Math.sin(a) * len
    const ey = ty - Math.cos(a) * len
    const bx = ex - Math.sin(a) * H * 0.6
    const by = ey + Math.cos(a) * H * 0.6
    shaftTo(ctx, [[cx, bottom], [tx, ty], [bx, by]], W, 15)
    head(ctx, bx, by, deg, H, 15)
  }
  const fork = (deg: number) => {
    // A dim main road straight on, the branch to take bright.
    shaftTo(ctx, [[cx, bottom], [cx, cy - 44]], 7, 5)
    const a = (deg * Math.PI) / 180
    const sx = cx, sy = cy + 10
    const ex = sx + Math.sin(a) * 40
    const ey = sy - Math.cos(a) * 40
    shaftTo(ctx, [[cx, bottom], [sx, sy], [ex - Math.sin(a) * 8, ey + Math.cos(a) * 8]], W, 15)
    head(ctx, ex - Math.sin(a) * 8, ey + Math.cos(a) * 8, deg, H, 15)
  }
  switch (type) {
    case 9: turn(45); break
    case 10: turn(90); break
    case 11: turn(135); break
    case 16: turn(-45); break
    case 15: turn(-90); break
    case 14: turn(-135); break
    case 12: case 13: {
      const dir = type === 12 ? 1 : -1 // right/left U-turn
      const r = 18
      ctx.strokeStyle = lv(15)
      ctx.lineWidth = W
      ctx.beginPath()
      ctx.moveTo(cx - dir * r, bottom)
      ctx.lineTo(cx - dir * r, cy - 10)
      ctx.arc(cx, cy - 10, r, Math.PI, 0, dir < 0)
      ctx.lineTo(cx + dir * r, cy + 18)
      ctx.stroke()
      head(ctx, cx + dir * r, cy + 26, 180, H, 15)
      break
    }
    case 18: case 20: case 23: fork(35); break
    case 19: case 21: case 24: fork(-35); break
    case 25: case 37: case 38: {
      const side = type === 38 ? -1 : 1
      shaftTo(ctx, [[cx + side * 34, bottom], [cx + side * 34, cy + 20], [cx, cy - 8]], 7, 6)
      shaftTo(ctx, [[cx, bottom], [cx, cy - 32]], W, 15)
      head(ctx, cx, cy - 32, 0, H, 15)
      break
    }
    case 26: case 27: {
      // Roundabout (right-hand traffic: anticlockwise), exit marked bright.
      const R = 22
      const ry = cy - 4
      ctx.strokeStyle = lv(7)
      ctx.lineWidth = 6
      ctx.beginPath()
      ctx.arc(cx, ry, R, 0, Math.PI * 2)
      ctx.stroke()
      shaftTo(ctx, [[cx, bottom], [cx, ry + R]], W, 15)
      // Entering from the bottom and going round anticlockwise, exits are
      // assumed a quarter turn apart: 1st right, 2nd straight, 3rd left…
      const n = Math.max(1, exitCount ?? 2)
      const steps = Math.max(4, n)
      const deg = type === 27 ? 45 : 90 - (n - 1) * (270 / (steps - 1))
      const a = (deg * Math.PI) / 180
      const ox = cx + Math.sin(a) * R
      const oy = ry - Math.cos(a) * R
      const ex = cx + Math.sin(a) * (R + 22)
      const ey = ry - Math.cos(a) * (R + 22)
      ctx.strokeStyle = lv(15)
      ctx.lineWidth = W
      ctx.beginPath()
      ctx.arc(cx, ry, R, Math.PI / 2, a - Math.PI / 2, true)
      ctx.stroke()
      shaftTo(ctx, [[ox, oy], [ex - Math.sin(a) * 6, ey + Math.cos(a) * 6]], W, 15)
      head(ctx, ex - Math.sin(a) * 6, ey + Math.cos(a) * 6, deg, H, 15)
      if (exitCount) {
        ctx.fillStyle = lv(15)
        ctx.font = `700 20px ${FONT}`
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(String(exitCount), cx, ry + 1)
      }
      break
    }
    case 4: case 5: case 6: {
      // Destination pin.
      ctx.fillStyle = lv(15)
      ctx.beginPath()
      ctx.arc(cx, cy - 12, 20, Math.PI, 0)
      ctx.lineTo(cx, cy + 40)
      ctx.closePath()
      ctx.fill()
      ctx.fillStyle = lv(0)
      ctx.beginPath()
      ctx.arc(cx, cy - 12, 8, 0, Math.PI * 2)
      ctx.fill()
      break
    }
    default: turn(0)
  }
}

export interface CardState {
  type: number
  exitCount: number | null
  toManeuver: number // metres
  label: string
}

export function paintTurnCard(canvas: HTMLCanvasElement, s: CardState): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, CARD_W, CARD_H)
  const near = s.toManeuver <= APPROACH_M

  // Corner brackets around the arrow; brighter when the turn is near.
  ctx.strokeStyle = lv(near ? 15 : 9)
  ctx.lineWidth = near ? 3 : 2
  const x0 = 6, y0 = 6, x1 = 122, y1 = 138, c = 14
  ctx.beginPath()
  ctx.moveTo(x0, y0 + c); ctx.lineTo(x0, y0); ctx.lineTo(x0 + c, y0)
  ctx.moveTo(x1 - c, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + c)
  ctx.moveTo(x1, y1 - c); ctx.lineTo(x1, y1); ctx.lineTo(x1 - c, y1)
  ctx.moveTo(x0 + c, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - c)
  ctx.stroke()
  drawManeuver(ctx, s.type, s.exitCount, 64, 72)

  // Distance.
  const d = formatDistance(s.toManeuver)
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.font = `700 64px ${FONT}`
  ctx.fillStyle = lv(15)
  ctx.fillText(d.value, 138, 78)
  const w = ctx.measureText(d.value).width
  ctx.font = `500 24px ${FONT}`
  ctx.fillStyle = lv(11)
  ctx.fillText(d.unit, 138 + w + 6, 78)

  // Progress bar in the last stretch.
  if (near) {
    const cells = 10
    const filled = Math.round(cells * (1 - Math.min(1, s.toManeuver / APPROACH_M)))
    for (let i = 0; i < cells; i++) {
      const x = 140 + i * 14
      if (i < filled) { ctx.fillStyle = lv(15); ctx.fillRect(x, 90, 10, 8) }
      else { ctx.strokeStyle = lv(5); ctx.lineWidth = 1.5; ctx.strokeRect(x + 0.75, 90.75, 8.5, 6.5) }
    }
  }

  // Label, shrunk to fit.
  let size = 22
  ctx.fillStyle = lv(near ? 15 : 12)
  do {
    ctx.font = `600 ${size}px ${FONT}`
    if (ctx.measureText(s.label).width <= CARD_W - 140) break
    size -= 2
  } while (size > 12)
  ctx.fillText(s.label, 138, near ? 126 : 116)
}
