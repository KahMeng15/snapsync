// Print sheet layout engine.
//
// Single source of truth for computing how a framed image lands on a sheet:
// n-up grid, borders, margins, and scaling. Used by:
//  - the settings-page preview (draws the sheet on a canvas)
//  - the sheet compositor (bakes the exact sheet into a PNG that is printed,
//    so preview and physical output are identical by construction)
//
// NOTE: the client does not depend on @snapsync/shared, so the small layout
// types are duplicated here (same pattern as printService.ts).

export type PrintScalingMode = 'fit' | 'fill' | 'actual' | 'custom'
export interface PrintScaling {
  mode: PrintScalingMode
  customPercent?: number
}
export interface PrintBorder {
  mode: 'uniform' | 'per-side'
  top: number; right: number; bottom: number; left: number
  color: 'white' | 'black'
}
export type PrintNUpMode = 'none' | 'row-h' | 'row-v' | 'grid'
export interface PrintNUp {
  mode: PrintNUpMode
  cols?: number
  rows?: number
}

/** Cells per sheet for an n-up config (mirrors shared/print.ts cellsPerSheet). */
export function cellsPerSheet(nUp?: PrintNUp): number {
  if (!nUp || nUp.mode === 'none') return 1
  if (nUp.mode === 'row-h') return Math.max(1, nUp.cols ?? 1)
  if (nUp.mode === 'row-v') return Math.max(1, nUp.rows ?? 1)
  return Math.max(1, (nUp.cols ?? 1) * (nUp.rows ?? 1))
}

/** Paper sizes in mm (mirrors main/printBackend.ts PAPER_SIZES_MM) */
export const PAPER_SIZES_MM: Record<string, { width: number; height: number }> = {
  '4x6': { width: 101.6, height: 152.4 },
  '2x6': { width: 50.8, height: 152.4 },
  '5x7': { width: 127, height: 177.8 },
  'A4': { width: 210, height: 297 },
  'Letter': { width: 215.9, height: 279.4 },
}

/**
 * Resolve a paper-size token to physical dimensions in mm. Known built-ins
 * come from the table; driver tokens like `216x318mm`, `203x267mm` or
 * `Custom.1016x1524mm` (tenths of mm) are parsed directly, so any size the
 * printer's own option list offers works in layout code without being
 * pre-registered.
 */
export function resolvePaperSizeMm(size: string): { width: number; height: number } {
  const known = PAPER_SIZES_MM[size]
  if (known) return known
  // Custom.1016x1524mm — CUPS tenths-of-mm form (from printBackend media args)
  const cups = size.match(/^(?:Custom\.)?(\d+)x(\d+)mm$/i)
  if (cups) return { width: parseInt(cups[1], 10) / 10, height: parseInt(cups[2], 10) / 10 }
  // 216x318mm — driver PageSize tokens with explicit mm
  const mm = size.match(/^([\d.]+)x([\d.]+)mm$/i)
  if (mm) return { width: parseFloat(mm[1]), height: parseFloat(mm[2]) }
  // 8.5x11in — inch tokens
  const inch = size.match(/^([\d.]+)x([\d.]+)in$/i)
  if (inch) return { width: parseFloat(inch[1]) * 25.4, height: parseFloat(inch[2]) * 25.4 }
  // Named driver sizes we can't measure (Postcard, EnvDL, …) — A4 fallback
  return PAPER_SIZES_MM['4x6']
}

export interface SheetMargins {
  top: number; right: number; bottom: number; left: number
}

export interface SheetLayoutInput {
  paperSize: string
  margins: SheetMargins
  scaling?: PrintScaling
  border?: PrintBorder
  nUp?: PrintNUp
  /** 'portrait' (default) or 'landscape' (swaps paper width/height) */
  orientation?: 'portrait' | 'landscape'
  /** optional per-sheet fit override from the preset ('contain' | 'cover') */
  presetFit?: 'contain' | 'cover'
}

export interface CellRect {
  /** inner content rect (inside its border), mm from paper top-left */
  x: number; y: number; w: number; h: number
  /** border rect drawn around this cell (outside content), mm */
  bx: number; by: number; bw: number; bh: number
}

export interface SheetLayout {
  paperW: number
  paperH: number
  cells: CellRect[]
  cellsPerSheet: number
}

/**
 * Compute the full sheet layout in millimetres.
 *
 * Geometry model:
 *   paper − margins = content area
 *   content area divided evenly into cells (per nUp mode)
 *   each cell shrinks by its border widths on each side
 *   the image is drawn inside the remaining cell content, per scaling mode
 *
 * The grid divides the FULL content area (after margins) evenly; borders are
 * carved out of each cell so the grid stays regular even with per-side borders.
 */
export function computeSheetLayout(input: SheetLayoutInput): SheetLayout {
  const size = resolvePaperSizeMm(input.paperSize)
  const landscape = input.orientation === 'landscape'
  const paperW = landscape ? size.height : size.width
  const paperH = landscape ? size.width : size.height
  const m = input.margins ?? { top: 0, right: 0, bottom: 0, left: 0 }
  const border = input.border
  const nUp = input.nUp

  const contentW = Math.max(1, paperW - m.left - m.right)
  const contentH = Math.max(1, paperH - m.top - m.bottom)

  const cols = nUp?.mode === 'row-h' || nUp?.mode === 'grid' ? Math.max(1, nUp.cols ?? 1) : 1
  const rows = nUp?.mode === 'row-v' || nUp?.mode === 'grid' ? Math.max(1, nUp.rows ?? 1) : 1

  const cellW = contentW / cols
  const cellH = contentH / rows

  const cells: CellRect[] = []
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const bx = m.left + col * cellW
      const by = m.top + row * cellH
      const b = border
      const bTop = b ? b.top : 0
      const bRight = b ? b.right : 0
      const bBottom = b ? b.bottom : 0
      const bLeft = b ? b.left : 0
      const w = Math.max(0, cellW - bLeft - bRight)
      const h = Math.max(0, cellH - bTop - bBottom)
      const isUniform = b ? b.mode === 'uniform' : true
      cells.push({
        // uniform border: center content in the cell; per-side: content starts
        // after the left/top border (printer crops at the outer edge anyway)
        x: bx + bLeft + (isUniform ? (cellW - bLeft - bRight - w) / 2 : 0),
        y: by + bTop + (isUniform ? (cellH - bTop - bBottom - h) / 2 : 0),
        w, h,
        bx, by, bw: cellW, bh: cellH,
      })
    }
  }

  return {
    paperW,
    paperH,
    cells,
    cellsPerSheet: cellsPerSheet(nUp),
  }
}

/**
 * Image placement inside one cell (mm), honoring the scaling mode.
 * `imgPixelW`/`imgPixelH` are the source image pixel dimensions; 'actual'
 * mode maps them at the print DPI reference (default 300 dpi).
 */
export function imagePlacement(
  cell: { x: number; y: number; w: number; h: number },
  imgPixelW: number,
  imgPixelH: number,
  scaling?: PrintScaling,
  dpi = 300,
): { x: number; y: number; w: number; h: number } {
  const mode = scaling?.mode ?? 'fit'
  const imgAspect = imgPixelW / Math.max(1, imgPixelH)
  let w: number
  let h: number

  if (mode === 'actual') {
    // physical size at the reference dpi, clamped into the cell
    w = (imgPixelW / dpi) * 25.4
    h = (imgPixelH / dpi) * 25.4
    if (w > cell.w) { const s = cell.w / w; w = cell.w; h *= s }
    if (h > cell.h) { const s = cell.h / h; h = cell.h; w *= s }
  } else if (mode === 'fill') {
    // cover: fill cell completely, aspect-crop applied at draw time
    w = cell.w
    h = cell.h
  } else if (mode === 'custom') {
    const pct = Math.max(10, Math.min(200, scaling?.customPercent ?? 100)) / 100
    // percent of the fit-to-cell size
    const fitW = Math.min(cell.w, cell.h * imgAspect)
    const fitH = fitW / imgAspect
    w = fitW * pct
    h = fitH * pct
  } else {
    // fit: largest aspect-correct image inside the cell
    w = Math.min(cell.w, cell.h * imgAspect)
    h = w / imgAspect
  }

  // clamp to cell (custom % may overflow — center-crop)
  if (w > cell.w) { const s = cell.w / w; w = cell.w; h *= s }
  if (h > cell.h) { const s = cell.h / h; h = cell.h; w *= s }

  return {
    x: cell.x + (cell.w - w) / 2,
    y: cell.y + (cell.h - h) / 2,
    w, h,
  }
}

/** Clamp helper mirroring shared/print.ts (kept local to avoid importing more) */
export function clampNUpCells(nUp?: PrintNUp): number {
  return cellsPerSheet(nUp)
}

/**
 * Draw the complete sheet onto a canvas: paper, borders, and the image in
 * every cell. `img` may be null (layout-only preview skeleton).
 *
 * The output canvas is THE print artifact: the sheet compositor writes this
 * to PNG and the printer prints it 1:1, so preview === physical output.
 */
export function renderSheet(
  canvas: HTMLCanvasElement,
  layout: SheetLayout,
  img: HTMLImageElement | null | HTMLImageElement[],
  opts: {
    scaling?: PrintScaling
    border?: PrintBorder
    dpi?: number
    showCutGuides?: boolean
  } = {},
): void {
  const dpi = opts.dpi ?? 300
  const pxPerMm = dpi / 25.4
  canvas.width = Math.round(layout.paperW * pxPerMm)
  canvas.height = Math.round(layout.paperH * pxPerMm)
  const ctx = canvas.getContext('2d')!

  // paper (white)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  const border = opts.border
  const borderColor = border?.color === 'black' ? '#000000' : '#ffffff'
  // Multi-photo n-up: one image per cell, in order; extras cycle if the grid
  // has more cells than photos (single image keeps current behavior).
  const imgs = Array.isArray(img) ? img : img ? [img] : []

  let cellIndex = 0
  for (const cell of layout.cells) {
    // border block
    if (border && (border.top > 0 || border.right > 0 || border.bottom > 0 || border.left > 0)) {
      ctx.fillStyle = borderColor
      ctx.fillRect(
        Math.round(cell.bx * pxPerMm),
        Math.round(cell.by * pxPerMm),
        Math.round(cell.bw * pxPerMm),
        Math.round(cell.bh * pxPerMm),
      )
    }
    if (imgs.length === 0) continue
    const cellImg = imgs[Math.min(cellIndex, imgs.length - 1)]
    cellIndex++
    const placement = imagePlacement(
      { x: cell.x, y: cell.y, w: cell.w, h: cell.h },
      cellImg.naturalWidth, cellImg.naturalHeight,
      opts.scaling, dpi,
    )
    drawImageFitted(ctx, cellImg, placement, opts.scaling, pxPerMm)
  }

  // cut guides between cells (thin gray lines) — useful for scissors
  if (opts.showCutGuides && layout.cells.length > 1) {
    ctx.strokeStyle = 'rgba(128,128,128,0.6)'
    ctx.lineWidth = Math.max(1, Math.round(pxPerMm * 0.2))
    ctx.setLineDash([pxPerMm * 2, pxPerMm * 2])
    ctx.beginPath()
    for (let i = 1; i < layout.cells.length; i++) {
      const prev = layout.cells[i - 1]
      const cur = layout.cells[i]
      if (Math.abs(cur.by - prev.by) < 0.01) {
        // same row → vertical guide between them
        const gx = Math.round((prev.bx + prev.bw) * pxPerMm)
        ctx.moveTo(gx, Math.round(cur.by * pxPerMm))
        ctx.lineTo(gx, Math.round((cur.by + cur.bh) * pxPerMm))
      } else {
        // new row → horizontal guide
        const gy = Math.round(cur.by * pxPerMm)
        ctx.moveTo(0, gy)
        ctx.lineTo(Math.round(layout.paperW * pxPerMm), gy)
      }
    }
    ctx.stroke()
    ctx.setLineDash([])
  }
}

/** Draw the image into a placement rect, honoring fill-crop. */
function drawImageFitted(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  placement: { x: number; y: number; w: number; h: number },
  scaling: PrintScaling | undefined,
  pxPerMm: number,
): void {
  const x = Math.round(placement.x * pxPerMm)
  const y = Math.round(placement.y * pxPerMm)
  const w = Math.round(placement.w * pxPerMm)
  const h = Math.round(placement.h * pxPerMm)
  const cellAspect = w / h
  const imgAspect = img.naturalWidth / img.naturalHeight

  if (scaling?.mode === 'fill' && Math.abs(imgAspect - cellAspect) > 0.001) {
    // cover-crop into the cell rect
    ctx.save()
    ctx.beginPath()
    ctx.rect(x, y, w, h)
    ctx.clip()
    const scale = Math.max(w / img.naturalWidth, h / img.naturalHeight)
    const sw = w / scale, sh = h / scale
    const sx = (img.naturalWidth - sw) / 2
    const sy = (img.naturalHeight - sh) / 2
    ctx.drawImage(img, sx, sy, sw, sh, x, y, w, h)
    ctx.restore()
  } else {
    ctx.drawImage(img, x, y, w, h)
  }
}
