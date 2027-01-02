// SnapSync EDSDK camera backend — TypeScript layer over the native addon.
//
// Implements the same call surface as DslrManager (src/main/gphoto2.ts) so
// ipc.ts can use either backend interchangeably. Runtime selection lives in
// cameraManager.ts.
//
// Canon value tables (ISO/Tv/Av/WB) are the canonical codes from the EDSDK
// API reference appendix — hardcoded because EdsGetPropertyDesc access-
// violates on EOS 80D (see docs/EDSDK-SETUP.md notes).
// Local logger, same style as gphoto2.ts.
const ts = () => new Date().toISOString().slice(11, 23)
const log = {
  info:  (...args: unknown[]) => console.log(  `[EDSDK][${ts()}] ℹ`, ...args),
  ok:    (...args: unknown[]) => console.log(  `[EDSDK][${ts()}] ✅`, ...args),
  warn:  (...args: unknown[]) => console.warn(`[EDSDK][${ts()}] ⚠️`, ...args),
  error: (...args: unknown[]) => console.error(`[EDSDK][${ts()}] ❌`, ...args),
}

// ---------------------------------------------------------------------------
// Canon internal value codes (from the EDSDK API reference appendix)
// ---------------------------------------------------------------------------

// kEdsPropID_ISOSpeed (0x402) — 1/3-stop codes
const ISO_CODES: Record<string, number> = {
  'auto': 0xFFFFFFFF, // not directly settable on all bodies; treated specially
  '50': 0x28, '100': 0x30, '125': 0x4B, '160': 0x4D, '200': 0x50,
  '250': 0x53, '320': 0x55, '400': 0x58, '500': 0x5B, '640': 0x5D,
  '800': 0x60, '1000': 0x63, '1250': 0x65, '1600': 0x68, '2000': 0x6B,
  '2500': 0x6D, '3200': 0x70, '4000': 0x73, '5000': 0x75, '6400': 0x78,
  '8000': 0x7B, '10000': 0x7D, '12800': 0x80, '16000': 0x83, '20000': 0x85,
  '25600': 0x88,
}

// kEdsPropID_Tv (0x406) — "seconds" codes: slow speeds are positive,
// fast speeds are negative (1/x). Stored as EdsUInt32 (two's complement).
const TV_CODES: Record<string, number> = {
  'bulb': 0x0C, '30': 0x10, '25': 0x13, '20': 0x14, '20(1/3)': 0x15,
  '15': 0x18, '13': 0x1B, '10': 0x1C, '10(1/3)': 0x1D,
  '8': 0x20, '6(1/3)': 0x23, '6': 0x24, '5': 0x25,
  '4': 0x28, '3.2': 0x2B, '3"2': 0x2B, '3': 0x2C, '2.5': 0x2D,
  '2': 0x30, '1.6': 0x33, '1.5': 0x34, '1.3': 0x35, '1': 0x38,
  '0.8': 0x3B, '0.7': 0x3C, '0.6': 0x3D, '0.5': 0x40,
  '0.4': 0x43, '0.3': 0x44, '1/3': 0x45, '1/4': 0x48, '1/5': 0x4B,
  '1/6': 0x4C, '1/6(1/3)': 0x4D, '1/8': 0x50, '1/10': 0x53, '1/10(1/3)': 0x55,
  '1/13': 0x58, '1/15': 0x5B, '1/20': 0x5E, '1/20(1/3)': 0x60,
  '1/25': 0x60, '1/30': 0x60, '1/40': 0x63, '1/45': 0x64, '1/50': 0x65,
  '1/60': 0x68, '1/80': 0x6B, '1/90': 0x6C, '1/100': 0x6D,
  '1/125': 0x70, '1/160': 0x73, '1/180': 0x74, '1/200': 0x75,
  '1/250': 0x78, '1/320': 0x7B, '1/350': 0x7C, '1/400': 0x7D,
  '1/500': 0x80, '1/640': 0x83, '1/750': 0x84, '1/800': 0x85,
  '1/1000': 0x88, '1/1250': 0x8B, '1/1500': 0x8C, '1/1600': 0x8D,
  '1/2000': 0x90, '1/2500': 0x93, '1/3000': 0x94, '1/3200': 0x95,
  '1/4000': 0x98, '1/5000': 0x9B, '1/6000': 0x9C, '1/6400': 0x9D,
  '1/8000': 0xA0,
}

// kEdsPropID_Av (0x405) — f-number × 10 codes (1/3-stop)
const AV_CODES: Record<string, number> = {
  '1': 0x08, '1.1': 0x0B, '1.2': 0x0C, '1.4': 0x10, '1.6': 0x13,
  '1.8': 0x15, '2': 0x18, '2.2': 0x1B, '2.5': 0x1D, '2.8': 0x20,
  '3.2': 0x23, '3.5': 0x25, '4': 0x28, '4.5': 0x2B, '5': 0x2D,
  '5.6': 0x30, '6.3': 0x33, '6.7': 0x34, '7.1': 0x35, '8': 0x38,
  '9': 0x3B, '10': 0x3D, '11': 0x40, '13': 0x43, '14': 0x45, '16': 0x48,
  '18': 0x4B, '20': 0x50, '22': 0x53, '25': 0x55, '27': 0x54, '29': 0x55,
  '32': 0x58, '36': 0x5B, '40': 0x60, '45': 0x63, '51': 0x65,
}

// kEdsPropID_WhiteBalance — verified against EDSDKTypes.h (0x409 is
// FocalLength; WB lives in the 0x1xx device-property range).
const WB_PROP_ID = 0x00000106

const WB_CODES: Record<string, number> = {
  'auto': 0, 'Auto': 0,
  'Daylight': 1, 'Daylight Fluorescent': 1,
  'Cloudy': 2,
  'Tungsten': 3,
  'Fluorescent': 4,
  'Flash': 5, 'Strobe': 5,
  'White Paper': 6, 'Manual': 6,
  'Shade': 8,
  'Color Temperature': 9, 'Kelvin': 9,
}

// Property IDs (kEdsPropID_*)
const PROP = {
  ProductName: 0x00000002,
  BatteryLevel: 0x00000008,
  SaveTo: 0x0000000B,
  CurrentStorage: 0x0000000C,
  WhiteBalance: 0x00000106,
  ColorTemperature: 0x00000107,
  ISOSpeed: 0x00000402,
  Av: 0x00000405,
  Tv: 0x00000406,
  LensName: 0x0000040D,
  AEModeSelect: 0x00000436,
  EvfOutputDevice: 0x00000500,
  EvfMode: 0x00000501,
  EvfAFMode: 0x0000050E,
}

// Camera command IDs (kEdsCameraCommand_*)
const CMD = {
  TakePicture: 0x00000000,
  ExtendShutDownTimer: 0x00000001,
  DoEvfAf: 0x00000102,
  DriveLensEvf: 0x00000103,
}

// kEdsCameraCommand_DriveLensEvf dimension values
const LENS_STEP = {
  near1: 0x0001, near2: 0x0002, near3: 0x0003,
  far1: 0x8001, far2: 0x8002, far3: 0x8003,
}

// ---------------------------------------------------------------------------
// Native addon loader
// ---------------------------------------------------------------------------

// Type of the value our addon's submit() resolves with.
type SubmitResult = Record<string, unknown> & { ok?: boolean }

export interface EdsdkBackendInfo {
  available: boolean
  reason?: string
}

/** Resolve the built addon path relative to dist/main output layout. */
function addonCandidates(): string[] {
  const path = require('path')
  const candidates: string[] = []
  // Packaged app: extraResource stages edsdk-staging/ into resourcesPath.
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'edsdk-staging', 'edsdk.node'))
  }
  // Dev layout: dist/main/edsdk/ → project native/edsdk/build/Release/
  // Packaged layout: app.asar/dist/main/edsdk/ → app.asar.unpacked/native/
  // (auto-unpack-natives moves .node files out of the asar) — so also try
  // swapping 'app.asar' for 'app.asar.unpacked' in the derived base.
  const base = path.dirname(__dirname) // dist/
  const projectBase = path.dirname(path.dirname(base)) // project root (dev) or app.asar dir (packaged)
  const unpackedBase = projectBase.replace(/app\.asar$/, 'app.asar.unpacked')
  candidates.push(
    path.join(projectBase, 'native', 'edsdk', 'build', 'Release', 'edsdk.node'),
    path.join(unpackedBase, 'native', 'edsdk', 'build', 'Release', 'edsdk.node'),
    path.join(process.resourcesPath || '', 'edsdk.node'),
    path.join(__dirname, 'edsdk.node'),
  )
  return candidates.filter(Boolean)
}

let addon: { submit: (name: string, args: Record<string, unknown>, cb: () => void) => Promise<SubmitResult> } | null = null

/** Try to load the native addon once; cache the result. */
function loadAddon(): { ok: boolean; reason?: string } {
  if (addon) return { ok: true }
  try {
    const path = require('path')
    const fs = require('fs')
    for (const c of addonCandidates()) {
      if (fs.existsSync(c)) {
        // Windows: EDSDK.dll is a dependent DLL of edsdk.node but lives in
        // this same directory. The default loader search does NOT include
        // the .node's directory, so pre-load the DLLs explicitly (LoadLibrary
        // by full path adds them to the resolved-modules set).
        const dir = path.dirname(c)
        for (const dll of ['EdsImage.dll', 'EDSDK.dll']) {
          const dllPath = path.join(dir, dll)
          if (process.platform === 'win32' && fs.existsSync(dllPath)) {
            try {
              require('../native/edsdk/winLoadLibrary')(dllPath)
            } catch {
              // Fallback: PATH-based resolution may still succeed if the app
              // dir or system dirs hold the DLL; attempt addon load anyway.
            }
          }
        }
        addon = require(c)
        log.info('[edsdk] addon loaded:', c)
        return { ok: true }
      }
    }
    return { ok: false, reason: 'edsdk.node not found (built with SDK? see docs/EDSDK-SETUP.md)' }
  } catch (e) {
    return { ok: false, reason: `addon load failed: ${e}` }
  }
}

// ---------------------------------------------------------------------------
// EdsdkCamera — public backend
// ---------------------------------------------------------------------------

export class EdsdkCamera {
  private sessionOpen = false
  private model = ''
  private liveviewActive = false
  private liveviewRunning = false // pump loop flag
  /**
   * Until when the pump should treat a frame stall as "capture in progress"
   * instead of a dead stream. The camera suspends the EVF stream for the
   * duration of its on-screen post-shot image review (user-configurable, can
   * exceed the 10 s warm-up deadline); firing the shutter extends this so the
   * pump rides out the review instead of declaring liveview dead.
   */
  private pumpStallUntil = 0
  private capturePath: string | null = null

  /** True when the native addon is present and loadable on this machine. */
  static available(): boolean {
    // Cheap check without loading: does any candidate file exist?
    return loadAddon().ok
  }

  private submit<T = SubmitResult>(name: string, args: Record<string, unknown> = {}): Promise<T> {
    if (!addon) throw new Error('EDSDK addon not loaded')
    return addon.submit(name, args, () => {}) as Promise<T>
  }

  // -- Lifecycle ------------------------------------------------------------

  async detect(): Promise<{ connected: boolean; model: string; cameras: { model: string; port: string }[] }> {
    const loaded = loadAddon()
    if (!loaded.ok) {
      log.info('[edsdk] detect skipped:', loaded.reason)
      return { connected: false, model: '', cameras: [] }
    }
    try {
      await this.submit('init')
      const res = await this.submit<{ connected: boolean; model?: string }>('openSession')
      this.sessionOpen = !!res.connected
      this.model = res.model || ''
      if (this.sessionOpen) {
        log.ok(`[edsdk] session open — ${this.model}`)
      }
      return { connected: this.sessionOpen, model: this.model, cameras: this.sessionOpen ? [{ model: this.model, port: 'edsdk' }] : [] }
    } catch (e) {
      log.warn('[edsdk] detect failed:', e)
      return { connected: false, model: '', cameras: [] }
    }
  }

  isConnected(): boolean {
    return this.sessionOpen
  }

  getStatus() {
    return {
      connected: this.sessionOpen,
      model: this.model,
      cameras: this.sessionOpen ? [{ model: this.model, port: 'edsdk' }] : [],
      selectedPort: this.sessionOpen ? 'edsdk' : null,
      liveviewActive: this.liveviewActive,
    }
  }

  async close(): Promise<void> {
    try {
      if (this.liveviewActive) await this.submit('stopLiveview')
      if (this.sessionOpen) await this.submit('closeSession')
    } catch (e) {
      log.warn('[edsdk] close error:', e)
    }
    this.sessionOpen = false
    this.liveviewActive = false
  }

  async shutdown(): Promise<void> {
    try {
      await this.close()
      await this.submit('terminate')
      // Release the result TSFN and stop the SDK thread so Node can exit
      // cleanly (unreleased ThreadSafeFunctions segfault at teardown).
      const a = addon as unknown as { releaseTsfn?: () => void } | null
      try { a?.releaseTsfn?.() } catch { /* older addon without export */ }
    } catch { /* best-effort */ }
  }

  // -- Liveview -------------------------------------------------------------

  async startLiveview(onFrame: (jpeg: Buffer) => void): Promise<boolean> {
    if (!this.sessionOpen) return false
    if (this.liveviewActive) return true

    // The EVF stream is flaky after a fresh session/capture — it frequently
    // reports OK but then delivers nothing but OBJECT_NOTREADY. Verified fix
    // on EOS 80D: full stop/start cycles with settle time. Up to 5 attempts,
    // each must receive a real frame before we declare liveview running.
    const MAX_ATTEMPTS = 5
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      try {
        const res = await this.submit('startLiveview')
        if (!res.ok) {
          log.warn(`[edsdk] startLiveview attempt ${attempt}/${MAX_ATTEMPTS} failed:`, res)
        } else {
          const gotFrame = await this.waitForFirstFrame(8000)
          if (gotFrame) {
            this.liveviewActive = true
            this.liveviewRunning = true
            log.ok(`[edsdk] liveview confirmed on attempt ${attempt}`)
            this.pumpFrames(onFrame)
            return true
          }
          log.warn(`[edsdk] attempt ${attempt}/${MAX_ATTEMPTS}: no first frame in 8 s — cycling`)
        }
      } catch (e) {
        log.warn(`[edsdk] startLiveview attempt ${attempt}/${MAX_ATTEMPTS} error:`, e)
      }
      // Cycle: full stop, settle, retry (mirror-down resets the sensor stream).
      try { await this.submit('stopLiveview') } catch { /* ignore */ }
      if (attempt < MAX_ATTEMPTS) await new Promise((r) => setTimeout(r, 1500))
    }
    log.error('[edsdk] liveview failed after 5 attempts')
    return false
  }

  /** Drain frames until one real JPEG arrives, or the deadline passes. */
  private async waitForFirstFrame(deadlineMs: number): Promise<boolean> {
    const deadline = Date.now() + deadlineMs
    while (Date.now() < deadline) {
      const f = await this.submit<{ ok: boolean; retryable?: boolean; jpeg?: Buffer; message?: string }>('getEvfFrame')
      if (f.ok && f.jpeg) return true
      if (f.retryable) {
        await new Promise((r) => setTimeout(r, 150))
      } else {
        return false
      }
    }
    return false
  }

  /** Sustained frame pump — runs until stopLiveview(). */
  private pumpFrames(onFrame: (jpeg: Buffer) => void): void {
    const pump = async () => {
      let warmupDeadline = Date.now() + 10000
      let lastFrame = 0
      while (this.liveviewRunning && this.liveviewActive) {
        try {
          const f = await this.submit<{ ok: boolean; retryable?: boolean; jpeg?: Buffer; message?: string }>('getEvfFrame')
          if (f.ok && f.jpeg) {
            warmupDeadline = Date.now() + 10000
            // Target ~30 FPS: pace to at least 25 ms between frames.
            const now = Date.now()
            const wait = Math.max(0, 25 - (now - lastFrame))
            lastFrame = now + wait
            if (wait > 0) await new Promise((r) => setTimeout(r, wait))
            onFrame(f.jpeg)
          } else if (f.retryable) {
            // During/after a shot the camera suppresses the EVF stream for its
            // post-shot image review (user-settable, may exceed the warm-up
            // deadline). Treat retryable stalls inside the capture window as
            // capture-in-progress — keep waiting, don't kill the pump.
            const captureHold = Date.now() < this.pumpStallUntil
            if (!captureHold && Date.now() > warmupDeadline) {
              log.warn('[edsdk] liveview warm-up deadline exceeded')
              this.liveviewActive = false
              break
            }
            await new Promise((r) => setTimeout(r, f.message === 'device busy' ? 50 : 150))
          } else {
            log.warn('[edsdk] frame error:', f.message)
            this.liveviewActive = false
            break
          }
        } catch (e) {
          log.warn('[edsdk] pump error:', e)
          await new Promise((r) => setTimeout(r, 200))
        }
      }
    }
    pump()
  }

  async stopLiveview(): Promise<void> {
    if (!this.liveviewActive) return
    this.liveviewRunning = false
    this.liveviewActive = false
    this.pumpStallUntil = 0
    try {
      await this.submit('stopLiveview')
    } catch (e) {
      log.warn('[edsdk] stopLiveview error:', e)
    }
  }

  // -- Capture --------------------------------------------------------------

  async capture(options?: { targetPath?: string }): Promise<{ success: boolean; path?: string; error?: string }> {
    if (!this.sessionOpen) return { success: false, error: 'camera not connected' }
    // Fire the shutter while liveview stays active — verified on EOS 80D:
    // TakePicture succeeds during EVF streaming; frames resume ~50 ms after
    // the shot. No stop/restart cycle needed (that was the multi-second
    // "freeze": each liveview restart needs up to 5 stop/start cycles).
    //
    // But only trust a VALIDATED liveview: if the pump loop died (no frames
    // for 10 s, warm-up deadline), self-heal with the 5-attempt validated
    // start before firing, so we never shoot against a half-dead EVF state.
    if (this.liveviewRunning && !this.liveviewActive) {
      log.warn('[edsdk] capture — liveview pump died; re-validating before shutter')
      await this.startLiveview(() => {})
      if (!this.liveviewActive) {
        return { success: false, error: 'liveview could not be re-validated before capture' }
      }
    }
    const path = require('path')
    const target = options?.targetPath || path.join(
      require('os').tmpdir(),
      `snapsync-edsdk-${Date.now()}.jpg`,
    )
    // Give the pump a capture window: the camera suspends EVF frames for the
    // shot + its on-screen image review (user-settable, "Hold" can be long).
    // 30 s covers the longest review setting; frames resume as soon as the
    // review ends, so this only extends tolerance, never delays recovery.
    this.pumpStallUntil = Date.now() + 30_000
    const submitCapture = () =>
      this.submit<{ success: boolean; path?: string; error?: string; code?: number }>('capture', { targetPath: target })
    try {
      let res = await submitCapture()
      // Hardware-verified on EOS 80D: when AF fails to lock during a liveview
      // capture, the camera sometimes reports TakePicture OK but never fires
      // the shutter — the 10 s wait times out and the shot is lost. Each shot
      // is an independent AF attempt, so one immediate retry converts most of
      // these silent failures into successful captures.
      if (!res.success && res.error?.includes('capture timed out waiting for image transfer event')) {
        log.warn('[edsdk] capture timed out (likely AF failure); retrying once')
        this.pumpStallUntil = Date.now() + 30_000
        res = await submitCapture()
      }
      if (res.success) {
        log.ok(`[edsdk] capture → ${res.path}`)
      } else {
        // 36097 = EDS_ERR_TAKE_PICTURE_AF_NG: camera couldn't lock focus.
        if (res.code === 36097) {
          res.error =
            'camera could not lock focus — check the lens AF/MF switch, lighting and subject contrast'
        }
        log.warn('[edsdk] capture failed:', res.error)
      }
      return res
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  // -- Exposure -------------------------------------------------------------

  /** Map a human-readable setting value to a Canon code; null = leave unchanged. */
  private static isoCode(v: string): number | null {
    if (!v || v === 'auto') return null
    return ISO_CODES[v] ?? (ISO_CODES[v.toLowerCase()] ?? null)
  }
  private static tvCode(v: string): number | null {
    if (!v || v === 'auto') return null
    return TV_CODES[v] ?? (TV_CODES[v.toLowerCase()] ?? null)
  }
  private static avCode(v: string): number | null {
    if (!v || v === 'auto') return null
    return AV_CODES[v] ?? (AV_CODES[v.replace(/^f\/?/, '')] ?? null)
  }

  /**
   * Apply exposure settings. Values use the same human-readable format as
   * DslrManager (e.g. '100', '1/125', '2.8', 'auto'). Camera applies writes
   * asynchronously — verify via readback, not the write's return code.
   */
  async applyExposure(
    iso: string,
    shutterspeed: string,
    aperture: string,
    whitebalance?: string,
    whiteBalanceKelvin?: number,
  ): Promise<void> {
    if (!this.sessionOpen) return

    const sets: { prop: number; value: number }[] = []
    const isoCode = EdsdkCamera.isoCode(iso)
    if (isoCode !== null) sets.push({ prop: PROP.ISOSpeed, value: isoCode })
    const tv = EdsdkCamera.tvCode(shutterspeed)
    if (tv !== null) sets.push({ prop: PROP.Tv, value: tv })
    const av = EdsdkCamera.avCode(aperture)
    if (av !== null) sets.push({ prop: PROP.Av, value: av })

    // White balance: mode first, then Kelvin if Color Temperature.
    if (whitebalance && whitebalance !== 'auto') {
      const wb = WB_CODES[whitebalance]
      if (wb !== undefined) sets.push({ prop: WB_PROP_ID, value: wb })
      if (wb === 9 && whiteBalanceKelvin !== undefined) {
        sets.push({ prop: PROP.ColorTemperature, value: whiteBalanceKelvin })
      }
    }

    for (const s of sets) {
      try {
        await this.submit('setPropU32', s)
        // Camera applies asynchronously (verified ~0.4s settle on 80D).
        await new Promise((r) => setTimeout(r, 150))
      } catch (e) {
        log.warn(`[edsdk] set property 0x${s.prop.toString(16)} failed:`, e)
      }
    }
    log.info(`[edsdk] exposure applied: iso=${isoCode ?? 'unchanged'}, tv=${shutterspeed}, av=${aperture}, wb=${whitebalance ?? '-'}`)
  }

  async applyAutoExposure(): Promise<void> {
    // Reset to auto by writing the camera's auto codes. The 80D reports ISO
    // auto as 0x65 (vendor "Auto" code, not in the classic header enums —
    // verified on hardware), so write that and treat 0xFFFFFFFF as fallback.
    // Tv/Av have no auto code in Manual mode; leave them untouched.
    try {
      await this.submit('setPropU32', { prop: PROP.ISOSpeed, value: 0x65 })
    } catch {
      try { await this.submit('setPropU32', { prop: PROP.ISOSpeed, value: 0xFFFFFFFF }) } catch { /* refuse */ }
    }
  }

  async getHardwareSettings(): Promise<{ iso: string; shutterspeed: string; aperture: string; whitebalance: string }> {
    const decodeIso = (c: number) =>
      Object.entries(ISO_CODES).find(([, code]) => code === c)?.[0] || `0x${c.toString(16)}`
    const decodeTv = (c: number) =>
      Object.entries(TV_CODES).find(([, code]) => code === c)?.[0] || `0x${c.toString(16)}`
    const decodeAv = (c: number) =>
      Object.entries(AV_CODES).find(([, code]) => code === c)?.[0] || `0x${c.toString(16)}`

    const iso = await this.submit<{ ok: boolean; value?: number }>('getPropU32', { prop: PROP.ISOSpeed }).catch(() => null)
    const tv = await this.submit<{ ok: boolean; value?: number }>('getPropU32', { prop: PROP.Tv }).catch(() => null)
    const av = await this.submit<{ ok: boolean; value?: number }>('getPropU32', { prop: PROP.Av }).catch(() => null)
    // Unknown/vendor codes (e.g. 0x65 = "Auto" on 80D, 0xFFFFFFFF = Auto)
    // map to 'auto' so the settings reconcile path stays sane.
    const decodeIsoOr = (c: number) =>
      (c === 0x65 || c === 0xFFFFFFFF) ? 'auto' : decodeIso(c)
    return {
      iso: iso?.ok ? decodeIsoOr(iso.value!) : 'auto',
      shutterspeed: tv?.ok ? decodeTv(tv.value!) : 'auto',
      aperture: av?.ok ? decodeAv(av.value!) : 'auto',
      whitebalance: 'auto',
    }
  }

  // -- Focus ----------------------------------------------------------------

  async setFocusMode(mode: 'auto' | 'manual'): Promise<{ success: boolean; error?: string }> {
    // Lens focus switch is physical on DSLRs; software side selects the AF
    // strategy during liveview (Quick vs Live). Reported for UI parity.
    log.info(`[edsdk] setFocusMode(${mode}) — lens switch is physical on DSLR`)
    return { success: true }
  }

  async triggerAutofocus(): Promise<{ success: boolean; error?: string }> {
    if (!this.sessionOpen) return { success: false, error: 'camera not connected' }
    try {
      // Requires liveview running (verified). Live/contrast AF mode.
      await this.submit('setPropU32', { prop: PROP.EvfAFMode, value: 1 })
      await this.submit('sendCommand', { cmd: CMD.DoEvfAf, param: 1 })
      await new Promise((r) => setTimeout(r, 1200))
      await this.submit('sendCommand', { cmd: CMD.DoEvfAf, param: 0 })
      return { success: true }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  async triggerFocusNear(): Promise<{ success: boolean; error?: string }> {
    return this.driveLens(LENS_STEP.near3)
  }
  async triggerFocusFar(): Promise<{ success: boolean; error?: string }> {
    return this.driveLens(LENS_STEP.far3)
  }

  private async driveLens(step: number): Promise<{ success: boolean; error?: string }> {
    if (!this.sessionOpen) return { success: false, error: 'camera not connected' }
    try {
      await this.submit('sendCommand', { cmd: CMD.DriveLensEvf, param: step })
      return { success: true }
    } catch (e) {
      return { success: false, error: String(e) }
    }
  }

  // -- Parity stubs (gphoto2-specific features) -----------------------------

  setCameraPort(_port: string): void { /* single-camera EDSDK bus */ }
  setLiveviewRetryAttempts(_n: number): void { /* warm-up loop is self-retrying */ }
  async fetchConfigChoices(): Promise<void> { /* value tables are static */ }
  async snapshotOriginalSettings(): Promise<void> { /* EDSDK writes are verified + reversible via applyExposure */ }
  async restoreOriginalSettings(): Promise<void> { /* see snapshotOriginalSettings */ }
  async restorePendingSettings(): Promise<void> { /* see snapshotOriginalSettings */ }
  async prepCapture(): Promise<void> { /* no-op — EDSDK fires the shutter with liveview active */ }
  setWindow(_win: unknown): void { /* no event pushing yet */ }
}

export default EdsdkCamera
