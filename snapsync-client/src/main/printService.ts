import { PrintQueue, PrintJob } from './printQueue'
import { printImage, listPrinters, PrintOptions } from './printBackend'

// PrintOptions carries scaling/border/nUp/precomposedSheet (declared in
// printBackend.ts); PrintScaling/PrintBorder/PrintNUp types are mirrored below.

/** Mirrors shared/print.ts types (client doesn't depend on @snapsync/shared). */
interface PrintScaling { mode: 'fit' | 'fill' | 'actual' | 'custom'; customPercent?: number }
interface PrintBorder { mode: 'uniform' | 'per-side'; top: number; right: number; bottom: number; left: number; color: 'white' | 'black' }
interface PrintNUp { mode: 'none' | 'row-h' | 'row-v' | 'grid'; cols?: number; rows?: number }

function cellsPerSheet(nUp?: PrintNUp): number {
  if (!nUp || nUp.mode === 'none') return 1
  if (nUp.mode === 'row-h') return Math.max(1, nUp.cols ?? 1)
  if (nUp.mode === 'row-v') return Math.max(1, nUp.rows ?? 1)
  return Math.max(1, (nUp.cols ?? 1) * (nUp.rows ?? 1))
}

/**
 * True when the renderer must compose the sheet itself (n-up, borders, custom
 * scaling). When set, the image is baked at 300 dpi and printed 1:1.
 */
function needsSheetComposition(
  scaling?: PrintScaling, border?: PrintBorder, nUp?: PrintNUp,
): boolean {
  if (nUp && nUp.mode !== 'none') return true
  if (border && (border.top > 0 || border.right > 0 || border.bottom > 0 || border.left > 0)) return true
  if (scaling && (scaling.mode === 'fill' || scaling.mode === 'actual' || scaling.mode === 'custom')) return true
  return false
}

interface PrintSettings {
  printerMode: 'default' | 'named'
  printerName?: string
  printerNameStrip?: string
  colorMode: 'color' | 'grayscale'
  [key: string]: any
}

export type PrintStatusListener = (update: { jobId: string; sessionId?: string; status: string; error?: string; queueDepth?: number }) => void

/**
 * Drains the persistent print queue through the OS print backend.
 * Pause/resume mirrors the upload queue behavior.
 */
export class PrintService {
  private queue: PrintQueue
  private paused = false
  private draining = false
  private settings: PrintSettings | null = null
  private statusListener: PrintStatusListener | null = null

  constructor(queue: PrintQueue) {
    this.queue = queue
  }

  setSettings(settings: PrintSettings) {
    this.settings = settings
  }

  onStatus(listener: PrintStatusListener) {
    this.statusListener = listener
  }

  isPaused() { return this.paused }
  pause() { this.paused = true }
  resume() { this.paused = false; this.drain().catch(() => {}) }
  getDepth() { return this.queue.getDepth() }
  getAllJobs(limit = 100): PrintJob[] { return this.queue.getAll(limit) }
  removeJob(id: string) { this.queue.remove(id) }
  clearCompleted() { this.queue.clearCompleted() }
  close() { this.queue.close() }

  /** Queue a framed image for printing. */
  enqueue(job: { sessionId: string; imagePath: string; frameName?: string | null; presetId?: string; paperSize?: string; copies?: number }) {
    const id = this.queue.enqueue(job)
    console.log(`[print] enqueue: id=${id} session=${job.sessionId} preset=${job.presetId || '(settings default)'} paper=${job.paperSize || '4x6'} copies=${job.copies ?? 1} frame=${job.frameName || '(none)'} image=${job.imagePath} queueDepth=${this.queue.getDepth()}`)
    this.emit({ jobId: id, sessionId: job.sessionId, status: 'pending', queueDepth: this.queue.getDepth() })
    this.drain().catch(() => {})
    return id
  }

  private emit(update: { jobId: string; sessionId?: string; status: string; error?: string; queueDepth?: number }) {
    try { this.statusListener?.(update) } catch {}
  }

  async drain(): Promise<void> {
    if (this.draining || this.paused) return
    console.log('[print] drain loop started')
    this.draining = true
    try {
      for (;;) {
        if (this.paused) { console.log('[print] drain loop: paused, stopping'); break }
        const jobs = this.queue.getPending(1)
        const job = jobs[0]
        if (!job) break
        await this.processJob(job)
      }
    } finally {
      console.log('[print] drain loop finished')
      this.draining = false
    }
  }

  private async processJob(job: PrintJob) {
    console.log(`[print] processJob start: id=${job.id} session=${job.session_id} image=${job.image_path} paper=${job.paper_size} copies=${job.copies} retries=${job.retries}`)
    this.queue.markPrinting(job.id)
    this.emit({ jobId: job.id, sessionId: job.session_id, status: 'printing', queueDepth: this.queue.getDepth() })
    try {
      const opts = this.resolveOptions(job)
      const t0 = Date.now()
      await printImage(opts)
      this.queue.markCompleted(job.id)
      console.log(`[print] job ${job.id} COMPLETED in ${Date.now() - t0}ms`)
      this.emit({ jobId: job.id, sessionId: job.session_id, status: 'completed', queueDepth: this.queue.getDepth() })
    } catch (err: any) {
      const msg = String(err?.message || err)
      // Retry up to 3 times (transient printer errors), then fail permanently
      this.queue.markFailed(job.id, msg, true)
      const now = this.queue.getAll(200).find(j => j.id === job.id)
      const status = now?.status ?? 'failed'
      const attempts = (now?.retries ?? 0) + 1
      if (status === 'pending') {
        // Back off before retrying: the most common failure is an asleep/offline
        // printer — an immediate retry just burns all 3 attempts in <1s.
        const delay = 5000 * attempts
        console.warn(`[print] job ${job.id} failed, will retry (attempt ${attempts}/3) in ${delay / 1000}s: ${msg}`)
        this.emit({ jobId: job.id, sessionId: job.session_id, status, error: msg, queueDepth: this.queue.getDepth() })
        await new Promise(r => setTimeout(r, delay))
        if (this.paused) { console.log(`[print] paused during backoff for job ${job.id}; job stays pending`); return }
        this.queue.markPendingAgain(job.id)
      } else {
        console.error(`[print] job ${job.id} FAILED permanently after ${attempts} attempts: ${msg}`)
        this.emit({ jobId: job.id, sessionId: job.session_id, status, error: msg, queueDepth: this.queue.getDepth() })
      }
    }
  }

  private resolveOptions(job: PrintJob): PrintOptions {
    const s = this.settings
    // Find the preset matching this job (presetId -> presetByPaperSize -> defaultPresetId)
    const presets: any[] = Array.isArray(s?.presets) ? s!.presets : []
    const presetId = job.preset_id
      || s?.presetByPaperSize?.[job.paper_size]
      || s?.defaultPresetId
    const preset = presets.find((p: any) => p?.id === presetId) ?? presets.find((p: any) => p?.id === s?.defaultPresetId)
    // Paper size: job-level wins; otherwise the matched preset's size, else 4x6.
    // (BoothApp enqueues without paperSize, so the preset must drive it — a
    // hardcoded 4x6 crops A4/5x7/2x6-composed sheets onto the wrong media.)
    const paperSize = job.paper_size || preset?.paperSize || '4x6'
    // Merge settings-level and preset-level advancedOptions (preset wins)
    const advancedOptions: Record<string, string> = {}
    if (s?.advancedOptions && typeof s.advancedOptions === 'object') Object.assign(advancedOptions, s.advancedOptions)
    if (preset?.advancedOptions && typeof preset.advancedOptions === 'object') Object.assign(advancedOptions, preset.advancedOptions)
    const resolved: PrintOptions = {
      imagePath: job.image_path,
      printerName: s?.printerMode === 'named' ? (job.paper_size === '2x6' ? s?.printerNameStrip || s?.printerName : s?.printerName) : undefined,
      paperSize,
      fit: preset?.fit === 'cover' ? 'cover' : 'contain',
      align: preset?.align === 'top' ? 'top' : 'center',
      margins: preset?.margins && typeof preset.margins === 'object'
        ? {
            top: Number(preset.margins.top) || 0,
            right: Number(preset.margins.right) || 0,
            bottom: Number(preset.margins.bottom) || 0,
            left: Number(preset.margins.left) || 0,
          }
        : { top: 0, right: 0, bottom: 0, left: 0 },
      copies: job.copies,
      colorMode: s?.colorMode ?? 'color',
      quality: preset?.quality,
      borderless: preset?.borderless,
      advancedOptions: Object.keys(advancedOptions).length ? advancedOptions : undefined,
      // Sheet composition (n-up/borders/scaling) is a settings-level feature;
      // the renderer bakes it into the image before enqueueing.
      scaling: s?.scaling && typeof s.scaling === 'object' ? s.scaling : undefined,
      border: s?.border && typeof s.border === 'object' ? s.border : undefined,
      nUp: s?.nUp && typeof s.nUp === 'object' ? s.nUp : undefined,
      orientation: s?.orientation === 'landscape' ? 'landscape' : 'portrait',
      precomposedSheet: needsSheetComposition(s?.scaling, s?.border, s?.nUp),
    }
    console.log(`[print] resolved options for job ${job.id}: printer=${resolved.printerName || '(OS default)'} preset=${preset?.id || '(none found)'} paper=${resolved.paperSize} fit=${resolved.fit} align=${resolved.align} copies=${resolved.copies} color=${resolved.colorMode} borderless=${resolved.borderless} quality=${resolved.quality || '(default)'} orientation=${resolved.orientation} precomposedSheet=${resolved.precomposedSheet}`)
    return resolved
  }
}

export { listPrinters }
