// Shared print settings types + defaults, used by server (persistence/validation),
// client (compositor + print service) and dashboard (settings UI).

export type PaperSize = '4x6' | '2x6' | '5x7' | 'A4' | 'Letter'

export interface PrintLayoutPreset {
  id: string
  name: string
  paperSize: PaperSize
  /** How the composed image fits the paper: contain (letterbox) or cover (crop) */
  fit: 'contain' | 'cover'
  /** Alignment used when fit is 'contain' */
  align?: 'center' | 'top'
  /** Margins in mm (top, right, bottom, left) applied around the image */
  margins: { top: number; right: number; bottom: number; left: number }
  /** Optional cut lines (mm from top edge of paper) for multi-image sheets */
  cutLines?: number[]
  /** Print quality (Tier 1). Undefined = printer driver default */
  quality?: 'draft' | 'normal' | 'high'
  /** Print without margins / to paper edge, when the driver supports it (Tier 1) */
  borderless?: boolean
  /** Raw driver options passed verbatim to the OS print layer (Tier 2), e.g. { CNIJMediaType: 'PhotoPaperPlusGlossyII' }. macOS: `lp -o key=value`; Windows: best-effort mapping, otherwise ignored */
  advancedOptions?: Record<string, string>
}

/** How the image is scaled inside each print cell */
export interface PrintScaling {
  mode: 'fit' | 'fill' | 'actual' | 'custom'
  /** percent (10-200), used when mode is 'custom' */
  customPercent?: number
}

/** Border drawn around each image cell. Widths in mm. */
export interface PrintBorder {
  mode: 'uniform' | 'per-side'
  top: number
  right: number
  bottom: number
  left: number
  color: 'white' | 'black'
}

/** Multiple copies of the same image on one sheet (n-up) */
export interface PrintNUp {
  mode: 'none' | 'row-h' | 'row-v' | 'grid'
  /** columns (row-h / grid) */
  cols?: number
  /** rows (row-v / grid) */
  rows?: number
}

export interface PrintSettings {
  enabled: boolean
  autoPrint: boolean
  /** 'default' = OS default printer, or an explicit printer name/id */
  printerMode: 'default' | 'named'
  printerName?: string
  /** printer name override for 2x6 strip media, when dye-sub printer differs */
  printerNameStrip?: string
  /** Kept for backward compat; per-print copies now come from the print prompt. */
  copies: number
  colorMode: 'color' | 'grayscale'
  /** Image scaling inside the cell (default fit) */
  scaling?: PrintScaling
  /** Border around each image (default none = zero width) */
  border?: PrintBorder
  /** Multiple copies of the same image per sheet (default none) */
  nUp?: PrintNUp
  /** Paper orientation (default portrait; landscape swaps width/height) */
  orientation?: 'portrait' | 'landscape'
  presets: PrintLayoutPreset[]
  /** preset id used when no size-specific preset matches */
  defaultPresetId: string
  /** preset per paper size (paperSize -> preset id); falls back to defaultPresetId */
  presetByPaperSize?: Partial<Record<PaperSize, string>>
}

export const DEFAULT_PRINT_SETTINGS: PrintSettings = {
  enabled: false,
  autoPrint: false,
  printerMode: 'default',
  copies: 1,
  colorMode: 'color',
  scaling: { mode: 'fit' },
  border: { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0, color: 'white' },
  nUp: { mode: 'none' },
  orientation: 'portrait',
  presets: [
    { id: 'preset-4x6', name: '4x6 Photo', paperSize: '4x6', fit: 'contain', align: 'center', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
    { id: 'preset-2x6', name: '2x6 Strip', paperSize: '2x6', fit: 'contain', align: 'center', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
    { id: 'preset-a4', name: 'A4 Sheet', paperSize: 'A4', fit: 'contain', align: 'center', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
  ],
  defaultPresetId: 'preset-4x6',
  presetByPaperSize: {},
}

/** Parse + validate a JSON string (or object) into PrintSettings, merging over defaults. */
export function parsePrintSettings(raw: unknown): PrintSettings {
  const obj = typeof raw === 'string' ? safeParse(raw) : raw
  if (!obj || typeof obj !== 'object') return { ...DEFAULT_PRINT_SETTINGS }
  const o = obj as Partial<PrintSettings>
  const presets = Array.isArray(o.presets)
    ? o.presets.filter((p: any) => p && typeof p === 'object' && p.id && p.paperSize).map((p: any) => ({
        id: String(p.id),
        name: String(p.name ?? p.id),
        paperSize: p.paperSize,
        fit: p.fit === 'cover' ? 'cover' : 'contain',
        align: p.align === 'top' ? 'top' : 'center',
        margins: {
          top: clampNum(p.margins?.top, 0, 50, 0),
          right: clampNum(p.margins?.right, 0, 50, 0),
          bottom: clampNum(p.margins?.bottom, 0, 50, 0),
          left: clampNum(p.margins?.left, 0, 50, 0),
        },
        cutLines: Array.isArray(p.cutLines) ? p.cutLines.map((n: any) => clampNum(n, 0, 500, 0)) : undefined,
        quality: p.quality === 'draft' || p.quality === 'high' ? p.quality : p.quality === 'normal' ? 'normal' : undefined,
        borderless: p.borderless === true ? true : p.borderless === false ? false : undefined,
        advancedOptions: sanitizeAdvancedOptions(p.advancedOptions),
      })) as PrintLayoutPreset[]
    : DEFAULT_PRINT_SETTINGS.presets
  return {
    enabled: !!o.enabled,
    autoPrint: !!o.autoPrint,
    printerMode: o.printerMode === 'named' ? 'named' : 'default',
    printerName: typeof o.printerName === 'string' ? o.printerName : undefined,
    printerNameStrip: typeof o.printerNameStrip === 'string' ? o.printerNameStrip : undefined,
    copies: clampNum(o.copies, 1, 20, 1),
    colorMode: o.colorMode === 'grayscale' ? 'grayscale' : 'color',
    scaling: parseScaling(o.scaling),
    border: parseBorder(o.border),
    nUp: parseNUp(o.nUp),
    orientation: o.orientation === 'landscape' ? 'landscape' : 'portrait',
    presets,
    defaultPresetId: typeof o.defaultPresetId === 'string' ? o.defaultPresetId : presets[0]?.id ?? DEFAULT_PRINT_SETTINGS.defaultPresetId,
    presetByPaperSize: o.presetByPaperSize && typeof o.presetByPaperSize === 'object' ? o.presetByPaperSize : {},
  }
}

function safeParse(s: string): unknown {
  try { return JSON.parse(s) } catch { return null }
}

function parseScaling(raw: unknown): PrintScaling {
  if (!raw || typeof raw !== 'object') return { mode: 'fit' }
  const r = raw as any
  const mode = ['fit', 'fill', 'actual', 'custom'].includes(r.mode) ? r.mode : 'fit'
  return {
    mode,
    customPercent: mode === 'custom' ? clampNum(r.customPercent, 10, 200, 100) : undefined,
  }
}

function parseBorder(raw: unknown): PrintBorder {
  if (!raw || typeof raw !== 'object') return { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0, color: 'white' }
  const r = raw as any
  return {
    mode: r.mode === 'per-side' ? 'per-side' : 'uniform',
    top: clampNum(r.top, 0, 50, 0),
    right: clampNum(r.right, 0, 50, 0),
    bottom: clampNum(r.bottom, 0, 50, 0),
    left: clampNum(r.left, 0, 50, 0),
    color: r.color === 'black' ? 'black' : 'white',
  }
}

function parseNUp(raw: unknown): PrintNUp {
  if (!raw || typeof raw !== 'object') return { mode: 'none' }
  const r = raw as any
  const mode = ['none', 'row-h', 'row-v', 'grid'].includes(r.mode) ? r.mode : 'none'
  if (mode === 'none') return { mode: 'none' }
  return {
    mode,
    cols: mode === 'grid' || mode === 'row-h' ? clampNum(r.cols, 1, 6, 2) : undefined,
    rows: mode === 'grid' || mode === 'row-v' ? clampNum(r.rows, 1, 6, 2) : undefined,
  }
}

/**
 * Effective number of image cells per sheet for a layout.
 * Used to compute total printable copies from user-requested copies.
 */
export function cellsPerSheet(nUp?: PrintNUp): number {
  if (!nUp || nUp.mode === 'none') return 1
  if (nUp.mode === 'row-h') return Math.max(1, nUp.cols ?? 1)
  if (nUp.mode === 'row-v') return Math.max(1, nUp.rows ?? 1)
  return Math.max(1, (nUp.cols ?? 1) * (nUp.rows ?? 1))
}

/** Total sheets needed: user copies rounded up to whole sheets of cells. */
export function sheetsForCopies(copies: number, nUp?: PrintNUp): number {
  const cells = cellsPerSheet(nUp)
  return Math.max(1, Math.ceil(Math.max(1, copies) / cells))
}

/** Actual printed copies after rounding up to whole sheets. */
export function printedCopies(copies: number, nUp?: PrintNUp): number {
  return sheetsForCopies(copies, nUp) * cellsPerSheet(nUp)
}

/** Keep only plain-string keys/values for raw driver option pass-through */
function sanitizeAdvancedOptions(raw: unknown): Record<string, string> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k) && typeof v === 'string') {
      out[k] = v
    }
  }
  return Object.keys(out).length ? out : undefined
}

function clampNum(v: unknown, min: number, max: number, fallback: number): number {
  const n = typeof v === 'number' && isFinite(v) ? v : fallback
  return Math.min(max, Math.max(min, Math.round(n)))
}
