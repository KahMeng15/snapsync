import { PrintQueue, PrintJob } from './printQueue'
import { printImage, listPrinters, PrintOptions } from './printBackend'

/** Mirrors shared/print.ts PrintSettings (client doesn't depend on @snapsync/shared). */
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
    this.emit({ jobId: id, sessionId: job.sessionId, status: 'pending', queueDepth: this.queue.getDepth() })
    this.drain().catch(() => {})
    return id
  }

  private emit(update: { jobId: string; sessionId?: string; status: string; error?: string; queueDepth?: number }) {
    try { this.statusListener?.(update) } catch {}
  }

  async drain(): Promise<void> {
    if (this.draining || this.paused) return
    this.draining = true
    try {
      for (;;) {
        if (this.paused) break
        const jobs = this.queue.getPending(1)
        const job = jobs[0]
        if (!job) break
        await this.processJob(job)
      }
    } finally {
      this.draining = false
    }
  }

  private async processJob(job: PrintJob) {
    this.queue.markPrinting(job.id)
    this.emit({ jobId: job.id, sessionId: job.session_id, status: 'printing', queueDepth: this.queue.getDepth() })
    try {
      const opts = this.resolveOptions(job)
      await printImage(opts)
      this.queue.markCompleted(job.id)
      this.emit({ jobId: job.id, sessionId: job.session_id, status: 'completed', queueDepth: this.queue.getDepth() })
    } catch (err: any) {
      const msg = String(err?.message || err)
      // Retry up to 3 times (transient printer errors), then fail permanently
      this.queue.markFailed(job.id, msg, true)
      const status = this.queue.getAll(200).find(j => j.id === job.id)?.status ?? 'failed'
      this.emit({ jobId: job.id, sessionId: job.session_id, status, error: msg, queueDepth: this.queue.getDepth() })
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
    // Merge settings-level and preset-level advancedOptions (preset wins)
    const advancedOptions: Record<string, string> = {}
    if (s?.advancedOptions && typeof s.advancedOptions === 'object') Object.assign(advancedOptions, s.advancedOptions)
    if (preset?.advancedOptions && typeof preset.advancedOptions === 'object') Object.assign(advancedOptions, preset.advancedOptions)
    return {
      imagePath: job.image_path,
      printerName: s?.printerMode === 'named' ? (job.paper_size === '2x6' ? s?.printerNameStrip || s?.printerName : s?.printerName) : undefined,
      paperSize: job.paper_size || '4x6',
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
    }
  }
}

export { listPrinters }
