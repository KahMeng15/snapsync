"use strict";
// Shared print settings types + defaults, used by server (persistence/validation),
// client (compositor + print service) and dashboard (settings UI).
Object.defineProperty(exports, "__esModule", { value: true });
exports.DEFAULT_PRINT_SETTINGS = void 0;
exports.parsePrintSettings = parsePrintSettings;
exports.cellsPerSheet = cellsPerSheet;
exports.sheetsForCopies = sheetsForCopies;
exports.printedCopies = printedCopies;
exports.DEFAULT_PRINT_SETTINGS = {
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
};
/** Parse + validate a JSON string (or object) into PrintSettings, merging over defaults. */
function parsePrintSettings(raw) {
    const obj = typeof raw === 'string' ? safeParse(raw) : raw;
    if (!obj || typeof obj !== 'object')
        return { ...exports.DEFAULT_PRINT_SETTINGS };
    const o = obj;
    const presets = Array.isArray(o.presets)
        ? o.presets.filter((p) => p && typeof p === 'object' && p.id && p.paperSize).map((p) => ({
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
            cutLines: Array.isArray(p.cutLines) ? p.cutLines.map((n) => clampNum(n, 0, 500, 0)) : undefined,
            quality: p.quality === 'draft' || p.quality === 'high' ? p.quality : p.quality === 'normal' ? 'normal' : undefined,
            borderless: p.borderless === true ? true : p.borderless === false ? false : undefined,
            advancedOptions: sanitizeAdvancedOptions(p.advancedOptions),
        }))
        : exports.DEFAULT_PRINT_SETTINGS.presets;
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
        defaultPresetId: typeof o.defaultPresetId === 'string' ? o.defaultPresetId : presets[0]?.id ?? exports.DEFAULT_PRINT_SETTINGS.defaultPresetId,
        presetByPaperSize: o.presetByPaperSize && typeof o.presetByPaperSize === 'object' ? o.presetByPaperSize : {},
    };
}
function safeParse(s) {
    try {
        return JSON.parse(s);
    }
    catch {
        return null;
    }
}
function parseScaling(raw) {
    if (!raw || typeof raw !== 'object')
        return { mode: 'fit' };
    const r = raw;
    const mode = ['fit', 'fill', 'actual', 'custom'].includes(r.mode) ? r.mode : 'fit';
    return {
        mode,
        customPercent: mode === 'custom' ? clampNum(r.customPercent, 10, 200, 100) : undefined,
    };
}
function parseBorder(raw) {
    if (!raw || typeof raw !== 'object')
        return { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0, color: 'white' };
    const r = raw;
    return {
        mode: r.mode === 'per-side' ? 'per-side' : 'uniform',
        top: clampNum(r.top, 0, 50, 0),
        right: clampNum(r.right, 0, 50, 0),
        bottom: clampNum(r.bottom, 0, 50, 0),
        left: clampNum(r.left, 0, 50, 0),
        color: r.color === 'black' ? 'black' : 'white',
    };
}
function parseNUp(raw) {
    if (!raw || typeof raw !== 'object')
        return { mode: 'none' };
    const r = raw;
    const mode = ['none', 'row-h', 'row-v', 'grid'].includes(r.mode) ? r.mode : 'none';
    if (mode === 'none')
        return { mode: 'none' };
    return {
        mode,
        cols: mode === 'grid' || mode === 'row-h' ? clampNum(r.cols, 1, 6, 2) : undefined,
        rows: mode === 'grid' || mode === 'row-v' ? clampNum(r.rows, 1, 6, 2) : undefined,
    };
}
/**
 * Effective number of image cells per sheet for a layout.
 * Used to compute total printable copies from user-requested copies.
 */
function cellsPerSheet(nUp) {
    if (!nUp || nUp.mode === 'none')
        return 1;
    if (nUp.mode === 'row-h')
        return Math.max(1, nUp.cols ?? 1);
    if (nUp.mode === 'row-v')
        return Math.max(1, nUp.rows ?? 1);
    return Math.max(1, (nUp.cols ?? 1) * (nUp.rows ?? 1));
}
/** Total sheets needed: user copies rounded up to whole sheets of cells. */
function sheetsForCopies(copies, nUp) {
    const cells = cellsPerSheet(nUp);
    return Math.max(1, Math.ceil(Math.max(1, copies) / cells));
}
/** Actual printed copies after rounding up to whole sheets. */
function printedCopies(copies, nUp) {
    return sheetsForCopies(copies, nUp) * cellsPerSheet(nUp);
}
/** Keep only plain-string keys/values for raw driver option pass-through */
function sanitizeAdvancedOptions(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
        return undefined;
    const out = {};
    for (const [k, v] of Object.entries(raw)) {
        if (typeof k === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k) && typeof v === 'string') {
            out[k] = v;
        }
    }
    return Object.keys(out).length ? out : undefined;
}
function clampNum(v, min, max, fallback) {
    const n = typeof v === 'number' && isFinite(v) ? v : fallback;
    return Math.min(max, Math.max(min, Math.round(n)));
}
