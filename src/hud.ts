// Canvas drawing for the three glasses images: radar (map + ring + arrow),
// speed and compass strip. Everything is drawn in grey; the glasses turn
// grey into their 16 levels of green (white = brightest).

import { angleDiff, norm360 } from './geo'
import { CAR_X, CAR_Y, RADAR_CENTER, RADAR_SIZE } from './radar'

export const SPEED_W = 144
export const SPEED_H = 72
export const COMPASS_W = 240
export const COMPASS_H = 28

const HUD_FONT = 'Rajdhani, "Arial Narrow", sans-serif'

/** CSS colour for a 0–15 level. */
export const lv = (n: number): string => {
  const v = Math.max(0, Math.min(255, Math.round(n * 17)))
  return `rgb(${v},${v},${v})`
}

export function makeCanvas(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c
}

const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!

const RING_R = 66

export interface RadarPaint {
  levels: Uint8Array | null // from renderRadarMap; null → empty radar
  heading: number
  weakGps: boolean // hollow arrow = "position may be inaccurate"
  noFix: boolean // no position at all → no arrow
  trafficCredit?: boolean
  destBearing?: number | null // destination outside the ring: notch on the ring
  destDot?: { x: number; y: number } | null // destination inside the ring
}

export function paintRadar(canvas: HTMLCanvasElement, p: RadarPaint): void {
  const ctx = ctx2d(canvas)
  const S = RADAR_SIZE
  const img = ctx.createImageData(S, S)
  if (p.levels) {
    for (let i = 0; i < S * S; i++) {
      const v = p.levels[i] * 17
      const o = i * 4
      img.data[o] = img.data[o + 1] = img.data[o + 2] = v
      img.data[o + 3] = 255
    }
  } else {
    for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255
  }
  ctx.putImageData(img, 0, 0)

  // Ring and compass-rose ticks (they turn with north).
  ctx.lineWidth = 2
  ctx.strokeStyle = lv(9)
  ctx.beginPath()
  ctx.arc(RADAR_CENTER, RADAR_CENTER, RING_R, 0, Math.PI * 2)
  ctx.stroke()
  for (let b = 0; b < 360; b += 30) {
    const a = ((b - p.heading) * Math.PI) / 180
    const sx = Math.sin(a)
    const sy = -Math.cos(a)
    ctx.beginPath()
    ctx.moveTo(RADAR_CENTER + sx * 68, RADAR_CENTER + sy * 68)
    ctx.lineTo(RADAR_CENTER + sx * 72, RADAR_CENTER + sy * 72)
    ctx.stroke()
  }

  // North marker on the ring.
  const na = (-p.heading * Math.PI) / 180
  const nx = RADAR_CENTER + Math.sin(na) * RING_R
  const ny = RADAR_CENTER - Math.cos(na) * RING_R
  ctx.fillStyle = lv(0)
  ctx.strokeStyle = lv(9)
  ctx.lineWidth = 1.5
  ctx.beginPath()
  ctx.arc(nx, ny, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()
  ctx.fillStyle = lv(12)
  ctx.font = `700 11px ${HUD_FONT}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText('K', nx, ny + 0.5)

  // Car arrow: solid when the fix is good, hollow when it is not.
  if (!p.noFix) {
    ctx.beginPath()
    ctx.moveTo(CAR_X, CAR_Y - 10)
    ctx.lineTo(CAR_X - 8, CAR_Y + 9)
    ctx.lineTo(CAR_X, CAR_Y + 4)
    ctx.lineTo(CAR_X + 8, CAR_Y + 9)
    ctx.closePath()
    ctx.lineJoin = 'round'
    if (p.weakGps) {
      ctx.fillStyle = lv(0)
      ctx.fill()
      ctx.strokeStyle = lv(15)
      ctx.lineWidth = 1.5
      ctx.stroke()
    } else {
      ctx.strokeStyle = lv(0)
      ctx.lineWidth = 3
      ctx.stroke()
      ctx.fillStyle = lv(15)
      ctx.fill()
    }
  }

  // Data attribution (OpenStreetMap map, TomTom traffic) in the free corners.
  ctx.fillStyle = lv(7)
  ctx.font = '600 8px Inter, Arial, sans-serif'
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'left'
  ctx.fillText('OSM', 1, 142)
  if (p.trafficCredit) {
    ctx.textAlign = 'right'
    ctx.fillText('TomTom', RADAR_SIZE - 1, 142)
  }

  // Destination beyond the ring: a small notch on the ring pointing at it.
  if (p.destBearing != null) {
    const da = ((p.destBearing - p.heading) * Math.PI) / 180
    const dx = Math.sin(da), dy = -Math.cos(da)
    const tx = RADAR_CENTER + dx * (RING_R - 1)
    const ty = RADAR_CENTER + dy * (RING_R - 1)
    ctx.fillStyle = lv(15)
    ctx.beginPath()
    ctx.moveTo(RADAR_CENTER + dx * (RING_R + 6), RADAR_CENTER + dy * (RING_R + 6))
    ctx.lineTo(tx - dy * 5, ty + dx * 5)
    ctx.lineTo(tx + dy * 5, ty - dx * 5)
    ctx.closePath()
    ctx.fill()
  }
  if (p.destDot) {
    ctx.fillStyle = lv(15)
    ctx.strokeStyle = lv(0)
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(p.destDot.x, p.destDot.y, 4.5, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fill()
  }
}

export function paintSpeed(canvas: HTMLCanvasElement, kmh: number | null): void {
  const ctx = ctx2d(canvas)
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, SPEED_W, SPEED_H)
  const unit = 'km/h'
  ctx.textBaseline = 'alphabetic'
  ctx.textAlign = 'right'
  ctx.font = `500 15px ${HUD_FONT}`
  const unitW = ctx.measureText(unit).width
  ctx.fillStyle = lv(8)
  ctx.fillText(unit, SPEED_W - 6, 56)
  ctx.font = `700 60px ${HUD_FONT}`
  ctx.fillStyle = lv(15)
  const text = kmh == null ? '--' : String(Math.round(kmh))
  ctx.fillText(text, SPEED_W - 6 - unitW - 5, 56)
}

const LETTERS: Record<number, string> = { 0: 'K', 45: 'KD', 90: 'D', 135: 'GD', 180: 'G', 225: 'GB', 270: 'B', 315: 'KB' }

export function paintCompass(canvas: HTMLCanvasElement, heading: number | null): void {
  const ctx = ctx2d(canvas)
  const W = COMPASS_W
  const H = COMPASS_H
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, W, H)
  ctx.strokeStyle = lv(5)
  ctx.lineWidth = 1
  ctx.beginPath()
  ctx.moveTo(0, H - 1.5)
  ctx.lineTo(W, H - 1.5)
  ctx.stroke()
  // Centre marker.
  ctx.fillStyle = lv(15)
  ctx.beginPath()
  ctx.moveTo(W / 2 - 5, 0)
  ctx.lineTo(W / 2 + 5, 0)
  ctx.lineTo(W / 2, 6)
  ctx.closePath()
  ctx.fill()
  if (heading == null) return
  const pxPerDeg = 2 // ±60° visible
  const start = Math.ceil((heading - 60) / 15) * 15
  ctx.textAlign = 'center'
  ctx.textBaseline = 'alphabetic'
  for (let b = start; b <= heading + 60; b += 15) {
    const x = W / 2 + angleDiff(heading, b) * pxPerDeg
    const bb = norm360(b)
    const label = LETTERS[bb]
    ctx.strokeStyle = label ? lv(10) : lv(5)
    ctx.lineWidth = 1.5
    ctx.beginPath()
    ctx.moveTo(x, label ? H - 10 : H - 6)
    ctx.lineTo(x, H - 1.5)
    ctx.stroke()
    if (label) {
      const cardinal = bb % 90 === 0
      ctx.fillStyle = cardinal ? lv(15) : lv(10)
      ctx.font = `700 ${cardinal ? 13 : 11}px ${HUD_FONT}`
      ctx.fillText(label, x, H - 12)
    }
  }
}

/** Cheap content hash so unchanged images are not re-sent over Bluetooth. */
export function canvasHash(canvas: HTMLCanvasElement): number {
  const d = ctx2d(canvas).getImageData(0, 0, canvas.width, canvas.height).data
  let h = 2166136261
  for (let i = 0; i < d.length; i += 4) h = Math.imul(h ^ d[i], 16777619)
  return h >>> 0
}

export function canvasToPng(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(b => {
      if (!b) { reject(new Error('toBlob failed')); return }
      b.arrayBuffer().then(buf => resolve(new Uint8Array(buf)), reject)
    }, 'image/png'),
  )
}
