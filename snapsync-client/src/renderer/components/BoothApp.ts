import { CameraManager, DslrPreviewManager } from '../utils/camera.js'
import { AudioManager } from '../utils/audio.js'
import { CountdownUI } from './Countdown.js'
import { PhotoPreview } from './PhotoPreview.js'
import { OfflineIndicator } from './OfflineIndicator.js'
import { Settings, connectBoothSocket, boothSocket } from './Settings.js'
import { Gallery } from './Gallery.js'
import { createButton, createModal, createInput, createSpinner, showToast } from '../utils/UIKit.js'
import { composeFrame, loadImages, type FrameConfig } from '../utils/frameCompositor.js'
import { nUpCellsPerSheet, sheetsForCopies } from '../utils/printRequest.js'
import { computeSheetLayout, renderSheet, PAPER_SIZES_MM } from '../utils/printLayout.js'


type BoothState = 'idle' | 'live' | 'capturing' | 'preview' | 'paused' | 'retake-selection'
type CameraMode = 'webcam' | 'dslr'

interface BoothStateFull {
  state: BoothState
  sessionId?: string
  phase?: 'countdown' | 'taking-photo' | 'post-photo-preview' | 'post-session' | 'retake-selection'
  retakeIndices?: number[]
  isRetake?: boolean
  countdown?: number
  currentShot?: number
  totalShots?: number
  sessionPhotoPaths?: string[]
  sessionThumbnails?: string[]
  shareUrl: string
  totalSessionsUploaded: number
  totalImagesUploaded: number
}

export class BoothApp {
  private container: HTMLElement
  private camera: CameraManager
  private dslrPreview: DslrPreviewManager
  private audio: AudioManager
  private countdown: CountdownUI
  private photoPreview: PhotoPreview
  private offlineIndicator: OfflineIndicator
  private gallery: Gallery
  private uploadStatusBar!: HTMLDivElement
  private settings: Settings

  private webcamPreview: HTMLVideoElement
  private previewWindow: HTMLDivElement
  private previewBox: HTMLDivElement
  private overlay: HTMLDivElement
  private statusBar: HTMLDivElement
  private captureBtn: HTMLButtonElement
  private settingsBtn!: HTMLButtonElement
  private exitBtn!: HTMLButtonElement
  private pauseBtn!: HTMLButtonElement
  private statusActions!: HTMLDivElement
  private isPauseActive = false
  private pauseResume: (() => void) | null = null
  private stateDisplay!: HTMLDivElement
  private landingEl!: HTMLDivElement
  private flashOverlay!: HTMLDivElement
  private postCaptureEl!: HTMLImageElement
  private startBtn!: HTMLButtonElement
  private confirmModal!: HTMLDivElement

  // DSLR disconnect error overlay
  private dslrErrorOverlay!: HTMLDivElement
  private captureErrorOverlay!: HTMLDivElement

  private captureProgress!: HTMLDivElement
  private captureProgressText!: HTMLDivElement
  private captureProgressBars!: HTMLDivElement

  private previewStreamCanvas!: HTMLCanvasElement
  private previewStreamInterval: ReturnType<typeof setInterval> | null = null

  private isCapturing = false
  private landingBrandEl: HTMLHeadingElement | null = null
  private landingSubtitleEl: HTMLParagraphElement | null = null
  private landingFooterEl: HTMLDivElement | null = null
  private isLive = false
  private isTransitioning = false
  private isPaused = false
  private cameraActive = false
  private cameraMode: CameraMode = 'webcam'
  private settingsData: {
    photoCount: number
    countdown: number
    captureInterval: number
    postCapturePreview: number
    serverUrl: string
    cameraDeviceId?: string
    audioDeviceId?: string
    otp?: string
    cameraMode?: CameraMode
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
    emailEnabled?: number
    inactivityTimeout?: number
    mirrorLivePreview?: boolean
    mirrorPostSessionPreview?: boolean
    disableShutterCue?: boolean
    printSettings?: any
  } = { photoCount: 4, countdown: 5, captureInterval: 1, postCapturePreview: 2, serverUrl: '', liveviewMode: 'mjpeg', autoPreview: false, liveviewRetryAttempts: 1, shutterOffsetDelay: 0, dslrWhiteBalance: 'auto', dslrWhiteBalanceKelvin: 5200, mirrorLivePreview: false, mirrorPostSessionPreview: false, disableShutterCue: false, printSettings: undefined }
  private serverOnline = true
  private serverUrl = ''
  private inactivityTimer: NodeJS.Timeout | null = null
  private inactivityWarningTimer: NodeJS.Timeout | null = null
  private inactivityOverlay?: HTMLDivElement
  private inactivityCountdownEl?: HTMLHeadingElement
  private _state: BoothState = 'idle'
  private currentFullState: BoothStateFull = { state: 'idle', shareUrl: '', totalSessionsUploaded: 0, totalImagesUploaded: 0 }
  private currentSessionId: string | null = null
  private sessionAbortController?: AbortController

  
  public resetInactivityTimer = () => {
    if (this.inactivityTimer) clearTimeout(this.inactivityTimer)
    if (this.inactivityWarningTimer) clearInterval(this.inactivityWarningTimer)
    if (this.inactivityOverlay) this.inactivityOverlay.style.display = 'none'

    const timeout = this.settingsData?.inactivityTimeout ?? 30
    if (timeout <= 0) return

    if (this._state === 'idle' || this.isCapturing || this.isPauseActive) return

    this.inactivityTimer = setTimeout(() => {
      this.showInactivityWarning()
    }, timeout * 1000)
  }

  private showInactivityWarning() {
    if (this._state === 'idle' || this.isCapturing || this.isPauseActive) return
    
    let countdown = 5
    if (!this.inactivityOverlay) {
      this.inactivityOverlay = document.createElement('div')
      this.inactivityOverlay.style.cssText = `
        position: fixed; top: 0; left: 0; width: 100vw; height: 100vh;
        background: rgba(0, 0, 0, 0.85); z-index: 99999;
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        color: white; font-family: system-ui, sans-serif; cursor: pointer;
      `
      const h2 = document.createElement('h2')
      h2.textContent = 'Are you still there?'
      h2.style.cssText = 'font-size: 3rem; margin-bottom: 1rem;'
      this.inactivityOverlay.appendChild(h2)

      this.inactivityCountdownEl = document.createElement('h1')
      this.inactivityCountdownEl.style.cssText = 'font-size: 8rem; margin: 0; font-variant-numeric: tabular-nums;'
      this.inactivityOverlay.appendChild(this.inactivityCountdownEl)
      
      const p = document.createElement('p')
      p.textContent = 'Tap anywhere to continue'
      p.style.cssText = 'font-size: 1.5rem; margin-top: 2rem; color: var(--color-text-sub);'
      this.inactivityOverlay.appendChild(p)
      
      this.inactivityOverlay.addEventListener('click', (e) => {
        e.stopPropagation()
        this.resetInactivityTimer()
      })
      this.inactivityOverlay.addEventListener('touchstart', (e) => {
        e.stopPropagation()
        this.resetInactivityTimer()
      })

      document.body.appendChild(this.inactivityOverlay)
    }

    this.inactivityCountdownEl!.textContent = String(countdown)
    this.inactivityOverlay.style.display = 'flex'

    this.inactivityWarningTimer = setInterval(() => {
      countdown--
      if (countdown <= 0) {
        if (this.inactivityWarningTimer) clearInterval(this.inactivityWarningTimer)
        this.inactivityOverlay!.style.display = 'none'
        this.goHome()
      } else {
        this.inactivityCountdownEl!.textContent = String(countdown)
      }
    }, 1000)
  }

  private _setIsCapturing(val: boolean) {
    this.resetInactivityTimer(); this.isCapturing = val
    this.resetInactivityTimer()
  }

  // ---

  private updateLandingText() {
    const msg = this.pickMessage('homepage')
    if (this.landingBrandEl) {
      this.landingBrandEl.textContent = msg || 'snapsync'
      this.landingBrandEl.classList.add('loaded')
    }
    if (this.landingSubtitleEl) {
      this.landingSubtitleEl.textContent = (this.settingsData as any)?.eventName || 'Photo Booth'
      this.landingSubtitleEl.classList.add('loaded')
    }
    if (this.landingFooterEl) {
      this.landingFooterEl.style.display = msg ? 'block' : 'none'
    }
  }

  private pickMessage(slot: string): string | null {
    if (!this.settingsData || !(this.settingsData as any).messages) return ""
    let messages = (this.settingsData as any).messages[slot] as string[]
    const order = (this.settingsData as any).msgOrder || 'random'

    const FALLBACKS: Record<string, string[]> = { homepage: ["Ready to strike a pose!"], countdown: ["Smile!"], postSession: ["Looking great!"], shareTitle: ["Here are your photos!"] }
    if (!messages || messages.length === 0) messages = FALLBACKS[slot]
    if (!messages || messages.length === 0) return ""
    if (order === 'random') return messages[Math.floor(Math.random() * messages.length)]

    const idx = ((this.settingsData as any).msgSeqIndex?.[slot] || 0) % messages.length
    if (!(this.settingsData as any).msgSeqIndex) (this.settingsData as any).msgSeqIndex = { homepage: 0, countdown: 0, postSession: 0, shareTitle: 0 };
    (this.settingsData as any).msgSeqIndex[slot] = idx + 1
    
    if ((window as any).require) {
      const { ipcRenderer } = (window as any).require('electron')
      ipcRenderer.invoke('persist-msg-seq-index', (this.settingsData as any).msgSeqIndex).catch(() => {})
    }

    return messages[idx]
  }


  private currentSessionUploaded = false
  private sessionMessages = { postSession: "", shareTitle: "" }
  private currentPaths: string[] = []

  constructor() {
    this.container = document.getElementById('app') || document.body
    this.container.innerHTML = ''

    Object.assign(this.container.style, {
      width: '100%', height: '100vh', display: 'flex', flexDirection: 'column',
      background: 'var(--color-accent-fg)', color: 'var(--color-accent)', position: 'relative', overflow: 'hidden',
    })

    // ------------------------------------------------------------------
    // Webcam preview element (used in webcam mode)
    // ------------------------------------------------------------------
    this.webcamPreview = document.createElement('video')
    Object.assign(this.webcamPreview.style, {
      width: '100%', height: '100%', display: 'block', objectFit: 'contain'
    })
    this.webcamPreview.autoplay = true
    this.webcamPreview.muted = true
    this.webcamPreview.playsInline = true
    
    this.previewStreamCanvas = document.createElement('canvas')
    this.previewStreamCanvas.width = 640
    this.previewStreamCanvas.height = 480

    // ------------------------------------------------------------------
    // Post-capture still preview (shared between modes)
    // ------------------------------------------------------------------
    this.postCaptureEl = document.createElement('img')
    Object.assign(this.postCaptureEl.style, {
      position: 'absolute', inset: '0', width: '100%', height: '100%',
      objectFit: 'contain', background: 'var(--color-accent-fg)', display: 'none',
    })

    // ------------------------------------------------------------------
    // Preview box (contains the active preview source + postCaptureEl)
    // ------------------------------------------------------------------
    this.previewBox = document.createElement('div')
    Object.assign(this.previewBox.style, {
      maxWidth: '100%', maxHeight: '100%', width: '100%', height: '100%',
      position: 'relative', overflow: 'hidden', background: 'var(--color-surface-alt)',
    })
    this.previewBox.appendChild(this.webcamPreview)
    this.previewBox.appendChild(this.postCaptureEl)

    this.previewWindow = document.createElement('div')
    Object.assign(this.previewWindow.style, {
      flex: '1', display: 'flex', alignItems: 'center', justifyContent: 'center',
      minHeight: '0', width: '100%', background: 'var(--color-accent-fg)', paddingTop: '2rem',
    })
    this.previewWindow.appendChild(this.previewBox)
    this.previewWindow.addEventListener('click', (e) => {
      if (this.isLive && !this.isCapturing && e.target !== this.captureBtn && !this.statusActions.contains(e.target as Node)) {
        this.startCapture()
      }
    })

    this.overlay = document.createElement('div')
    Object.assign(this.overlay.style, {
      position: 'absolute', inset: '0', pointerEvents: 'none',
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    })
    
    this.previewBox.appendChild(this.overlay)

    this.stateDisplay = document.createElement('div')
    Object.assign(this.stateDisplay.style, {
      position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)',
      fontSize: '8rem', fontWeight: '900', color: 'rgba(255,255,255,0.15)',
      textAlign: 'center', pointerEvents: 'none', userSelect: 'none',
    })

    this.statusBar = document.createElement('div')
    Object.assign(this.statusBar.style, {
      display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'center',
      padding: '2rem', zIndex: '10', width: '100%', boxSizing: 'border-box',
      flexShrink: '0', position: 'relative'
    })

    this.captureBtn = document.createElement('button')
    this.captureBtn.textContent = 'Start'
    Object.assign(this.captureBtn.style, {
      padding: '1rem 3rem', fontSize: '1.5rem', fontWeight: '700',
      background: 'var(--color-accent)', color: 'var(--color-accent-fg)', border: 'none', borderRadius: '100px',
      cursor: 'pointer', pointerEvents: 'all',
    })
    this.captureBtn.addEventListener('click', () => {
      if (this.isCapturing) {
        this.handleBoothCommand({ type: 'cancel-countdown' })
      } else {
        this.startCapture()
      }
    })

    // Right-side action buttons container
    this.statusActions = document.createElement('div')
    Object.assign(this.statusActions.style, {
      display: 'flex', gap: '0.5rem', alignItems: 'center',
      position: 'absolute', right: '2rem',
    })

    
    this.settingsBtn = document.createElement('button')
    this.settingsBtn.className = 'booth-icon-btn'
    this.settingsBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`
    this.settingsBtn.addEventListener('click', () => this.openSettings('exposure'))

    this.pauseBtn = document.createElement('button')
    this.pauseBtn.className = 'booth-icon-btn'
    this.pauseBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`
    this.pauseBtn.addEventListener('click', () => this.togglePause())

    this.exitBtn = document.createElement('button')
    this.exitBtn.className = 'booth-icon-btn'
    this.exitBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>`
    this.exitBtn.addEventListener('click', () => this.goHome())

    this.statusActions.appendChild(this.settingsBtn)
    this.statusActions.appendChild(this.pauseBtn)
    this.statusActions.appendChild(this.exitBtn)
    this.statusBar.appendChild(this.statusActions)

    // ------------------------------------------------------------------
    // Landing screen
    // ------------------------------------------------------------------
    this.landingEl = document.createElement('div')
    this.landingEl.className = 'booth-landing'

    this.landingBrandEl = document.createElement('h1')
    this.landingBrandEl.textContent = ''
    this.landingBrandEl.className = 'booth-landing-brand'
    this.landingEl.appendChild(this.landingBrandEl)

    this.landingSubtitleEl = document.createElement('p')
    this.landingSubtitleEl.textContent = ''
    this.landingSubtitleEl.className = 'booth-landing-subtitle'
    this.landingEl.appendChild(this.landingSubtitleEl)

    this.landingFooterEl = document.createElement('div')
    this.landingFooterEl.className = 'logo-text'
    this.landingFooterEl.style.position = 'absolute'
    this.landingFooterEl.style.bottom = '1.5rem'
    this.landingFooterEl.style.width = '100%'
    this.landingFooterEl.style.textAlign = 'center'
    this.landingFooterEl.style.display = 'none'
    this.landingFooterEl.textContent = 'snapsync'
    this.landingEl.appendChild(this.landingFooterEl)

    this.startBtn = document.createElement('button')
    this.startBtn.textContent = 'Start'
    Object.assign(this.startBtn.style, {
      padding: '1.25rem 4rem', fontSize: '1.5rem', fontWeight: '700',
      background: 'var(--color-accent)', color: 'var(--color-accent-fg)', border: 'none', borderRadius: '100px',
      cursor: 'pointer', marginTop: '1rem',
    })
    this.startBtn.addEventListener('click', () => {
      if (this.isEventConnected()) {
        this.goLive()
      } else {
        this.showOfflineConfirm()
      }
    })
    this.landingEl.appendChild(this.startBtn)

    // Past Sessions button
    const pastSessionsBtn = document.createElement('button')
    pastSessionsBtn.textContent = 'Past Sessions'
    Object.assign(pastSessionsBtn.style, {
      padding: '0.5rem 1.25rem',
      background: 'transparent', color: 'var(--color-text-sub)', border: '1px solid var(--color-border)',
      borderRadius: '8px', cursor: 'pointer',
      fontSize: '0.8125rem', fontWeight: '500',
      transition: 'color 150ms, border-color 150ms',
    })
    pastSessionsBtn.addEventListener('mouseenter', () => {
      pastSessionsBtn.style.color = 'var(--color-text-sub)'
      pastSessionsBtn.style.borderColor = 'var(--color-text-muted)'
    })
    pastSessionsBtn.addEventListener('mouseleave', () => {
      pastSessionsBtn.style.color = 'var(--color-text-sub)'
      pastSessionsBtn.style.borderColor = 'var(--color-border)'
    })
    pastSessionsBtn.addEventListener('click', () => this.gallery.show())
    this.landingEl.appendChild(pastSessionsBtn)

    // Settings as hyperlink text
    const settingsLink = document.createElement('button')
    settingsLink.textContent = 'Settings'
    Object.assign(settingsLink.style, {
      background: 'none', border: 'none', cursor: 'pointer',
      fontSize: '0.8125rem', color: 'var(--color-text-muted)',
      padding: '0.25rem 0.5rem', textDecoration: 'none',
      transition: 'color 150ms',
    })
    settingsLink.addEventListener('mouseenter', () => { settingsLink.style.color = 'var(--color-text-sub)' })
    settingsLink.addEventListener('mouseleave', () => { settingsLink.style.color = 'var(--color-text-muted)' })
    settingsLink.addEventListener('click', () => this.openSettings('full'))
    this.landingEl.appendChild(settingsLink)

    // Upload status bar (placed under main content in landing screen)
    this.uploadStatusBar = document.createElement('div')
    this.uploadStatusBar.className = 'booth-upload-status-bar'
    this.uploadStatusBar.addEventListener('click', () => {
      this.openSettings('full')
    })
    this.landingEl.appendChild(this.uploadStatusBar)

    // ------------------------------------------------------------------
    // Offline confirm modal
    // ------------------------------------------------------------------
    this.confirmModal = document.createElement('div')
    Object.assign(this.confirmModal.style, {
      position: 'absolute', inset: '0', zIndex: '35',
      display: 'none', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,0.7)',
    })
    const confirmBox = document.createElement('div')
    Object.assign(confirmBox.style, {
      background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '12px',
      padding: '1.5rem', maxWidth: '360px', width: '90%', textAlign: 'center',
    })
    confirmBox.innerHTML = `
      <p style="font-size:0.9375rem;color:var(--color-text-sub);margin:0 0 1.25rem;line-height:1.4;">
        Booth is not linked to an event.<br>Continue in test mode?<br>
        <span style="font-size:0.8125rem;color:var(--color-text-muted);">Photos won't be uploaded until linked to an event.</span>
      </p>
      <div style="display:flex;gap:0.5rem;justify-content:center;">
        <button id="offline-confirm-btn" style="padding:0.5rem 1.25rem;background:var(--color-success);color:var(--color-accent);border:none;border-radius:6px;font-size:0.8125rem;font-weight:600;cursor:pointer;">Continue Offline</button>
        <button id="offline-cancel-btn" style="padding:0.5rem 1.25rem;background:transparent;color:var(--color-text-sub);border:1px solid var(--color-border);border-radius:6px;font-size:0.8125rem;cursor:pointer;">Cancel</button>
      </div>
    `
    this.confirmModal.appendChild(confirmBox)
    this.container.appendChild(this.confirmModal)

    confirmBox.querySelector('#offline-confirm-btn')!.addEventListener('click', () => {
      this.confirmModal.style.display = 'none'
      this.goLive()
    })
    confirmBox.querySelector('#offline-cancel-btn')!.addEventListener('click', () => {
      this.confirmModal.style.display = 'none'
    })

    // ------------------------------------------------------------------
    // Flash overlay
    // ------------------------------------------------------------------
    this.flashOverlay = document.createElement('div')
    this.flashOverlay.className = 'booth-flash-overlay'

    // ------------------------------------------------------------------
    // DSLR disconnect error overlay
    // ------------------------------------------------------------------
    this.dslrErrorOverlay = this.buildDslrErrorOverlay()
    this.captureErrorOverlay = this.buildCaptureErrorOverlay()
    this.createCaptureProgress()

    const style = document.createElement('style')
    style.textContent = `@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`
    document.head.appendChild(style)

    this.previewBox.appendChild(this.stateDisplay)

    this.container.append(
      this.landingEl,
      this.previewWindow,
      this.statusBar,
      this.flashOverlay,
      this.dslrErrorOverlay,
      this.captureErrorOverlay,
      this.captureProgress,
    )

    this.camera = new CameraManager()
    this.dslrPreview = new DslrPreviewManager()
    this.audio = new AudioManager()
    this.countdown = new CountdownUI(this.overlay)
    this.photoPreview = new PhotoPreview(
      this.container,
      (indices) => {
        this.retakePhotos(indices)
      },
      () => this.goHome(),
      (indices) => {
        if (indices.length === 0 && this._state !== 'retake-selection') {
          return // Cancelled or empty before opening
        }
        if (indices.length === 0 && (this.photoPreview as any).overlay.dataset.mode !== 'retake') {
          // It was cancelled
          this.resetInactivityTimer(); this._state = 'preview'
          this.emitBoothStateFull({ phase: 'post-session', retakeIndices: [] })
        } else {
          this.resetInactivityTimer(); this._state = 'retake-selection'
          this.emitBoothStateFull({ phase: 'retake-selection', retakeIndices: indices })
        }
      }
    )
    this.offlineIndicator = new OfflineIndicator(this.container)
    this.gallery = new Gallery(this.container)

    this.settings = new Settings(this.container, (s) => {
      const prevMode = this.cameraMode
      this.settingsData = s
      ;(window as any).__snapsyncPrintSettings = (s as any)?.printSettings
      this.cameraMode = (s.cameraMode as CameraMode) || 'webcam'
      // If mode changed while live, restart preview in new mode
      if (this.isLive && prevMode !== this.cameraMode) {
        this.restartPreview()
      }
      this.applyMirrorSettings()
      this.photoPreview.setPrintEnabled(!!(s as any)?.printSettings?.enabled)
    })

    this.applyMirrorSettings()
    this.setupKeyboardShortcuts()
    this.setupIpcListeners()
  }

  private applyMirrorSettings() {
    const mirrorLive = !!this.settingsData.mirrorLivePreview
    const transform = mirrorLive ? 'scaleX(-1)' : 'none'
    this.webcamPreview.style.transform = transform
    this.dslrPreview.element.style.transform = transform
    this.postCaptureEl.style.transform = transform
    this.photoPreview.setMirror(!!this.settingsData.mirrorPostSessionPreview)
  }

  // -------------------------------------------------------------------------
  // DSLR error overlay builder
  // -------------------------------------------------------------------------

  private buildDslrErrorOverlay(): HTMLDivElement {
    const overlay = document.createElement('div')
    Object.assign(overlay.style, {
      position: 'absolute', inset: '0', zIndex: '60',
      display: 'none', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,0.85)',
    })

    const box = document.createElement('div')
    Object.assign(box.style, {
      background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '16px',
      padding: '2rem', maxWidth: '400px', width: '90%', textAlign: 'center',
    })

    box.innerHTML = `
      <div style="margin-bottom:1rem;">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--color-error)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <line x1="2" y1="2" x2="22" y2="22"/>
          <path d="M7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16"/>
          <path d="M9.5 4h5L17 7h3a2 2 0 0 1 2 2v7.5"/>
          <path d="M14.12 15.12A3 3 0 1 1 9.88 10.88"/>
        </svg>
      </div>
      <h2 style="font-size:1.25rem;font-weight:700;margin:0 0 0.5rem;">Camera Disconnected</h2>
      <p id="dslr-error-msg" style="font-size:0.875rem;color:var(--color-text-sub);margin:0 0 1.5rem;line-height:1.5;">
        The camera was unplugged. Please reconnect it via USB and press Retry.
      </p>
      <div style="display:flex;gap:0.75rem;justify-content:center;">
        <button id="dslr-retry-btn" style="padding:0.75rem 2rem;background:var(--color-accent);color:var(--color-accent-fg);border:none;border-radius:100px;font-size:1rem;font-weight:700;cursor:pointer;">Retry</button>
        <button id="dslr-logs-btn" style="padding:0.75rem 1.5rem;background:transparent;color:var(--color-text-sub);border:1px solid var(--color-text-muted);border-radius:100px;font-size:1rem;cursor:pointer;">Logs</button>
        <button id="dslr-go-home-btn" style="padding:0.75rem 2rem;background:transparent;color:var(--color-text-sub);border:1px solid var(--color-border);border-radius:100px;font-size:1rem;cursor:pointer;">Exit</button>
      </div>
    `

    overlay.appendChild(box)

    box.querySelector('#dslr-retry-btn')!.addEventListener('click', () => this.retryDslrConnection())
    box.querySelector('#dslr-logs-btn')!.addEventListener('click', () => this.settings.showLogs())
    box.querySelector('#dslr-go-home-btn')!.addEventListener('click', () => {
      this.hideDslrError()
      this.goHome()
    })

    return overlay
  }

  private buildCaptureErrorOverlay(): HTMLDivElement {
    const overlay = document.createElement('div')
    Object.assign(overlay.style, {
      position: 'absolute', inset: '0', zIndex: '60',
      display: 'none', alignItems: 'center', justifyContent: 'center',
      background: 'rgba(0,0,0,0.85)',
    })

    const box = document.createElement('div')
    Object.assign(box.style, {
      background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: '16px',
      padding: '2rem', maxWidth: '400px', width: '90%', textAlign: 'center',
    })

    box.innerHTML = `
      <div style="margin-bottom:1rem;">
        <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="var(--color-error)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <circle cx="12" cy="12" r="10"></circle>
          <line x1="12" y1="8" x2="12" y2="12"></line>
          <line x1="12" y1="16" x2="12.01" y2="16"></line>
        </svg>
      </div>
      <h2 style="font-size:1.25rem;font-weight:700;margin:0 0 0.5rem;">Capture Failed</h2>
      <p id="capture-error-msg" style="font-size:0.875rem;color:var(--color-text-sub);margin:0 0 1.5rem;line-height:1.5;word-break:break-word;">
        Unknown error occurred.
      </p>
      <div style="display:flex;gap:0.75rem;justify-content:center;">
        <button id="capture-error-ok-btn" style="padding:0.75rem 2rem;background:var(--color-accent);color:var(--color-accent-fg);border:none;border-radius:100px;font-size:1rem;font-weight:700;cursor:pointer;">OK</button>
        <button id="capture-error-logs-btn" style="padding:0.75rem 1.5rem;background:transparent;color:var(--color-text-sub);border:1px solid var(--color-text-muted);border-radius:100px;font-size:1rem;cursor:pointer;">View Logs</button>
      </div>
    `

    overlay.appendChild(box)

    box.querySelector('#capture-error-ok-btn')!.addEventListener('click', () => {
      overlay.style.display = 'none'
      try { boothSocket?.emit('resolve-booth-error', { errorId: 'capture-error', action: 'dismiss' }) } catch {}
    })
    box.querySelector('#capture-error-logs-btn')!.addEventListener('click', () => {
      this.settings.showLogs()
    })

    return overlay
  }

  private formatCaptureError(rawError: string): string {
    if (!rawError) return 'Unknown error occurred.'
    
    const lines = rawError.split('\n').map(l => l.trim()).filter(Boolean)
    const cleanedLines = lines.filter(l => {
      const lower = l.toLowerCase()
      if (lower === '*** error ***') return false
      if (lower === 'error: could not capture image.') return false
      if (lower === 'error: could not capture.') return false
      return true
    })
    
    const uniqueLines = [...new Set(cleanedLines)]
    
    if (uniqueLines.length === 0) {
      return 'Camera failed to capture. Please check if the lens cap is on or if it failed to focus.'
    }
    
    // Escape HTML to prevent XSS, then replace newlines with <br/>
    const escapeHtml = (unsafe: string) => {
      return unsafe
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#039;")
    }
    
    return uniqueLines.map(escapeHtml).join('<br/><br/>')
  }

  private createCaptureProgress() {
    this.captureProgress = document.createElement('div')
    this.captureProgress.className = 'booth-capture-progress'

    this.captureProgressText = document.createElement('div')
    Object.assign(this.captureProgressText.style, {
      fontSize: '0.875rem', fontWeight: '600', color: 'var(--color-accent)',
    })
    this.captureProgress.appendChild(this.captureProgressText)

    this.captureProgressBars = document.createElement('div')
    this.captureProgressBars.className = 'booth-capture-progress-bars'
    this.captureProgress.appendChild(this.captureProgressBars)
  }

  private showCaptureProgress(total: number, completed: number) {
    this.captureProgressText.textContent = `Shot ${completed + 1} of ${total}`
    this.captureProgressBars.innerHTML = ''
    for (let i = 0; i < total; i++) {
      const bar = document.createElement('div')
      Object.assign(bar.style, {
        width: '2rem', height: '4px', borderRadius: '2px',
        background: i < completed ? 'var(--color-accent)' : 'rgba(255,255,255,0.2)',
        transition: 'background 200ms',
      })
      this.captureProgressBars.appendChild(bar)
    }
    this.captureProgress.style.display = 'flex'
  }

  private updateCaptureProgress(completed: number) {
    const bars = this.captureProgressBars.children
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i] as HTMLDivElement
      bar.style.background = i < completed ? 'var(--color-accent)' : 'rgba(255,255,255,0.2)'
    }
  }

  private hideCaptureProgress() {
    this.captureProgress.style.display = 'none'
  }

  private showDslrError(message?: string) {
    // Stop any active capture sequence
    this.resetInactivityTimer(); this.isCapturing = false
    this.resetInactivityTimer(); this._state = 'idle'

    const msgEl = this.dslrErrorOverlay.querySelector<HTMLParagraphElement>('#dslr-error-msg')
    if (msgEl && message) msgEl.textContent = message

    this.dslrErrorOverlay.style.display = 'flex'
    try {
      boothSocket?.emit('booth-error', { errorId: 'dslr-error', type: 'dslr', message: message || 'Unknown DSLR error' })
    } catch {}
  }

  private hideDslrError() {
    this.dslrErrorOverlay.style.display = 'none'
  }

  private async retryDslrConnection() {
    try { boothSocket?.emit('resolve-booth-error', { errorId: 'dslr-error', action: 'retry' }) } catch {}
    
    const retryBtn = this.dslrErrorOverlay.querySelector<HTMLButtonElement>('#dslr-retry-btn')!
    retryBtn.textContent = 'Detecting...'
    retryBtn.disabled = true

    const result = await window.snapsync?.detectDslr()

    retryBtn.disabled = false
    retryBtn.textContent = 'Retry'

    if (result?.connected) {
      this.hideDslrError()
      const retryOverlay = this.showConnectingOverlay()
      const started = await this.dslrPreview.start()
      retryOverlay.remove()
      if (!started) {
        this.showDslrError('Camera detected but liveview failed to start. Try unplugging and reconnecting.')
      }
    } else {
      const msgEl = this.dslrErrorOverlay.querySelector<HTMLParagraphElement>('#dslr-error-msg')
      if (msgEl) msgEl.textContent = 'Camera still not detected. Check the USB cable and try again.'
    }
  }



  // -------------------------------------------------------------------------
  // Keyboard shortcuts
  // -------------------------------------------------------------------------

  private setupKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      // Ignore if PhotoPreview or settings is open
      if (this.photoPreview && this.photoPreview.isVisible()) return
      if (this.settings && this.settings.isVisible) return
      
      if (e.key === ' ' || e.key === 'Enter') {
        if (this.isLive && !this.isCapturing) {
          this.startCapture()
        } else if (!this.isLive && this.landingEl.style.display !== 'none') {
          this.startBtn.click()
        }
      }
      if (e.key === 'Escape' && this.isLive) {
        this.goHome()
      }
      if ((e.key === 'p' || e.key === 'P') && this.isCapturing) {
        this.togglePause()
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === 's' || e.key === 'S')) {
        e.preventDefault()
        this.openSettings()
      }
    })
  }

  private async openSettings(mode: 'exposure' | 'full' = 'full') {
    if (this.settingsData.settingsPasscode && this.isEventConnected()) {
      const entered = await this.promptPasscode()
      if (entered !== this.settingsData.settingsPasscode) {
        return
      }
    }
    this.settings.toggle(mode)
  }

  private promptPasscode(): Promise<string | null> {
    return new Promise((resolve) => {
      const overlay = document.createElement('div')
      Object.assign(overlay.style, {
        position: 'absolute', inset: '0', zIndex: '100',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        background: 'rgba(0,0,0,0.85)', backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
      })
      
      const box = document.createElement('div')
      Object.assign(box.style, {
        background: 'var(--color-surface)', padding: '2rem', borderRadius: '12px',
        border: '1px solid var(--color-border)', textAlign: 'center', width: '300px'
      })
      
      const title = document.createElement('h3')
      title.textContent = 'Settings Locked'
      title.style.cssText = 'margin: 0 0 1rem; font-size: 1.25rem; font-weight: 600;'
      
      const input = document.createElement('input')
      input.type = 'password'
      input.placeholder = 'Enter Passcode'
      input.style.cssText = 'width: 100%; box-sizing: border-box; padding: 0.75rem; border-radius: 6px; border: 1px solid var(--color-border); background: var(--color-bg); color: var(--color-accent); font-size: 1rem; margin-bottom: 1rem; text-align: center; outline: none;'
      
      const errText = document.createElement('div')
      errText.style.cssText = 'color: var(--color-error); font-size: 0.875rem; margin-bottom: 1rem; display: none;'
      errText.textContent = 'Incorrect passcode'
      
      const actions = document.createElement('div')
      actions.style.cssText = 'display: flex; gap: 0.5rem; justify-content: center;'
      
      const cancelBtn = document.createElement('button')
      cancelBtn.textContent = 'Cancel'
      cancelBtn.style.cssText = 'padding: 0.75rem 1.5rem; background: transparent; border: 1px solid var(--color-border); color: var(--color-text-sub); border-radius: 6px; cursor: pointer;'
      
      const submitBtn = document.createElement('button')
      submitBtn.textContent = 'Unlock'
      submitBtn.style.cssText = 'padding: 0.75rem 1.5rem; background: var(--color-accent); color: var(--color-accent-fg); border: none; border-radius: 6px; font-weight: 600; cursor: pointer;'
      
      box.appendChild(title)
      box.appendChild(input)
      box.appendChild(errText)
      actions.appendChild(cancelBtn)
      actions.appendChild(submitBtn)
      box.appendChild(actions)
      overlay.appendChild(box)
      this.container.appendChild(overlay)
      
      input.focus()
      
      const submit = () => {
        const val = input.value.trim()
        if (val === this.settingsData.settingsPasscode) {
          overlay.remove()
          resolve(val)
        } else {
          errText.style.display = 'block'
          input.value = ''
          input.focus()
        }
      }
      
      submitBtn.addEventListener('click', submit)
      cancelBtn.addEventListener('click', () => {
        overlay.remove()
        resolve(null)
      })
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submit()
        if (e.key === 'Escape') {
          overlay.remove()
          resolve(null)
        }
      })
    })
  }

  // -------------------------------------------------------------------------
  // Command handling
  // -------------------------------------------------------------------------

  private handleBoothCommand(cmd: any) {
    if (cmd.type === 'capture') {
      if (this.isPaused) return
      if (cmd.sessionId) {
        this.currentSessionId = cmd.sessionId
        this.currentFullState.sessionId = cmd.sessionId
      }
      if (cmd.shareUrl) {
        this.currentFullState.shareUrl = cmd.shareUrl
        this.photoPreview.updateShareUrl(cmd.shareUrl)
      }
      if (!this.isLive) {
        this.goLive().then(() => setTimeout(() => this.startCapture(), 1500))
      } else if (!this.isCapturing) {
        this.startCapture()
      }
    } else if (cmd.type === 'start') {
      if (!this.isLive) this.goLive()
    } else if (cmd.type === 'booth-pause') {
      // Handle the 'booth-pause' event sent by the operator panel
      const paused = (cmd as any).paused !== false
      this.isPaused = paused
      this.stateDisplay.textContent = paused ? 'PAUSED' : ''
      this.emitBoothStateFull({ phase: undefined, retakeIndices: [] })
    } else if (cmd.type === 'pause') {
      this.isPaused = true
      this.stateDisplay.textContent = 'PAUSED'
      this.emitBoothStateFull()
    } else if (cmd.type === 'resume') {
      this.isPaused = false
      this.stateDisplay.textContent = ''
      this.emitBoothStateFull()
    } else if (cmd.type === 'enter-retake') {
      if (this._state === 'preview') {
        this.resetInactivityTimer(); this._state = 'retake-selection'
        this.photoPreview.showRetakeSelection()
        this.emitBoothStateFull({ phase: 'retake-selection', retakeIndices: [] })
      }
    } else if (cmd.type === 'update-retake') {
      if (this._state === 'retake-selection' || this._state === 'preview') {
        this.resetInactivityTimer(); this._state = 'retake-selection'
        this.photoPreview.updateRetakeSelection(cmd.indices || [])
        this.emitBoothStateFull({ phase: 'retake-selection', retakeIndices: cmd.indices || [] })
      }
    } else if (cmd.type === 'cancel-retake') {
      if (this._state === 'retake-selection') {
        this.resetInactivityTimer(); this._state = 'preview'
        this.photoPreview.cancelRetakeSelection()
        this.emitBoothStateFull({ phase: 'post-session' })
      }
    } else if (cmd.type === 'go-home') {
      this.goHome()
    } else if (cmd.type === 'reshot') {
      if (this.isLive && !this.isCapturing) this.startCapture()
    } else if (cmd.type === 'cancel-countdown') {
      this.sessionAbortController?.abort()
      this.showCaptureProgress(this.settingsData.photoCount, 0)
      this.captureProgressText.textContent = `Shot 1 of ${this.settingsData.photoCount}`
      this.pauseBtn.style.display = 'none'
      this.resetInactivityTimer(); this.isCapturing = false
      this._state = 'live'
      this.resetInactivityTimer()
      this.currentPaths = []
      this.captureBtn.textContent = 'Start'
      this.captureBtn.style.display = 'block'
      this.captureBtn.style.visibility = 'visible'
      this.emitBoothStateFull()
    } else if (cmd.type === 'stop') {
      this.sessionAbortController?.abort()
      if (this.currentPaths.length > 0) {
        this.uploadAndPreview({ archived: true }).catch(() => {})
      }
      this.goHome()
    } else if (cmd.type === 'retake') {
      this.retakePhotos((cmd as any).indices || [])
    } else if (cmd.type === 'show-qr') {
      this.photoPreview.triggerShowQR(this.currentFullState.shareUrl)
    } else if (cmd.type === 'hide-qr') {
      this.photoPreview.hideQR()
    } else if (cmd.type === 'start-preview-stream') {
      if (this.isLive) this.startPreviewStream()
    } else if (cmd.type === 'stop-preview-stream') {
      this.stopPreviewStream()
    } else if (cmd.type === 'resolve-error') {
      const errorId = (cmd as any).errorId
      const action = (cmd as any).action
      if (errorId === 'dslr-error') {
        if (action === 'retry') {
          this.retryDslrConnection()
        } else {
          this.hideDslrError()
        }
      } else if (errorId === 'capture-error') {
        this.captureErrorOverlay.style.display = 'none'
      }
    } else if (cmd.type === 'settings-update') {
      this.settingsData = { ...this.settingsData, ...cmd.settings }
      if ((cmd as any).printSettings) {
        this.settingsData = { ...this.settingsData, printSettings: (cmd as any).printSettings }
      }
      this.photoPreview.setPrintEnabled(!!(this.settingsData as any)?.printSettings?.enabled)
      window.snapsync?.saveSettings(this.settingsData)
      this.updateLandingText()
      this.applyMirrorSettings()
      if (cmd.settings?.dslrFocusMode) {
        window.snapsync?.dslrSetFocusMode(cmd.settings.dslrFocusMode)
      }
    } else if (cmd.type === 'print-photos') {
      this.printSessionPhotos(
        (cmd as any).sessionIds || [],
        (cmd as any).presetId,
        (cmd as any).copies
      ).catch((e) => console.error('[BoothApp] print-photos failed:', e))
    } else if (cmd.type === 'print-pause') {
      const paused = (cmd as any).paused !== false
      if (paused) window.snapsync?.printPause()
      else window.snapsync?.printResume()
    }
  }

  // -------------------------------------------------------------------------
  // Printing
  // -------------------------------------------------------------------------

  /** Log to devtools console AND persist to logs/app.log via the log-renderer IPC. */
  private plog(level: 'log' | 'warn' | 'error', msg: string) {
    console[level](`[print-ui] ${msg}`)
    try { (window.snapsync as any)?.logRenderer?.(level === 'log' ? 'LOG' : level.toUpperCase(), `[print-ui] ${msg}`) } catch {}
  }

  /**
   * Print photos for the given sessions using the locally cached frame.
   * Used both by operator "print" commands and auto-print after upload.
   */
  private async printSessionPhotos(sessionIds: string[], presetId?: string, copies?: number) {
    const printSettings = (this.settingsData as any)?.printSettings
    if (!printSettings?.enabled) {
      this.plog('warn', `print skipped for ${sessionIds.length} session(s): printing disabled in settings`)
      showToast('Printing is disabled in Settings — enable it under Print Settings to print.', 'error', 8000)
      window.dispatchEvent(new CustomEvent('session-print-result', {
        detail: { sessionIds, ok: false, reason: 'printing disabled in settings' }
      }))
      return
    }

    const effectivePreset = presetId || printSettings.defaultPresetId || 'preset-4x6'
    this.plog('log', `print request: sessions=[${sessionIds.join(',')}] preset=${effectivePreset} requestedCopies=${copies || '(settings default)'} nUp=${JSON.stringify(printSettings.nUp || null)} scaling=${JSON.stringify(printSettings.scaling || null)} border=${JSON.stringify(printSettings.border || null)}`)

    // Effective copies: n-up grids round up to whole sheets (sheets × cells).
    const cells = nUpCellsPerSheet(printSettings.nUp)

    for (const sessionId of sessionIds) {
      try {
        let images = await this.prepareSessionImages(sessionId)
        if (images.length === 0) {
          this.plog('warn', `no photos resolved for session ${sessionId}; nothing to print`)
          showToast(`No photos could be loaded for session ${sessionId} — nothing to print.`, 'error', 8000)
          window.dispatchEvent(new CustomEvent('session-print-result', {
            detail: { sessionIds, ok: false, reason: 'no photos resolved' }
          }))
          continue
        }
        this.plog('log', `session ${sessionId}: ${images.length} image(s) prepared (${images.join(', ')})`)

        // Sheet composition: when n-up/borders/custom scaling is active, bake
        // the exact sheet into a PNG (300 dpi) and print that 1:1, so output
        // matches the settings-page preview by construction.
        const presetMeta = (printSettings.presets || []).find((p: any) => p.id === effectivePreset)
        if (cells > 1 || (printSettings.border && (printSettings.border.top > 0 || printSettings.border.right > 0 || printSettings.border.bottom > 0 || printSettings.border.left > 0)) || printSettings.scaling?.mode === 'fill' || printSettings.scaling?.mode === 'actual' || printSettings.scaling?.mode === 'custom') {
          try {
            images = [await this.composeSheet(images, {
              paperSize: presetMeta?.paperSize || '4x6',
              margins: presetMeta?.margins || { top: 0, right: 0, bottom: 0, left: 0 },
              scaling: printSettings.scaling,
              border: printSettings.border,
              nUp: printSettings.nUp,
              orientation: printSettings.orientation,
            })]
          } catch (e) {
            this.plog('error', `sheet composition failed, falling back to single framed image: ${e}`)
            console.error('[BoothApp] sheet composition failed, printing single framed image:', e)
          }
        }

        // Copies requested → sheets needed (ceil), printed copies = sheets × cells
        const requestedCopies = copies || printSettings.copies || 1
        const sheets = sheetsForCopies(requestedCopies, cells)
        this.plog('log', `copies math: requested=${requestedCopies} cellsPerSheet=${cells} → sheets=${sheets} (printed copies sent to queue)`)

        await window.snapsync?.printPhotos({
          images: images.map((imagePath) => ({ imagePath, sessionId })),
          presetId: effectivePreset,
          copies: sheets
        } as any)
        this.plog('log', `printPhotos IPC sent: session=${sessionId} preset=${effectivePreset} images=${images.length} copies(sheets)=${sheets}`)
      } catch (e) {
        this.plog('error', `failed to enqueue print for session ${sessionId}: ${e}`)
        console.error(`[BoothApp] failed to enqueue print for session ${sessionId}:`, e)
        window.dispatchEvent(new CustomEvent('session-print-result', {
          detail: { sessionIds, ok: false, reason: String(e) }
        }))
        return
      }
    }
    window.dispatchEvent(new CustomEvent('session-print-result', {
      detail: { sessionIds, ok: true }
    }))
  }

  /**
   * Resolve the photo file paths for a session:
   *  - current/local session → use local file paths directly
   *  - other sessions → compose framed image locally via cached frame, or
   *    fall back to downloading originals from the server
   */
  private async prepareSessionImages(sessionId: string): Promise<string[]> {
    // Current local session: photos are already on disk
    if (sessionId === this.currentSessionId && this.currentPaths.length > 0) {
      return this.composeFramedLocal(this.currentPaths)
    }

    // Past session: try server originals, then compose locally
    const serverUrl = (this.settingsData.serverUrl || '').replace(/\/+$/, '')
    const otp = this.settingsData.otp
    if (!serverUrl || !otp) return []

    try {
      const res = await fetch(`${serverUrl}/api/booth/sessions/${encodeURIComponent(sessionId)}/photos`, {
        headers: { 'x-booth-otp': otp }
      })
      if (!res.ok) {
        this.plog('warn', `fetch session photos for ${sessionId}: server returned ${res.status}`)
        return []
      }
      const data = await res.json()
      const urls: string[] = (data.photos || []).map((p: any) => p.url)
      this.plog('log', `fetched ${urls.length} photo url(s) from server for session ${sessionId}`)

      const paths: string[] = []
      for (const url of urls) {
        try {
          const imgRes = await fetch(`${serverUrl}${url}`, { headers: { 'x-booth-otp': otp } })
          if (!imgRes.ok) { this.plog('warn', `photo download failed (${imgRes.status}): ${serverUrl}${url}`); continue }
          const blob = await imgRes.blob()
          // Write to a temp file via IPC so the main-process printer can read it
          const buffer = await blob.arrayBuffer()
          const tmpPath = await this.writeTempImage(buffer, `${sessionId}_${paths.length + 1}.webp`)
          if (tmpPath) paths.push(tmpPath)
        } catch (e) {
          this.plog('error', `photo download error for ${serverUrl}${url}: ${e}`)
        }
      }
      this.plog('log', `session ${sessionId}: downloaded ${paths.length}/${urls.length} photo(s) to temp files`)
      return paths
    } catch (e) {
      console.error('[BoothApp] failed to fetch session photos from server:', e)
      return []
    }
  }

  /** Compose the framed image locally (parity with server pipeline) for the given photo paths. */
  private async composeFramedLocal(paths: string[]): Promise<string[]> {
    try {
      // Frame selection: explicit setting, else the first enabled cached frame.
      let frameId = (this.settingsData as any)?.activeFrameId || (this.settingsData as any)?.frameId
      if (!frameId) {
        const frames = (await window.snapsync?.listCachedFrames()) || []
        frameId = frames.find((f: any) => f.config && !f.config.disabled)?.id
      }
      if (!frameId) return paths // no frame → print raw photos

      const cached = await window.snapsync?.getFrameImage(frameId)
      if (!cached) {
        console.warn(`[BoothApp] frame ${frameId} not cached; printing raw photos`)
        return paths
      }

      // Load frame config + image
      const configRes = await window.snapsync?.listCachedFrames()
      const frameMeta = (configRes || []).find((f: any) => f.id === frameId)
      if (!frameMeta?.config) return paths

      const frameImg = new Image()
      const blob = new Blob([cached as any], { type: 'image/png' })
      frameImg.src = URL.createObjectURL(blob)
      await new Promise((resolve, reject) => { frameImg.onload = resolve; frameImg.onerror = reject })

      const photos = await loadImages(paths)
      const canvas = await composeFrame(frameMeta.config as FrameConfig, frameImg, photos)
      const outBlob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'))

      const buffer = await outBlob.arrayBuffer()
      const tmpPath = await this.writeTempImage(buffer, `framed_${Date.now()}.png`)
      return tmpPath ? [tmpPath] : paths
    } catch (e) {
      console.error('[BoothApp] local frame composition failed, falling back to raw photos:', e)
      return paths
    }
  }

  /** Persist a composed/downloaded image to disk via IPC so main-process printing can access it. */
  private async writeTempImage(buffer: ArrayBuffer, filename: string): Promise<string | null> {
    try {
      const api = window.snapsync as any
      if (typeof api.writeTempImage !== 'function') {
        console.warn('[BoothApp] writeTempImage IPC not available')
        return null
      }
      return await api.writeTempImage(new Uint8Array(buffer), filename)
    } catch (e) {
      console.error('[BoothApp] writeTempImage failed:', e)
      return null
    }
  }

  /**
   * Bake the exact print sheet (n-up grid, borders, scaling, margins) into a
   * single PNG at 300 dpi — the same layout engine the settings preview uses,
   * so the printed output matches the preview by construction.
   */
  private async composeSheet(imagePaths: string[], opts: {
    paperSize: string
    margins: { top: number; right: number; bottom: number; left: number }
    scaling?: any
    border?: any
    nUp?: any
    orientation?: 'portrait' | 'landscape'
  }): Promise<string> {
    const imgs = await loadImages(imagePaths)
    const layout = computeSheetLayout({
      paperSize: opts.paperSize,
      margins: opts.margins,
      scaling: opts.scaling,
      border: opts.border,
      nUp: opts.nUp,
      orientation: opts.orientation,
    })
    const canvas = document.createElement('canvas')
    renderSheet(canvas, layout, imgs, {
      scaling: opts.scaling,
      border: opts.border,
      dpi: 300,
      showCutGuides: false,
    })
    const blob: Blob = await new Promise((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('sheet toBlob failed'))), 'image/png')
    )
    const buffer = await blob.arrayBuffer()
    const tmpPath = await this.writeTempImage(buffer, `sheet_${Date.now()}.png`)
    if (!tmpPath) throw new Error('writeTempImage returned null for composed sheet')
    this.plog('log', `composed print sheet: ${Math.round(layout.paperW)}x${Math.round(layout.paperH)}mm, ${layout.cells.length} cell(s), paper=${opts.paperSize} orientation=${opts.orientation || 'portrait'} nUp=${opts.nUp?.mode || 'none'} → ${tmpPath}`)
    return tmpPath
  }

  /**
   * Toast feedback for print job lifecycle (initiated / completed / failed).
   * One toast per job id — later updates replace the same toast.
   */
  private showPrintToast(update: { jobId?: string; sessionId?: string; status: string; error?: string; queueDepth?: number }) {
    const id = update.jobId ? `print-toast-${update.jobId}` : undefined
    switch (update.status) {
      case 'pending':
        showToast(
          update.queueDepth && update.queueDepth > 1
            ? `Print queued (${update.queueDepth} in queue)`
            : 'Sending to printer…',
          'info',
          3000,
          id,
        )
        break
      case 'printing':
        showToast('Printing…', 'info', 0, id)
        break
      case 'completed':
        showToast('Print complete ✓', 'success', 4000, id)
        break
      case 'failed':
        showToast(`Print failed: ${update.error || 'printer error'}`, 'error', 8000, id)
        break
      case 'retrying':
        showToast(`Print failed, retrying… (${update.error || 'printer error'})`, 'info', 5000, id)
        break
    }
  }

  /** Auto-print the current session after successful upload (if enabled). */
  private maybeAutoPrint(sessionId: string) {
    try {
      const ps = (this.settingsData as any)?.printSettings
      if (!ps?.enabled || !ps?.autoPrint) return
      this.printSessionPhotos([sessionId]).catch((e) =>
        console.error('[BoothApp] auto-print failed:', e)
      )
    } catch {}
  }

  // -------------------------------------------------------------------------
  // IPC listeners
  // -------------------------------------------------------------------------

  private setupIpcListeners() {
    window.snapsync?.onServerConfig((config) => {
      this.serverUrl = config.serverUrl
    })
    window.snapsync?.onServerStatus((status) => {
      this.serverOnline = status.online
      this.offlineIndicator.setOnline(status.online)

      // Only force "Server Offline" on the button if we don't even have a QR code yet
      if (status.online || !this.photoPreview.hasShareUrl()) {
        this.photoPreview.setOffline(!status.online)
      }
      
      if (!status.online && status.nextRetryMs !== undefined) {
        if (status.nextRetryMs > 0) {
          const remaining = Math.round(status.nextRetryMs / 1000)
          this.offlineIndicator.setRetryMessage(`Retrying in ${remaining}s`)
          if (this.currentSessionId && !this.currentSessionUploaded) {
            this.photoPreview.updateProgress(-1, `Offline / Retry ${status.retryCount} in ${remaining}s`)
          }
        } else {
          this.offlineIndicator.setRetryMessage('Retrying...')
          if (this.currentSessionId && !this.currentSessionUploaded) {
            this.photoPreview.updateProgress(-1, 'Retrying...')
          }
        }
      }
    })
    window.snapsync?.onQueueUpdate(({ offline }) => {
      this.offlineIndicator.setQueueDepth(offline)
    })
    
    // The individual upload complete event now only handles photo progress, not the main countdown!
    window.snapsync?.onUploadComplete((data: any) => {
      if (data.success) {
        this.offlineIndicator.setOnline(true)
        this.currentFullState.totalSessionsUploaded += 1
        this.currentFullState.totalImagesUploaded += (data.photoCount || 0)
        this.emitBoothStateFull()
        if (this.currentSessionId === data.sessionId) {
          this.currentSessionUploaded = true
          this.photoPreview.setOffline(false)
          this.photoPreview.updateProgress(100, '', data.elapsed)
          this.maybeAutoPrint(data.sessionId)
        }
      } else {
        this.offlineIndicator.setQueueDepth(1)
        if (this.currentSessionId === data.sessionId && !this.currentSessionUploaded) {
          this.photoPreview.updateProgress(-1, 'Offline / Retrying...')
          // Only lock the button if we failed before getting a share URL
          if (!this.photoPreview.hasShareUrl()) {
            this.photoPreview.setOffline(true)
          }
        }
      }
    })
    window.snapsync?.onUploadProgress((data) => {
      if (this.currentSessionId === data.sessionId) {
        this.photoPreview.updateProgress(data.percent, data.speed, data.elapsed, data.eta)
      }
      try { boothSocket?.emit('upload-progress', data) } catch {}
    })
    window.snapsync?.onShareIdReady((data) => {
      if (this.currentSessionId === data.sessionId) {
        this.photoPreview.updateShareUrl(data.shareUrl)
        this.currentFullState.shareUrl = data.shareUrl
        this.emitBoothStateFull()
      }
    })
    window.snapsync?.onUploadQueueUpdate((data) => {
      this.updateUploadStatusBar(data)
      try { boothSocket?.emit('queue-update', data) } catch {}
    })
    // Relay print queue status to the operator dashboard
    window.snapsync?.onPrintStatus((update: any) => {
      this.plog('log', `print status update: job=${update.jobId} session=${update.sessionId || '?'} status=${update.status}${update.error ? ` error="${update.error}"` : ''} queueDepth=${update.queueDepth ?? '?'}`)
      try { boothSocket?.emit('print-status', update) } catch {}
      this.showPrintToast(update)
    })
    // IPC path: commands forwarded from Electron main process (via HTTP polling fallback)
    window.snapsync?.onBoothCommand((cmd) => {
      this.handleBoothCommand(cmd)
    })
    // WebSocket path: commands received in real-time directly from the server socket
    // This fires instantly when the operator clicks Start/Begin Countdown/Exit
    document.addEventListener('booth-ws-command', (e: Event) => {
      const cmd = (e as CustomEvent).detail
      this.handleBoothCommand(cmd)
    })
    // Unified session print requests (Gallery reprint + PhotoPreview post-session)
    window.addEventListener('session-print-request', (e: Event) => {
      const detail = (e as CustomEvent).detail || {}
      if (detail.sessionId) this.printSessionPhotos([detail.sessionId], undefined, detail.copies)
        .catch((err) => console.error('[booth] session print failed:', err))
    })
    document.addEventListener('booth-ws-share-id', (e: Event) => {
      const data = (e as CustomEvent).detail
      if (!this.currentSessionId || this.currentSessionId === data.sessionId) {
        this.currentSessionId = data.sessionId
        this.photoPreview.updateShareUrl(data.shareUrl)
        this.currentFullState.sessionId = data.sessionId
        this.currentFullState.shareUrl = data.shareUrl
      }
    })

    // DSLR camera unplugged mid-session
    window.snapsync?.onDslrDisconnected(({ model }) => {
      if (!this.isLive) return
      // Stop liveview gracefully
      this.dslrPreview.stop()
      const modelStr = model ? `"${model}"` : 'The camera'
      this.showDslrError(
        `${modelStr} was unplugged. Please reconnect it via USB and press Retry.`
      )
    })
  }

  // -------------------------------------------------------------------------
  // Misc helpers
  // -------------------------------------------------------------------------

  private isEventConnected(): boolean {
    return !!(boothSocket?.connected)
  }

  private updateStartBtn() {
    if (this.isEventConnected()) {
      this.startBtn.textContent = 'Start'
      Object.assign(this.startBtn.style, {
        background: 'var(--color-accent)', color: 'var(--color-accent-fg)', cursor: 'pointer',
      })
    } else {
      this.startBtn.textContent = 'Booth Not Connected'
      Object.assign(this.startBtn.style, {
        background: 'rgba(255,255,255,0.1)', color: 'var(--color-text-muted)', cursor: 'pointer',
      })
    }
  }

  // -------------------------------------------------------------------------
  // Mount
  // -------------------------------------------------------------------------

  async mount() {
    const bump = () => this.resetInactivityTimer()
    document.addEventListener('click', bump)
    document.addEventListener('mousemove', bump)
    document.addEventListener('touchstart', bump)
    document.addEventListener('keydown', bump)

    const settings = await window.snapsync?.getSettings()
    if (settings) {
      this.settingsData = { ...this.settingsData, ...settings }
      this.cameraMode = (settings.cameraMode as CameraMode) || 'webcam'
      if (typeof this.settingsData.emailEnabled !== 'undefined') {
        this.gallery.emailEnabled = this.settingsData.emailEnabled !== 0
      }
      this.applyMirrorSettings()
      console.log(`[BoothApp] mount() — cameraMode loaded from settings: "${this.cameraMode}"`)
      const otp = (settings as any).otp
      if (otp) {
        connectBoothSocket(this.settingsData.serverUrl.replace(/\/+$/, ''), otp)
        this.fetchEventSettings()
      }
    } else {
      console.warn('[BoothApp] mount() — getSettings() returned null/undefined, using defaults')
    }
    this.updateStartBtn()

    document.addEventListener('booth-socket-connect', () => {
      this.updateStartBtn()
      this.emitBoothStateFull()
    })
    document.addEventListener('booth-socket-disconnect', () => this.updateStartBtn())
    this.updateLandingText()
  }

  private async fetchEventSettings() {
    const otp = this.settingsData.otp
    if (!otp) return
    try {
      const url = this.settingsData.serverUrl.replace(/\/+$/, '')
      const res = await fetch(`${url}/api/booth/settings?otp=${otp}`)
      if (res.ok) {
        const data = await res.json()
        this.settingsData = { ...this.settingsData, ...data }
        if (typeof data.emailEnabled !== 'undefined') {
          this.gallery.emailEnabled = data.emailEnabled !== 0
        }
        window.snapsync?.saveSettings(this.settingsData)
        this.updateLandingText()
      }
    } catch {
      // Server unreachable — keep local settings
    }
  }

  private showOfflineConfirm() {
    this.confirmModal.style.display = 'flex'
  }

  private emitBoothStateFull(patch?: Partial<BoothStateFull>) {
    if (patch) {
      this.currentFullState = { ...this.currentFullState, ...patch }
    }
    const state = this.isPaused ? 'paused' : this._state
    this.currentFullState.state = state
    if (this.settingsData?.photoCount) {
      this.currentFullState.totalShots = this.settingsData.photoCount
    }
    try { boothSocket?.emit('booth-state', this.currentFullState) } catch {}
  }

  // -------------------------------------------------------------------------
  // Preview management helpers
  // -------------------------------------------------------------------------

  /**
   * Swap the active preview source in previewBox.
   *
   * DSLR mode: remove <video>, insert <img> (DslrPreviewManager.element)
   * Webcam mode: remove <img>, insert <video>
   */
  private setPreviewSource(mode: CameraMode) {
    const dslrEl = this.dslrPreview.element

    if (mode === 'dslr') {
      if (!this.previewBox.contains(dslrEl)) {
        this.previewBox.insertBefore(dslrEl, this.webcamPreview)
      }
      this.webcamPreview.style.display = 'none'
      dslrEl.style.display = 'block'
    } else {
      if (this.previewBox.contains(dslrEl)) {
        this.previewBox.removeChild(dslrEl)
      }
      this.webcamPreview.style.display = 'block'
    }
  }

  private startPreviewStream() {
    if (this.previewStreamInterval) return

    let srcW = 640
    let srcH = 480
    if (this.cameraMode === 'dslr' && this.dslrPreview.element.naturalWidth) {
      srcW = this.dslrPreview.element.naturalWidth
      srcH = this.dslrPreview.element.naturalHeight
    } else if (this.cameraMode === 'webcam' && this.webcamPreview.videoWidth) {
      srcW = this.webcamPreview.videoWidth
      srcH = this.webcamPreview.videoHeight
    }

    if (srcH > 0 && srcW > 0) {
      const ratio = srcW / srcH
      this.previewStreamCanvas.width = Math.round(480 * ratio)
      this.previewStreamCanvas.height = 480
    } else {
      this.previewStreamCanvas.width = 640
      this.previewStreamCanvas.height = 480
    }

    const canvas = this.previewStreamCanvas
    const ctx = canvas.getContext('2d')
    if (!ctx) return

    // ~12 FPS at 0.4 quality for low latency and low bandwidth (~150 KB/s)
    this.previewStreamInterval = setInterval(() => {
      if (!boothSocket) return
      const w = canvas.width
      const h = canvas.height
      if (this.cameraMode === 'dslr') {
        try { ctx.drawImage(this.dslrPreview.element, 0, 0, w, h) } catch {}
      } else {
        try { ctx.drawImage(this.webcamPreview, 0, 0, w, h) } catch {}
      }

      canvas.toBlob((blob) => {
        if (!blob || !boothSocket) return
        blob.arrayBuffer().then(ab => {
          boothSocket!.emit('preview-frame', ab)
        }).catch(() => {})
      }, 'image/jpeg', 0.4)
    }, 83)
  }

  private stopPreviewStream() {
    if (this.previewStreamInterval !== null) {
      clearInterval(this.previewStreamInterval)
      this.previewStreamInterval = null
    }
  }

  // -------------------------------------------------------------------------
  // goLive
  // -------------------------------------------------------------------------
  private async goLive() {
    if (this.isTransitioning) return
    this.isTransitioning = true
    try {
      console.log(`[BoothApp] goLive() — cameraMode="${this.cameraMode}"`)
      this.landingEl.style.display = 'none'
      
      this.photoPreview.hide()
      this.previewWindow.style.display = 'flex'
      this.statusBar.style.display = 'flex'
      this.postCaptureEl.style.display = 'none'
      this.postCaptureEl.src = ''

      if (this.settingsData.audioDeviceId) {
        await this.audio.setSinkId(this.settingsData.audioDeviceId)
      }

      if (this.cameraMode === 'dslr') {
        console.log('[BoothApp] goLive() — branching to DSLR preview')
        await this.startDslrPreview()
      } else {
        console.log('[BoothApp] goLive() — branching to webcam preview')
        await this.startWebcamPreview()
      }

      this.isLive = true
      this._state = 'live'
      this.resetInactivityTimer()
      this.emitBoothStateFull()
      this.captureBtn.textContent = 'Start'
      this.captureBtn.style.display = 'block'
      this.captureBtn.style.visibility = 'visible'
      this.statusBar.appendChild(this.captureBtn)
      this.previewBox.style.background = 'var(--color-accent-fg)'
      this.statusActions.style.display = 'flex'
      this.pauseBtn.style.display = 'none'

      this.stateDisplay.textContent = 'Start'
      this.stateDisplay.style.opacity = '1'
      this.showCaptureProgress(this.settingsData.photoCount, 0)
      this.captureProgressText.textContent = `Shot 1 of ${this.settingsData.photoCount}`
    } finally {
      this.isTransitioning = false
    }
  }

  private async startDslrPreview() {
    console.log('[BoothApp] startDslrPreview() — swapping to DSLR <img> element')
    // Show overlay BEFORE adding DSLR img to DOM so alt text is never visible
    const connectingOverlay = this.showConnectingOverlay()
    this.setPreviewSource('dslr')

    console.log('[BoothApp] startDslrPreview() — calling dslrPreview.start()...')
    const started = await this.dslrPreview.start()
    this.dslrPreview.element.style.filter = 'none'
    this.dslrPreview.element.style.transform = this.settingsData.mirrorLivePreview ? 'scaleX(-1)' : 'none'
    console.log(`[BoothApp] startDslrPreview() — dslrPreview.start() returned: ${started}`)

    connectingOverlay.remove()

    if (!started) {
      this.cameraActive = false
      const errMsg = this.dslrPreview.lastError ||
        'Camera liveview failed. Unplug and re-plug the USB cable, then try again.\n\n' +
        'If the problem persists, run in a terminal:\nkillall PTPCamera'
      console.error('[BoothApp] DSLR liveview failed — showing error overlay')
      this.showDslrError(errMsg)
    } else {
      this.cameraActive = true
    }
  }

  /**
   * Show a "Connecting camera…" overlay on the preview box while liveview starts.
   * Returns the overlay element so the caller can remove it when done.
   */
  private showConnectingOverlay(): HTMLDivElement {
    const overlay = document.createElement('div')
    overlay.style.cssText = `
      position: absolute; inset: 0;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.7);
      color: var(--color-accent); font-family: sans-serif; z-index: 20;
    `
    overlay.innerHTML = `
      <div style="width: 28px; height: 28px; border: 3px solid rgba(255,255,255,0.2); border-top-color: var(--color-accent); border-radius: 50%; animation: spin 1s linear infinite; will-change: transform; transform: translateZ(0); box-sizing: border-box;"></div>
      <div style="margin-top: 1rem; font-size: 1rem; opacity: 0.85;">Connecting camera…</div>
    `
    // Insert into previewBox (needs position: relative)
    this.previewBox.style.position = 'relative'
    this.previewBox.appendChild(overlay)
    return overlay
  }

  private async startWebcamPreview() {
    console.log(`[BoothApp] startWebcamPreview() — deviceId="${this.settingsData.cameraDeviceId || 'default'}"`)
    // Show overlay before making the video element visible
    const connectingOverlay = this.showConnectingOverlay()
    this.setPreviewSource('webcam')
    const stream = await this.camera.startWebcam(this.settingsData.cameraDeviceId)
    if (stream) {
      this.webcamPreview.srcObject = stream
      this.webcamPreview.style.transform = this.settingsData.mirrorLivePreview ? 'scaleX(-1)' : 'none'
      await this.webcamPreview.play()
      const track = stream.getVideoTracks()[0]
      const settings = track.getSettings()
      if (settings.width && settings.height) {
        this.previewBox.style.aspectRatio = `${settings.width} / ${settings.height}`
      }
      this.cameraActive = true
      console.log(`[BoothApp] startWebcamPreview() — stream active (${settings.width}x${settings.height})`)
    } else {
      this.cameraActive = false
      console.error('[BoothApp] startWebcamPreview() — getUserMedia returned null stream')
      this.showErrorOverlay('Webcam Failed', 'Could not access the webcam. Please check permissions or device connection.', 'error')
    }
    connectingOverlay.remove()
  }

  /** Called when camera mode changes while live — restart in new mode. */
  private async restartPreview() {
    // Stop current source
    if (this.cameraMode === 'webcam') {
      // Was DSLR, now webcam
      await this.dslrPreview.stop()
      await window.snapsync?.endDslrSession()
      await this.startWebcamPreview()
    } else {
      // Was webcam, now DSLR
      this.camera.stop()
      this.webcamPreview.srcObject = null
      await this.startDslrPreview()
    }
  }

  // -------------------------------------------------------------------------
  // goHome
  // -------------------------------------------------------------------------

  private async goHome() {
    if (this.isTransitioning) return
    this.sessionAbortController?.abort()
    this.sessionAbortController = undefined
    this.stopPreviewStream()
    this.isTransitioning = true
    try {
      this.updateLandingText()
      this.photoPreview.hide()
      this.previewWindow.style.display = 'flex'
      this.statusBar.style.display = 'flex'
      this.landingEl.style.display = 'flex'

      this.postCaptureEl.style.display = 'none'
      this.postCaptureEl.src = ''
      this.hideCaptureProgress()

      this.isLive = false
      this.resetInactivityTimer(); this.isCapturing = false
      this.pendingRetakes = null
      this.resetInactivityTimer(); this._state = 'idle'
      this.currentFullState.shareUrl = ''
      this.currentFullState.phase = undefined
      this.currentFullState.countdown = undefined
      this.currentFullState.currentShot = undefined
      this.currentFullState.totalShots = undefined
      this.currentFullState.sessionPhotoPaths = undefined
      this.currentFullState.isRetake = undefined
      this.currentFullState.retakeIndices = []
      this.emitBoothStateFull()
      
      this.isPauseActive = false
      if (this.pauseResume) {
        this.pauseResume()
        this.pauseResume = null
      }
      this.statusActions.style.display = 'none'
      this.captureBtn.style.display = 'none'
      this.stateDisplay.textContent = ''
      this.stateDisplay.style.opacity = '1'
      this.webcamPreview.srcObject = null
      this.previewBox.style.background = 'var(--color-surface-alt)'
      this.confirmModal.style.display = 'none'
      this.hideDslrError()
      this.updateStartBtn()
      this.currentSessionId = null
      this.currentSessionUploaded = false
      this.currentPaths = []

      if (this.cameraMode === 'dslr') {
        this.dslrPreview.stop().catch(() => {})
        window.snapsync?.endDslrSession().catch(() => {})
      }
      this.camera.stop()
    } finally {
      this.isTransitioning = false
    }
  }

  private togglePause() {
    if (this.isPauseActive) {
      this.isPauseActive = false
      this.pauseBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>`
      this.pauseBtn.style.background = 'rgba(255,255,255,0.1)'
      if (this.pauseResume) {
        this.pauseResume()
        this.pauseResume = null
      }
    } else {
      this.isPauseActive = true
      this.pauseBtn.innerHTML = `<svg width="22" height="22" viewBox="0 0 24 24" fill="currentColor"><polygon points="5 3 19 12 5 21 5 3"/></svg>`
      this.pauseBtn.style.background = 'rgba(255,255,255,0.25)'
    }
  }

  private async waitIfPaused(): Promise<void> {
    if (!this.isPauseActive) return
    return new Promise((resolve) => {
      this.pauseResume = resolve
    })
  }

  // -------------------------------------------------------------------------
  // startCapture
  // -------------------------------------------------------------------------

  private async startCapture() {
    if (this.isCapturing || !this.isLive) return
    if (!this.cameraActive) return
    
    if (this.pendingRetakes && this.pendingRetakes.length > 0) {
      const indices = this.pendingRetakes
      this.pendingRetakes = null
      this.captureBtn.textContent = 'Start'
      await this.executeRetakePhotos(indices)
      return
    }

    this.resetInactivityTimer(); this.isCapturing = true
    this.resetInactivityTimer(); this._state = 'capturing'
    this.emitBoothStateFull()
    this.captureBtn.textContent = 'Cancel'
    this.captureBtn.style.visibility = 'visible'
    this.pauseBtn.style.display = 'flex'
    this.stateDisplay.textContent = ''

    // Pick messages for this session
    this.sessionMessages = {
      postSession: this.pickMessage('postSession') || '',
      shareTitle: this.pickMessage('shareTitle') || ''
    }

    const photoCount = this.settingsData.photoCount
    const paths: string[] = []
    if (!this.currentSessionId) {
      this.currentSessionId = `session_${Date.now()}`
    }
    this.currentFullState.sessionId = this.currentSessionId
    this.currentSessionUploaded = false
    this.currentPaths = paths
    if (!this.currentFullState.shareUrl) {
      window.snapsync?.reserveSession(this.currentSessionId).catch((err: any) => {
        console.warn('[BoothApp] Early session reserve failed:', err)
      })
    }
    const audioCtx = new AudioContext()

    this.sessionAbortController = new AbortController()
    const signal = this.sessionAbortController.signal

    for (let i = 0; i < photoCount; i++) {
      if (signal.aborted) return
      this.captureProgressText.textContent = `Shot ${i + 1} of ${photoCount}`

      let prepDone = false
      let capturePromise: Promise<{ success: boolean; path?: string; error?: string }> | null = null
      const tCountdownStart = Date.now()

      const offset = this.settingsData.shutterOffsetDelay || 0
      const onPrep = (this.cameraMode === 'dslr' && offset > 0) ? () => {
        if (!prepDone) {
          prepDone = true
          console.log(`[BoothApp] ⏱ Shutter offset: launching DSLR capture early (${offset}s before 0) at t+${Date.now() - tCountdownStart} ms`)
          capturePromise = (async () => {
            await this.prepDslrCapture().catch((err) => console.error('[BoothApp] prepDslrCapture failed:', err))
            const p = window.snapsync?.capture({ liveviewStopped: false })
            if (!p) return { success: false, error: 'IPC bridge unavailable' }
            return await p
          })()
        }
      } : undefined

      const countdownMsg = this.pickMessage('countdown')
      await this.countdown.play(this.settingsData.countdown, audioCtx, onPrep, () => this.waitIfPaused(), offset, countdownMsg, signal, (tick) => {
        this.emitBoothStateFull({
          phase: 'countdown',
          currentShot: i + 1,
          totalShots: photoCount,
          countdown: tick === 0 ? undefined : tick
        })
      })
      if (signal.aborted || !this.isCapturing) { audioCtx.close(); return }
      
      this.emitBoothStateFull({
        phase: 'taking-photo',
        isRetake: true,
        countdown: undefined
      })
      
      const tCountdownEnd = Date.now()
      console.log(`[BoothApp] ⏱ COUNTDOWN = 0 at t+${tCountdownEnd - tCountdownStart} ms`)

      if (!this.settingsData.disableShutterCue) {
        this.audio.playShutter()
        this.flashWhite().catch(() => {})
      }
      this.showProcessingOverlay()

      let result: { success: boolean; path?: string; error?: string }

      if (this.cameraMode === 'dslr') {
        if (!capturePromise) {
          console.log(`[BoothApp] ⏱ Starting captureDslrShot() at count 0 (offset was 0) at t+${Date.now() - tCountdownStart} ms`)
          result = await this.captureDslrShot(false)
        } else {
          console.log(`[BoothApp] ⏱ Awaiting pre-launched capture at count 0 at t+${Date.now() - tCountdownStart} ms`)
          result = await capturePromise
        }
        this.hideProcessingOverlay()
      } else {
        this.hideProcessingOverlay()
        result = await this.camera.captureStill()
      }

      if (signal.aborted) { audioCtx.close(); return }

      if (result?.success && result.path) {
        paths.push(result.path)
        this.stateDisplay.textContent = ''

        if (this.settingsData.postCapturePreview > 0) {
          await this.showPostCapture(result.path, this.settingsData.postCapturePreview, i + 1, photoCount, signal)
        }
        await this.waitIfPaused()
        if (signal.aborted || !this.isCapturing) { audioCtx.close(); return }

        this.updateCaptureProgress(i + 1)

        // Liveview stays continuously active through captures (verified on EOS
        // 80D with EDSDK). If it somehow dropped (frame pump died), restart it
        // with the validated cycle before the next shot.
        if (this.cameraMode === 'dslr' && i < photoCount - 1) {
          if (!this.dslrPreview.isActive()) {
            const resumeOverlay = this.showConnectingOverlay()
            await this.dslrPreview.start()
            this.dslrPreview.element.style.filter = 'none'
            this.postCaptureEl.style.display = 'none'
            this.postCaptureEl.src = ''
            resumeOverlay.remove()
          }
        }

        if (i < photoCount - 1 && this.settingsData.captureInterval > 0) {
          await this.delayWithCountdown(this.settingsData.captureInterval, 'time-gap', i + 1, photoCount, signal)
          await this.waitIfPaused()
          if (signal.aborted || !this.isCapturing) { audioCtx.close(); return }
        }
      } else {
        const errMsg = result?.error || 'Unknown error'
        console.error(`[BoothApp] Capture failed: ${errMsg}`)

        // Reset camera state on failure:
        // - For DSLR: ensure mirror is down (gphoto2.ts resetCameraAfterFailure already
        //   fires asynchronously, but we also explicitly stop liveview here to make
        //   sure the renderer state is consistent)
        if (this.cameraMode === 'dslr') {
          // Stop any lingering liveview stream (no-op if already stopped)
          this.dslrPreview.stop().catch(() => {})
          // Restart liveview after a short pause so the user can see the camera
          // preview again while deciding to retry
          setTimeout(async () => {
            if (this.isLive) {
              await this.dslrPreview.start()
              this.dslrPreview.element.style.filter = 'none'
            }
          }, 1500)
        }

        this.hideCaptureProgress()
        this.pauseBtn.style.display = 'none'
        
        // Show popout box instead of inline state display
        this.stateDisplay.innerHTML = ''
        const msgEl = this.captureErrorOverlay.querySelector<HTMLParagraphElement>('#capture-error-msg')
        if (msgEl) msgEl.innerHTML = this.formatCaptureError(errMsg)
        this.captureErrorOverlay.style.display = 'flex'
        try {
          boothSocket?.emit('booth-error', { errorId: 'capture-error', type: 'capture', message: errMsg })
        } catch {}
        
        this.resetInactivityTimer(); this.isCapturing = false
        this.captureBtn.style.visibility = 'visible'
        audioCtx.close()
        return
      }
    }

    audioCtx.close()

    if (paths.length > 0) {
      await this.uploadAndPreview()
    } else {
      this.hideCaptureProgress()
      this.pauseBtn.style.display = 'none'
      this.resetInactivityTimer(); this.isCapturing = false
      this._state = 'live'
      this.resetInactivityTimer()
      this.emitBoothStateFull()
    }
  }

  private pendingRetakes: number[] | null = null

  private async retakePhotos(indices: number[]) {
    if (this.isCapturing || indices.length === 0) return
    this.pendingRetakes = indices
    
    this.photoPreview.hide()
    this.postCaptureEl.style.display = 'none'
    this.postCaptureEl.src = ''
    
    this.stateDisplay.textContent = ''
    this.captureBtn.style.visibility = 'hidden'
    
    this.previewWindow.style.display = 'flex'
    this.statusBar.style.display = 'flex'
    
    this.isLive = false

    // Start camera preview (this shows the loading spinner on top of previewWindow)
    if (this.cameraMode === 'dslr') {
      await this.startDslrPreview()
    } else {
      await this.startWebcamPreview()
    }

    this.isLive = true
    this._state = 'live'
    this.resetInactivityTimer()
    this.emitBoothStateFull({ phase: undefined, retakeIndices: [] })
    
    this.captureBtn.style.display = 'block'
    this.captureBtn.style.visibility = 'visible'
    this.captureBtn.textContent = 'Retake'
    this.stateDisplay.textContent = 'Tap to Retake'
    this.stateDisplay.style.opacity = '1'
  }

  private async executeRetakePhotos(indices: number[]) {
    if (this.isCapturing || indices.length === 0) return
    this.resetInactivityTimer(); this.isCapturing = true
    this.resetInactivityTimer(); this._state = 'capturing'
    this.emitBoothStateFull()
    
    this.photoPreview.hide()
    this.captureBtn.style.visibility = 'hidden'
    this.pauseBtn.style.display = 'flex'
    this.stateDisplay.textContent = ''

    const audioCtx = new AudioContext()
    const totalRetakes = indices.length

    this.sessionAbortController = new AbortController()
    const signal = this.sessionAbortController.signal

    for (let i = 0; i < totalRetakes; i++) {
      if (signal.aborted) return
      const targetIndex = indices[i]
      this.showCaptureProgress(i + 1, totalRetakes)
      this.captureProgressText.textContent = `Retake Photo ${targetIndex + 1}`

      let prepDone = false
      let capturePromise: Promise<{ success: boolean; path?: string; error?: string }> | null = null
      const offset = this.settingsData.shutterOffsetDelay || 0
      const onPrep = (this.cameraMode === 'dslr' && offset > 0) ? () => {
        if (!prepDone) {
          prepDone = true
          console.log(`[BoothApp] ⏱ Retake shutter offset: launching DSLR capture early (${offset}s before 0)`)
          capturePromise = (async () => {
            await this.prepDslrCapture().catch(() => {})
            const p = window.snapsync?.capture({ liveviewStopped: false })
            if (!p) return { success: false, error: 'IPC bridge unavailable' }
            return await p
          })()
        }
      } : undefined

      const countdownMsg = this.pickMessage('countdown')
      await this.countdown.play(this.settingsData.countdown, audioCtx, onPrep, () => this.waitIfPaused(), offset, countdownMsg, signal, (tick) => {
        this.emitBoothStateFull({
          phase: 'countdown',
          currentShot: i + 1,
          totalShots: totalRetakes,
          isRetake: true,
          countdown: tick === 0 ? undefined : tick
        })
      })
      if (signal.aborted || !this.isCapturing) { audioCtx.close(); return }
      
      this.emitBoothStateFull({
        phase: 'taking-photo',
        isRetake: true,
        countdown: undefined
      })

      if (!this.settingsData.disableShutterCue) {
        this.audio.playShutter()
        this.flashWhite().catch(() => {})
      }
      this.showProcessingOverlay()

      let result: { success: boolean; path?: string; error?: string }

      if (this.cameraMode === 'dslr') {
        if (!capturePromise) {
          result = await this.captureDslrShot(false)
        } else {
          result = await capturePromise
        }
        this.hideProcessingOverlay()
      } else {
        this.hideProcessingOverlay()
        result = await this.camera.captureStill()
      }

      if (signal.aborted) { audioCtx.close(); return }

      this.updateCaptureProgress(i + 1)

      if (!result.success) {
        if (this.cameraMode === 'dslr' && (result.error?.includes('not found') || result.error?.includes('disconnect'))) {
          this.showDslrError()
          this.resetInactivityTimer(); this.isCapturing = false
          audioCtx.close()
          return
        } else {
          const errMsg = result.error || 'Unknown error'
          if (this.cameraMode === 'dslr') {
            this.dslrPreview.stop().catch(() => {})
            setTimeout(async () => {
              if (this.isLive) await this.dslrPreview.start()
            }, 1500)
          }
          this.hideCaptureProgress()
          this.pauseBtn.style.display = 'none'
          this.stateDisplay.innerHTML = ''
          const msgEl = this.captureErrorOverlay.querySelector<HTMLParagraphElement>('#capture-error-msg')
          if (msgEl) msgEl.innerHTML = this.formatCaptureError(errMsg)
          this.captureErrorOverlay.style.display = 'flex'
          try { boothSocket?.emit('booth-error', { errorId: 'capture-error', type: 'capture', message: errMsg }) } catch {}
          this.resetInactivityTimer(); this.isCapturing = false
          audioCtx.close()
          return
        }
      }

      if (result.path) {
        this.currentPaths[targetIndex] = result.path
        
        if (this.cameraMode !== 'dslr' && !this.settingsData.disableShutterCue) {
          this.audio.playShutter()
          this.flashWhite().catch(() => {})
        }

        if (this.settingsData.postCapturePreview > 0) {
          await this.showPostCapture(result.path, this.settingsData.postCapturePreview, targetIndex + 1, this.settingsData.photoCount, signal)
        }
      }

      if (i < totalRetakes - 1) {
        if (this.cameraMode === 'dslr') {
          // Liveview stays continuously active through captures — restart only
          // if the frame pump actually died.
          if (!this.dslrPreview.isActive()) {
            const resumeOverlay = this.showConnectingOverlay()
            await this.dslrPreview.start()
            this.dslrPreview.element.style.filter = 'none'
            this.postCaptureEl.style.display = 'none'
            this.postCaptureEl.src = ''
            resumeOverlay.remove()
          }
        }
        
        if (this.settingsData.captureInterval > 0) {
          await this.delayWithCountdown(this.settingsData.captureInterval, 'time-gap', targetIndex + 1, this.settingsData.photoCount, signal)
        }
        if (signal.aborted || !this.isCapturing) { audioCtx.close(); return }
      }
    }

    audioCtx.close()
    await this.uploadAndPreview()
  }

  private async generateThumbnails(paths: string[]): Promise<string[]> {
    const thumbs: string[] = []
    for (const p of paths) {
      try {
        const src = p.startsWith('blob:') || p.startsWith('http') || p.startsWith('file://') ? p : `file://${p}`
        const img = new Image()
        img.src = src
        await new Promise((resolve, reject) => {
          img.onload = resolve
          img.onerror = reject
        })
        const canvas = document.createElement('canvas')
        const maxW = 1920
        let w = img.width
        let h = img.height
        if (w > maxW) {
          h = Math.round((h * maxW) / w)
          w = maxW
        }
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')
        ctx?.drawImage(img, 0, 0, w, h)
        thumbs.push(canvas.toDataURL('image/jpeg', 0.8))
      } catch (e) {
        thumbs.push('') // fallback on error
      }
    }
    return thumbs
  }

  private async uploadAndPreview(options?: { archived?: boolean }) {
    const paths = this.currentPaths
    if (!this.currentSessionId) {
      this.currentSessionId = `session_${Date.now()}`
      this.currentSessionUploaded = false
    }
    const sessionId = this.currentSessionId
    
    const filePaths = paths.filter((p) => !p.startsWith('blob:'))
    const blobBuffers: ArrayBuffer[] = []
    for (const p of paths) {
      if (p.startsWith('blob:')) {
        try {
          const res = await fetch(p)
          blobBuffers.push(await res.arrayBuffer())
        } catch {}
      }
    }

    // Stop liveview before switching to preview screen.
    if (this.cameraMode === 'dslr') {
      await this.dslrPreview.stop()
    }

    this.hideCaptureProgress()
    this.pauseBtn.style.display = 'none'
    this.resetInactivityTimer(); this.isCapturing = false
    this.resetInactivityTimer(); this._state = 'preview'
    const thumbnails = await this.generateThumbnails(paths)
    this.emitBoothStateFull({ phase: 'post-session', sessionPhotoPaths: paths, sessionThumbnails: thumbnails, isRetake: undefined, retakeIndices: [] })
    
    if (!options?.archived) {
      this.photoPreview.show(paths, null, this.settingsData.serverUrl, this.settingsData.otp, sessionId, this.sessionMessages.postSession)
      this.photoPreview.updateProgress(0, 'Preparing...')
      this.previewWindow.style.display = 'none'
      this.statusBar.style.display = 'none'
    }
    
    this.camera.stop()
    this.webcamPreview.srcObject = null

    // Background upload
    const uploadResult = await window.snapsync?.uploadPhotos({
      sessionId,
      imagePaths: filePaths,
      imageBuffers: blobBuffers.length > 0 ? blobBuffers : undefined,
      photoCount: paths.length,
      shareTitle: this.sessionMessages.shareTitle,
      archived: options?.archived
    } as any)

    if (uploadResult?.queued) {
      this.offlineIndicator.setQueueDepth(1)
    }
  }

  /**
   * Fire the DSLR shutter for one shot — liveview stays continuously active.
   *
   * Verified on EOS 80D (EDSDK): TakePicture succeeds while the EVF stream is
   * running; frames pause for ~2 frames around the shutter and resume ~50 ms
   * later. Stopping/restarting liveview around each shot is what caused the
   * multi-second "freeze" — each restart needs up to 5 stop/start cycles
   * before frames actually flow on this camera.
   *
   * Sequence:
   *  1. Call capture-photo IPC → main fires the shutter (liveview untouched)
   *  2. Show "Processing…" overlay while waiting
   *  3. Return result
   */
  private async prepDslrCapture(): Promise<void> {
    // Kept for shutterOffsetDelay early-launch parity. Liveview now stays up
    // through capture, so there is nothing to stop here — main-side camera
    // state (validated liveview) is left as-is.
    console.log('[BoothApp] prepDslrCapture() — liveview stays active; nothing to stop')
    this.dslrPreview.element.style.filter = 'none'
  }

  private async captureDslrShot(prepDone = false): Promise<{ success: boolean; path?: string; error?: string }> {
    this.showProcessingOverlay()

    // prepDone previously meant "liveview already stopped by prepDslrCapture".
    // Liveview now stays active through capture, so there is nothing extra to
    // do — the parameter is kept so call sites stay unchanged.
    void prepDone

    console.log('[BoothApp] captureDslrShot() — calling capture-photo IPC...')
    const capturePromise = window.snapsync?.capture({ liveviewStopped: false })

    // If the IPC bridge is unavailable, bail immediately — no false flash/sound.
    if (!capturePromise) {
      console.error('[BoothApp] captureDslrShot() — IPC bridge unavailable')
      this.hideProcessingOverlay()
      return { success: false, error: 'IPC bridge unavailable' }
    }

    // Play shutter sound + flash without arbitrary delay
    if (!this.settingsData.disableShutterCue) {
      this.audio.playShutter()
      this.flashWhite().catch(() => {})
    }

    const result = await capturePromise
    console.log('[BoothApp] captureDslrShot() — capture result:', JSON.stringify(result))

    this.hideProcessingOverlay()

    if (!result) return { success: false, error: 'Capture returned no result' }

    return result
  }

  private processingOverlay: HTMLDivElement | null = null

  private showProcessingOverlay() {
    if (!this.processingOverlay) {
      this.processingOverlay = document.createElement('div')
      Object.assign(this.processingOverlay.style, {
        position: 'absolute', inset: '0', zIndex: '55',
        background: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        flexDirection: 'column',
      })
      this.processingOverlay.innerHTML = `
        <div style="width: 28px; height: 28px; border: 3px solid rgba(255,255,255,0.2); border-top-color: var(--color-accent); border-radius: 50%; animation: spin 1s linear infinite; will-change: transform; transform: translateZ(0); box-sizing: border-box;"></div>
        <div style="margin-top: 1rem; font-size: 1rem; opacity: 0.85;">Processing…</div>
      `
    }
    // Ensure it's parented to previewBox (handles stale refs from hot-reloads)
    if (this.processingOverlay.parentElement !== this.previewBox) {
      this.previewBox.appendChild(this.processingOverlay)
    }
    this.processingOverlay.style.display = 'flex'
  }

  private hideProcessingOverlay() {
    if (this.processingOverlay) {
      this.processingOverlay.style.display = 'none'
    }
  }

  private showErrorOverlay(title: string, message: string, type: 'error') {
    const overlay = document.createElement('div')
    overlay.style.cssText = `
      position: absolute; inset: 0; zIndex: 100;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      background: rgba(0,0,0,0.8); text-align: center; padding: 2rem;
    `
    overlay.innerHTML = `
      <div style="font-size: 1.5rem; font-weight: bold; margin-bottom: 1rem; color: var(--color-error);">${title}</div>
      <div style="font-size: 1.1rem; color: var(--color-accent); max-width: 80%;">${message}</div>
    `
    this.previewBox.appendChild(overlay)
  }

  // -------------------------------------------------------------------------
  // reset (retake)
  // -------------------------------------------------------------------------

  private async reset() {
    this.resetInactivityTimer(); this.isCapturing = false
    this._state = 'live'
    this.resetInactivityTimer()
    this.emitBoothStateFull()
    this.captureBtn.style.visibility = 'visible'
    this.photoPreview.hide()
    this.previewWindow.style.display = 'flex'
    this.statusBar.style.display = 'flex'
    this.stateDisplay.textContent = ''

    if (this.cameraMode === 'dslr') {
      await this.startDslrPreview()
    } else {
      const stream = await this.camera.startWebcam(this.settingsData.cameraDeviceId)
      if (stream) {
        this.webcamPreview.srcObject = stream
        await this.webcamPreview.play()
        const track = stream.getVideoTracks()[0]
        const settings = track.getSettings()
        if (settings.width && settings.height) {
          this.previewBox.style.aspectRatio = `${settings.width} / ${settings.height}`
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // Visual effects
  // -------------------------------------------------------------------------

  private async flashWhite() {
    if (this.settingsData.disableShutterCue) return
    this.flashOverlay.style.transition = 'none'
    this.flashOverlay.style.opacity = '1'
    await new Promise(r => requestAnimationFrame(r))
    this.flashOverlay.style.transition = 'opacity 200ms ease-out'
    this.flashOverlay.style.opacity = '0'
    await this.delay(250)
  }

  private async showPostCapture(path: string, duration: number, currentShot: number, totalShots: number, signal?: AbortSignal) {
    const src = path.startsWith('blob:') || path.startsWith('http') || path.startsWith('file://') ? path : `file://${path}`
    this.postCaptureEl.src = src
    this.postCaptureEl.style.transform = this.settingsData.mirrorLivePreview ? 'scaleX(-1)' : 'none'
    this.postCaptureEl.style.display = 'block'

    if (this.cameraMode === 'dslr') {
      await this.delayWithCountdown(duration, 'post-photo-preview', currentShot, totalShots, signal)
      // Keep the taken photo frozen until the live preview stream resumes
      // (the between-shots code hides postCaptureEl when the first frame arrives)
      return
    }

    this.webcamPreview.style.opacity = '0'
    await this.delayWithCountdown(duration, 'post-photo-preview', currentShot, totalShots, signal)
    this.webcamPreview.style.opacity = '1'
    this.postCaptureEl.style.display = 'none'
    this.postCaptureEl.src = ''
  }

  private delay(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms))
  }

  private async delayWithCountdown(
    seconds: number, 
    phase: 'post-photo-preview' | 'time-gap',
    currentShot: number,
    totalShots: number,
    signal?: AbortSignal
  ): Promise<void> {
    for (let i = seconds; i > 0; i--) {
      if (signal?.aborted) return
      this.emitBoothStateFull({
        phase: phase === 'time-gap' ? 'countdown' : phase,
        currentShot,
        totalShots,
        countdown: i
      })
      await this.delay(1000)
    }
    this.emitBoothStateFull({ countdown: undefined })
  }

  private updateUploadStatusBar(data: { pending: number; failed: number; jobs?: any[] }) {
    if (!this.uploadStatusBar) return
    const total = data.pending + data.failed
    if (total === 0) {
      this.uploadStatusBar.style.display = 'none'
      this.uploadStatusBar.classList.remove('has-failed')
      return
    }
    this.uploadStatusBar.style.display = 'flex'
    if (data.failed > 0) {
      this.uploadStatusBar.classList.add('has-failed')
    } else {
      this.uploadStatusBar.classList.remove('has-failed')
    }
    const parts: string[] = []
    if (data.pending > 0) parts.push(`↑ ${data.pending} uploading`)
    if (data.failed > 0) parts.push(`⚠ ${data.failed} failed — open Settings to retry`)
    this.uploadStatusBar.textContent = parts.join('  ·  ')
  }
}