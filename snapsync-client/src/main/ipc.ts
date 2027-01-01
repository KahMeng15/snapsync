import { BrowserWindow, ipcMain, app, nativeImage, shell } from 'electron'
import { DslrManager, killPtpDaemon } from './gphoto2'
import { OfflineQueue } from './offlineQueue'
import { PrintQueue } from './printQueue'
import { PrintService } from './printService'
import { FrameCache } from './frameCache'
import { listPrinters, listPrinterOptions } from './printBackend'
import { readFile, writeFile, readdir } from 'fs/promises'
import path from 'path'
import fs from 'fs'

const SETTINGS_FILE = path.join(app.getPath('userData'), 'booth-settings.json')
const LOGS_DIR = path.join(app.getPath('userData'), 'logs')
const LOG_FILE = path.join(LOGS_DIR, 'app.log')

try {
  if (!fs.existsSync(LOGS_DIR)) fs.mkdirSync(LOGS_DIR, { recursive: true })
} catch {}

// ---------------------------------------------------------------------------
// Log buffer & persistent file logging (captures console output)
// ---------------------------------------------------------------------------
const MAX_LOG_LINES = 2000
const _logBuffer: string[] = []

function _captureLog(level: string, args: any[]) {
  const line = `[${new Date().toISOString().slice(11, 23)}][${level}] ${args.map(a => typeof a === 'string' ? a : (a instanceof Error ? a.stack || a.message : JSON.stringify(a))).join(' ')}`
  _logBuffer.push(line)
  if (_logBuffer.length > MAX_LOG_LINES) _logBuffer.shift()
  try {
    fs.appendFileSync(LOG_FILE, line + '\n')
  } catch {}
}

const _origLog = console.log
const _origWarn = console.warn
const _origError = console.error
console.log = (...args: any[]) => { _captureLog('LOG', args); _origLog.apply(console, args) }
console.warn = (...args: any[]) => { _captureLog('WARN', args); _origWarn.apply(console, args) }
console.error = (...args: any[]) => { _captureLog('ERR', args); _origError.apply(console, args) }
const DEFAULT_SETTINGS = {
  photoCount: 4,
  countdown: 5,
  captureInterval: 1,
  postCapturePreview: 2,
  serverUrl: '',
  cameraMode: 'webcam' as 'webcam' | 'dslr',
  dslrCameraPort: null as string | null,
  dslrIso: 'auto',
  dslrShutterSpeed: 'auto',
  dslrAperture: 'auto',
  dslrFocusMode: 'auto',
  liveviewMode: 'mjpeg',
  autoPreview: false,
  liveviewRetryAttempts: 1,
  shutterOffsetDelay: 0,
  dslrWhiteBalanceKelvin: 5200,
  screenMode: 'windowed' as 'fullscreen' | 'windowed-fullscreen' | 'windowed',
  mirrorLivePreview: false,
  mirrorPostSessionPreview: false,
  disableShutterCue: false,
  
  // Advanced Dev Settings (Network Simulation)
  devSimulationEnabled: false,
  devSimulateOffline: false,
  devLatencyMs: 0,
  devUploadThrottleKbps: 0,
  devPacketLossPercent: 0,
  devServerErrorPercent: 0,
  devTimeoutPercent: 0,

  // Printing
  printSettings: {
    enabled: false,
    autoPrint: false,
    printerMode: 'default',
    printerName: undefined,
    printerNameStrip: undefined,
    copies: 1,
    colorMode: 'color',
    defaultPresetId: 'preset-4x6',
    presetByPaperSize: {},
    scaling: { mode: 'fit', customPercent: undefined },
    border: { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0, color: 'white' },
    nUp: { mode: 'none' },
    presets: [
      { id: 'preset-4x6', name: '4x6 Photo', paperSize: '4x6', fit: 'contain', align: 'center', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
      { id: 'preset-2x6', name: '2x6 Strip', paperSize: '2x6', fit: 'contain', align: 'center', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
      { id: 'preset-a4', name: 'A4 Sheet', paperSize: 'A4', fit: 'contain', align: 'center', margins: { top: 10, right: 10, bottom: 10, left: 10 } },
    ],
  },
}

let _offlineQueue: OfflineQueue
let _serverUrl: string
let _setServerUrl: (url: string) => void
let _dslrManager: DslrManager
let _mainWindow: BrowserWindow

/** Stashed frame callback so save-settings can restart liveview with a new mode. */
let _liveviewFrameCallback: ((jpeg: Buffer) => void) | null = null

function getSettingsSync() {
  try {
    return JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'))
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

// ------------------------------------------------------------------
// Advanced Dev Settings: Network Simulation
// ------------------------------------------------------------------
async function applyNetworkSimulation() {
  const s = getSettingsSync()
  if (!s.devSimulationEnabled) return
  
  if (s.devSimulateOffline) {
    throw new Error('fetch failed: Simulated Offline Mode')
  }
  if (s.devLatencyMs > 0) {
    await new Promise(r => setTimeout(r, s.devLatencyMs))
  }
  if (s.devTimeoutPercent > 0 && Math.random() * 100 < s.devTimeoutPercent) {
    throw new Error('fetch failed: timeout simulated')
  }
  if (s.devPacketLossPercent > 0 && Math.random() * 100 < s.devPacketLossPercent) {
    throw new Error('fetch failed: Simulated Packet Loss (ECONNRESET)')
  }
  if (s.devServerErrorPercent > 0 && Math.random() * 100 < s.devServerErrorPercent) {
    const err: any = new Error('Simulated 503 Service Unavailable')
    err.response = { status: 503, data: 'Service Unavailable' }
    err.status = 503
    throw err
  }
}

const _origFetch = global.fetch
global.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  await applyNetworkSimulation()
  return _origFetch(input, init)
}

import { Readable } from 'stream'

function createThrottledStream(buffer: Buffer, kbps: number): Readable {
  const stream = new Readable()
  // chunk size in bytes per 100ms
  const chunkSize = kbps > 0 ? Math.max(1024, Math.floor((kbps * 1024) / 10)) : 64 * 1024
  const delayMs = kbps > 0 ? 100 : 0
  let offset = 0

  stream._read = () => {
    if (offset >= buffer.length) {
      stream.push(null)
      return
    }
    const chunk = buffer.subarray(offset, Math.min(offset + chunkSize, buffer.length))
    offset += chunk.length
    if (delayMs > 0) {
      setTimeout(() => {
        stream.push(chunk)
        if (offset >= buffer.length) stream.push(null)
      }, delayMs)
    } else {
      stream.push(chunk)
      if (offset >= buffer.length) stream.push(null)
    }
  }
  return stream
}


// ---------------------------------------------------------------------------
// Gallery thumbnail generation
// Uses Electron's built-in nativeImage — no extra npm deps required.
// Runs async/fire-and-forget after enqueueing so it never blocks the capture flow.
// ---------------------------------------------------------------------------

const THUMB_WIDTH = 1920  // px — max width 1920px
const THUMB_QUALITY = 80 // JPEG quality 0–100

async function generateGalleryThumbnails(
  sessionId: string,
  imagePaths: string[],
  queue: OfflineQueue
): Promise<void> {
  try {
    const thumbDir = path.join(app.getPath('userData'), 'gallery_thumbs')
    if (!fs.existsSync(thumbDir)) fs.mkdirSync(thumbDir, { recursive: true })

    const thumbPaths: string[] = []

    for (let i = 0; i < imagePaths.length; i++) {
      const srcPath = imagePaths[i]
      if (!fs.existsSync(srcPath)) continue

      const thumbName = `${sessionId}_${i}_thumb.jpg`
      const thumbPath = path.join(thumbDir, thumbName)

      // Skip if thumb already exists (e.g. re-enqueue after retry)
      if (fs.existsSync(thumbPath)) {
        thumbPaths.push(thumbPath)
        continue
      }

      try {
        const ni = nativeImage.createFromPath(srcPath)
        if (ni.isEmpty()) continue

        const size = ni.getSize()
        const resized = size.width > THUMB_WIDTH
          ? ni.resize({ width: THUMB_WIDTH, quality: 'good' })
          : ni
        const buffer = resized.toJPEG(THUMB_QUALITY)
        await fs.promises.writeFile(thumbPath, buffer)
        thumbPaths.push(thumbPath)
      } catch (err) {
        console.warn(`[Gallery] Thumbnail failed for ${srcPath}:`, err)
      }
    }

    if (thumbPaths.length > 0) {
      queue.setThumbPaths(sessionId, thumbPaths)
      console.log(`[Gallery] Generated ${thumbPaths.length} thumbnail(s) for session ${sessionId}`)
    }
  } catch (err) {
    console.error('[Gallery] Thumbnail generation error:', err)
  }
}

export function initIpcHandlers(
  mainWindow: BrowserWindow,
  dslrManager: DslrManager,
  offlineQueue: OfflineQueue,
  serverUrl: string,
  setServerUrl: (url: string) => void
) {
  _offlineQueue = offlineQueue
  _serverUrl = serverUrl
  _setServerUrl = setServerUrl
  _dslrManager = dslrManager
  _mainWindow = mainWindow

  const settings = getSettingsSync()
  if (settings.dslrCameraPort) {
    _dslrManager.setCameraPort(settings.dslrCameraPort)
  }
  if (settings.liveviewRetryAttempts) {
    _dslrManager.setLiveviewRetryAttempts(settings.liveviewRetryAttempts)
  }

  // ------------------------------------------------------------------
  // DSLR liveview — start
  // ------------------------------------------------------------------
  ipcMain.handle('start-dslr-liveview', async (): Promise<{ success: boolean; error?: string }> => {
    console.log('[IPC] start-dslr-liveview called')
    try {
      console.log('[IPC] Running detect before starting liveview...')
      const { connected } = await dslrManager.detect(true)
      console.log(`[IPC] detect() result: connected=${connected}, model="${dslrManager.getStatus().model}"`)
      if (!connected) {
        const msg = 'No DSLR camera detected. Check USB connection.'
        console.warn(`[IPC] start-dslr-liveview — ${msg}`)
        return { success: false, error: msg }
      }

      const savedSettings = getSettingsSync()
      const liveviewMode: 'mjpeg' | 'polling' = savedSettings.liveviewMode || 'mjpeg'
      console.log(`[IPC] Camera detected — starting liveview stream (mode: ${liveviewMode})...`)
      console.log(`[IPC] start-dslr-liveview — liveviewMode from settings: ${liveviewMode}`)
      let framesSent = 0
      _liveviewFrameCallback = (jpeg) => {
        if (!mainWindow.isDestroyed()) {
          framesSent++
          if (framesSent === 1) console.log(`[IPC] First dslr-frame sent to renderer (${jpeg.length} bytes base64)`)
          if (framesSent % 150 === 0) console.log(`[IPC] dslr-frame: ${framesSent} frames pushed to renderer`)
          // Send as base64 string; renderer wraps in data:image/jpeg;base64,
          mainWindow.webContents.send('dslr-frame', jpeg.toString('base64'))
        }
      }
      const liveviewOk = await dslrManager.startLiveview(_liveviewFrameCallback, liveviewMode)

      if (!liveviewOk) {
        const isMac = process.platform === 'darwin'
        const msg = isMac
          ? 'Camera found but liveview failed to start. The macOS PTPCamera daemon may still be holding the USB interface. Unplug and re-plug the camera, then try again.'
          : 'Camera found but liveview failed to start. Close other camera apps (EOS Utility, OBS), unplug and re-plug the camera, then try again.'
        console.error(`[IPC] start-dslr-liveview — ${msg}`)
        return { success: false, error: msg }
      }

      console.log('[IPC] start-dslr-liveview — returning success=true')
      return { success: true }
    } catch (err: any) {
      console.error('[IPC] start-dslr-liveview error:', err.message)
      return { success: false, error: err.message }
    }
  })

  // ------------------------------------------------------------------
  // DSLR liveview — stop
  // ------------------------------------------------------------------
  ipcMain.handle('stop-dslr-liveview', async (): Promise<{ success: boolean }> => {
    console.log('[IPC] stop-dslr-liveview called')
    await dslrManager.stopLiveview()
    console.log('[IPC] stop-dslr-liveview done')
    return { success: true }
  })

  ipcMain.handle('end-dslr-session', async (): Promise<{ success: boolean }> => {
    console.log('[IPC] end-dslr-session called')
    await dslrManager.stopLiveview()
    await dslrManager.restoreOriginalSettings()
    return { success: true }
  })

  async function syncCameraSettingsFromServer(model: string, applyToCamera = true) {
    try {
      const s = getSettingsSync()
      const headers: Record<string, string> = {}
      if (s.otp) headers['x-booth-otp'] = s.otp
      const res = await fetch(`${_serverUrl}/api/booth/camera-settings?model=${encodeURIComponent(model)}`, { headers })
      const data = await res.json()
      
      const hw = await dslrManager.getHardwareSettings()
      let changed = false
      
      const reconcile = (serverVal: string | undefined, hwVal: string, currentAppVal: string) => {
        if (serverVal && serverVal !== 'auto') return serverVal
        if (serverVal === 'auto') return 'auto'
        if (currentAppVal && currentAppVal !== 'auto') return currentAppVal
        if (currentAppVal === 'auto') return 'auto'
        return hwVal
      }

      const newIso = reconcile(data.settings?.dslrIso, hw.iso, s.dslrIso)
      const newShutter = reconcile(data.settings?.dslrShutterSpeed, hw.shutterspeed, s.dslrShutterSpeed)
      const newAperture = reconcile(data.settings?.dslrAperture, hw.aperture, s.dslrAperture)
      const newWB = reconcile(data.settings?.dslrWhiteBalance, hw.whitebalance, s.dslrWhiteBalance)
      
      if (newIso !== s.dslrIso) { s.dslrIso = newIso; changed = true; }
      if (newShutter !== s.dslrShutterSpeed) { s.dslrShutterSpeed = newShutter; changed = true; }
      if (newAperture !== s.dslrAperture) { s.dslrAperture = newAperture; changed = true; }
      if (newWB !== s.dslrWhiteBalance) { s.dslrWhiteBalance = newWB; changed = true; }
      
      if (data.settings?.dslrFocusMode && data.settings.dslrFocusMode !== 'auto' && s.dslrFocusMode !== data.settings.dslrFocusMode) { 
          s.dslrFocusMode = data.settings.dslrFocusMode; 
          changed = true; 
      }

      if (changed) {
        fs.writeFileSync(SETTINGS_FILE, JSON.stringify(s, null, 2))
        if (applyToCamera) {
          dslrManager.applyExposure(s.dslrIso, s.dslrShutterSpeed, s.dslrAperture, s.dslrWhiteBalance, s.dslrWhiteBalanceKelvin)
          dslrManager.setFocusMode(s.dslrFocusMode as any)
        }
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send('booth-command', { type: 'settings-update', settings: s })
        }
        
        // Push adopted settings up to server
        fetch(`${_serverUrl}/api/booth/camera-settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-booth-otp': s.otp || '' },
          body: JSON.stringify({
            model: model,
            dslrIso: s.dslrIso,
            dslrShutterSpeed: s.dslrShutterSpeed,
            dslrAperture: s.dslrAperture,
            dslrWhiteBalance: s.dslrWhiteBalance,
            dslrWhiteBalanceKelvin: s.dslrWhiteBalanceKelvin,
            dslrFocusMode: s.dslrFocusMode,
          }),
        }).catch(() => {})

        if (s.otp) {
          fetch(`${_serverUrl}/api/booth/settings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(s),
          }).catch(() => {})
        }
      } else if (applyToCamera) {
        // Ensure camera is aligned with local settings
        dslrManager.applyExposure(s.dslrIso, s.dslrShutterSpeed, s.dslrAperture, s.dslrWhiteBalance, s.dslrWhiteBalanceKelvin)
      }
    } catch (err) {
      console.error('[IPC] Failed to restore camera settings', err)
    }
  }

  // ------------------------------------------------------------------
  let _detectInFlight: Promise<{ connected: boolean; model: string; cameras: any[]; whiteBalanceChoices: string[] }> | null = null

  // ------------------------------------------------------------------
  // Detect DSLR (on-demand from renderer / settings panel)
  // ------------------------------------------------------------------
  ipcMain.handle('detect-dslr', async (): Promise<{ connected: boolean; model: string; cameras: any[]; whiteBalanceChoices: string[] }> => {
    console.log('[IPC] detect-dslr called')
    const cached = dslrManager.getStatus()

    // If liveview is already active, the camera is connected — skip spawning
    // gphoto2 commands that compete with the liveview stream for the USB interface.
    if (cached.liveviewActive) {
      const choices = dslrManager.getStatus().configChoices?.whitebalance || []
      return { connected: true, model: cached.model, cameras: cached.cameras, whiteBalanceChoices: choices }
    }

    if (_detectInFlight) {
      console.log('[IPC] detect-dslr already in progress — returning in-flight promise')
      return _detectInFlight
    }

    _detectInFlight = (async () => {
      try {
        const { connected } = await dslrManager.detect()
        if (connected) {
          const cachedChoices = dslrManager.getStatus().configChoices
          if (!cachedChoices?.iso || cachedChoices.iso.length <= 1) {
            await dslrManager.fetchConfigChoices()
          }
        }
        const status = dslrManager.getStatus()
        const whiteBalanceChoices = status.configChoices?.whitebalance || []
        console.log(`[IPC] detect-dslr result: connected=${connected}, model="${status.model}", wbChoices=${whiteBalanceChoices.length}`)

        if (connected && status.model) {
          const s = getSettingsSync()
          if (!s.autoPreview) {
            await syncCameraSettingsFromServer(status.model, false)
          }
        }

        // Push updated status to renderer
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send('dslr-status', status)
        }
        return { connected, model: status.model, cameras: status.cameras, whiteBalanceChoices }
      } finally {
        _detectInFlight = null
      }
    })()

    return _detectInFlight
  })

  // ------------------------------------------------------------------
  // Camera mode persist
  // ------------------------------------------------------------------
  ipcMain.handle('get-camera-mode', (): 'webcam' | 'dslr' => {
    const settings = getSettingsSync()
    return settings.cameraMode || 'webcam'
  })

  ipcMain.handle('set-camera-mode', (_event, mode: 'webcam' | 'dslr'): { success: boolean } => {
    try {
      const settings = getSettingsSync()
      settings.cameraMode = mode
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2))
      return { success: true }
    } catch (err: any) {
      return { success: false }
    }
  })

  // ------------------------------------------------------------------
  // DSLR Camera Port
  // ------------------------------------------------------------------
  ipcMain.handle('set-dslr-camera-port', (_event, port: string): { success: boolean } => {
    try {
      console.log(`[IPC] set-dslr-camera-port called: ${port}`)
      dslrManager.setCameraPort(port)
      const settings = getSettingsSync()
      settings.dslrCameraPort = port
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2))
      // Trigger a re-detect so the model name updates and status is pushed
      dslrManager.detect().then(() => {
        if (!mainWindow.isDestroyed()) {
          mainWindow.webContents.send('dslr-status', dslrManager.getStatus())
        }
      })
      return { success: true }
    } catch (err: any) {
      return { success: false }
    }
  })

  // ------------------------------------------------------------------
  // Prep DSLR capture (stop liveview, begin AF during countdown)
  // ------------------------------------------------------------------
  ipcMain.handle('prep-dslr-capture', async (): Promise<{ success: boolean }> => {
    console.log('[IPC] prep-dslr-capture called')
    const settings = getSettingsSync()
    const autoPreview = !!settings.autoPreview
    await dslrManager.prepCapture()
    if (autoPreview) {
      // Liveview stopped, mirror down — USB is free. Apply user's saved settings
      // so the actual photo uses their chosen exposure.
      console.log('[IPC] autoPreview — applying manual exposure settings for capture')
      dslrManager.applyExposure(
        settings.dslrIso || 'auto',
        settings.dslrShutterSpeed || 'auto',
        settings.dslrAperture || 'auto',
        settings.dslrWhiteBalance || 'auto',
        settings.dslrWhiteBalanceKelvin
      )
    }
    return { success: true }
  })

  // ------------------------------------------------------------------
  // Capture photo (DSLR or webcam blob — unified endpoint)
  // ------------------------------------------------------------------
  ipcMain.handle('capture-photo', async (_event, options?: { liveviewStopped?: boolean }): Promise<{ success: boolean; path?: string; error?: string }> => {
    try {
      const settings = getSettingsSync()
      const result = await dslrManager.capture({
        iso: settings.dslrIso,
        shutterSpeed: settings.dslrShutterSpeed,
        aperture: settings.dslrAperture,
        liveviewStopped: options?.liveviewStopped,
      })
      return result
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  const reservedSessions = new Map<string, { shareId: string; shareUrl: string }>()

  ipcMain.handle('reserve-session', async (event, sessionId: string) => {
    if (reservedSessions.has(sessionId)) {
      const existing = reservedSessions.get(sessionId)!
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('share-id-ready', {
          sessionId,
          shareId: existing.shareId,
          shareUrl: existing.shareUrl
        })
      }
      return { success: true, ...existing }
    }
    try {
      const reserveHeaders: Record<string, string> = { 'Content-Type': 'application/json' }
      const s = getSettingsSync()
      if (s.otp) reserveHeaders['X-Booth-OTP'] = s.otp
      const reserveRes = await fetch(`${_serverUrl}/api/booth/session/reserve`, {
        method: 'POST',
        headers: reserveHeaders,
        body: JSON.stringify({ sessionId }),
        signal: AbortSignal.timeout(5000),
      })
      if (reserveRes.ok) {
        const rd = await reserveRes.json()
        if (rd.shareId) {
          reservedSessions.set(sessionId, { shareId: rd.shareId, shareUrl: rd.shareUrl })
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('share-id-ready', {
              sessionId,
              shareId: rd.shareId,
              shareUrl: rd.shareUrl
            })
          }
          return { success: true, shareId: rd.shareId, shareUrl: rd.shareUrl }
        }
      }
    } catch (e: any) {
      console.warn('[IPC] reserve-session error:', e.message)
    }
    return { success: false }
  })

  // ------------------------------------------------------------------
  // Upload photos
  // ------------------------------------------------------------------
  ipcMain.handle('upload-photos', async (event, data: {
    sessionId: string
    imagePaths: string[]
    imageBuffers?: ArrayBuffer[]
    frameName?: string | null
    photoCount: number
    shareTitle?: string | null
  }) => {
    // Step 1: Reserve a shareId before upload starts (for instant QR)
    let reservedShareId: string | undefined = reservedSessions.get(data.sessionId)?.shareId
    let reservedShareUrl: string | undefined = reservedSessions.get(data.sessionId)?.shareUrl
    if (!reservedShareId) {
      try {
        const reserveHeaders: Record<string, string> = { 'Content-Type': 'application/json' }
        const s = getSettingsSync()
        if (s.otp) reserveHeaders['X-Booth-OTP'] = s.otp
        const reserveRes = await fetch(`${_serverUrl}/api/booth/session/reserve`, {
          method: 'POST',
          headers: reserveHeaders,
          body: JSON.stringify({ sessionId: data.sessionId }),
          signal: AbortSignal.timeout(5000),
        })
        if (reserveRes.ok) {
          const rd = await reserveRes.json()
          reservedShareId = rd.shareId
          reservedShareUrl = rd.shareUrl
          if (reservedShareId && reservedShareUrl) {
            reservedSessions.set(data.sessionId, { shareId: reservedShareId, shareUrl: reservedShareUrl })
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('share-id-ready', {
                sessionId: data.sessionId,
                shareId: reservedShareId,
                shareUrl: reservedShareUrl
              })
            }
          }
        }
      } catch {
        // Server unreachable — QR will use sessionId fallback
      }
    }

    const finalPaths: string[] = [...data.imagePaths]

    if (data.imageBuffers && data.imageBuffers.length > 0) {
      const tempDir = path.join(app.getPath('userData'), 'temp_photos')
      if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true })
      
      for (let i = 0; i < data.imageBuffers.length; i++) {
        const tempPath = path.join(tempDir, `${data.sessionId}_${i}.jpg`)
        await fs.promises.writeFile(tempPath, Buffer.from(data.imageBuffers[i]))
        finalPaths.push(tempPath)
      }
    }

    // Always queue the job first
    offlineQueue.enqueue(data.sessionId, { frameName: data.frameName, photoCount: data.photoCount, shareTitle: data.shareTitle }, finalPaths, reservedShareId)
    
    // Kick off the queue processor asynchronously
    flushQueuedUploads().catch(() => {})

    return { success: true, shareId: reservedShareId, queued: true }
  })

  ipcMain.handle('upload-queued', async () => {
    const pending = offlineQueue.getPending()
    const settings = getSettingsSync()
    const headers: Record<string, string> = {}
    if (settings.otp) headers['X-Booth-OTP'] = settings.otp

    for (const job of pending) {
      try {
        const formData = new FormData()
        const imagePaths = JSON.parse(job.imagePaths) as string[]
        for (const imagePath of imagePaths) {
          if (fs.existsSync(imagePath)) {
            const buffer = await readFile(imagePath)
            const blob = new Blob([buffer])
            formData.append('photos', blob, path.basename(imagePath))
          }
        }
        formData.append('sessionId', job.sessionId)
        const metadata = JSON.parse(job.metadata || '{}')
        formData.append('photoCount', String(metadata.photoCount || 1))
        if (metadata.frameName) formData.append('frameName', metadata.frameName)
        if (metadata.shareTitle) formData.append('shareTitle', metadata.shareTitle)

        const response = await fetch(`${_serverUrl}/api/booth/upload`, {
          method: 'POST',
          body: formData,
          headers,
        })
        if (response.ok) {
          const resData = await response.json().catch(() => ({}))
          offlineQueue.markCompleted(job.id, resData.shareId)
        } else {
          throw new Error('Upload failed')
        }
      } catch {
        offlineQueue.markFailed(job.id)
        offlineQueue.scheduleRetry(job.id, job.retryCount + 1)
      }
    }
    return { flushed: pending.length }
  })

  ipcMain.handle('get-queue-depth', () => {
    return offlineQueue.getDepth()
  })

  ipcMain.handle('get-hardware-status', () => {
    return dslrManager.getStatus()
  })

  ipcMain.handle('get-settings', () => {
    return getSettingsSync()
  })

  ipcMain.handle('save-settings', async (event, settings: {
    photoCount: number
    countdown: number
    captureInterval: number
    postCapturePreview: number
    serverUrl?: string
    otp?: string
    cameraMode?: 'webcam' | 'dslr'
    screenMode?: 'fullscreen' | 'windowed-fullscreen' | 'windowed'
    dslrIso?: string
    dslrShutterSpeed?: string
    dslrAperture?: string
    dslrWhiteBalance?: string
    dslrWhiteBalanceKelvin?: number
    dslrFocusMode?: string
    liveviewMode?: 'mjpeg' | 'polling'
    autoPreview?: boolean
    liveviewRetryAttempts?: number
    shutterOffsetDelay?: number
    settingsPasscode?: string
    devSimulationEnabled?: boolean
    devSimulateOffline?: boolean
    devLatencyMs?: number
    devUploadThrottleKbps?: number
    devPacketLossPercent?: number
    devServerErrorPercent?: number
    devTimeoutPercent?: number
    mirrorLivePreview?: boolean
    mirrorPostSessionPreview?: boolean
    disableShutterCue?: boolean
    printSettings?: any
  }) => {
    try {
      const existing = getSettingsSync()
      const merged = { ...existing, ...settings }
      fs.writeFileSync(SETTINGS_FILE, JSON.stringify(merged, null, 2))
      if (settings.screenMode && _mainWindow && !_mainWindow.isDestroyed()) {
        await applyScreenMode(_mainWindow, settings.screenMode)
      }
      const syncUrl = merged.serverUrl !== undefined ? merged.serverUrl : _serverUrl
      if (merged.serverUrl !== undefined && merged.serverUrl !== _serverUrl) {
        _serverUrl = merged.serverUrl
        _setServerUrl(merged.serverUrl)
      }
      try {
        const body: Record<string, any> = {
          photoCount: merged.photoCount,
          countdown: merged.countdown,
          captureInterval: merged.captureInterval,
          postCapturePreview: merged.postCapturePreview,
          dslrIso: merged.dslrIso,
          dslrShutterSpeed: merged.dslrShutterSpeed,
          dslrAperture: merged.dslrAperture,
          dslrWhiteBalance: merged.dslrWhiteBalance,
          dslrWhiteBalanceKelvin: merged.dslrWhiteBalanceKelvin,
          dslrFocusMode: merged.dslrFocusMode,
          settingsPasscode: merged.settingsPasscode,
        }
        if (merged.printSettings !== undefined) body.printSettings = merged.printSettings
        if (merged.otp) body.otp = merged.otp
        await fetch(`${syncUrl}/api/booth/settings`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })

        const status = dslrManager.getStatus()
        if (status.connected && status.model) {
          await fetch(`${syncUrl}/api/booth/camera-settings`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-booth-otp': merged.otp || '' },
            body: JSON.stringify({
              model: status.model,
              dslrIso: merged.dslrIso,
              dslrShutterSpeed: merged.dslrShutterSpeed,
              dslrAperture: merged.dslrAperture,
              dslrWhiteBalance: merged.dslrWhiteBalance,
              dslrWhiteBalanceKelvin: merged.dslrWhiteBalanceKelvin,
              dslrFocusMode: merged.dslrFocusMode,
            }),
          })
        }
      } catch {}
      
      // Update liveview retry count on the DslrManager
      if (typeof merged.liveviewRetryAttempts === 'number') {
        _dslrManager.setLiveviewRetryAttempts(merged.liveviewRetryAttempts)
      }

      // Apply new DSLR exposure settings to the live view if connected
      if (merged.cameraMode === 'dslr') {
        const status = dslrManager.getStatus()
        const modeChanged = merged.liveviewMode && merged.liveviewMode !== existing.liveviewMode
        const autoPreviewOn = !!merged.autoPreview
        const autoPreviewChanged = autoPreviewOn !== !!existing.autoPreview

        const exposureChanged = 
          merged.dslrIso !== existing.dslrIso ||
          merged.dslrShutterSpeed !== existing.dslrShutterSpeed ||
          merged.dslrAperture !== existing.dslrAperture ||
          merged.dslrWhiteBalance !== existing.dslrWhiteBalance ||
          merged.dslrWhiteBalanceKelvin !== existing.dslrWhiteBalanceKelvin

        if (modeChanged && status.liveviewActive && _liveviewFrameCallback) {
          // Liveview mode changed — full restart with new mode.
          const newMode = merged.liveviewMode as 'mjpeg' | 'polling'
          console.log(`[IPC] liveviewMode changed: ${existing.liveviewMode} → ${newMode} — full restart`)
          await dslrManager.stopLiveview()
          if (autoPreviewOn) {
            await dslrManager.applyAutoExposure()
          } else if (exposureChanged) {
            dslrManager.applyExposure(
              merged.dslrIso || 'auto',
              merged.dslrShutterSpeed || 'auto',
              merged.dslrAperture || 'auto',
              merged.dslrWhiteBalance || 'auto',
              merged.dslrWhiteBalanceKelvin
            )
          }
          if (settings.dslrFocusMode && settings.dslrFocusMode !== existing.dslrFocusMode) {
            dslrManager.setFocusMode(settings.dslrFocusMode as 'auto' | 'manual')
          }
          await dslrManager.startLiveview(_liveviewFrameCallback, newMode)
        } else {
          const wbChanged = merged.dslrWhiteBalance && merged.dslrWhiteBalance !== existing.dslrWhiteBalance
          if (autoPreviewOn) {
            // Auto preview: don't apply iso/shutter/aperture to camera during preview.
            // If autoPreview was just turned ON, reset camera to auto now.
            if (autoPreviewChanged) {
              dslrManager.applyAutoExposure()
            }
            // White balance is applied regardless of autoPreview.
            if (wbChanged) {
              dslrManager.applyExposure(
                'auto',
                'auto',
                'auto',
                merged.dslrWhiteBalance || 'auto',
                merged.dslrWhiteBalanceKelvin
              )
            }
          } else {
            // Normal path: apply all exposure settings while liveview is running.
            if (exposureChanged) {
              dslrManager.applyExposure(
                merged.dslrIso || 'auto',
                merged.dslrShutterSpeed || 'auto',
                merged.dslrAperture || 'auto',
                merged.dslrWhiteBalance || 'auto',
                merged.dslrWhiteBalanceKelvin
              )
            }
          }
          if (settings.dslrFocusMode && settings.dslrFocusMode !== existing.dslrFocusMode) {
            dslrManager.setFocusMode(settings.dslrFocusMode as 'auto' | 'manual')
          }
        }
      }
      return { success: true }
    } catch (error: any) {
      return { success: false, error: error.message }
    }
  })

  ipcMain.handle('get-server-config', () => {
    return { serverUrl }
  })

  // ------------------------------------------------------------------
  // DSLR Focus Controls
  // ------------------------------------------------------------------

  ipcMain.handle('dslr-set-focus-mode', async (_event, mode: 'auto' | 'manual'): Promise<{ success: boolean; error?: string }> => {
    console.log(`[IPC] dslr-set-focus-mode called: ${mode}`)
    return dslrManager.setFocusMode(mode)
  })

  ipcMain.handle('dslr-trigger-autofocus', async (): Promise<{ success: boolean; error?: string }> => {
    console.log('[IPC] dslr-trigger-autofocus called')
    return dslrManager.triggerAutofocus()
  })

  ipcMain.handle('dslr-trigger-focus-near', async (): Promise<{ success: boolean; error?: string }> => {
    console.log('[IPC] dslr-trigger-focus-near called')
    return dslrManager.triggerFocusNear()
  })

  ipcMain.handle('dslr-trigger-focus-far', async (): Promise<{ success: boolean; error?: string }> => {
    console.log('[IPC] dslr-trigger-focus-far called')
    return dslrManager.triggerFocusFar()
  })

  // ------------------------------------------------------------------
  // macOS: kill PTPCamera daemon and re-detect
  // ------------------------------------------------------------------
  ipcMain.handle('kill-ptp-daemon', async (): Promise<{ success: boolean; error?: string }> => {
    console.log('[IPC] kill-ptp-daemon called')
    try {
      await killPtpDaemon()
      return { success: true }
    } catch (err: any) {
      return { success: false, error: err.message }
    }
  })

  // ------------------------------------------------------------------
  // View logs
  // ------------------------------------------------------------------
  ipcMain.handle('get-logs', (): { lines: string[]; logFilePath: string } => {
    return { lines: [..._logBuffer], logFilePath: LOG_FILE }
  })

  ipcMain.handle('open-log-folder', async () => {
    try {
      if (fs.existsSync(LOG_FILE)) {
        shell.showItemInFolder(LOG_FILE)
      } else {
        await shell.openPath(LOGS_DIR)
      }
      return { ok: true }
    } catch (err: any) {
      return { ok: false, error: err.message }
    }
  })

  ipcMain.handle('clear-logs', () => {
    _logBuffer.length = 0
    try {
      fs.writeFileSync(LOG_FILE, '')
    } catch {}
    return { ok: true }
  })

  ipcMain.handle('log-renderer', (_event, data: { level?: string; message: string }) => {
    _captureLog(data.level || 'RENDERER', [data.message])
    return { ok: true }
  })
  // ------------------------------------------------------------------
  // Upload queue management
  // ------------------------------------------------------------------
  ipcMain.handle('get-upload-queue', () => {
    return _offlineQueue.getAll()
  })

  ipcMain.handle('reset-failed-uploads', async () => {
    _offlineQueue.resetFailed()
    await flushQueuedUploads()
    return { ok: true }
  })

  ipcMain.handle('clear-upload-queue', () => {
    _offlineQueue.clearAll()
    return { ok: true }
  })

  ipcMain.handle('clear-history', () => {
    _offlineQueue.clearHistory()
    return { ok: true }
  })

  ipcMain.handle('remove-upload-job', (event, id: number) => {
    _offlineQueue.remove(id)
    cancelUploadJob(id)
    return { ok: true }
  })

  ipcMain.handle('retry-upload-job', (event, id: number) => {
    _offlineQueue.markRetrying(id)
    flushQueuedUploads().catch(() => {})
    return { ok: true }
  })

  ipcMain.handle('update-share-id', (event, id: number, shareId: string) => {
    _offlineQueue.updateShareId(id, shareId)
    return { ok: true }
  })

  ipcMain.handle('pause-queue', () => {
    _offlineQueue.pause()
    return { ok: true }
  })

  ipcMain.handle('resume-queue', () => {
    _offlineQueue.resume()
    flushQueuedUploads().catch(() => {})
    return { ok: true }
  })

  ipcMain.handle('get-recent-uploads', (event, limit?: number) => {
    return _offlineQueue.getRecentUploads(limit || 10)
  })

  ipcMain.handle('is-queue-paused', () => {
    return _offlineQueue.isQueuePaused()
  })

  ipcMain.handle('cancel-upload-job', (event, id: number) => {
    cancelUploadJob(id)
    return { ok: true }
  })

  ipcMain.handle('stop-all-uploads', () => {
    for (const id of Object.keys(activeCancelTokens)) {
      cancelUploadJob(Number(id))
    }
    return { ok: true }
  })

  ipcMain.handle('restart-uploads', () => {
    flushQueuedUploads().catch(() => {})
    return { ok: true }
  })
}

let activeCancelTokens: Record<number, any> = {}

export async function flushQueuedUploads() {
  if (_offlineQueue.isQueuePaused()) return { flushed: 0 }
  
  const pending = _offlineQueue.getPending()
  if (pending.length === 0) return { flushed: 0 }
  
  const settings = getSettingsSync()
  const headers: Record<string, string> = {}
  if (settings.otp) headers['X-Booth-OTP'] = settings.otp

  const axios = require('axios')

  for (const job of pending) {
    if (_offlineQueue.isQueuePaused()) break

    try {
      const formData = new FormData()
      const imagePaths = JSON.parse(job.imagePaths) as string[]
      let hasFiles = false
      let totalFileSize = 0
      for (const imagePath of imagePaths) {
        if (fs.existsSync(imagePath)) {
          const buffer = await readFile(imagePath)
          const blob = new Blob([buffer])
          totalFileSize += buffer.length
          formData.append('photos', blob, path.basename(imagePath))
          hasFiles = true
        }
      }
      if (!hasFiles) { _offlineQueue.markCompleted(job.id); continue }

      formData.append('sessionId', job.sessionId)
      const metadata = JSON.parse(job.metadata || '{}')
      formData.append('photoCount', String(metadata.photoCount || 1))
      if (metadata.frameName) formData.append('frameName', metadata.frameName)
      if (metadata.shareTitle) formData.append('shareTitle', metadata.shareTitle)
      if (job.shareId) formData.append('shareId', job.shareId)

      const startTime = Date.now()
      _offlineQueue.markUploading(job.id, startTime)
      
      let lastTime = startTime
      let lastLoaded = 0
      let finalSpeed = 0

      const source = axios.CancelToken.source()
      activeCancelTokens[job.id] = source

      await applyNetworkSimulation()

      const formResponse = new Response(formData as any)
      const formBuffer = Buffer.from(await formResponse.arrayBuffer())
      const contentType = formResponse.headers.get('content-type') || 'multipart/form-data'
      const finalHeaders = { ...headers, 'Content-Type': contentType, 'Content-Length': formBuffer.length.toString() }
      
      const uploadData = (settings.devSimulationEnabled && settings.devUploadThrottleKbps > 0) ? createThrottledStream(formBuffer, settings.devUploadThrottleKbps) : formBuffer

      const response = await axios.post(`${_serverUrl}/api/booth/upload`, uploadData, {
        headers: finalHeaders,
        cancelToken: source.token,
        onUploadProgress: (progressEvent: any) => {
          const { loaded, total } = progressEvent
          const now = Date.now()
          const timeDiff = (now - lastTime) / 1000
          
          if (timeDiff > 0.2 || loaded === total) {
            const bytesDiff = loaded - lastLoaded
            const speed = timeDiff > 0 ? bytesDiff / timeDiff : 0
            finalSpeed = speed
            lastTime = now
            lastLoaded = loaded
            
            let speedStr = ''
            if (speed > 1024 * 1024) speedStr = (speed / (1024 * 1024)).toFixed(1) + ' MB/s'
            else speedStr = (speed / 1024).toFixed(0) + ' KB/s'

            const elapsedSeconds = Math.round((now - startTime) / 1000)
            const remainingBytes = total ? total - loaded : 0
            const etaSeconds = speed > 0 ? Math.round(remainingBytes / speed) : 0
            const percent = total ? Math.round((loaded / total) * 100) : 0
            
            _offlineQueue.updateStats(job.id, loaded, speed / 1024)
            
            if (_mainWindow && !_mainWindow.isDestroyed()) {
              _mainWindow.webContents.send('upload-progress', { 
                sessionId: job.sessionId, percent, speed: speedStr, elapsed: elapsedSeconds, eta: etaSeconds
              })
            }
          }
        }
      })
      
      delete activeCancelTokens[job.id]

      if (response.status === 200) {
        _offlineQueue.updateStats(job.id, totalFileSize, finalSpeed / 1024)
        const shareId = response.data?.shareId
        _offlineQueue.markCompleted(job.id, shareId)
        const elapsed = Math.round((Date.now() - startTime) / 1000)
        if (_mainWindow && !_mainWindow.isDestroyed()) {
          _mainWindow.webContents.send('upload-complete', { sessionId: job.sessionId, success: true, elapsed })
        }
      } else {
        throw new Error(`HTTP ${response.status}`)
      }
    } catch (err: any) {
      if (activeCancelTokens[job.id]) delete activeCancelTokens[job.id]
      if (axios.isCancel(err)) {
        _offlineQueue.markRetrying(job.id) // keep pending
      } else {
        _offlineQueue.markFailed(job.id)
        _offlineQueue.scheduleRetry(job.id, job.retryCount + 1)
        console.warn(`[Upload] Queue job ${job.id} failed:`, err.message)
        if (_mainWindow && !_mainWindow.isDestroyed()) {
          const delay = _offlineQueue.getBackoffDelay(job.retryCount + 1)
          _mainWindow.webContents.send('upload-complete', { 
            sessionId: job.sessionId, 
            success: false,
            retryCount: job.retryCount + 1,
            nextRetryMs: delay
          })
        }
      }
    }
  }
  return { flushed: pending.length }
}

export function cancelUploadJob(id: number) {
  if (activeCancelTokens[id]) {
    activeCancelTokens[id].cancel('Cancelled by user')
    delete activeCancelTokens[id]
  }
}

ipcMain.handle('persist-msg-seq-index', async (event, seqIndex) => {
  const settings = getSettingsSync()
  settings.msgSeqIndex = seqIndex
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2))
})

export async function applyScreenMode(
  win: BrowserWindow,
  mode: 'fullscreen' | 'windowed-fullscreen' | 'windowed'
) {
  if (!win || win.isDestroyed()) return

  const ensureExitFullScreen = async () => {
    if (win.isFullScreen()) {
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(resolve, 800)
        win.once('leave-full-screen', () => {
          clearTimeout(timeout)
          resolve()
        })
        win.setFullScreen(false)
      })
    }
  }

  if (mode === 'fullscreen') {
    if (process.platform === 'darwin' && (win as any).isSimpleFullScreen?.()) {
      (win as any).setSimpleFullScreen(false)
    }
    if (!win.isFullScreen()) {
      win.setFullScreen(true)
    }
  } else if (mode === 'windowed-fullscreen') {
    await ensureExitFullScreen()
    if (process.platform === 'darwin') {
      if ((win as any).setSimpleFullScreen) {
        (win as any).setSimpleFullScreen(true)
      } else {
        win.maximize()
      }
    } else {
      win.maximize()
    }
  } else {
    // windowed
    await ensureExitFullScreen()
    if (process.platform === 'darwin' && (win as any).isSimpleFullScreen?.()) {
      (win as any).setSimpleFullScreen(false)
    }
    if (win.isMaximized()) {
      win.unmaximize()
    }
  }
}

ipcMain.handle('set-screen-mode', async (event, mode: 'fullscreen' | 'windowed-fullscreen' | 'windowed') => {
  const settings = getSettingsSync()
  settings.screenMode = mode
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2))

  if (!_mainWindow || _mainWindow.isDestroyed()) return
  await applyScreenMode(_mainWindow, mode)
})

ipcMain.handle('close-app', () => {
  app.quit()
})

// ------------------------------------------------------------------
// Printing
// ------------------------------------------------------------------

let _printService: PrintService | null = null
let _frameCache: FrameCache | null = null

export function initPrintSystem(
  userDataPath: string,
  onStatus: (update: any) => void
): { printService: PrintService; frameCache: FrameCache } {
  const printQueue = new PrintQueue(userDataPath)
  _printService = new PrintService(printQueue)
  _printService.onStatus(onStatus)
  _printService.setSettings((getSettingsSync().printSettings as any) || {})
  _frameCache = new FrameCache(userDataPath)
  printQueue.recoverPrinting()
  printQueue.cleanupOld(7)
  return { printService: _printService, frameCache: _frameCache }
}

export function getPrintService(): PrintService | null { return _printService }

ipcMain.handle('list-printers', async () => {
  try { return await listPrinters() } catch (e: any) { return [] }
})

ipcMain.handle('list-printer-options', async (_event, printerName: string) => {
  if (typeof printerName !== 'string' || !printerName.trim()) return []
  try { return await listPrinterOptions(printerName.trim()) } catch (e: any) { return [] }
})

ipcMain.handle('print-photos', async (event, payload: {
  images: { imagePath: string; sessionId: string; frameName?: string }[]
  presetId?: string
  copies?: number
  paperSize?: string
}) => {
  if (!_printService) throw new Error('Print system not initialized')
  const settings = getSettingsSync().printSettings || {}
  const results: { sessionId: string; jobId?: string; error?: string }[] = []
  for (const img of payload.images ?? []) {
    try {
      const jobId = _printService.enqueue({
        sessionId: img.sessionId,
        imagePath: img.imagePath,
        frameName: img.frameName,
        presetId: payload.presetId ?? settings.defaultPresetId,
        paperSize: payload.paperSize ?? '4x6',
        copies: payload.copies ?? settings.copies ?? 1,
      })
      results.push({ sessionId: img.sessionId, jobId })
    } catch (e: any) {
      results.push({ sessionId: img.sessionId, error: String(e?.message || e) })
    }
  }
  return { results }
})

ipcMain.handle('print-pause', () => { _printService?.pause() })
ipcMain.handle('print-resume', () => { _printService?.resume() })
ipcMain.handle('print-queue', () => _printService?.getAllJobs(100) ?? [])
ipcMain.handle('print-queue-depth', () => _printService?.getDepth() ?? 0)
ipcMain.handle('print-clear-completed', () => _printService?.clearCompleted())
ipcMain.handle('print-remove-job', (event, id: string) => _printService?.removeJob(id))

ipcMain.handle('print-test', async () => {
  // Render a 4x6 test page to temp and print it
  if (!_printService) throw new Error('Print system not initialized')
  const os = await import('os')
  const testPath = path.join(os.default.tmpdir(), `snapsync-test-print-${Date.now()}.png`)
  const { printImage } = await import('./printBackend')
  const size = { width: 101.6, height: 152.4 } // 4x6 mm
  // Render at a true 300 dpi so the "300 dpi" label on the page is honest
  // (previous 15 px/mm ≈ 381 dpi) and the border inset is a real 3 mm.
  const pxPerMm = 300 / 25.4
  const w = Math.round(size.width * pxPerMm)
  const h = Math.round(size.height * pxPerMm)
  // Render via an offscreen window drawing on a <canvas> (SVG-in-data-URL +
  // calc() widths are unreliable; canvas gives a deterministic raster).
  const html = `<!doctype html><html><body style="margin:0;background:#fff">
    <canvas id="c" width="${w}" height="${h}"></canvas>
    <script>
      const c = document.getElementById('c')
      const x = c.getContext('2d')
      x.fillStyle = '#fff'; x.fillRect(0, 0, ${w}, ${h})
      x.strokeStyle = '#000'; x.lineWidth = 10
      x.strokeRect(24, 24, ${w - 48}, ${h - 48})
      x.fillStyle = '#000'; x.textAlign = 'center'
      x.font = 'bold ${Math.round(w * 0.075)}px sans-serif'
      x.fillText('SnapSync Test Print', ${w / 2}, ${Math.round(h * 0.46)})
      x.fillStyle = '#555'
      x.font = '${Math.round(w * 0.04)}px sans-serif'
      x.fillText(new Date().toISOString(), ${w / 2}, ${Math.round(h * 0.54)})
      x.fillStyle = '#999'
      x.font = '${Math.round(w * 0.032)}px sans-serif'
      x.fillText('4x6 in @ 300 dpi', ${w / 2}, ${Math.round(h * 0.60)})
      window.done = true
    </script>
  </body></html>`
  // Size the window to the canvas — an 800x600 default clips the 1524x2286
  // page and the capture comes back (mostly) blank.
  const testWin = new BrowserWindow({
    show: false,
    width: w,
    height: h,
    useContentSize: true,
    webPreferences: { offscreen: true, backgroundThrottling: false },
  })
  try {
    // capturePage() on an offscreen window can return the blank initial
    // composite (an all-white PNG) before the canvas paints — which prints
    // as a physically empty page. Grab a composited frame from the renderer's
    // paint event instead, and verify the raster actually has ink on it.
    const painted = new Promise<Electron.NativeImage>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('test page paint never fired (10s)')), 10000)
      testWin.webContents.on('paint', (_event, _rect, image: Electron.NativeImage) => {
        clearTimeout(timer)
        resolve(image)
      })
    })
    await testWin.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    await testWin.webContents.executeJavaScript('window.done === true', true)
    // Give the compositor a moment to push a frame with the canvas drawn.
    const img = await (async () => {
      try { return await Promise.race([painted, new Promise<Electron.NativeImage>(r => setTimeout(() => r(null as any), 1500))]) } catch { return null as any }
    })()
    const captured = img || (await testWin.webContents.capturePage())
    if (captured.isEmpty()) throw new Error('test page capture came back empty')
    // Guard against the all-white capture: sample the pixels for any ink.
    const size0 = captured.getSize()
    const bitmap = captured.getBitmap()
    let inked = false
    for (let i = 0; i < bitmap.length; i += 4) {
      if (bitmap[i] < 200 || bitmap[i + 1] < 200 || bitmap[i + 2] < 200) { inked = true; break }
    }
    console.log(`[print] test page captured: ${size0.width}x${size0.height}, ${captured.toPNG().length} bytes, inked=${inked}`)
    if (!inked) throw new Error('test page capture is blank (all-white raster) — print aborted so no empty page is wasted')
    fs.writeFileSync(testPath, captured.toPNG())
    try { fs.writeFileSync('/tmp/snapsync-test-capture.png', captured.toPNG()) } catch {}
  } finally {
    testWin.destroy()
  }
  const settings = getSettingsSync().printSettings || {}
  // Paper size resolved like real jobs: presetByPaperSize/defaultPresetId →
  // preset.paperSize — no id-string sniffing.
  const presets: any[] = Array.isArray(settings.presets) ? settings.presets : []
  const testPresetId = settings.presetByPaperSize?.['4x6'] || settings.defaultPresetId
  const testPreset = presets.find((p: any) => p?.id === testPresetId)
  const testPaperSize = testPreset?.paperSize || '4x6'
  const testJobId = `test-${Date.now()}`
  const sendTestStatus = (status: string, error?: string) => {
    console.log(`[print] test print status: ${status}${error ? ` (${error})` : ''}`)
    if (_mainWindow && !_mainWindow.isDestroyed()) {
      _mainWindow.webContents.send('print-status', { jobId: testJobId, status, error })
    }
  }
  sendTestStatus('pending')
  try {
    await printImage({
      imagePath: testPath,
      printerName: settings.printerMode === 'named' ? settings.printerName : undefined,
      paperSize: testPaperSize,
      fit: 'contain',
      align: 'center',
      margins: { top: 0, right: 0, bottom: 0, left: 0 },
      copies: 1,
      colorMode: settings.colorMode ?? 'color',
    })
    sendTestStatus('completed')
  } catch (err: any) {
    sendTestStatus('failed', err?.message || String(err))
    throw err
  } finally {
    try { fs.unlinkSync(testPath) } catch {}
  }
  return { success: true }
})

ipcMain.handle('frames-sync', async () => {
  if (!_frameCache) throw new Error('Frame cache not initialized')
  const settings = getSettingsSync()
  const serverUrl = (_serverUrl || settings.serverUrl || '').replace(/\/$/, '')
  const otp = settings.otp
  if (!serverUrl || !otp) throw new Error('Server URL and OTP required to sync frames')
  const cached = await _frameCache.sync(serverUrl, otp, (global as any).fetch ?? fetch)
  return { frames: cached }
})

ipcMain.handle('frames-list', () => {
  if (!_frameCache) return []
  return _frameCache.listCached()
})

ipcMain.handle('frame-image', (event, frameId: string) => {
  if (!_frameCache) return null
  if (!/^[a-zA-Z0-9_-]+$/.test(frameId)) return null
  return _frameCache.readFrameImage(frameId)
})

// Save a renderer-composed (framed) image to a temp file the main process can print
ipcMain.handle('write-temp-image', async (event, data: Uint8Array, filename: string) => {
  try {
    if (!/^[a-zA-Z0-9_.-]+$/.test(filename)) throw new Error('Invalid filename')
    const tmpDir = app.getPath('temp')
    const filePath = path.join(tmpDir, `snapsync-print-${Date.now()}-${filename}`)
    await writeFile(filePath, Buffer.from(data))
    return filePath
  } catch (e: any) {
    console.error('[ipc] write-temp-image failed:', e.message)
    return null
  }
})
