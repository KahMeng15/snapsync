import { execFile } from 'child_process'
import fs from 'fs'
import { BrowserWindow } from 'electron'

export interface PrinterInfo {
  name: string
  isDefault: boolean
  status: string
}

interface ElectronPrinter {
  name: string
  isDefault?: boolean
  status?: string
  [key: string]: any
}

/** mm to inches */
function mmToIn(mm: number) { return mm / 25.4 }

/** Paper size in mm (w x h) */
export const PAPER_SIZES_MM: Record<string, { width: number; height: number }> = {
  '4x6': { width: 101.6, height: 152.4 },
  '2x6': { width: 50.8, height: 152.4 },
  '5x7': { width: 127, height: 177.8 },
  'A4': { width: 210, height: 297 },
  'Letter': { width: 215.9, height: 279.4 },
}

/**
 * Resolve a paper-size token to physical dimensions in mm: built-in table
 * first, then driver tokens (`216x318mm`, `Custom.1016x1524mm` tenths-of-mm,
 * `8.5x11in`). Unmeasurable named sizes fall back to 4x6.
 */
function resolvePaperSizeMm(size: string): { width: number; height: number } {
  const known = PAPER_SIZES_MM[size]
  if (known) return known
  const cups = size.match(/^(?:Custom\.)?(\d+)x(\d+)mm$/i)
  if (cups) return { width: parseInt(cups[1], 10) / 10, height: parseInt(cups[2], 10) / 10 }
  const mm = size.match(/^([\d.]+)x([\d.]+)mm$/i)
  if (mm) return { width: parseFloat(mm[1]), height: parseFloat(mm[2]) }
  const inch = size.match(/^([\d.]+)x([\d.]+)in$/i)
  if (inch) return { width: parseFloat(inch[1]) * 25.4, height: parseFloat(inch[2]) * 25.4 }
  return PAPER_SIZES_MM['4x6']
}

/** List installed printers. */
export async function listPrinters(): Promise<PrinterInfo[]> {
  if (process.platform === 'darwin') return listPrintersCups()
  // Windows/other: Electron's built-in API
  try {
    const win = BrowserWindow.getAllWindows()[0]
    const printers = await win.webContents.getPrintersAsync() as ElectronPrinter[]
    return printers.map(p => ({
      name: p.name,
      isDefault: !!p.isDefault,
      status: p.status || 'unknown',
    }))
  } catch (err: any) {
    console.error(`[print] listPrinters (electron getPrintersAsync) failed: ${err?.message || err}`)
    return []
  }
}

function run(cmd: string, args: string[]): Promise<string> {
  console.log(`[print] $ ${cmd} ${args.map(a => a.includes(' ') ? `'${a}'` : a).join(' ')}`)
  const t0 = Date.now()
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15000 }, (err, stdout, stderr) => {
      const ms = Date.now() - t0
      if (err) {
        console.error(`[print] ${cmd} failed in ${ms}ms — stderr: ${(stderr || err.message).trim()}`)
        reject(new Error(stderr || err.message))
      } else {
        console.log(`[print] ${cmd} ok in ${ms}ms${stdout.trim() ? ` — stdout: ${stdout.trim()}` : ''}${stderr.trim() ? ` — stderr: ${stderr.trim()}` : ''}`)
        resolve(stdout)
      }
    })
  })
}

async function listPrintersCups(): Promise<PrinterInfo[]> {
  try {
    const out = await run('lpstat', ['-p', '-d'])
    const printers: PrinterInfo[] = []
    let defaultName: string | null = null
    const dm = out.match(/system default destination:\s*(\S+)/)
    if (dm) defaultName = dm[1]
    for (const line of out.split('\n')) {
      const m = line.match(/^printer (\S+) (is idle|now printing|disabled)/)
      if (m) {
        printers.push({
          name: m[1],
          isDefault: m[1] === defaultName,
          status: m[2] === 'is idle' ? 'idle' : m[2] === 'disabled' ? 'disabled' : 'printing',
        })
      }
    }
    return printers
  } catch (err: any) {
    console.error(`[print] listPrintersCups (lpstat -p -d) failed: ${err?.message || err}`)
    return []
  }
}

export interface PrintOptions {
  imagePath: string
  printerName?: string   // undefined = OS default
  paperSize: string      // key of PAPER_SIZES_MM
  fit: 'contain' | 'cover'
  align: 'center' | 'top'
  margins: { top: number; right: number; bottom: number; left: number } // mm
  copies: number
  colorMode: 'color' | 'grayscale'
  /** Tier 1: print quality hint */
  quality?: 'draft' | 'normal' | 'high'
  /** Tier 1: borderless printing (no hardware margins, driver permitting) */
  borderless?: boolean
  /** Tier 2: raw driver options passed verbatim as `lp -o key=value` (macOS); best-effort on Windows */
  advancedOptions?: Record<string, string>
  /**
   * The image is a pre-composed full sheet (n-up grid, borders, margins and
   * scaling already baked in at 300 dpi). Print it 1:1: no fit-to-page and no
   * additional page margins, since everything is already part of the bitmap.
   */
  precomposedSheet?: boolean
  /** Sheet composition settings (used by printService to decide composition) */
  scaling?: { mode: 'fit' | 'fill' | 'actual' | 'custom'; customPercent?: number }
  border?: { mode: 'uniform' | 'per-side'; top: number; right: number; bottom: number; left: number; color: 'white' | 'black' }
  nUp?: { mode: 'none' | 'row-h' | 'row-v' | 'grid'; cols?: number; rows?: number }
  /** Paper orientation; landscape swaps the driver's width/height so a
   * landscape-composed sheet is not re-rotated by the driver. */
  orientation?: 'portrait' | 'landscape'
}

/**
 * Print an image file. Returns a human-readable result string or throws on hard failure.
 */
export async function printImage(opts: PrintOptions): Promise<string> {
  console.log(`[print] printImage: file=${opts.imagePath} printer=${opts.printerName || '(OS default)'} paper=${opts.paperSize} copies=${opts.copies} color=${opts.colorMode} fit=${opts.fit} align=${opts.align} orientation=${opts.orientation || 'portrait'} precomposedSheet=${!!opts.precomposedSheet} borderless=${!!opts.borderless} quality=${opts.quality || '(default)'} margins=${JSON.stringify(opts.margins)}${opts.advancedOptions ? ` advanced=${JSON.stringify(opts.advancedOptions)}` : ''}`)
  if (!fs.existsSync(opts.imagePath)) throw new Error(`Image not found: ${opts.imagePath}`)
  if (fs.existsSync(opts.imagePath)) {
    try {
      const st = fs.statSync(opts.imagePath)
      console.log(`[print] image file: ${st.size} bytes`)
    } catch {}
  }
  const backend = process.platform === 'darwin' ? 'cups (lp)' : 'electron'
  console.log(`[print] backend: ${backend}`)
  if (process.platform === 'darwin') {
    // Precomposed sheets: bake the bitmap into a PDF with fixed page geometry
    // (sips, verified in printer-implementation doc) instead of hoping the
    // CUPS filter chain honors the legacy ppi=300 hint for 1:1 pixel mapping.
    let pathToPrint = opts.imagePath
    let tmpPdf: string | null = null
    if (opts.precomposedSheet) {
      try {
        pathToPrint = await convertImageToPdf(opts.imagePath)
        tmpPdf = pathToPrint
      } catch (err: any) {
        console.warn(`[print] PNG→PDF conversion failed (${err?.message || err}); falling back to image with ppi=300`)
      }
    }
    try {
      return await printViaCups(opts, pathToPrint)
    } finally {
      if (tmpPdf) { try { fs.unlinkSync(tmpPdf) } catch {} }
    }
  }
  return printViaElectron(opts)
}

/** Convert an image to single-page PDF via sips. Returns the temp PDF path. */
async function convertImageToPdf(imagePath: string): Promise<string> {
  const pdfPath = imagePath.replace(/\.[^.]+$/, '') + '.pdf'
  await run('sips', ['-s', 'format', 'pdf', imagePath, '--out', pdfPath])
  const st = fs.statSync(pdfPath)
  console.log(`[print] converted ${imagePath} → ${pdfPath} (${st.size} bytes)`)
  return pdfPath
}

// ---------------------------------------------------------------------------
// CUPS job completion tracking (macOS)
//
// `lp` exiting 0 only means CUPS accepted the job. On AirPrint queues the
// reliable success signal (verified on Canon MF4400 dnssd queues) is the job
// LEAVING `lpstat -W not-completed` without error — `-W completed` history
// lags up to ~60s and is not authoritative.
// ---------------------------------------------------------------------------

const JOB_TRACK_TIMEOUT_MS = 90_000
const JOB_TRACK_POLL_MS = 2000

/** Extract `queue-N` from lp's "request id is Canon_MF4400_Series_2-316 (...)" output. */
export function parseJobId(lpStdout: string): string | null {
  const m = lpStdout.match(/request id is (\S+)-(\d+)/)
  return m ? `${m[1]}-${m[2]}` : null
}

/** System default destination name from `lpstat -d`, or null. */
async function systemDefaultDest(): Promise<string | null> {
  try {
    const out = await run('lpstat', ['-d'])
    const m = out.match(/system default destination:\s*(\S+)/)
    return m ? m[1] : null
  } catch { return null }
}

/**
 * Set of PageSize values a destination offers, from `lpoptions -p <d> -l`.
 * Returns null when the list can't be read (validation then can't run).
 * Results are cached per destination — the option list doesn't change mid-run.
 */
const pageSizeCache = new Map<string, Set<string> | null>()
async function offeredPageSizes(dest: string): Promise<Set<string> | null> {
  if (pageSizeCache.has(dest)) return pageSizeCache.get(dest)!
  let sizes: Set<string> | null = null
  try {
    const lpOut = await run('lpoptions', ['-p', dest, '-l'])
    const m = lpOut.match(/^\s*PageSize\/[^\n]*:\s*(.+)$/m)
    if (m) sizes = new Set(m[1].trim().split(/\s+/).map(t => t.replace(/^\*/, '')))
  } catch (err: any) {
    console.warn(`[print] could not read PageSize options for "${dest}": ${err?.message || err}`)
  }
  pageSizeCache.set(dest, sizes)
  return sizes
}

/**
 * Resolve the `media=` argument for a destination. CUPS silently accepts
 * unknown media sizes and the driver then routes the job to the MP tray
 * (verified on Canon MF4400: a 4x6 request with no MP paper holds the job
 * forever with "No Paper MP Tray"). So: offer the exact custom size only if
 * the driver advertises custom sizes; otherwise omit media entirely and let
 * the default tray apply. Returns null = "send no media argument".
 */
async function resolveMediaArg(
  dest: string,
  size: { width: number; height: number },
  fullBleed: boolean,
): Promise<string | null> {
  const custom = `media=Custom.${Math.round(size.width * 10)}x${Math.round(size.height * 10)}mm`
  const sizes = await offeredPageSizes(dest)
  if (!sizes) {
    console.warn(`[print] no PageSize list for "${dest}" — sending ${custom} unvalidated`)
    return fullBleed ? custom + '.Fullbleed' : custom
  }
  if (sizes.has(`Custom.${Math.round(size.width * 10)}x${Math.round(size.height * 10)}mm`)) {
    return fullBleed ? custom + '.Fullbleed' : custom
  }
  console.warn(`[print] custom size ${Math.round(size.width)}x${Math.round(size.height)}mm not offered by "${dest}" (sizes: ${[...sizes].join(' ')}) — omitting media argument, default tray/paper will be used`)
  return null
}

function lpstatJobs(dest: string, which: 'not-completed' | 'completed'): Promise<string> {
  return new Promise((resolve) => {
    execFile('lpstat', ['-W', which, '-o', dest], { timeout: 10000 }, (err, stdout) => {
      // lpstat exits nonzero when the queue/history is empty; treat as empty
      resolve(err && !stdout ? '' : String(stdout || ''))
    })
  })
}

/** Line for a job id, e.g. "Canon_MF4400_Series_2-316  kahmeng  1024 ...". */
function jobLine(out: string, jobId: string): string | null {
  for (const line of out.split('\n')) {
    if (line.trim().startsWith(jobId + ' ') || line.trim() === jobId) return line
  }
  return null
}

/**
 * Wait until the CUPS job leaves the not-completed queue (success) or an
 * error appears (job aborted/held). Throws on failure; resolves on success.
 */
export async function waitForCupsJob(jobId: string): Promise<void> {
  const dest = jobId.replace(/-\d+$/, '')
  const t0 = Date.now()
  for (;;) {
    if (Date.now() - t0 > JOB_TRACK_TIMEOUT_MS) {
      throw new Error(`CUPS job ${jobId} still pending after ${JOB_TRACK_TIMEOUT_MS / 1000}s — printer may be asleep, offline or out of paper`)
    }
    const pending = await lpstatJobs(dest, 'not-completed')
    const line = jobLine(pending, jobId)
    if (!line) {
      console.log(`[print] CUPS job ${jobId} left not-completed after ${Math.round((Date.now() - t0) / 1000)}s`)
      return
    }
    if (/\b(aborted|canceled|cancelled)\b/i.test(line)) {
      throw new Error(`CUPS job ${jobId} aborted: ${line.trim()}`)
    }
    await new Promise(r => setTimeout(r, JOB_TRACK_POLL_MS))
  }
}

async function printViaCups(opts: PrintOptions, filePath?: string): Promise<string> {
  const file = filePath ?? opts.imagePath
  const baseSize = resolvePaperSizeMm(opts.paperSize)
  // Landscape: swap so the driver media matches the sheet's actual orientation.
  const size = opts.orientation === 'landscape'
    ? { width: baseSize.height, height: baseSize.width }
    : baseSize
  const args: string[] = []
  if (opts.printerName) args.push('-d', opts.printerName)
  args.push('-n', String(Math.max(1, Math.min(20, opts.copies))))
  // Page setup
  let fullBleed = false
  if (opts.precomposedSheet) {
    if (filePath) {
      // PDF carries its own page geometry — print as-is, no dpi hint needed.
    } else {
      // Image fallback: legacy source-dpi hint so CUPS maps pixels 1:1.
      args.push('-o', 'ppi=300')
    }
    fullBleed = true
  } else if (opts.fit === 'contain') {
    args.push('-o', 'fit-to-page')
  }
  if (opts.colorMode === 'grayscale') args.push('-o', 'ColorModel=Gray')
  else args.push('-o', 'ColorModel=RGB')
  // Tier 1: quality + borderless (portable CUPS options where the driver supports them)
  if (opts.quality === 'draft') args.push('-o', 'cupsPrintQuality=3')
  else if (opts.quality === 'high') args.push('-o', 'cupsPrintQuality=600')
  if (opts.precomposedSheet) {
    args.push('-o', 'Borderless=On')
  } else if (opts.borderless === true) {
    args.push('-o', 'Borderless=On') // common vendor option; ignored harmlessly if unsupported
    // Full-bleed media without hardware margins
    fullBleed = true
  }
  // media: validated against the destination's PageSize list (see
  // resolveMediaArg). With no dest we can't validate — send the size raw.
  const dest = opts.printerName || (await systemDefaultDest())
  if (dest) {
    const media = await resolveMediaArg(dest, size, fullBleed)
    if (media) args.push('-o', media)
  } else {
    args.push('-o', fullBleed
      ? `media=Custom.${Math.round(size.width * 10)}x${Math.round(size.height * 10)}mm.Fullbleed`
      : `media=Custom.${Math.round(size.width * 10)}x${Math.round(size.height * 10)}mm`)
  }
  const m = opts.margins
  if (!opts.precomposedSheet && (m.top || m.right || m.bottom || m.left)) {
    args.push('-o', `page-top=${mmToIn(m.top)}`)
    args.push('-o', `page-right=${mmToIn(m.right)}`)
    args.push('-o', `page-bottom=${mmToIn(m.bottom)}`)
    args.push('-o', `page-left=${mmToIn(m.left)}`)
  }
  // Tier 2: raw driver options verbatim (last so they can override the above).
  // Validate against the printer's option list when we can — CUPS silently
  // accepts-and-ignores unknown keys, which prints with defaults and hides
  // typos from the operator.
  if (opts.advancedOptions && Object.keys(opts.advancedOptions).length) {
    if (dest) {
      let known: Set<string> | null = null
      try {
        const lpOut = await run('lpoptions', ['-p', dest, '-l'])
        known = new Set([...lpOut.matchAll(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\//gm)].map(m => m[1]))
      } catch (err: any) {
        console.warn(`[print] could not read printer options for validation: ${err?.message || err}`)
      }
      for (const [k, v] of Object.entries(opts.advancedOptions)) {
        if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k) && typeof v === 'string') {
          if (known && !known.has(k)) {
            console.warn(`[print] advanced option "${k}" is not offered by printer "${dest}" — CUPS will likely ignore it`)
          }
          args.push('-o', v === '' ? k : `${k}=${v}`)
        }
      }
    } else {
      for (const [k, v] of Object.entries(opts.advancedOptions)) {
        if (/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(k) && typeof v === 'string') {
          args.push('-o', v === '' ? k : `${k}=${v}`)
        }
      }
    }
  }
  args.push('--') // end of options
  args.push(file)
  console.log(`[print] lp command: lp ${args.map(a => a.includes(' ') ? `'${a}'` : a).join(' ')}`)
  const out = await run('lp', args)
  console.log(`[print] lp accepted job: ${out.trim() || '(no output)'}`)
  // Don't report success on acceptance alone: track the CUPS job to actual
  // completion (job leaving not-completed), per verified AirPrint behavior.
  const jobId = parseJobId(out)
  if (jobId) {
    await waitForCupsJob(jobId)
    return `Print job ${jobId} completed`
  }
  console.warn('[print] could not parse job id from lp output; treating acceptance as completion')
  return out.trim() || 'Print job submitted'
}

async function printViaElectron(opts: PrintOptions): Promise<string> {
  const win = BrowserWindow.getAllWindows()[0]
  if (!win) throw new Error('No window available for printing')
  const baseSize = resolvePaperSizeMm(opts.paperSize)
  const size = opts.orientation === 'landscape'
    ? { width: baseSize.height, height: baseSize.width }
    : baseSize
  const dataUrl = 'data:image/jpeg;base64,' + fs.readFileSync(opts.imagePath).toString('base64')
  // Pre-composed sheets already carry margins; print edge-to-edge with no re-fit.
  const pageMargin = opts.precomposedSheet ? '0mm 0mm 0mm 0mm' : `${opts.margins.top}mm ${opts.margins.right}mm ${opts.margins.bottom}mm ${opts.margins.left}mm`
  const html = `<!doctype html><html><head><style>
    @page { size: ${size.width}mm ${size.height}mm; margin: ${pageMargin}; }
    html,body { margin:0; padding:0; }
    .wrap { width:100%; height:100vh; display:flex; align-items:${opts.align === 'top' ? 'flex-start' : 'center'}; justify-content:center; overflow:hidden; }
    img { max-width:100%; max-height:100%; object-fit:${opts.precomposedSheet ? 'fill' : opts.fit === 'cover' ? 'cover' : 'contain'}; }
  </style></head><body><div class="wrap"><img src="${dataUrl}"></div></body></html>`
  const printWin = new BrowserWindow({ show: false, webPreferences: { offscreen: true } })
  console.log(`[print] electron print: device=${opts.printerName || '(OS default)'} pageSize=${Math.round(size.width * 1000)}x${Math.round(size.height * 1000)} microns copies=${Math.max(1, Math.min(20, opts.copies))} color=${opts.colorMode === 'grayscale' ? 'bw' : 'color'} margins=${opts.precomposedSheet ? 'none' : opts.borderless === true ? 'none' : 'printableArea'} imageBytes=${fs.statSync(opts.imagePath).size}`)
  try {
    await printWin.loadURL('data:text/html;base64,' + Buffer.from(html).toString('base64'))
    await new Promise<void>((resolve, reject) => {
      printWin.webContents.print(
        {
          silent: true,
          printBackground: true,
          copies: Math.max(1, Math.min(20, opts.copies)),
          deviceName: opts.printerName || undefined,
          color: opts.colorMode === 'grayscale' ? false : true,
          margins: opts.borderless === true || opts.precomposedSheet
            ? { marginType: 'none' }
            : { marginType: 'printableArea' },
          // Chromium page size is in microns
          pageSize: { width: Math.round(size.width * 1000), height: Math.round(size.height * 1000) } as any,
        },
        (success, failureReason) => {
          if (success) {
            console.log('[print] electron webContents.print: accepted by Chromium')
            resolve()
          } else {
            console.error(`[print] electron webContents.print FAILED: ${failureReason || '(no reason given)'}`)
            reject(new Error(failureReason || 'Print failed'))
          }
        }
      )
    })
    return 'Print job submitted'
  } finally {
    printWin.destroy()
  }
}

export function getDefaultPrinterName(printers: PrinterInfo[]): string | undefined {
  return printers.find(p => p.isDefault)?.name
}

// ---------------------------------------------------------------------------
// Tier 3: dynamic printer option discovery
// ---------------------------------------------------------------------------

export interface PrinterOption {
  name: string
  label: string
  values: string[]
  default: string
}

interface LpoptionsLine {
  name: string
  label: string
  values: string[]
  default: string
}

/** Parse `lpoptions -p <printer> -l` lines of form `name/Label: v1 v2 *default` */
function parseLpoptions(out: string): PrinterOption[] {
  const opts: PrinterOption[] = []
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]*)\/([^:]+):\s*(.+)$/)
    if (!m) continue
    const [, name, label, rest] = m
    const values: string[] = []
    let def = ''
    for (const tok of rest.trim().split(/\s+/)) {
      if (tok.startsWith('*')) def = tok.slice(1)
      else values.push(tok)
    }
    // lpoptions lists all values including the default; ensure the default is in values
    if (def && !values.includes(def)) values.unshift(def)
    opts.push({ name, label: label.trim(), values, default: def || values[0] || '' })
  }
  return opts
}

/** Best-effort, sanitized JSON extraction from PowerShell output (Windows). */
function parsePowerShellOptions(out: string): PrinterOption[] {
  // Get-PrintConfiguration returns objects like PrintSchemaOptionName etc. This is
  // inherently driver-dependent; extract what looks like name: [values] lines.
  const opts: PrinterOption[] = []
  for (const line of out.split('\n')) {
    const m = line.match(/^\s*([A-Za-z0-9][A-Za-z0-9._-]{1,40})\s*:\s*(.+)$/)
    if (!m) continue
    const name = m[1]
    if (['Name', 'PrinterName', 'ComputerName', 'DriverName', 'PortName', 'Datatype', 'Description', 'Caption'].includes(name)) continue
    const rawValues = m[2].split(/[{},\s]+/).map(s => s.trim()).filter(s => s && s !== '{}' && !s.startsWith('PS-'))
    if (!rawValues.length) continue
    opts.push({ name, label: name, values: rawValues, default: rawValues[0] })
  }
  return opts.slice(0, 40)
}

/** Discover a printer's driver-supported options (Tier 3). macOS: CUPS lpoptions; Windows: PowerShell. */
export async function listPrinterOptions(printerName: string): Promise<PrinterOption[]> {
  if (process.platform === 'darwin') {
    try {
      const out = await run('lpoptions', ['-p', printerName, '-l'])
      const parsed = parseLpoptions(out)
      console.log(`[print] lpoptions ${printerName}: ${parsed.length} options`)
      return parsed
    } catch (err: any) {
      console.error(`[print] lpoptions -p ${printerName} -l failed: ${err?.message || err}`)
      return []
    }
  }
  if (process.platform === 'win32') {
    try {
      // execFile doesn't run powershell directly with quoting issues; spawn via powershell -Command
      const out = await new Promise<string>((resolve, reject) => {
        execFile('powershell.exe', [
          '-NoProfile', '-NonInteractive', '-Command',
          `Get-PrintConfiguration -PrinterName "${printerName.replace(/"/g, '')}" | Format-List`,
        ], { timeout: 20000 }, (err, stdout, stderr) => {
          if (err && !stdout) reject(new Error(stderr || err.message))
          else resolve(stdout)
        })
      })
      return parsePowerShellOptions(out)
    } catch (err: any) {
      console.error(`[print] Get-PrintConfiguration for "${printerName}" failed: ${err?.message || err}`)
      return []
    }
  }
  return []
}
