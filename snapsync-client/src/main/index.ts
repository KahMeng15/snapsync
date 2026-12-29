import { app, BrowserWindow, ipcMain, screen, session, systemPreferences } from 'electron'
import path from 'path'
import fs from 'fs'
import os from 'os'
import { spawn } from 'child_process'
import https from 'https'
import { initIpcHandlers, applyScreenMode, initPrintSystem, getPrintService } from './ipc'
import { OfflineQueue } from './offlineQueue'
import { DslrManager, restorePtpDaemons, fixSystemPath } from './gphoto2'
import { createCameraManager, getActiveBackend } from './edsdk/cameraManager'

// ---------------------------------------------------------------------------
// Windows: ensure the Visual C++ runtime is present before the GPU process
// starts. Missing vcruntime140.dll / msvcp140.dll makes Electron's GPU child
// processes exit with 0xC0000135 (STATUS_DLL_NOT_FOUND) and Chromium then
// aborts with "GPU process isn't usable. Goodbye." Installing the VC++
// redistributable fixes the root cause, so GPU acceleration stays enabled.
// Only if the silent install fails do we fall back to disabling GPU
// acceleration so the app can still start.
// ---------------------------------------------------------------------------

const VC_REDIST_URL = 'https://aka.ms/vs/17/release/vc_redist.x64.exe'

function hasVcRuntime(): boolean {
  const sysDir = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32')
  return (
    fs.existsSync(path.join(sysDir, 'vcruntime140.dll')) &&
    fs.existsSync(path.join(sysDir, 'msvcp140.dll'))
  )
}

function downloadFile(url: string, dest: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const follow = (target: string, redirectsLeft: number) => {
      if (redirectsLeft < 0) return reject(new Error('Too many redirects downloading VC++ redistributable'))
      https.get(target, (res) => {
        if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume()
          return follow(res.headers.location, redirectsLeft - 1)
        }
        if (res.statusCode !== 200) {
          res.resume()
          return reject(new Error(`Download failed: HTTP ${res.statusCode}`))
        }
        const file = fs.createWriteStream(dest)
        res.pipe(file)
        file.on('finish', () => file.close(() => resolve()))
        file.on('error', reject)
      }).on('error', reject)
    }
    follow(url, 5)
  })
}

/**
 * Silently install the VC++ 2015-2022 x64 redistributable if the runtime
 * DLLs are missing. Returns true when the runtime is usable afterwards.
 * Exit code 3010 means "success, reboot required" — the DLLs are in place.
 */
async function ensureVcRuntime(): Promise<boolean> {
  if (process.platform !== 'win32' || hasVcRuntime()) return true

  console.log('[Setup] Visual C++ runtime missing — downloading redistributable for one-time install...')
  const dest = path.join(os.tmpdir(), 'vc_redist.x64.exe')
  try {
    await downloadFile(VC_REDIST_URL, dest)
    console.log('[Setup] Installing Visual C++ redistributable (silent)...')
    const code = await new Promise<number>((resolve, reject) => {
      const proc = spawn(dest, ['/install', '/quiet', '/norestart'], { stdio: 'ignore' })
      proc.on('close', (c) => resolve(c ?? -1))
      proc.on('error', reject)
    })
    if (code !== 0 && code !== 3010) {
      throw new Error(`vc_redist exited with code ${code}`)
    }
    const ok = hasVcRuntime()
    if (ok) console.log('[Setup] Visual C++ runtime installed — GPU acceleration available')
    return ok
  } catch (err: any) {
    console.warn('[Setup] VC++ runtime install failed:', err?.message || err)
    return false
  } finally {
    try { fs.unlinkSync(dest) } catch {}
  }
}

// The GPU mode decision MUST happen before app 'ready' —
// app.disableHardwareAcceleration() throws afterwards. Detect a virtual GPU
// up front (Chromium's GPU process can't initialize against virtual adapters
// like VirtIO/QEMU/Hyper-V/VMware and exits 0xC0000135, which fatal-crashes
// Electron) and fall back to software rendering only on those machines.
// Real-GPU machines keep full hardware acceleration.
if (process.platform === 'win32' && hasVirtualGpu()) {
  disableGpuFallback()
}
function hasVirtualGpu(): boolean {
  if (process.platform !== 'win32') return false
  const VENDOR_HINTS = /virtio|red hat|qemu|kvm|vmware|virtualbox|parallels|hyper-v|microsoft basic render|svga/i
  try {
    const { execFileSync } = require('child_process')
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', '(Get-CimInstance win32_VideoController).Name | Out-String'],
      { timeout: 15000, stdio: ['ignore', 'pipe', 'ignore'] },
    ).toString()
    const names = out.split('\n').map((l: string) => l.trim()).filter(Boolean)
    console.log('[Setup] GPU adapter(s):', names.join(' | ') || '(none detected)')
    return names.some((n: string) => VENDOR_HINTS.test(n))
  } catch {
    return false
  }
}

/** Last-resort fallback so the app still launches on machines where GPU accel can't work. */
function disableGpuFallback(): void {
  console.warn('[Setup] Falling back to software rendering (GPU acceleration disabled)')
  app.disableHardwareAcceleration()
  app.commandLine.appendSwitch('disable-gpu')
  app.commandLine.appendSwitch('disable-gpu-compositing')
  // On some virtualized GPUs (e.g. VirtIO/QEMU) disable-gpu alone still spawns
  // GPU child processes that crash with 0xC0000135. Running the GPU work
  // in-process avoids spawning them entirely.
  app.commandLine.appendSwitch('in-process-gpu')
}

// Ensure Homebrew and standard CLI paths are present in process.env.PATH for packaged macOS app
fixSystemPath()

let mainWindow: BrowserWindow | null = null
let dslrManager: DslrManager
let offlineQueue: OfflineQueue
let intervals: NodeJS.Timeout[] = []

const isDev = !app.isPackaged
const ROOT = app.getAppPath()
const SETTINGS_FILE = path.join(app.getPath('userData'), 'booth-settings.json')

function loadServerUrl(): string {
  try {
    const settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'))
    if (settings.serverUrl !== undefined) return settings.serverUrl
  } catch {}
  return process.env.SERVER_URL || ''
}

let activeServerUrl = loadServerUrl()

function setActiveServerUrl(url: string) {
  activeServerUrl = url
  sendIfAlive('server-config', {
    serverUrl: url,
    dslrConnected: dslrManager?.isConnected() ?? false,
  })
}

app.on('ready', async () => {
  // Ensure the VC++ runtime exists (one-time install on machines missing it).
  // Runs async — future launches benefit; doesn't affect this launch's GPU mode.
  ensureVcRuntime().catch(() => {})

  if (process.platform === 'darwin') {
    try {
      await systemPreferences.askForMediaAccess('camera')
    } catch (err) {
      console.error('Failed to ask for camera access:', err)
    }
  }

  session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true)
    } else {
      callback(false)
    }
  })

  offlineQueue = new OfflineQueue()
  offlineQueue.cleanupOldSessions(7) // Clean up history older than 7 days
  dslrManager = createCameraManager() as DslrManager
  console.log(`[index] camera backend: ${getActiveBackend()}`)

  // Print system: persistent queue + OS print backend. Status updates go to the
  // renderer, which relays them to the server for the operator dashboard.
  initPrintSystem(app.getPath('userData'), (update) => {
    sendIfAlive('print-status', update)
  })

  const { width: screenWidth, height: screenHeight } = screen.getPrimaryDisplay().workAreaSize

  let initialScreenMode: 'fullscreen' | 'windowed-fullscreen' | 'windowed' = 'windowed'
  try {
    const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'))
    if (s.screenMode) initialScreenMode = s.screenMode
  } catch {}

  mainWindow = new BrowserWindow({
    width: Math.min(screenWidth, 1920),
    height: Math.min(screenHeight, 1080),
    fullscreen: initialScreenMode === 'fullscreen',
    frame: true,
    kiosk: false,
    webPreferences: {
      preload: path.join(ROOT, 'dist/preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  mainWindow.loadFile(path.join(ROOT, 'src/renderer/index.html'))

  if (isDev) {
    mainWindow.webContents.openDevTools()
  }

  // Give DslrManager a reference to the window so it can push liveview frames
  // and status events (dslr-frame, dslr-status, dslr-disconnected) to the renderer.
  dslrManager.setWindow(mainWindow!)

  initIpcHandlers(mainWindow!, dslrManager, offlineQueue, activeServerUrl, setActiveServerUrl)

  if (initialScreenMode === 'windowed-fullscreen') {
    mainWindow.once('ready-to-show', () => {
      if (mainWindow) applyScreenMode(mainWindow, 'windowed-fullscreen')
    })
    // Also trigger in case ready-to-show already fired
    applyScreenMode(mainWindow, 'windowed-fullscreen')
  }

  await dslrManager.detect()

  mainWindow.webContents.on('did-finish-load', () => {
    sendIfAlive('server-config', {
      serverUrl: activeServerUrl,
      dslrConnected: dslrManager.isConnected(),
    })
    fetch(`${activeServerUrl}/api/booth/heartbeat`, { method: 'POST' }).catch(() => {})
  })

  intervals.push(setInterval(async () => {
    const online = await checkServerOnline(activeServerUrl)
    sendIfAlive('server-status', { online })

    let otp = ''
    try {
      const s = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf-8'))
      otp = s.otp || ''
    } catch {}

    const headers: Record<string, string> = {}
    if (otp) headers['x-booth-otp'] = otp

    fetch(`${activeServerUrl}/api/booth/heartbeat`, { method: 'POST', headers }).catch(() => {})

    if (!online) return

    // HTTP command polling is a fallback for environments where WebSocket is unavailable.
    // Commands are primarily delivered in real-time via the booth's WebSocket connection.
    try {
      const res = await fetch(`${activeServerUrl}/api/booth/commands`, { headers })
      if (res.ok) {
        const { commands } = await res.json()
        for (const cmd of commands) {
          sendIfAlive('booth-command', cmd)
        }
      }
    } catch {}
  }, 30000))

  intervals.push(setInterval(async () => {
    try {
      const depth = offlineQueue.getDepth()
      sendIfAlive('queue-update', { offline: depth })
      const all = offlineQueue.getAll()
      const pending = all.filter((j: any) => j.status === 'pending' || j.status === 'uploading').length
      const failed = all.filter((j: any) => j.status === 'failed').length
      sendIfAlive('upload-queue-update', { pending, failed, jobs: all })
    } catch {}
  }, 5000))

  let isServerOnline = true
  let offlineRetryCount = 0

  const runHeartbeat = async () => {
    try {
      const online = await checkServerOnline(activeServerUrl)
      if (online) {
        if (!isServerOnline) {
          isServerOnline = true
          offlineRetryCount = 0
          sendIfAlive('server-status', { online: true })
        }
        const { flushQueuedUploads } = await import('./ipc')
        await flushQueuedUploads()
      } else {
        isServerOnline = false
        offlineRetryCount++
      }
      
      const all = offlineQueue.getAll()
      const pending = all.filter((j: any) => j.status === 'pending' || j.status === 'uploading').length
      const failed = all.filter((j: any) => j.status === 'failed').length
      sendIfAlive('upload-queue-update', { pending, failed, jobs: all })

      if (!isServerOnline) {
        // If offline, wait 2 seconds and ping again, emitting countdown events
        let remaining = 2
        const countdownInterval = setInterval(() => {
          remaining--
          if (remaining > 0) {
            sendIfAlive('server-status', { online: false, retryCount: offlineRetryCount, nextRetryMs: remaining * 1000 })
          } else {
            clearInterval(countdownInterval)
            sendIfAlive('server-status', { online: false, retryCount: offlineRetryCount, nextRetryMs: 0 })
            runHeartbeat()
          }
        }, 1000)
        intervals.push(countdownInterval)
      } else {
        // If online, ping again in 10 seconds
        const timeoutId = setTimeout(runHeartbeat, 10000)
        intervals.push(timeoutId as any)
      }
    } catch {
      setTimeout(runHeartbeat, 10000)
    }
  }
  
  // Start the smart heartbeat
  runHeartbeat()
})

function sendIfAlive(channel: string, data: any) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data)
  }
}

async function checkServerOnline(url: string): Promise<boolean> {
  try {
    const response = await fetch(`${url}/api/health`)
    return response.ok
  } catch {
    return false
  }
}

function cleanupAndQuit() {
  intervals.forEach(clearInterval)
  intervals = []
  offlineQueue?.close()
  getPrintService()?.close?.()
  // Kill all tracked gphoto2 child processes so the USB interface is released
  // before the process exits. Without this, Ctrl+C or window-close leaves
  // orphaned gphoto2 subprocesses holding the camera, causing "Could not claim
  // the USB device" errors on the next launch.
  dslrManager?.shutdown().catch(() => {})
  // Restore macOS PTPCamera / imagecaptured daemons so that Capture One,
  // Lightroom Classic, and other tether apps can immediately reconnect to the
  // camera without the user having to unplug/replug the USB cable.
  restorePtpDaemons().catch(() => {})
}

app.on('before-quit', cleanupAndQuit)

// Handle Ctrl+C (SIGINT from terminal) and kill signals from the OS.
// Electron doesn't forward these to 'before-quit' automatically when the
// process is launched from a terminal with electron-forge start.
process.on('SIGINT', () => {
  console.log('[App] SIGINT received — shutting down')
  cleanupAndQuit()
  setTimeout(() => process.exit(0), 1500)
})
process.on('SIGTERM', () => {
  console.log('[App] SIGTERM received — shutting down')
  cleanupAndQuit()
  setTimeout(() => process.exit(0), 1500)
})

app.on('window-all-closed', () => {
  cleanupAndQuit()
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('activate', () => {
  if (mainWindow === null) {
    app.emit('ready')
  }
})
