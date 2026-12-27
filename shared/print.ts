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

export interface PrintSettings {
  enabled: boolean
  autoPrint: boolean
  /** 'default' = OS default printer, or an explicit printer name/id */
  printerMode: 'default' | 'named'
  printerName?: string
  /** printer name override for 2x6 strip media, when dye-sub printer differs */
  printerNameStrip?: string
  copies: number
  colorMode: 'color' | 'grayscale'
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
    presets,
    defaultPresetId: typeof o.defaultPresetId === 'string' ? o.defaultPresetId : presets[0]?.id ?? DEFAULT_PRINT_SETTINGS.defaultPresetId,
    presetByPaperSize: o.presetByPaperSize && typeof o.presetByPaperSize === 'object' ? o.presetByPaperSize : {},
  }
}

function safeParse(s: string): unknown {
  try { return JSON.parse(s) } catch { return null }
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
