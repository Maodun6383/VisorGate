// Two render targets for the same HUD:
//  • GlassesDisplay — Even Hub containers on the G2 (diffed, serialized)
//  • PreviewDisplay — a 576×288 canvas on the phone that mimics the glasses

import {
  CreateStartUpPageContainer,
  ImageContainerProperty,
  ImageRawDataUpdate,
  RebuildPageContainer,
  StartUpPageCreateResult,
  TextContainerProperty,
  TextContainerUpgrade,
  type EvenAppBridge,
} from '@evenrealities/even_hub_sdk'

export const SCREEN_W = 576
export const SCREEN_H = 288

export interface TextBox {
  id: number
  name: string // ≤16 chars
  x: number
  y: number
  w: number
  h: number
  content: string
  color: 0 | 1 | 2 | 3 | 4 // text brightness
}

export interface ImageSlot {
  id: number
  name: string
  x: number
  y: number
  w: number
  h: number
}

export interface Layout {
  key: string // structural identity; a change forces a page rebuild
  texts: TextBox[]
  images: ImageSlot[]
}

export interface Display {
  apply(layout: Layout): void
  image(id: number, canvas: HTMLCanvasElement, png: () => Promise<Uint8Array>): void
}

const CAPTURE_ID = 1

// ── glasses ───────────────────────────────────────────────────────────
export class GlassesDisplay implements Display {
  private created = false
  private key = ''
  private sent = new Map<number, { content: string; color: number }>()
  private layout: Layout | null = null
  private rebuildPending = false
  private textPending = new Map<number, TextBox>()
  private imagePending = new Map<number, () => Promise<Uint8Array>>()
  private lastImage = new Map<number, () => Promise<Uint8Array>>()
  private working = false
  onError: (msg: string) => void = () => {}

  constructor(private bridge: EvenAppBridge) {}

  apply(layout: Layout): void {
    this.layout = layout
    if (layout.key !== this.key) {
      this.key = layout.key
      this.rebuildPending = true
      this.textPending.clear()
    } else if (!this.rebuildPending) {
      for (const b of layout.texts) {
        const prev = this.sent.get(b.id)
        if (!prev || prev.content !== b.content || prev.color !== b.color) this.textPending.set(b.id, b)
      }
    }
    void this.work()
  }

  image(id: number, _canvas: HTMLCanvasElement, png: () => Promise<Uint8Array>): void {
    this.imagePending.set(id, png)
    this.lastImage.set(id, png)
    void this.work()
  }

  /** Re-send everything (e.g. after returning to the foreground). */
  refresh(): void {
    this.rebuildPending = true
    void this.work()
  }

  private async work(): Promise<void> {
    if (this.working) return
    this.working = true
    try {
      for (;;) {
        if (this.rebuildPending && this.layout) {
          this.rebuildPending = false
          await this.rebuild(this.layout)
          for (const slot of this.layout.images) {
            const last = this.lastImage.get(slot.id)
            if (last) this.imagePending.set(slot.id, last)
          }
          continue
        }
        if (!this.created) break
        const next = this.textPending.values().next()
        if (!next.done) {
          const b = next.value
          this.textPending.delete(b.id)
          const ok = await this.bridge.textContainerUpgrade(new TextContainerUpgrade({
            containerID: b.id, containerName: b.name, content: b.content || ' ', textColor: b.color,
          }))
          if (ok) this.sent.set(b.id, { content: b.content, color: b.color })
          continue
        }
        const img = this.imagePending.entries().next()
        if (!img.done) {
          const [id, make] = img.value
          this.imagePending.delete(id)
          const slot = this.layout?.images.find(s => s.id === id)
          if (!slot) continue
          try {
            const bytes = await make()
            await this.bridge.updateImageRawData(new ImageRawDataUpdate({ containerID: id, containerName: slot.name, imageData: Array.from(bytes) }))
          } catch (e) {
            this.onError(`image ${slot.name}: ${(e as Error).message}`)
          }
          continue
        }
        break
      }
    } finally {
      this.working = false
    }
  }

  private async rebuild(layout: Layout): Promise<void> {
    let z = 1
    const textObject = [
      new TextContainerProperty({
        xPosition: 0, yPosition: 0, width: SCREEN_W, height: SCREEN_H,
        containerID: CAPTURE_ID, containerName: 'input', content: ' ',
        isEventCapture: 1, zOrderIndex: z++, borderWidth: 0, paddingLength: 0,
      }),
      ...layout.texts.map(b => new TextContainerProperty({
        xPosition: b.x, yPosition: b.y, width: b.w, height: b.h,
        containerID: b.id, containerName: b.name, content: b.content || ' ',
        textColor: b.color, isEventCapture: 0, zOrderIndex: z++,
        borderWidth: 0, paddingLength: 0,
      })),
    ]
    const imageObject = layout.images.map(s => new ImageContainerProperty({
      xPosition: s.x, yPosition: s.y, width: s.w, height: s.h,
      containerID: s.id, containerName: s.name, zOrderIndex: z++,
    }))
    const containerTotalNum = textObject.length + imageObject.length
    let ok: boolean
    if (!this.created) {
      const res = await this.bridge.createStartUpPageContainer(new CreateStartUpPageContainer({ containerTotalNum, textObject, imageObject }))
      ok = res === StartUpPageCreateResult.success
      if (ok) this.created = true
      else this.onError(`createStartUpPageContainer: ${res}`)
    } else {
      ok = await this.bridge.rebuildPageContainer(new RebuildPageContainer({ containerTotalNum, textObject, imageObject }))
      if (!ok) this.onError('rebuildPageContainer failed')
    }
    this.sent.clear()
    if (ok) for (const b of layout.texts) this.sent.set(b.id, { content: b.content, color: b.color })
  }
}

// ── phone-side preview ────────────────────────────────────────────────
const TEXT_LEVEL = ['#164a24', '#2a7a40', '#3fa85a', '#5cd47a', '#86ff9f']

export class PreviewDisplay implements Display {
  private layout: Layout | null = null
  private images = new Map<number, HTMLCanvasElement>()
  private ctx: CanvasRenderingContext2D
  private raf = 0

  constructor(canvas: HTMLCanvasElement) {
    canvas.width = SCREEN_W
    canvas.height = SCREEN_H
    this.ctx = canvas.getContext('2d')!
  }

  apply(layout: Layout): void {
    this.layout = layout
    this.schedule()
  }

  image(id: number, canvas: HTMLCanvasElement): void {
    let copy = this.images.get(id)
    if (!copy || copy.width !== canvas.width || copy.height !== canvas.height) {
      copy = document.createElement('canvas')
      copy.width = canvas.width
      copy.height = canvas.height
      this.images.set(id, copy)
    }
    const c = copy.getContext('2d')!
    c.clearRect(0, 0, copy.width, copy.height)
    c.drawImage(canvas, 0, 0)
    this.schedule()
  }

  private schedule(): void {
    if (this.raf) return
    this.raf = requestAnimationFrame(() => { this.raf = 0; this.draw() })
  }

  private draw(): void {
    const { ctx } = this
    ctx.fillStyle = '#000'
    ctx.fillRect(0, 0, SCREEN_W, SCREEN_H)
    if (!this.layout) return
    for (const s of this.layout.images) {
      const img = this.images.get(s.id)
      if (!img) continue
      ctx.save()
      ctx.drawImage(img, s.x, s.y, s.w, s.h)
      ctx.globalCompositeOperation = 'multiply'
      ctx.fillStyle = '#7dff9b'
      ctx.fillRect(s.x, s.y, s.w, s.h)
      ctx.restore()
    }
    ctx.textBaseline = 'top'
    ctx.font = '500 19px Inter, system-ui, sans-serif'
    for (const b of this.layout.texts) {
      ctx.save()
      ctx.beginPath(); ctx.rect(b.x, b.y, b.w, b.h); ctx.clip()
      ctx.fillStyle = TEXT_LEVEL[b.color]
      b.content.split('\n').forEach((ln, i) => ctx.fillText(ln, b.x + 2, b.y + 3 + i * 26))
      ctx.restore()
    }
  }
}
