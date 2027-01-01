// Client-side frame compositor — canvas parity with the server's sharp-based
// applyFrame() in snapsync-server/src/pipeline.ts.
//
// Frame config shape (pipeline.ts FrameConfig):
//   { id, name, disabled, canvasWidth, canvasHeight, layering?: 'foreground'|'background',
//     placeholders: [{index,x,y,width,height,borderRadius}],
//     texts?: [{text,anchorY,anchorX,offsetY,offsetX,fontSize,color,align,orientation,name?}] }

import { formatDate, formatTime, formatDateTime } from './dateFormat.js'

export interface FramePlaceholder {
  /** Optional explicit photo index; real frame configs omit it → positional order (parity with server applyFrame). */
  index?: number
  x: number
  y: number
  width: number
  height: number
  borderRadius?: number
}

export interface FrameText {
  text: string
  anchorY: 'top' | 'bottom'
  anchorX: 'left' | 'center' | 'right'
  offsetY?: number
  offsetX?: number
  fontSize?: number
  color?: string
  align?: 'left' | 'center' | 'right'
  orientation?: string
  name?: string
}

export interface FrameConfig {
  id: string
  name?: string
  disabled?: boolean
  canvasWidth: number
  canvasHeight: number
  layering?: 'foreground' | 'background'
  placeholders: FramePlaceholder[]
  texts?: FrameText[]
}

function escapeXml(s: string): string {
  return s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] as string))
}

/** Substitute {{datetime}}/{{date}}/{{time}}/{{filename}} templates. */
function substituteTemplates(text: string, filename?: string): string {
  const now = new Date()
  return text
    .replace(/\{\{datetime\}\}/g, formatDateTime(now))
    .replace(/\{\{date\}\}/g, formatDate(now))
    .replace(/\{\{time\}\}/g, formatTime(now))
    .replace(/\{\{filename\}\}/g, filename ?? '')
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error(`Failed to load image: ${src.slice(0, 100)}`))
    img.src = src
  })
}

/** Cover-crop a source image into a target rect, optionally with rounded corners. */
function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, x: number, y: number, w: number, h: number, borderRadius?: number) {
  ctx.save()
  if (borderRadius && borderRadius > 0) {
    ctx.beginPath()
    const r = Math.min(borderRadius, w / 2, h / 2)
    ctx.moveTo(x + r, y)
    ctx.arcTo(x + w, y, x + w, y + h, r)
    ctx.arcTo(x + w, y + h, x, y + h, r)
    ctx.arcTo(x, y + h, x, y, r)
    ctx.arcTo(x, y, x + w, y, r)
    ctx.closePath()
    ctx.clip()
  }
  // cover: scale to fill, center-crop
  const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
  const sw = w / scale, sh = h / scale
  const sx = (img.naturalWidth - sw) / 2, sy = (img.naturalHeight - sh) / 2
  ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
  ctx.restore()
}

/**
 * Compose photos onto a frame, mirroring applyFrame().
 * @param frameImg HTMLImageElement of the frame PNG (or null for frameless)
 * @param photoImgs photo images, matched to placeholders positionally
 *   (ph.index overrides only when the config explicitly sets it)
 */
export async function composeFrame(
  frameConfig: FrameConfig,
  frameImg: HTMLImageElement | null,
  photoImgs: HTMLImageElement[],
  opts?: { filename?: string }
): Promise<HTMLCanvasElement> {
  const { canvasWidth: cw, canvasHeight: ch } = frameConfig
  const canvas = document.createElement('canvas')
  canvas.width = cw
  canvas.height = ch
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, cw, ch)

  // Photos first (server composites photos then stacks frame fg/bg; background frames
  // draw under photos — approximate by drawing frame bg, then photos, then fg overlay)
  if (frameImg && frameConfig.layering === 'background') {
    ctx.drawImage(frameImg, 0, 0, cw, ch)
  }
  for (let i = 0; i < frameConfig.placeholders.length; i++) {
    const ph = frameConfig.placeholders[i]
    // Server parity: placeholders map to photos in order; a config-set index wins.
    const img = ph.index !== undefined
      ? photoImgs[ph.index] ?? photoImgs[ph.index % Math.max(1, photoImgs.length)]
      : photoImgs[i]
    if (img) drawCover(ctx, img, ph.x, ph.y, ph.width, ph.height, ph.borderRadius)
  }
  if (frameImg && frameConfig.layering !== 'background') {
    ctx.drawImage(frameImg, 0, 0, cw, ch)
  }

  // Text layer — same anchor math as pipeline.ts
  const texts = frameConfig.texts ?? []
  for (const t of texts) {
    const content = substituteTemplates(t.text, opts?.filename)
    const fontSize = t.fontSize ?? 24
    const offsetX = t.offsetX ?? 0
    const offsetY = t.offsetY ?? 0
    let x: number
    if (t.anchorX === 'center') x = cw / 2
    else if (t.anchorX === 'right') x = cw - offsetX
    else x = offsetX
    const y = t.anchorY === 'bottom' ? ch - offsetY : offsetY
    const align: CanvasTextAlign = (t.align === 'center' || (t.anchorX === 'center' && !t.align)) ? 'center' : (t.align === 'right' ? 'right' : 'left')
    const baseline: CanvasTextBaseline = t.anchorY === 'bottom' ? 'alphabetic' : 'hanging'

    ctx.save()
    ctx.fillStyle = t.color || '#000000'
    ctx.font = `${fontSize}px sans-serif`
    ctx.textAlign = align
    ctx.textBaseline = baseline
    if (t.orientation && t.orientation !== '0' && t.orientation !== 'horizontal') {
      const angle = parseFloat(t.orientation) || 0
      ctx.translate(x, y)
      ctx.rotate(angle * Math.PI / 180)
      ctx.fillText(content, 0, 0)
    } else {
      ctx.fillText(content, x, y)
    }
    ctx.restore()
  }

  return canvas
}

/** Convenience: load photos from blob/data URLs in order. */
export async function loadImages(sources: string[]): Promise<HTMLImageElement[]> {
  return Promise.all(sources.map(loadImage))
}

export { loadImage, escapeXml }
