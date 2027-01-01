export type PaperSize = '4x6' | '2x6' | '5x7' | 'A4' | 'Letter';
export interface PrintLayoutPreset {
    id: string;
    name: string;
    paperSize: PaperSize;
    /** How the composed image fits the paper: contain (letterbox) or cover (crop) */
    fit: 'contain' | 'cover';
    /** Alignment used when fit is 'contain' */
    align?: 'center' | 'top';
    /** Margins in mm (top, right, bottom, left) applied around the image */
    margins: {
        top: number;
        right: number;
        bottom: number;
        left: number;
    };
    /** Optional cut lines (mm from top edge of paper) for multi-image sheets */
    cutLines?: number[];
    /** Print quality (Tier 1). Undefined = printer driver default */
    quality?: 'draft' | 'normal' | 'high';
    /** Print without margins / to paper edge, when the driver supports it (Tier 1) */
    borderless?: boolean;
    /** Raw driver options passed verbatim to the OS print layer (Tier 2), e.g. { CNIJMediaType: 'PhotoPaperPlusGlossyII' }. macOS: `lp -o key=value`; Windows: best-effort mapping, otherwise ignored */
    advancedOptions?: Record<string, string>;
}
/** How the image is scaled inside each print cell */
export interface PrintScaling {
    mode: 'fit' | 'fill' | 'actual' | 'custom';
    /** percent (10-200), used when mode is 'custom' */
    customPercent?: number;
}
/** Border drawn around each image cell. Widths in mm. */
export interface PrintBorder {
    mode: 'uniform' | 'per-side';
    top: number;
    right: number;
    bottom: number;
    left: number;
    color: 'white' | 'black';
}
/** Multiple copies of the same image on one sheet (n-up) */
export interface PrintNUp {
    mode: 'none' | 'row-h' | 'row-v' | 'grid';
    /** columns (row-h / grid) */
    cols?: number;
    /** rows (row-v / grid) */
    rows?: number;
}
export interface PrintSettings {
    enabled: boolean;
    autoPrint: boolean;
    /** 'default' = OS default printer, or an explicit printer name/id */
    printerMode: 'default' | 'named';
    printerName?: string;
    /** printer name override for 2x6 strip media, when dye-sub printer differs */
    printerNameStrip?: string;
    /** Kept for backward compat; per-print copies now come from the print prompt. */
    copies: number;
    colorMode: 'color' | 'grayscale';
    /** Image scaling inside the cell (default fit) */
    scaling?: PrintScaling;
    /** Border around each image (default none = zero width) */
    border?: PrintBorder;
    /** Multiple copies of the same image per sheet (default none) */
    nUp?: PrintNUp;
    /** Paper orientation (default portrait; landscape swaps width/height) */
    orientation?: 'portrait' | 'landscape';
    presets: PrintLayoutPreset[];
    /** preset id used when no size-specific preset matches */
    defaultPresetId: string;
    /** preset per paper size (paperSize -> preset id); falls back to defaultPresetId */
    presetByPaperSize?: Partial<Record<PaperSize, string>>;
}
export declare const DEFAULT_PRINT_SETTINGS: PrintSettings;
/** Parse + validate a JSON string (or object) into PrintSettings, merging over defaults. */
export declare function parsePrintSettings(raw: unknown): PrintSettings;
/**
 * Effective number of image cells per sheet for a layout.
 * Used to compute total printable copies from user-requested copies.
 */
export declare function cellsPerSheet(nUp?: PrintNUp): number;
/** Total sheets needed: user copies rounded up to whole sheets of cells. */
export declare function sheetsForCopies(copies: number, nUp?: PrintNUp): number;
/** Actual printed copies after rounding up to whole sheets. */
export declare function printedCopies(copies: number, nUp?: PrintNUp): number;
