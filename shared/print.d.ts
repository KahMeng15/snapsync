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
}
export interface PrintSettings {
    enabled: boolean;
    autoPrint: boolean;
    /** 'default' = OS default printer, or an explicit printer name/id */
    printerMode: 'default' | 'named';
    printerName?: string;
    /** printer name override for 2x6 strip media, when dye-sub printer differs */
    printerNameStrip?: string;
    copies: number;
    colorMode: 'color' | 'grayscale';
    presets: PrintLayoutPreset[];
    /** preset id used when no size-specific preset matches */
    defaultPresetId: string;
    /** preset per paper size (paperSize -> preset id); falls back to defaultPresetId */
    presetByPaperSize?: Partial<Record<PaperSize, string>>;
}
export declare const DEFAULT_PRINT_SETTINGS: PrintSettings;
/** Parse + validate a JSON string (or object) into PrintSettings, merging over defaults. */
export declare function parsePrintSettings(raw: unknown): PrintSettings;
