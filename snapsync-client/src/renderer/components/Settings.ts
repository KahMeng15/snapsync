import { io, Socket } from 'socket.io-client'
import { createButton, createInput, createModal, createSpinner, createStatusBadge } from "../utils/UIKit.js"
import { formatDateTime } from "../utils/dateFormat.js"
import { computeSheetLayout, renderSheet } from "../utils/printLayout.js"
import { composeFrame, FrameConfig } from "../utils/frameCompositor.js"

export let boothSocket: Socket | null = null

export function connectBoothSocket(serverUrl: string, otp: string) {
  if (boothSocket?.connected) {
    boothSocket.disconnect()
  }

  // Socket.IO's first argument is treated as the server origin (+ optional namespace).
  // If serverUrl contains a pathname (e.g. https://host/snapsync-test/),
  // passing it directly makes Socket.IO use that path as the *namespace*, doubling it up
  // and causing connection failures. We must pass only the origin and put the pathname
  // into the `path` option as the Socket.IO endpoint prefix.
  let socketOrigin = serverUrl
  let path = '/socket.io'
  try {
    const parsedUrl = new URL(serverUrl)
    socketOrigin = parsedUrl.origin
    if (parsedUrl.pathname && parsedUrl.pathname !== '/') {
      path = parsedUrl.pathname.replace(/\/+$/, '') + '/socket.io'
    }
  } catch {}

  boothSocket = io(socketOrigin, {
    auth: { otp },
    path,
    transports: ['websocket', 'polling'],
  })
  boothSocket.on('connect', () => {
    console.log('[booth] WebSocket connected')
    document.dispatchEvent(new CustomEvent('booth-socket-connect'))
  })
  boothSocket.on('disconnect', () => {
    console.log('[booth] WebSocket disconnected')
    document.dispatchEvent(new CustomEvent('booth-socket-disconnect'))
  })
  boothSocket.on('connect_error', (err) => {
    console.error('[booth] WebSocket error:', err.message)
    document.dispatchEvent(new CustomEvent('booth-socket-error'))
  })
  boothSocket.on('booth-command', (cmd: any) => {
    console.log('[booth] Received command via WebSocket:', cmd)
    document.dispatchEvent(new CustomEvent('booth-ws-command', { detail: cmd }))
  })
  boothSocket.on('share-id-ready', (data: any) => {
    console.log('[booth] Received share-id-ready via WebSocket:', data)
    document.dispatchEvent(new CustomEvent('booth-ws-share-id', { detail: data }))
  })
}

export function disconnectBoothSocket() {
  if (boothSocket) {
    boothSocket.disconnect()
    boothSocket = null
    document.dispatchEvent(new CustomEvent('booth-socket-disconnect'))
  }
}

interface BoothSettings {
  photoCount: number
  countdown: number
  captureInterval: number
  postCapturePreview: number
  serverUrl: string
  cameraDeviceId?: string
  audioDeviceId?: string
  otp?: string
  /** 'webcam' (default) | 'dslr' — controls which capture path BoothApp uses */
  cameraMode?: 'webcam' | 'dslr'
  dslrCameraPort?: string | null
  dslrIso?: string
  dslrShutterSpeed?: string
  dslrAperture?: string
  dslrFocusMode?: string
  dslrWhiteBalance?: string
  dslrWhiteBalanceKelvin?: number
  liveviewMode?: 'mjpeg' | 'polling'
  autoPreview?: boolean
  liveviewRetryAttempts?: number
  shutterOffsetDelay?: number
  settingsPasscode?: string
  devSimulationEnabled?: boolean
  devSimulateOffline?: boolean
  devLatencyMs?: number
  inactivityTimeout?: number
  devUploadThrottleKbps?: number
  devPacketLossPercent?: number
  devServerErrorPercent?: number
  devTimeoutPercent?: number
  screenMode?: 'fullscreen' | 'windowed-fullscreen' | 'windowed'
  mirrorLivePreview?: boolean
  mirrorPostSessionPreview?: boolean
  disableShutterCue?: boolean
}

interface MediaDeviceInfo {
  deviceId: string
  label: string
}

export class Settings {
  private overlay: HTMLDivElement
  private visible = false
  public get isVisible() { return this.visible }
  private dirty = false
  private onChange: (settings: BoothSettings) => void
  private settings: BoothSettings = { photoCount: 4, countdown: 5, captureInterval: 1, postCapturePreview: 2, serverUrl: '', cameraMode: 'webcam', dslrIso: 'auto', dslrShutterSpeed: 'auto', dslrAperture: 'auto', dslrFocusMode: 'auto', dslrWhiteBalance: 'auto', dslrWhiteBalanceKelvin: 5200, liveviewMode: 'mjpeg', autoPreview: false, liveviewRetryAttempts: 1, shutterOffsetDelay: 0, inactivityTimeout: 30, screenMode: 'windowed', mirrorLivePreview: false, mirrorPostSessionPreview: false, disableShutterCue: false }
  private smSelect!: HTMLSelectElement
  private serverInput!: HTMLInputElement
  private cameraSelect!: HTMLSelectElement
  private audioSelect!: HTMLSelectElement
  private statusText!: HTMLSpanElement
  private numInputs: HTMLInputElement[] = []
  private strInputs: HTMLInputElement[] = []
  private connectionStatus!: HTMLDivElement
  private passcodeInput!: HTMLInputElement
  private connectedEvent: { name: string; date: string; description: string } | null = null

  private static progressMap: Record<string, any> = {}
  private static progressListenerAdded = false
  // Camera source
  private webcamModeBtn!: HTMLButtonElement
  private dslrModeBtn!: HTMLButtonElement
  private dslrStatusEl!: HTMLDivElement
  private dslrSelectContainer!: HTMLDivElement
  private dslrSelect!: HTMLSelectElement
  private webcamDeviceRow!: HTMLDivElement
  private dslrScanBtn!: HTMLButtonElement
  private dslrKillPtpBtn!: HTMLButtonElement
  private dslrExposureSection!: HTMLDivElement
  private panel!: HTMLDivElement
  private layoutEl!: HTMLDivElement
  private sidebarEl!: HTMLDivElement
  private contentEl!: HTMLDivElement
  private panes: Record<string, HTMLDivElement> = {}
  private activeTab = 'app'
  private devBtn!: HTMLButtonElement
  private headerLogsBtn!: HTMLButtonElement
  private saveBtn!: HTMLButtonElement
  private cardLogsRow!: HTMLDivElement
  private dslrSliderRefs: Array<{ input: HTMLInputElement; display: HTMLSpanElement; choices: string[] }> = []
  private dslrModel = ''
  private mjpegBtn!: HTMLButtonElement
  private pollingBtn!: HTMLButtonElement
  private autoPreviewTrack!: HTMLDivElement
  private autoPreviewThumb!: HTMLDivElement
  private mirrorLiveTrack!: HTMLDivElement
  private mirrorLiveThumb!: HTMLDivElement
  private mirrorPostSessionTrack!: HTMLDivElement
  private mirrorPostSessionThumb!: HTMLDivElement
  private disableShutterCueTrack!: HTMLDivElement
  private disableShutterCueThumb!: HTMLDivElement
  private wbSelect!: HTMLSelectElement
  private wbKelvinRow!: HTMLDivElement
  private wbKelvinInput!: HTMLInputElement
  private wbKelvinDisplay!: HTMLSpanElement
  private whiteBalanceChoices: string[] = []

  constructor(container: HTMLElement, onChange: (settings: BoothSettings) => void) {
    this.onChange = onChange

    if (!Settings.progressListenerAdded) {
      Settings.progressListenerAdded = true
      window.snapsync?.onUploadProgress((data) => {
        Settings.progressMap[data.sessionId] = data
      })
    }


    // Listen for remote config commands
    document.addEventListener('booth-ws-command', async (e: Event) => {
      const cmd = (e as CustomEvent).detail
      if (cmd.type === 'request-config') {
        if (boothSocket?.connected) {
          const liveConfig = await window.snapsync?.getSettings() || this.settings
          boothSocket.emit('booth-config', liveConfig)
        }
      } else if (cmd.type === 'request-printers') {
        window.snapsync?.listPrinters().then((printers) => {
          if (boothSocket?.connected) {
            boothSocket.emit('booth-printers', { printers: printers.map((p: any) => p.name) })
          }
        }).catch(() => {})
      } else if (cmd.type === 'request-printer-options') {
        window.snapsync?.listPrinterOptions(cmd.printerName).then((options) => {
          if (boothSocket?.connected) {
            boothSocket.emit('printer-options', { printerName: cmd.printerName, options: options || [] })
          }
        }).catch(() => {
          if (boothSocket?.connected) {
            boothSocket.emit('printer-options', { printerName: cmd.printerName, options: [] })
          }
        })
      } else if (cmd.type === 'update-config') {
        if (cmd.config) {
          console.log('[booth] Applying remote config update:', cmd.config)
          this.settings = { ...this.settings, ...cmd.config }
          if (window.snapsync) {
            await window.snapsync.saveSettings(this.settings)
          }
          this.refreshFields()
          this.onChange(this.settings)
          if (boothSocket?.connected) {
            boothSocket.emit('booth-config', this.settings) // Ack back
          }
        }
      }
    })

    // Listen for socket status changes to update the UI when visible
    const onSocketEvent = () => {
      if (this.visible) this.refreshConnectionStatus()
      if (boothSocket?.connected && !this.connectedEvent) {
        window.snapsync?.getSettings().then((s) => {
          if (s.otp && !this.connectedEvent) {
            this.settings = { ...this.settings, ...s }
            this.fetchConnectedEvent(s.otp)
          }
        })
      }
    }
    document.addEventListener('booth-socket-connect', onSocketEvent)
    document.addEventListener('booth-socket-disconnect', onSocketEvent)
    document.addEventListener('booth-socket-error', onSocketEvent)

    this.overlay = document.createElement('div')
    this.overlay.style.cssText = `
      position: absolute; inset: 0; background: var(--color-bg);
      display: none; flex-direction: column;
      z-index: 30; pointer-events: all;
    `

    this.panel = document.createElement('div')
    this.panel.style.cssText = `
      background: var(--color-bg); padding: 0;
      width: 100%; box-sizing: border-box;
      flex: 1; display: flex; flex-direction: column; min-height: 0;
    `

    const header = document.createElement('div')
    header.style.cssText = 'display: flex; align-items: center; gap: 0.75rem; padding: 1.25rem 2rem; border-bottom: 1px solid var(--color-border); flex-shrink: 0;'

    const backBtn = document.createElement('button')
    backBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`
    backBtn.style.cssText = `
      background: none; border: none; color: var(--color-text-sub); cursor: pointer;
      padding: 0.25rem; display: flex; align-items: center; border-radius: 6px;
    `
    backBtn.addEventListener('click', () => {
      if (this.dirty) {
        if (!confirm('You have unsaved changes. Discard them?')) return
      }
      this.hide()
    })
    header.appendChild(backBtn)

    const title = document.createElement('h2')
    title.textContent = 'Settings'
    title.style.cssText = 'font-size: 1.25rem; font-weight: 700; margin: 0; flex: 1;'
    header.appendChild(title)

    this.saveBtn = document.createElement('button')
    this.saveBtn.textContent = 'Save'
    this.saveBtn.style.cssText = `
      padding: 0.5rem 1.25rem;
      background: var(--color-accent); color: var(--color-accent-fg); border: none; border-radius: 8px;
      font-size: 0.875rem; font-weight: 600; cursor: pointer;
      flex-shrink: 0;
    `
    this.saveBtn.addEventListener('click', () => {
      this.save()
      this.dirty = false
      this.hide()
    })
    header.appendChild(this.saveBtn)

    // Sidebar footer buttons (kept as members for the exposure popover mode)
    this.headerLogsBtn = document.createElement('button')
    this.headerLogsBtn.textContent = 'App Logs'
    this.headerLogsBtn.style.cssText = `
      width: 100%; padding: 0.5rem 1rem;
      background: transparent; color: var(--color-text-sub); border: 1px solid var(--color-border); border-radius: 8px;
      font-size: 0.8125rem; font-weight: 500; cursor: pointer; flex-shrink: 0;
    `
    this.headerLogsBtn.addEventListener('click', () => this.showLogs())

    this.devBtn = document.createElement('button')
    this.devBtn.textContent = 'Advanced Dev Options'
    this.devBtn.style.cssText = `
      width: 100%; padding: 0.5rem 1rem;
      background: transparent; color: var(--color-text-sub); border: 1px solid var(--color-border); border-radius: 8px;
      font-size: 0.8125rem; font-weight: 500; cursor: pointer; flex-shrink: 0;
    `
    this.devBtn.addEventListener('click', () => this.promptForDevOptions())

    this.cardLogsRow = document.createElement('div')
    this.cardLogsRow.style.cssText = 'margin-top: 1.5rem; padding-top: 1rem; border-top: 1px solid var(--color-border); display: none;'
    const cardLogsBtn = document.createElement('button')
    cardLogsBtn.style.cssText = `
      width: 100%; padding: 0.625rem 1rem;
      background: transparent; color: var(--color-text-sub);
      border: 1px solid var(--color-border); border-radius: 8px;
      font-size: 0.8125rem; font-weight: 500; cursor: pointer;
      display: flex; align-items: center; justify-content: center; gap: 0.5rem;
      transition: all 150ms ease;
    `
    cardLogsBtn.innerHTML = `
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>
      View App Logs
    `
    cardLogsBtn.addEventListener('mouseenter', () => {
      cardLogsBtn.style.borderColor = 'var(--color-text-muted)'
      cardLogsBtn.style.color = 'var(--color-accent)'
    })
    cardLogsBtn.addEventListener('mouseleave', () => {
      cardLogsBtn.style.borderColor = 'var(--color-border)'
      cardLogsBtn.style.color = 'var(--color-text-sub)'
    })
    cardLogsBtn.addEventListener('click', () => this.showLogs())
    this.cardLogsRow.appendChild(cardLogsBtn)


    this.panel.appendChild(header)

    // Sidebar-tab layout: nav on the left, one pane per tab on the right
    this.layoutEl = document.createElement('div')
    this.layoutEl.style.cssText = 'display: flex; flex: 1; min-height: 0;'

    this.sidebarEl = document.createElement('nav') as HTMLDivElement
    this.sidebarEl.style.cssText = `
      width: 200px; flex-shrink: 0; background: var(--color-bg);
      border-right: 1px solid var(--color-border); padding: 1rem 0.75rem;
      display: flex; flex-direction: column; gap: 0.25rem;
    `

    this.contentEl = document.createElement('div')
    this.contentEl.style.cssText = `
      flex: 1; overflow-y: auto; padding: 2rem;
      display: flex; justify-content: center;
    `

    const contentInner = document.createElement('div')
    contentInner.style.cssText = 'width: 100%; max-width: 640px; display: flex; flex-direction: column; gap: 1rem; padding-bottom: 4rem;'
    this.contentEl.appendChild(contentInner)

    // Tab definitions — each pane hosts its sections
    const tabDefs: { id: string; label: string; icon: string }[] = [
      { id: 'app', label: 'App', icon: 'M4 4h16v16H4zM4 9h16M9 20v-7' },
      { id: 'event', label: 'Event', icon: 'M12 2 2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5' },
      { id: 'camera', label: 'Camera', icon: 'M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z M12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z' },
      { id: 'capture', label: 'Capture', icon: 'M23 7l-7 5 7 5V7z M14 5H3a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2z' },
      { id: 'print', label: 'Print', icon: 'M6 9V2h12v7 M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2 M6 14h12v8H6z' },
      { id: 'uploads', label: 'Uploads', icon: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4 M17 8l-5-5-5 5 M12 3v12' },
    ]

    for (const def of tabDefs) {
      const pane = document.createElement('div')
      pane.style.cssText = 'display: none; flex-direction: column; gap: 1rem; width: 100%;'
      contentInner.appendChild(pane)
      this.panes[def.id] = pane

      const navBtn = document.createElement('button')
      navBtn.style.cssText = `
        display: flex; align-items: center; gap: 0.625rem;
        padding: 0.5rem 0.75rem; border: none;
        background: transparent; color: var(--color-text-sub); font-size: 0.875rem; font-weight: 500;
        cursor: pointer; text-align: left; transition: background 150ms, color 150ms;
      `
      navBtn.innerHTML = `
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink: 0;"><path d="${def.icon}"/></svg>
        <span>${def.label}</span>
      `
      navBtn.addEventListener('mouseenter', () => {
        if (this.activeTab !== def.id) navBtn.style.color = 'var(--color-text-sub)'
      })
      navBtn.addEventListener('mouseleave', () => {
        if (this.activeTab !== def.id) navBtn.style.color = 'var(--color-text-sub)'
      })
      navBtn.addEventListener('click', () => this.switchTab(def.id))
      this.sidebarEl.appendChild(navBtn)
    }

    // Sidebar footer: logs + dev options, pinned to bottom
    const footer = document.createElement('div')
    footer.style.cssText = 'margin-top: auto; display: flex; flex-direction: column; gap: 0.5rem; padding-top: 1rem; border-top: 1px solid var(--color-border);'
    footer.appendChild(this.headerLogsBtn)
    footer.appendChild(this.devBtn)
    this.sidebarEl.appendChild(footer)

    this.layoutEl.appendChild(this.sidebarEl)
    this.layoutEl.appendChild(this.contentEl)
    this.panel.appendChild(this.layoutEl)

    // Build sections into their panes
    const appSection = this.createAppSection()
    appSection.style.borderBottom = 'none'
    this.panes.app.appendChild(appSection)
    const passcodeSection = this.createPasscodeSection()
    passcodeSection.style.borderBottom = 'none'
    this.panes.app.appendChild(passcodeSection)

    const serverSection = this.createServerSection()
    serverSection.style.borderBottom = 'none'
    this.panes.event.appendChild(serverSection)
    const otpSection = this.createOtpSection()
    otpSection.style.borderBottom = 'none'
    this.panes.event.appendChild(otpSection)
    this.panes.event.appendChild(this.createConnectionCard())

    this.panes.camera.appendChild(this.createCameraPane())

    this.panes.capture.appendChild(this.createCapturePane())

    this.panes.print.appendChild(this.createPrintSection())

    this.panes.uploads.appendChild(this.createQueueSection())

    this.switchTab('app')

    this.overlay.appendChild(this.panel)
    container.appendChild(this.overlay)
  }

  private switchTab(id: string) {
    this.activeTab = id
    for (const [tabId, pane] of Object.entries(this.panes)) {
      pane.style.display = tabId === id ? 'flex' : 'none'
    }
    const buttons = this.sidebarEl.querySelectorAll<HTMLButtonElement>('nav button')
    buttons.forEach((btn, i) => {
      const defIds = ['app', 'event', 'camera', 'capture', 'print', 'uploads']
      const isActive = defIds[i] === id
      btn.style.background = isActive ? 'var(--color-surface)' : 'transparent'
      btn.style.color = isActive ? 'var(--color-accent)' : 'var(--color-text-sub)'
      btn.style.boxShadow = isActive ? 'inset 2px 0 0 var(--color-accent)' : 'none'
    })
  }

  // -------------------------------------------------------------------------
  // Pane builders — each returns a wrapped group of existing sections
  // -------------------------------------------------------------------------

  private createConnectionCard(): HTMLDivElement {
    const wrap = document.createElement('div')
    this.connectionStatus = document.createElement('div')
    this.connectionStatus.style.cssText = 'font-size: 0.75rem; display: flex; align-items: center; gap: 0.375rem; width: 100%;'
    wrap.appendChild(this.connectionStatus)
    return wrap
  }

  private createCameraPane(): HTMLDivElement {
    const pane = document.createElement('div')
    pane.style.cssText = 'display: flex; flex-direction: column; gap: 1rem;'

    const cameraSourceSection = this.createCameraSourceSection()
    cameraSourceSection.style.borderBottom = 'none'
    pane.appendChild(cameraSourceSection)

    const devicesSection = this.createDevicesSection()
    devicesSection.style.borderBottom = 'none'
    pane.appendChild(devicesSection)

    this.dslrExposureSection = document.createElement('div')
    this.dslrExposureSection.style.cssText = 'display: flex; flex-direction: column; gap: 1rem;'

    const dslrTitle = document.createElement('h3')
    dslrTitle.textContent = 'DSLR Exposure'
    dslrTitle.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0; text-transform: uppercase; letter-spacing: 0.05em;'
    this.dslrExposureSection.appendChild(dslrTitle)

    const isoChoices = ['auto', '100', '200', '400', '800', '1600', '3200', '6400']
    const shutterChoices = ['auto', '1/30', '1/40', '1/50', '1/60', '1/80', '1/100', '1/125', '1/160', '1/200', '1/250', '1/320', '1/400', '1/500', '1/640', '1/800']
    const apertureChoices = ['auto', '2.8', '4', '4.5', '5', '5.6', '6.3', '7.1', '8', '9', '10', '11']
    const createChoiceSlider = (labelStr: string, current: string, choices: string[], onChange: (v: string) => void, altBg: boolean) => {
      const row = document.createElement('div')
      row.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: 0.75rem 1rem; background: ${altBg ? 'var(--color-surface)' : 'var(--color-surface-alt)'}; border-bottom: 1px solid var(--color-border);`
      const label = document.createElement('label')
      label.textContent = labelStr
      label.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; min-width: 100px;'
      row.appendChild(label)

      const wrapper = document.createElement('div')
      wrapper.style.cssText = 'display: flex; align-items: center; gap: 1rem; flex: 1;'

      const input = document.createElement('input')
      input.type = 'range'
      input.min = '0'
      input.max = String(choices.length - 1)
      const currentIndex = choices.indexOf(current)
      input.value = String(currentIndex >= 0 ? currentIndex : 0)
      input.style.cssText = 'flex: 1;'

      const valDisplay = document.createElement('span')
      valDisplay.style.cssText = 'font-size: 0.875rem; font-weight: 600; color: var(--color-accent); min-width: 80px; text-align: right;'
      valDisplay.textContent = choices[parseInt(input.value)]

      this.dslrSliderRefs.push({ input, display: valDisplay, choices })

      input.addEventListener('input', () => {
        const val = choices[parseInt(input.value)]
        valDisplay.textContent = val
        onChange(val)
      })

      wrapper.appendChild(input)
      wrapper.appendChild(valDisplay)
      row.appendChild(wrapper)
      return row
    }

    const dslrFields = [
      createChoiceSlider('Shutter', this.settings.dslrShutterSpeed || 'auto', shutterChoices, (v) => { this.settings.dslrShutterSpeed = v; this.markDirty() }, false),
      createChoiceSlider('ISO', this.settings.dslrIso || 'auto', isoChoices, (v) => { this.settings.dslrIso = v; this.markDirty() }, true),
      createChoiceSlider('Aperture', this.settings.dslrAperture || 'auto', apertureChoices, (v) => { this.settings.dslrAperture = v; this.markDirty() }, false),
    ]
    const dslrBox = document.createElement('div')
    dslrBox.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;'
    for (const f of dslrFields) dslrBox.appendChild(f)
    dslrFields[dslrFields.length - 1].style.borderBottom = 'none'
    this.dslrExposureSection.appendChild(dslrBox)

    const getWbOptions = () => {
      const opts = this.whiteBalanceChoices.length > 0 ? [...this.whiteBalanceChoices] : ['Auto', 'Daylight', 'Shadow', 'Cloudy', 'Tungsten', 'Fluorescent', 'Flash']
      if (!opts.includes('Custom')) opts.push('Custom')
      return opts
    }

    const populateWbDropdown = () => {
      this.wbSelect.innerHTML = ''
      for (const opt of getWbOptions()) {
        const el = document.createElement('option')
        el.value = opt
        el.textContent = opt
        this.wbSelect.appendChild(el)
      }
      this.wbSelect.value = this.settings.dslrWhiteBalance || 'Auto'
    }

    const wbRow = document.createElement('div')
    wbRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface); align-items: center; justify-content: space-between; margin-top: 0.5rem; border: 1px solid var(--color-border); border-radius: 8px;'
    const wbLabel = document.createElement('label')
    wbLabel.textContent = 'White Balance'
    wbLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    wbRow.appendChild(wbLabel)
    this.wbSelect = document.createElement('select')
    this.wbSelect.style.cssText = 'padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.8125rem; outline: none; cursor: pointer;'
    populateWbDropdown()
    this.wbSelect.addEventListener('change', () => {
      this.settings.dslrWhiteBalance = this.wbSelect.value
      const isCustomWb = this.wbSelect.value === 'Custom' || this.wbSelect.value === 'Color Temperature'
      this.wbKelvinRow.style.display = isCustomWb ? 'flex' : 'none'
      this.markDirty()
    })
    this.strInputs.push(this.wbSelect as any)
    wbRow.appendChild(this.wbSelect)
    this.dslrExposureSection.appendChild(wbRow)

    this.wbKelvinRow = document.createElement('div')
    this.wbKelvinRow.style.cssText = 'display: none; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border: 1px solid var(--color-border); border-radius: 8px; margin-top: 0.375rem;'
    const kelvinLabel = document.createElement('label')
    kelvinLabel.textContent = 'Kelvin'
    kelvinLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; min-width: 60px;'
    this.wbKelvinRow.appendChild(kelvinLabel)

    const kelvinWrapper = document.createElement('div')
    kelvinWrapper.style.cssText = 'display: flex; align-items: center; gap: 0.75rem; flex: 1;'

    this.wbKelvinInput = document.createElement('input')
    this.wbKelvinInput.type = 'range'
    this.wbKelvinInput.min = '2500'
    this.wbKelvinInput.max = '10000'
    this.wbKelvinInput.step = '100'
    this.wbKelvinInput.value = String(this.settings.dslrWhiteBalanceKelvin || 5200)
    this.wbKelvinInput.style.cssText = 'flex: 1;'

    this.wbKelvinDisplay = document.createElement('span')
    this.wbKelvinDisplay.textContent = this.wbKelvinInput.value + 'K'
    this.wbKelvinDisplay.style.cssText = 'font-size: 0.875rem; font-weight: 600; color: var(--color-accent); min-width: 60px; text-align: right;'

    this.wbKelvinInput.addEventListener('input', () => {
      this.wbKelvinDisplay.textContent = this.wbKelvinInput.value + 'K'
      this.settings.dslrWhiteBalanceKelvin = parseInt(this.wbKelvinInput.value, 10)
      this.markDirty()
    })

    kelvinWrapper.appendChild(this.wbKelvinInput)
    kelvinWrapper.appendChild(this.wbKelvinDisplay)
    this.wbKelvinRow.appendChild(kelvinWrapper)
    this.dslrExposureSection.appendChild(this.wbKelvinRow)

    if (this.wbSelect.value === 'Custom' || this.wbSelect.value === 'Color Temperature') this.wbKelvinRow.style.display = 'flex'

    const focusTitle = document.createElement('h3')
    focusTitle.textContent = 'Focus'
    focusTitle.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0; text-transform: uppercase; letter-spacing: 0.05em;'
    this.dslrExposureSection.appendChild(focusTitle)

    const focusBox = document.createElement('div')
    focusBox.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;'

    const focusRow = document.createElement('div')
    focusRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between;'

    const focusLabel = document.createElement('label')
    focusLabel.textContent = 'Focus Mode'
    focusLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    focusRow.appendChild(focusLabel)

    const focusToggle = document.createElement('div')
    focusToggle.style.cssText = 'display: flex; border: 1px solid var(--color-border); border-radius: 6px; overflow: hidden;'

    const afBtn = document.createElement('button')
    afBtn.textContent = 'Auto (AF)'
    const mfBtn = document.createElement('button')
    mfBtn.textContent = 'Manual (MF)'

    const focusMode = this.settings.dslrFocusMode || 'auto'
    const applyFocusStyle = (mode: string) => {
      afBtn.style.cssText = `padding: 0.375rem 0.75rem; font-size: 0.75rem; font-weight: 600; border: none; cursor: pointer; ${mode === 'auto' ? 'background: var(--color-accent); color: var(--color-accent-fg);' : 'background: var(--color-surface); color: var(--color-text-sub);'}`
      mfBtn.style.cssText = `padding: 0.375rem 0.75rem; font-size: 0.75rem; font-weight: 600; border: none; cursor: pointer; ${mode === 'manual' ? 'background: var(--color-accent); color: var(--color-accent-fg);' : 'background: var(--color-surface); color: var(--color-text-sub);'}`
    }
    applyFocusStyle(focusMode)

    afBtn.addEventListener('click', () => { this.settings.dslrFocusMode = 'auto'; applyFocusStyle('auto'); this.markDirty() })
    mfBtn.addEventListener('click', () => { this.settings.dslrFocusMode = 'manual'; applyFocusStyle('manual'); this.markDirty() })

    focusToggle.appendChild(afBtn)
    focusToggle.appendChild(mfBtn)
    focusRow.appendChild(focusToggle)
    focusBox.appendChild(focusRow)
    this.dslrExposureSection.appendChild(focusBox)
    pane.appendChild(this.dslrExposureSection)
    return pane
  }

  private createCapturePane(): HTMLDivElement {
    const pane = document.createElement('div')
    pane.style.cssText = 'display: flex; flex-direction: column; gap: 1rem;'

    const captureTitle = document.createElement('h3')
    captureTitle.textContent = 'Capture'
    captureTitle.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0; text-transform: uppercase; letter-spacing: 0.05em;'
    pane.appendChild(captureTitle)

    const fields = [
      this.createField('Photos per session', 1, 4, this.settings.photoCount, (v) => { this.settings.photoCount = v; this.markDirty() }, false),
      this.createField('Countdown (seconds)', 0, 10, this.settings.countdown, (v) => { this.settings.countdown = v; this.markDirty() }, true),
      this.createField('Interval (seconds)', 0, 5, this.settings.captureInterval, (v) => { this.settings.captureInterval = v; this.markDirty() }, false),
      this.createField('Preview (seconds)', 1, 5, this.settings.postCapturePreview, (v) => { this.settings.postCapturePreview = v; this.markDirty() }, true),
      this.createFloatField('Shutter offset (s)', 0, 10, 0.1, this.settings.shutterOffsetDelay || 0, (v) => { this.settings.shutterOffsetDelay = v; this.markDirty() }, false),
    ]
    const settingsBox = document.createElement('div')
    settingsBox.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;'
    for (const f of fields) settingsBox.appendChild(f)

    const shutterCueRow = document.createElement('div')
    shutterCueRow.style.cssText = 'display: flex; padding: 0.5rem 0.75rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between;'

    const shutterCueLabel = document.createElement('label')
    shutterCueLabel.textContent = 'Disable shutter cue'
    shutterCueLabel.title = 'Disable screen flash and shutter audio cue during capture'
    shutterCueLabel.style.cssText = 'font-size: 0.8125rem; color: var(--color-text-sub); font-weight: 500; cursor: pointer;'
    shutterCueRow.appendChild(shutterCueLabel)

    this.disableShutterCueTrack = document.createElement('div')
    this.disableShutterCueThumb = document.createElement('div')
    const applyDisableShutterCue = (on: boolean) => {
      this.disableShutterCueTrack.style.cssText = `position: relative; width: 44px; height: 24px; border-radius: 12px; cursor: pointer; transition: background 150ms; flex-shrink: 0; background: ${on ? 'var(--color-accent)' : 'var(--color-border)'};`
      this.disableShutterCueThumb.style.cssText = `position: absolute; top: 3px; left: ${on ? '23px' : '3px'}; width: 18px; height: 18px; border-radius: 50%; background: ${on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'}; transition: left 150ms;`
    }
    applyDisableShutterCue(!!this.settings.disableShutterCue)
    this.disableShutterCueTrack.appendChild(this.disableShutterCueThumb)
    const toggleDisableShutterCue = () => {
      this.settings.disableShutterCue = !this.settings.disableShutterCue
      applyDisableShutterCue(!!this.settings.disableShutterCue)
      this.markDirty()
    }
    this.disableShutterCueTrack.addEventListener('click', toggleDisableShutterCue)
    shutterCueLabel.addEventListener('click', toggleDisableShutterCue)
    shutterCueRow.appendChild(this.disableShutterCueTrack)
    settingsBox.appendChild(shutterCueRow)

    pane.appendChild(settingsBox)

    const lvTitle = document.createElement('h3')
    lvTitle.textContent = 'Preview'
    lvTitle.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0; text-transform: uppercase; letter-spacing: 0.05em;'
    pane.appendChild(lvTitle)

    const lvDesc = document.createElement('p')
    lvDesc.textContent = 'MJPEG: smooth 30fps preview (settings apply with brief pause). Polling: lower ~3fps (settings update without interruption).'
    lvDesc.style.cssText = 'font-size: 0.75rem; color: var(--color-text-muted); margin: 0 0 0.5rem; line-height: 1.4;'
    pane.appendChild(lvDesc)

    const liveviewBox = document.createElement('div')
    liveviewBox.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;'

    const lvRow = document.createElement('div')
    lvRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between;'

    const lvLabel = document.createElement('label')
    lvLabel.textContent = 'Liveview Mode'
    lvLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    lvRow.appendChild(lvLabel)

    const lvToggle = document.createElement('div')
    lvToggle.style.cssText = 'display: flex; border: 1px solid var(--color-border); border-radius: 6px; overflow: hidden;'

    this.mjpegBtn = document.createElement('button')
    this.mjpegBtn.textContent = 'MJPEG'
    this.pollingBtn = document.createElement('button')
    this.pollingBtn.textContent = 'Polling'

    this.refreshLvToggle()

    this.mjpegBtn.addEventListener('click', () => { this.settings.liveviewMode = 'mjpeg'; this.refreshLvToggle(); this.markDirty() })
    this.pollingBtn.addEventListener('click', () => {
      if (this.dslrModel.toLowerCase().includes('canon')) return
      this.settings.liveviewMode = 'polling'; this.refreshLvToggle(); this.markDirty()
    })

    lvToggle.appendChild(this.mjpegBtn)
    lvToggle.appendChild(this.pollingBtn)
    lvRow.appendChild(lvToggle)
    liveviewBox.appendChild(lvRow)

    const autoPreviewRow = document.createElement('div')
    autoPreviewRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);'

    const autoPreviewLabel = document.createElement('label')
    autoPreviewLabel.textContent = 'Auto exposure during preview'
    autoPreviewLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; cursor: pointer;'
    autoPreviewRow.appendChild(autoPreviewLabel)

    this.autoPreviewTrack = document.createElement('div')
    this.autoPreviewThumb = document.createElement('div')
    const applyToggle = (on: boolean) => {
      this.autoPreviewTrack.style.cssText = `position: relative; width: 44px; height: 24px; border-radius: 12px; cursor: pointer; transition: background 150ms; flex-shrink: 0; background: ${on ? 'var(--color-accent)' : 'var(--color-border)'};`
      this.autoPreviewThumb.style.cssText = `position: absolute; top: 3px; left: ${on ? '23px' : '3px'}; width: 18px; height: 18px; border-radius: 50%; background: ${on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'}; transition: left 150ms;`
    }
    applyToggle(!!this.settings.autoPreview)
    this.autoPreviewTrack.appendChild(this.autoPreviewThumb)
    this.autoPreviewTrack.addEventListener('click', () => {
      this.settings.autoPreview = !this.settings.autoPreview
      applyToggle(!!this.settings.autoPreview)
      this.markDirty()
    })
    autoPreviewRow.appendChild(this.autoPreviewTrack)
    liveviewBox.appendChild(autoPreviewRow)

    const retryRow = document.createElement('div')
    retryRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);'

    const retryLabel = document.createElement('label')
    retryLabel.textContent = 'Liveview retry attempts'
    retryLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    retryRow.appendChild(retryLabel)

    const retryInput = document.createElement('input')
    retryInput.type = 'number'
    retryInput.min = '1'
    retryInput.max = '10'
    retryInput.value = String(this.settings.liveviewRetryAttempts || 1)
    retryInput.style.cssText = `
      width: 60px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600;
      outline: none; text-align: center; box-sizing: border-box;
    `
    retryInput.addEventListener('focus', () => { retryInput.style.borderColor = 'var(--color-text-muted)'; retryInput.style.boxShadow = '0 0 0 1px var(--color-text-muted)' })
    retryInput.addEventListener('blur', () => { retryInput.style.borderColor = 'var(--color-border)'; retryInput.style.boxShadow = 'none' })
    retryInput.addEventListener('change', () => {
      let val = parseInt(retryInput.value, 10)
      if (isNaN(val)) val = 1
      val = Math.max(1, Math.min(10, val))
      retryInput.value = String(val)
      this.settings.liveviewRetryAttempts = val
      this.markDirty()
    })
    this.numInputs.push(retryInput)
    retryRow.appendChild(retryInput)

    liveviewBox.appendChild(retryRow)

    const mirrorLiveRow = document.createElement('div')
    mirrorLiveRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);'

    const mirrorLiveLabel = document.createElement('label')
    mirrorLiveLabel.textContent = 'Mirror live preview'
    mirrorLiveLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; cursor: pointer;'
    mirrorLiveRow.appendChild(mirrorLiveLabel)

    this.mirrorLiveTrack = document.createElement('div')
    this.mirrorLiveThumb = document.createElement('div')
    const applyMirrorLive = (on: boolean) => {
      this.mirrorLiveTrack.style.cssText = `position: relative; width: 44px; height: 24px; border-radius: 12px; cursor: pointer; transition: background 150ms; flex-shrink: 0; background: ${on ? 'var(--color-accent)' : 'var(--color-border)'};`
      this.mirrorLiveThumb.style.cssText = `position: absolute; top: 3px; left: ${on ? '23px' : '3px'}; width: 18px; height: 18px; border-radius: 50%; background: ${on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'}; transition: left 150ms;`
    }
    applyMirrorLive(!!this.settings.mirrorLivePreview)
    this.mirrorLiveTrack.appendChild(this.mirrorLiveThumb)
    const toggleMirrorLive = () => {
      this.settings.mirrorLivePreview = !this.settings.mirrorLivePreview
      applyMirrorLive(!!this.settings.mirrorLivePreview)
      this.markDirty()
    }
    this.mirrorLiveTrack.addEventListener('click', toggleMirrorLive)
    mirrorLiveLabel.addEventListener('click', toggleMirrorLive)
    mirrorLiveRow.appendChild(this.mirrorLiveTrack)
    liveviewBox.appendChild(mirrorLiveRow)

    const mirrorPostSessionRow = document.createElement('div')
    mirrorPostSessionRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);'

    const mirrorPostSessionLabel = document.createElement('label')
    mirrorPostSessionLabel.textContent = 'Mirror post-session preview'
    mirrorPostSessionLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; cursor: pointer;'
    mirrorPostSessionRow.appendChild(mirrorPostSessionLabel)

    this.mirrorPostSessionTrack = document.createElement('div')
    this.mirrorPostSessionThumb = document.createElement('div')
    const applyMirrorPostSession = (on: boolean) => {
      this.mirrorPostSessionTrack.style.cssText = `position: relative; width: 44px; height: 24px; border-radius: 12px; cursor: pointer; transition: background 150ms; flex-shrink: 0; background: ${on ? 'var(--color-accent)' : 'var(--color-border)'};`
      this.mirrorPostSessionThumb.style.cssText = `position: absolute; top: 3px; left: ${on ? '23px' : '3px'}; width: 18px; height: 18px; border-radius: 50%; background: ${on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'}; transition: left 150ms;`
    }
    applyMirrorPostSession(!!this.settings.mirrorPostSessionPreview)
    this.mirrorPostSessionTrack.appendChild(this.mirrorPostSessionThumb)
    const toggleMirrorPostSession = () => {
      this.settings.mirrorPostSessionPreview = !this.settings.mirrorPostSessionPreview
      applyMirrorPostSession(!!this.settings.mirrorPostSessionPreview)
      this.markDirty()
    }
    this.mirrorPostSessionTrack.addEventListener('click', toggleMirrorPostSession)
    mirrorPostSessionLabel.addEventListener('click', toggleMirrorPostSession)
    mirrorPostSessionRow.appendChild(this.mirrorPostSessionTrack)
    liveviewBox.appendChild(mirrorPostSessionRow)

    pane.appendChild(liveviewBox)

    return pane
  }

  private createPrintSection(): HTMLDivElement {
    const ps: any = (this.settings as any).printSettings || {}

    const section = document.createElement('div')
    const title = document.createElement('h3')
    title.textContent = 'Printing'
    title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0 0 0.5rem; text-transform: uppercase; letter-spacing: 0.05em;'
    section.appendChild(title)

    const box = document.createElement('div')
    box.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;'

    const mkToggleRow = (label: string, value: boolean, onChange: (on: boolean) => void, altBg: boolean) => {
      const row = document.createElement('div')
      row.style.cssText = `display: flex; padding: 0.75rem 1rem; background: ${altBg ? 'var(--color-surface)' : 'var(--color-surface-alt)'}; align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);`
      const lbl = document.createElement('label')
      lbl.textContent = label
      lbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; cursor: pointer;'
      row.appendChild(lbl)
      const track = document.createElement('div')
      const thumb = document.createElement('div')
      const apply = (on: boolean) => {
        track.style.cssText = `position: relative; width: 44px; height: 24px; border-radius: 12px; cursor: pointer; transition: background 150ms; flex-shrink: 0; background: ${on ? 'var(--color-accent)' : 'var(--color-border)'};`
        thumb.style.cssText = `position: absolute; top: 3px; left: ${on ? '23px' : '3px'}; width: 18px; height: 18px; border-radius: 50%; background: ${on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'}; transition: left 150ms;`
      }
      apply(value)
      track.appendChild(thumb)
      const toggle = () => { onChange(!value); apply(!value); this.markDirty() }
      track.addEventListener('click', toggle)
      lbl.addEventListener('click', toggle)
      row.appendChild(track)
      return row
    }

    const mkSelectRow = (label: string, options: { value: string; label: string }[], current: string, onChange: (v: string) => void, altBg: boolean) => {
      const row = document.createElement('div')
      row.style.cssText = `display: flex; padding: 0.75rem 1rem; background: ${altBg ? 'var(--color-surface)' : 'var(--color-surface-alt)'}; align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);`
      const lbl = document.createElement('label')
      lbl.textContent = label
      lbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
      row.appendChild(lbl)
      const select = document.createElement('select')
      select.style.cssText = 'padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.8125rem; outline: none; cursor: pointer; max-width: 55%;'
      for (const opt of options) {
        const el = document.createElement('option')
        el.value = opt.value
        el.textContent = opt.label
        select.appendChild(el)
      }
      select.value = current
      select.addEventListener('change', () => { onChange(select.value); this.markDirty() })
      row.appendChild(select)
      return row
    }

    // Enable printing
    box.appendChild(mkToggleRow('Enable printing', !!ps.enabled, (on) => { ps.enabled = on }, false))

    // Auto-print after upload
    box.appendChild(mkToggleRow('Auto-print after upload', !!ps.autoPrint, (on) => { ps.autoPrint = on }, true))

    // Printer selection
    const printerRow = mkSelectRow('Printer', [{ value: '__default__', label: 'System default' }], ps.printerName || '__default__', (v) => {
      ps.printerMode = v === '__default__' ? 'default' : 'named'
      if (v !== '__default__') ps.printerName = v
      else ps.printerName = undefined
    }, false)
    box.appendChild(printerRow)

    // Image scaling (fit / fill / actual / custom %)
    const scaling = ps.scaling ?? { mode: 'fit', customPercent: 100 }
    box.appendChild(mkSelectRow('Image scaling', [
      { value: 'fit', label: 'Fit (letterbox)' },
      { value: 'fill', label: 'Fill (crop)' },
      { value: 'actual', label: 'Actual size (300 dpi)' },
      { value: 'custom', label: 'Custom %' },
    ], scaling.mode || 'fit', (v) => {
      ps.scaling = { ...scaling, mode: v as any }
      ps.scaling.customPercent = v === 'custom' ? (scaling.customPercent ?? 100) : undefined
      this.markDirty()
      refreshPreview()
    }, true))

    // Custom scaling percent (visible only for custom mode)
    const customScaleRow = document.createElement('div')
    customScaleRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border);' + (scaling.mode === 'custom' ? '' : ' display: none;')
    const csLabel = document.createElement('label')
    csLabel.textContent = 'Custom scale %'
    csLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    customScaleRow.appendChild(csLabel)
    const csInput = document.createElement('input')
    csInput.type = 'number'
    csInput.min = '10'
    csInput.max = '200'
    csInput.value = String(scaling.customPercent ?? 100)
    csInput.style.cssText = 'width: 60px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600; outline: none; text-align: center; box-sizing: border-box;'
    csInput.addEventListener('change', () => {
      let val = parseInt(csInput.value, 10)
      if (isNaN(val)) val = 100
      val = Math.max(10, Math.min(200, val))
      csInput.value = String(val)
      ps.scaling = { ...(ps.scaling ?? { mode: 'custom' }), mode: 'custom', customPercent: val }
      this.markDirty()
      refreshPreview()
    })
    customScaleRow.appendChild(csInput)
    box.appendChild(customScaleRow)

    // Border: width (mm) + color. 0 = no border. Uniform around each image.
    const border = ps.border ?? { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0, color: 'white' }
    const borderRow = document.createElement('div')
    borderRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border); gap: 0.75rem;'
    const bLbl = document.createElement('label')
    bLbl.textContent = 'Border (mm)'
    bLbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    borderRow.appendChild(bLbl)
    const bControls = document.createElement('div')
    bControls.style.cssText = 'display: flex; align-items: center; gap: 0.375rem;'
    const mkBorderInput = (side: 'top' | 'right' | 'bottom' | 'left') => {
      const inp = document.createElement('input')
      inp.type = 'number'
      inp.min = '0'
      inp.max = '50'
      inp.step = '0.5'
      inp.title = side
      inp.value = String(border[side] ?? 0)
      inp.style.cssText = 'width: 48px; padding: 0.3125rem 0.25rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.8125rem; outline: none; text-align: center; box-sizing: border-box;'
      inp.addEventListener('change', () => {
        let val = parseFloat(inp.value)
        if (isNaN(val) || val < 0) val = 0
        val = Math.min(50, val)
        inp.value = String(val)
        ps.border = { ...(ps.border ?? { mode: 'uniform', color: 'white' }), mode: 'uniform', [side]: val }
        this.markDirty()
        refreshPreview()
      })
      return inp
    }
    bControls.appendChild(mkBorderInput('top'))
    bControls.appendChild(mkBorderInput('right'))
    bControls.appendChild(mkBorderInput('bottom'))
    bControls.appendChild(mkBorderInput('left'))
    const bColorSel = document.createElement('select')
    bColorSel.title = 'Border color'
    bColorSel.style.cssText = 'padding: 0.3125rem 0.375rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.8125rem; outline: none; cursor: pointer;'
    for (const c of ['white', 'black']) {
      const o = document.createElement('option')
      o.value = c; o.textContent = c
      bColorSel.appendChild(o)
    }
    bColorSel.value = border.color === 'black' ? 'black' : 'white'
    bColorSel.addEventListener('change', () => {
      ps.border = { ...(ps.border ?? { mode: 'uniform', top: 0, right: 0, bottom: 0, left: 0 }), color: bColorSel.value as any }
      this.markDirty()
      refreshPreview()
    })
    bControls.appendChild(bColorSel)
    borderRow.appendChild(bControls)
    box.appendChild(borderRow)

    // Copies per sheet (n-up): none / horizontal row / vertical column / grid
    const nUp = ps.nUp ?? { mode: 'none' }
    box.appendChild(mkSelectRow('Copies per sheet', [
      { value: 'none', label: 'Single image' },
      { value: 'row-h', label: 'Row (horizontal)' },
      { value: 'row-v', label: 'Column (vertical)' },
      { value: 'grid', label: 'Grid' },
    ], nUp.mode || 'none', (v) => {
      ps.nUp = v === 'none' ? { mode: 'none' } : { mode: v as any, cols: nUp.cols ?? 2, rows: nUp.rows ?? 2 }
      this.markDirty()
      updateNupInputs()
      refreshPreview()
    }, false))

    // n-up dimension inputs (cols / rows), visibility depends on mode
    const nupRow = document.createElement('div')
    nupRow.style.cssText = 'display: flex; padding: 0.75rem 1rem; background: var(--color-surface-alt); align-items: center; justify-content: space-between; border-top: 1px solid var(--color-border); gap: 0.75rem;'
    const nupLbl = document.createElement('label')
    nupLbl.textContent = 'Columns / Rows'
    nupLbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    nupRow.appendChild(nupLbl)
    const nupControls = document.createElement('div')
    nupControls.style.cssText = 'display: flex; align-items: center; gap: 0.375rem;'
    const mkNupInput = (which: 'cols' | 'rows') => {
      const inp = document.createElement('input')
      inp.type = 'number'
      inp.min = '1'
      inp.max = '6'
      inp.title = which
      inp.value = String(nUp[which] ?? 2)
      inp.style.cssText = 'width: 48px; padding: 0.3125rem 0.25rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.8125rem; outline: none; text-align: center; box-sizing: border-box;'
      inp.addEventListener('change', () => {
        let val = parseInt(inp.value, 10)
        if (isNaN(val)) val = 2
        val = Math.max(1, Math.min(6, val))
        inp.value = String(val)
        ps.nUp = { ...(ps.nUp ?? { mode: 'grid' }), [which]: val }
        this.markDirty()
        refreshPreview()
      })
      return inp
    }
    const colsInp = mkNupInput('cols')
    const rowsInp = mkNupInput('rows')
    nupControls.appendChild(colsInp)
    nupControls.appendChild(rowsInp)
    const cellsInfo = document.createElement('span')
    cellsInfo.style.cssText = 'font-size: 0.6875rem; color: var(--color-text-muted); min-width: 4.5em;'
    nupControls.appendChild(cellsInfo)
    nupRow.appendChild(nupControls)
    box.appendChild(nupRow)

    const updateNupInputs = () => {
      const mode = ps.nUp?.mode ?? 'none'
      nupRow.style.display = mode === 'none' ? 'none' : 'flex'
      colsInp.style.display = mode === 'row-h' || mode === 'grid' ? '' : 'none'
      rowsInp.style.display = mode === 'row-v' || mode === 'grid' ? '' : 'none'
      nupLbl.textContent = mode === 'row-h' ? 'Images across' : mode === 'row-v' ? 'Images down' : 'Columns / Rows'
      const n = mode === 'row-h' ? (ps.nUp?.cols ?? 2)
        : mode === 'row-v' ? (ps.nUp?.rows ?? 2)
        : mode === 'grid' ? (ps.nUp?.cols ?? 2) * (ps.nUp?.rows ?? 2)
        : 1
      cellsInfo.textContent = `${n} per sheet`
    }
    updateNupInputs()

    // ---- Live sheet preview (exact layout the printer will output) ----
    const previewWrap = document.createElement('div')
    previewWrap.style.cssText = 'padding: 0.75rem 1rem; background: var(--color-surface-alt); border-top: 1px solid var(--color-border);'
    const previewLbl = document.createElement('label')
    previewLbl.textContent = 'Print preview (actual paper layout)'
    previewLbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; display: block; margin-bottom: 0.375rem;'
    previewWrap.appendChild(previewLbl)
    const previewHint = document.createElement('div')
    previewHint.textContent = 'Shows the exact sheet the printer outputs: paper size, margins, borders, scaling and copies-per-sheet.'
    previewHint.style.cssText = 'font-size: 0.6875rem; color: var(--color-text-muted); margin-bottom: 0.5rem; line-height: 1.35;'
    previewWrap.appendChild(previewHint)
    const previewCanvas = document.createElement('canvas')
    previewCanvas.style.cssText = 'display: block; max-width: 100%; max-height: 320px; width: auto; height: auto; margin: 0 auto; border: 1px solid var(--color-border); border-radius: 4px; background: #fff; box-shadow: 0 1px 3px rgba(0,0,0,0.15);'
    previewWrap.appendChild(previewCanvas)
    box.appendChild(previewWrap)

    let sampleImg: HTMLImageElement | null = null

    // The preset the paper-size menu edits (same resolution as drawPreview).
    const activePreset = (): any => {
      const presets: any[] = ps.presets || [
        { id: 'preset-4x6', paperSize: '4x6', margins: { top: 0, right: 0, bottom: 0, left: 0 } },
      ]
      return presets.find((p: any) => p.id === (ps.defaultPresetId || 'preset-4x6')) || presets[0]
    }

    const drawPreview = () => {
      try {
        const preset = activePreset()
        const layout = computeSheetLayout({
          paperSize: preset.paperSize || '4x6',
          margins: preset.margins || { top: 0, right: 0, bottom: 0, left: 0 },
          scaling: ps.scaling,
          border: ps.border,
          nUp: ps.nUp,
          orientation: (ps as any).orientation,
        })
        renderSheet(previewCanvas, layout, sampleImg, {
          scaling: ps.scaling,
          border: ps.border,
          showCutGuides: true,
        })
      } catch (e) {
        console.error('[Settings] preview render failed:', e)
      }
    }

    const refreshPreview = () => drawPreview()

    // Resolve the frame to preview: explicit setting, else the first enabled cached frame.
    const resolveActiveFrameId = async (): Promise<string | null> => {
      try {
        const s: any = (this.settings as any) || {}
        const explicit = s.activeFrameId || s.frameId
        if (explicit) return explicit
        const frames = (await window.snapsync?.listCachedFrames()) || []
        const enabled = frames.find((f: any) => f.config && !f.config.disabled)
        return enabled?.id ?? null
      } catch { return null }
    }

    // Load a sample framed image (active frame + placeholder photo) for the preview.
    const loadSampleImage = async () => {
      // Placeholder photo sized from the active frame's canvas so the preview
      // reflects the actual framed image aspect (frame size = image size).
      let phW = 900, phH = 1200
      try {
        const fid0 = await resolveActiveFrameId()
        const frames0 = (await window.snapsync?.listCachedFrames()) || []
        const meta0 = frames0.find((f: any) => f.id === fid0)
        if (meta0?.config?.canvasWidth && meta0?.config?.canvasHeight) {
          phW = meta0.config.canvasWidth
          phH = meta0.config.canvasHeight
        }
      } catch {}
      const makePlaceholder = (): Promise<HTMLImageElement> => {
        const ph = document.createElement('canvas')
        ph.width = phW; ph.height = phH
        const pctx = ph.getContext('2d')!
        const grad = pctx.createLinearGradient(0, 0, phW, phH)
        grad.addColorStop(0, '#7c9cc4'); grad.addColorStop(1, '#486e9e')
        pctx.fillStyle = grad
        pctx.fillRect(0, 0, phW, phH)
        const img = new Image()
        img.src = ph.toDataURL('image/png')
        return new Promise((resolve) => { img.onload = () => resolve(img) })
      }
      try {
        const frameId = await resolveActiveFrameId()
        if (frameId) {
          const cached = await window.snapsync?.getFrameImage(frameId)
          const frames = await window.snapsync?.listCachedFrames()
          const frameMeta = (frames || []).find((f: any) => f.id === frameId)
          if (cached && frameMeta?.config) {
            const frameImg = new Image()
            frameImg.src = URL.createObjectURL(new Blob([cached as any], { type: 'image/png' }))
            await new Promise((resolve, reject) => { frameImg.onload = resolve; frameImg.onerror = reject })
            const photoImg = await makePlaceholder()
            const canvas = await composeFrame(frameMeta.config as FrameConfig, frameImg, [photoImg])
            const out = new Image()
            out.src = canvas.toDataURL('image/png')
            await new Promise((resolve) => { out.onload = resolve })
            sampleImg = out
          }
        }
      } catch (e) {
        console.error('[Settings] failed to load sample framed image for preview:', e)
      }
      if (!sampleImg) {
        try { sampleImg = await makePlaceholder() } catch {}
      }
      drawPreview()
    }
    void loadSampleImage()
    drawPreview()

    // Color mode
    box.appendChild(mkSelectRow('Color', [
      { value: 'color', label: 'Color' },
      { value: 'grayscale', label: 'Grayscale' }
    ], ps.colorMode || 'color', (v) => { ps.colorMode = v }, true))

    // Paper size — loaded FROM THE PRINTER first: the selector starts as
    // "Loading paper sizes…", fills from the driver's PageSize list once it
    // arrives, and only falls back to the built-in list when no printer is
    // configured or the driver exposes no measurable sizes. Stored on the
    // default preset.
    const PAPER_BUILTIN_FALLBACK = [
      { value: '4x6', label: '4×6 (101.6×152.4 mm)' },
      { value: '2x6', label: '2×6 strip (50.8×152.4 mm)' },
      { value: '5x7', label: '5×7 (127×177.8 mm)' },
      { value: 'A4', label: 'A4 (210×297 mm)' },
      { value: 'Letter', label: 'Letter (215.9×279.4 mm)' },
    ]
    const preset = activePreset()
    const paperRow = mkSelectRow('Paper size', [{ value: preset?.paperSize || '4x6', label: 'Loading paper sizes…' }], preset?.paperSize || '4x6', () => {}, false)
    const paperSelect = paperRow.querySelector('select') as HTMLSelectElement
    paperSelect.disabled = true
    paperSelect.addEventListener('change', () => {
      preset.paperSize = paperSelect.value as any
      this.markDirty()
      refreshPreview()
    })
    box.appendChild(paperRow)

    const setPaperOptions = (options: { value: string; label: string }[]) => {
      paperSelect.innerHTML = ''
      for (const opt of options) {
        const el = document.createElement('option')
        el.value = opt.value
        el.textContent = opt.label
        paperSelect.appendChild(el)
      }
      // Keep the saved preset value selectable even when the printer doesn't
      // offer it (e.g. saved 4x6 on a driver that lists no photo stock) —
      // marked so the operator knows the driver will not receive that size.
      const current = preset?.paperSize || '4x6'
      if (!options.some((o) => o.value === current)) {
        const el = document.createElement('option')
        el.value = current
        el.textContent = `${current} (not offered by printer)`
        paperSelect.appendChild(el)
      }
      paperSelect.value = current
      paperSelect.disabled = false
    }

    // Driver PageSize tokens → option rows with real dimensions
    const parseDriverSizes = (values: string[]) => {
      const out: { value: string; label: string }[] = []
      for (const v of values) {
        if (v === 'Custom.WIDTHxHEIGHT') continue // capability placeholder, not a size
        const mm = v.match(/([\d.]+)\s*x\s*([\d.]+)\s*mm/i)
        const inch = v.match(/([\d.]+)\s*x\s*([\d.]+)\s*in/i)
        const fmt = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1))
        if (mm) {
          const w = parseFloat(mm[1]), h = parseFloat(mm[2])
          out.push({ value: v, label: `${v} (${fmt(w)}×${fmt(h)} mm)` })
        } else if (inch) {
          const w = parseFloat(inch[1]) * 25.4, h = parseFloat(inch[2]) * 25.4
          out.push({ value: v, label: `${v} (${fmt(w)}×${fmt(h)} mm)` })
        } else {
          out.push({ value: v, label: v }) // named size without dimensions
        }
      }
      return out
    }

    const loadPaperSizesFromPrinter = async () => {
      const printer = ps.printerMode === 'named' ? ps.printerName : ''
      if (!printer) {
        setPaperOptions(PAPER_BUILTIN_FALLBACK)
        return
      }
      try {
        const options = (await window.snapsync?.listPrinterOptions(printer)) || []
        const media = options.find((o: any) => o.name === 'PageSize' || o.name === 'media')
        const driverSizes = media?.values?.length ? parseDriverSizes(media.values) : []
        if (driverSizes.length) setPaperOptions(driverSizes)
        else setPaperOptions(PAPER_BUILTIN_FALLBACK)
      } catch {
        setPaperOptions(PAPER_BUILTIN_FALLBACK)
      }
    }
    void loadPaperSizesFromPrinter()

    // Switching printers re-queries that printer's own paper sizes.
    const printerSelectForPaper = printerRow.querySelector('select') as HTMLSelectElement
    printerSelectForPaper.addEventListener('change', () => {
      paperSelect.disabled = true
      paperSelect.innerHTML = ''
      const el = document.createElement('option')
      el.textContent = 'Loading paper sizes…'
      paperSelect.appendChild(el)
      void loadPaperSizesFromPrinter()
    })

    // Orientation: portrait / landscape (swaps paper width/height)
    box.appendChild(mkSelectRow('Orientation', [
      { value: 'portrait', label: 'Portrait' },
      { value: 'landscape', label: 'Landscape' },
    ], (ps as any).orientation || 'portrait', (v) => {
      ;(ps as any).orientation = v
      this.markDirty()
      refreshPreview()
    }, true))

    // Tier 1: print quality
    box.appendChild(mkSelectRow('Print quality', [
      { value: '', label: 'Driver default' },
      { value: 'draft', label: 'Draft (fast)' },
      { value: 'normal', label: 'Normal' },
      { value: 'high', label: 'High (best)' }
    ], ps.quality || '', (v) => { ps.quality = v || undefined }, true))

    // Tier 1: borderless
    box.appendChild(mkToggleRow('Borderless printing', ps.borderless === true, (on) => { ps.borderless = on ? true : undefined }, false))

    // Tier 2: raw driver options editor (one key=value per line)
    const advRow = document.createElement('div')
    advRow.style.cssText = 'padding: 0.75rem 1rem; background: var(--color-surface-alt); border-top: 1px solid var(--color-border);'
    const advLbl = document.createElement('label')
    advLbl.textContent = 'Advanced driver options'
    advLbl.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500; display: block; margin-bottom: 0.375rem;'
    advRow.appendChild(advLbl)
    const advHint = document.createElement('div')
    advHint.textContent = 'Raw key=value options sent to the printer driver, one per line (e.g. CNIJMediaType=PhotoPaperPlusGlossyII). Applies to the default preset.'
    advHint.style.cssText = 'font-size: 0.6875rem; color: var(--color-text-muted); margin-bottom: 0.5rem; line-height: 1.35;'
    advRow.appendChild(advHint)
    const advTextarea = document.createElement('textarea')
    const advToText = (obj: any) => Object.entries(obj || {}).map(([k, v]) => `${k}=${v}`).join('\n')
    advTextarea.value = advToText(ps.advancedOptions)
    advTextarea.rows = 3
    advTextarea.placeholder = 'KEY=value'
    advTextarea.style.cssText = 'width: 100%; box-sizing: border-box; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-text); font-size: 0.75rem; font-family: monospace; outline: none; resize: vertical;'
    advTextarea.addEventListener('change', () => {
      const obj: Record<string, string> = {}
      for (const line of advTextarea.value.split('\n')) {
        const m = line.trim().match(/^([A-Za-z0-9][A-Za-z0-9._-]*)\s*=\s*(.*)$/)
        if (m) obj[m[1]] = m[2].trim()
      }
      ps.advancedOptions = Object.keys(obj).length ? obj : undefined
      this.markDirty()
      // Warn about keys the selected printer doesn't offer — CUPS silently
      // accepts-and-ignores unknown options, so typos would print with defaults.
      validateAdvancedOptions(obj, ps)
    })
    advRow.appendChild(advTextarea)
    const advWarn = document.createElement('div')
    advWarn.style.cssText = 'font-size: 0.6875rem; line-height: 1.35; margin-top: 0.375rem; display: none; color: var(--color-warning, #b45309);'
    advRow.appendChild(advWarn)

    async function validateAdvancedOptions(obj: Record<string, string>, settings: any) {
      const printer = settings.printerMode === 'named' ? settings.printerName : ''
      if (!printer || !Object.keys(obj).length) { advWarn.style.display = 'none'; return }
      advWarn.textContent = 'Checking options against printer…'
      advWarn.style.display = 'block'
      try {
        const options = (await window.snapsync?.listPrinterOptions(printer)) || []
        const known = new Set(options.map((o: any) => o.name))
        const unknown = Object.keys(obj).filter((k) => !known.has(k))
        if (!options.length) {
          advWarn.textContent = `Could not read options for "${printer}" — these will be sent unvalidated.`
        } else if (unknown.length) {
          advWarn.textContent = `Not offered by "${printer}" (likely ignored by CUPS): ${unknown.join(', ')}`
        } else {
          advWarn.style.display = 'none'
        }
      } catch {
        advWarn.style.display = 'none'
      }
    }
    void validateAdvancedOptions(ps.advancedOptions || {}, ps)
    box.appendChild(advRow)

    section.appendChild(box)

    // Tier 3: dynamic printer options discovered from the driver
    const tier3Box = document.createElement('div')
    tier3Box.style.cssText = 'border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden; margin-top: 0.5rem;'
    const tier3Header = document.createElement('div')
    tier3Header.style.cssText = 'display: flex; padding: 0.75rem 1rem; align-items: center; justify-content: space-between; background: var(--color-surface);'
    const tier3Title = document.createElement('div')
    tier3Title.textContent = 'Printer driver options'
    tier3Title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub);'
    tier3Header.appendChild(tier3Title)
    const tier3LoadBtn = document.createElement('button')
    tier3LoadBtn.textContent = 'Load options'
    tier3LoadBtn.style.cssText = 'padding: 0.3125rem 0.625rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-bg); color: var(--color-accent); font-size: 0.75rem; font-weight: 600; cursor: pointer;'
    tier3Header.appendChild(tier3LoadBtn)
    tier3Box.appendChild(tier3Header)
    const tier3Hint = document.createElement('div')
    tier3Hint.textContent = 'Reads the options your printer driver actually supports (paper type, colour matching, resolution...) and shows them as dropdowns.'
    tier3Hint.style.cssText = 'padding: 0.5rem 1rem 0.75rem; font-size: 0.6875rem; color: var(--color-text-muted); line-height: 1.35; background: var(--color-surface);'
    tier3Box.appendChild(tier3Hint)
    const tier3Rows = document.createElement('div')
    tier3Box.appendChild(tier3Rows)
    section.appendChild(tier3Box)

    tier3LoadBtn.addEventListener('click', async () => {
      const printer = ps.printerMode === 'named' ? ps.printerName : ''
      if (!printer) {
        tier3Hint.textContent = 'Select a specific printer above first (not "System default").'
        return
      }
      tier3LoadBtn.disabled = true
      tier3LoadBtn.textContent = 'Reading...'
      try {
        const options = (await window.snapsync?.listPrinterOptions(printer)) || []
        tier3Rows.innerHTML = ''
        if (!options.length) {
          tier3Hint.textContent = `No options reported for "${printer}". (Windows printers may expose fewer options.)`
          return
        }
        tier3Hint.textContent = `Options reported by "${printer}" — changes below are written into the advanced options above.`
        for (const opt of options) {
          const current = ps.advancedOptions?.[opt.name] ?? ''
          tier3Rows.appendChild(mkSelectRow(
            opt.label || opt.name,
            [{ value: '', label: 'Driver default' }, ...opt.values.map((v) => ({ value: v, label: v === opt.default ? `${v} (default)` : v }))],
            current,
            (v) => {
              if (!ps.advancedOptions) ps.advancedOptions = {}
              if (v) ps.advancedOptions[opt.name] = v
              else delete ps.advancedOptions[opt.name]
              if (!Object.keys(ps.advancedOptions).length) ps.advancedOptions = undefined
              advTextarea.value = advToText(ps.advancedOptions)
              this.markDirty()
            },
            false
          ))
        }
      } catch (e) {
        tier3Hint.textContent = 'Failed to read printer options.'
        console.error('listPrinterOptions failed:', e)
      }
      tier3LoadBtn.disabled = false
      tier3LoadBtn.textContent = 'Load options'
    })

    // Actions row: test print + frame sync
    const actionsRow = document.createElement('div')
    actionsRow.style.cssText = 'display: flex; gap: 0.5rem; margin-top: 0.5rem;'

    const testBtn = document.createElement('button')
    testBtn.textContent = 'Test Print'
    testBtn.style.cssText = 'flex: 1; padding: 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text-sub); font-size: 0.8125rem; font-weight: 600; cursor: pointer;'
    testBtn.addEventListener('click', async () => {
      testBtn.disabled = true
      testBtn.textContent = 'Printing...'
      try {
        await window.snapsync?.printTest()
      } catch (e) {
        console.error('Test print failed:', e)
      }
      testBtn.disabled = false
      testBtn.textContent = 'Test Print'
    })
    actionsRow.appendChild(testBtn)

    const syncBtn = document.createElement('button')
    syncBtn.textContent = 'Sync Frames'
    syncBtn.style.cssText = 'flex: 1; padding: 0.5rem; border: 1px solid var(--color-border); border-radius: 6px; background: var(--color-surface); color: var(--color-text-sub); font-size: 0.8125rem; font-weight: 600; cursor: pointer;'
    syncBtn.addEventListener('click', async () => {
      syncBtn.disabled = true
      syncBtn.textContent = 'Syncing...'
      try {
        const res = await window.snapsync?.syncFrames()
        syncBtn.textContent = `${res?.frames?.length ?? 0} frames`
      } catch (e) {
        syncBtn.textContent = 'Sync failed'
        console.error('Frame sync failed:', e)
      }
      setTimeout(() => { syncBtn.textContent = 'Sync Frames'; syncBtn.disabled = false }, 2000)
    })
    actionsRow.appendChild(syncBtn)
    section.appendChild(actionsRow)

    // Refresh printer list asynchronously
    window.snapsync?.listPrinters().then((printers) => {
      const select = printerRow.querySelector('select') as HTMLSelectElement
      if (!select) return
      const current = ps.printerName || '__default__'
      select.innerHTML = ''
      const defaultOpt = document.createElement('option')
      defaultOpt.value = '__default__'
      defaultOpt.textContent = 'System default'
      select.appendChild(defaultOpt)
      for (const p of printers) {
        const el = document.createElement('option')
        el.value = p.name
        el.textContent = p.isDefault ? `${p.name} (default)` : p.name
        select.appendChild(el)
      }
      select.value = current
      if (select.value !== current) select.value = '__default__'
    }).catch(() => {})

    // Persist back into settings on every save
    ;(this.settings as any).printSettings = ps

    return section
  }

  /** Replace the Print pane content so it binds to the current this.settings. */
  private rebuildPrintPane() {
    if (!this.panes?.print) return
    this.panes.print.innerHTML = ''
    this.panes.print.appendChild(this.createPrintSection())
  }

  private createQueueSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = ''

    const headerRow = document.createElement('div')
    headerRow.style.cssText = 'display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem;'

    const title = document.createElement('h3')
    title.textContent = 'Upload Queue & Diagnostics'
    title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0; text-transform: uppercase; letter-spacing: 0.05em;'
    headerRow.appendChild(title)

    const controls = document.createElement('div')
    controls.style.cssText = 'display: flex; gap: 0.5rem;'

    const pauseBtn = document.createElement('button')
    pauseBtn.textContent = 'Pause Uploads'
    pauseBtn.style.cssText = 'padding: 0.375rem 0.75rem; border: 1px solid var(--color-text-muted); border-radius: 4px; background: var(--color-surface-alt); color: var(--color-accent); font-size: 0.75rem; cursor: pointer;'
    
    const isPausedCheck = async () => {
      const paused = await window.snapsync?.isQueuePaused()
      if (paused) {
        pauseBtn.textContent = 'Resume Uploads'
        pauseBtn.style.background = 'var(--color-success)'
      } else {
        pauseBtn.textContent = 'Pause Uploads'
        pauseBtn.style.background = 'var(--color-surface-alt)'
      }
    }
    isPausedCheck()
    
    pauseBtn.addEventListener('click', async () => {
      const paused = await window.snapsync?.isQueuePaused()
      if (paused) await window.snapsync?.resumeQueue()
      else await window.snapsync?.pauseQueue()
      isPausedCheck()
      refreshList()
    })

    const diagBtn = document.createElement('button')
    diagBtn.textContent = 'Full Diagnostics'
    diagBtn.style.cssText = 'padding: 0.375rem 0.75rem; border: 1px solid var(--color-text-muted); border-radius: 4px; background: var(--color-surface-alt); color: var(--color-accent); font-size: 0.75rem; cursor: pointer;'
    diagBtn.addEventListener('click', () => this.showDiagnosticsModal())
    
    const clearHistoryBtn = document.createElement('button')
    clearHistoryBtn.textContent = 'Clear Cache & History'
    clearHistoryBtn.style.cssText = 'padding: 0.375rem 0.75rem; border: 1px solid rgba(239, 68, 68, 0.3); border-radius: 4px; background: rgba(239, 68, 68, 0.1); color: var(--color-error); font-size: 0.75rem; cursor: pointer; transition: background 150ms;'
    clearHistoryBtn.onmouseenter = () => { clearHistoryBtn.style.background = 'rgba(239, 68, 68, 0.2)' }
    clearHistoryBtn.onmouseleave = () => { clearHistoryBtn.style.background = 'rgba(239, 68, 68, 0.1)' }
    clearHistoryBtn.addEventListener('click', async () => {
      if (confirm('Are you sure you want to clear all past sessions and cached photos? This cannot be undone.')) {
        await window.snapsync.clearHistory()
        refreshList()
      }
    })

    controls.appendChild(pauseBtn)
    controls.appendChild(diagBtn)
    controls.appendChild(clearHistoryBtn)
    headerRow.appendChild(controls)
    section.appendChild(headerRow)

    const listContainer = document.createElement('div')
    listContainer.style.cssText = 'background: var(--color-surface); border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden; display: flex; flex-direction: column;'
    section.appendChild(listContainer)

    let refreshInterval: any
    const refreshList = async () => {
      if (!this.visible) return
      try {
        const recent = await window.snapsync?.getRecentUploads(3) || []
        listContainer.innerHTML = ''
        if (recent.length === 0) {
          listContainer.innerHTML = '<div style="padding: 1rem; color: var(--color-text-muted); font-size: 0.75rem; text-align: center;">No recent uploads</div>'
          return
        }

        for (const job of recent) {
          const row = document.createElement('div')
          row.style.cssText = 'display: flex; justify-content: space-between; align-items: center; padding: 0.75rem 1rem; border-bottom: 1px solid var(--color-surface-alt); font-size: 0.75rem;'
          
          let statusColor = 'var(--color-text-sub)'
          if (job.status === 'completed') statusColor = 'var(--color-success)'
          else if (job.status === 'failed') statusColor = 'var(--color-error)'
          else if (job.status === 'uploading') statusColor = 'var(--color-info)'

          const left = document.createElement('div')
          left.style.cssText = 'display: flex; flex-direction: column; gap: 0.25rem;'
          left.innerHTML = `
            <div style="color: var(--color-text-sub); font-weight: 500;">Session: ${job.sessionId}</div>
            <div style="color: var(--color-text-muted); font-size: 0.65rem; margin-top: 2px;">${formatDateTime(job.createdAt)}</div>
            <div style="color: ${statusColor}; margin-top: 4px;">${job.status.toUpperCase()}</div>
          `

          const stats = document.createElement('div')
          stats.style.cssText = 'display: flex; flex-direction: column; gap: 0.25rem; align-items: flex-end; color: var(--color-text-sub);'
          
          if (job.status === 'uploading' || job.status === 'completed') {
            const sizeStr = job.sizeBytes ? (job.sizeBytes / (1024 * 1024)).toFixed(2) + ' MB' : 'Unknown size'
            const speedStr = job.avgSpeedKbps ? (job.avgSpeedKbps / 1024).toFixed(1) + ' MB/s' : '-- MB/s'
            let timeStr = '--'
            if (job.startedAt) {
              const end = job.completedAt || Date.now()
              timeStr = Math.round((end - job.startedAt) / 1000) + 's'
            }
            stats.innerHTML = `
              <div>${sizeStr}</div>
              <div>${speedStr} · ${timeStr}</div>
            `
          }

          const actions = document.createElement('div')
          actions.style.cssText = 'display: flex; gap: 0.5rem; margin-left: 1rem;'

          if (job.status === 'failed') {
            const retryBtn = document.createElement('button')
            retryBtn.textContent = 'Retry'
            retryBtn.style.cssText = 'padding: 0.25rem 0.5rem; border: none; background: var(--color-border); color: var(--color-accent); border-radius: 4px; cursor: pointer;'
            retryBtn.addEventListener('click', async () => {
              await window.snapsync?.retryUploadJob(job.id)
              refreshList()
            })
            actions.appendChild(retryBtn)
          }

          if (job.status === 'uploading' || job.status === 'pending') {
            const stopBtn = document.createElement('button')
            stopBtn.textContent = 'Stop'
            stopBtn.style.cssText = 'padding: 0.25rem 0.5rem; border: none; background: var(--color-surface-alt); color: var(--color-error); border-radius: 4px; cursor: pointer;'
            stopBtn.addEventListener('click', async () => {
              await window.snapsync?.cancelUploadJob(job.id)
              refreshList()
            })
            actions.appendChild(stopBtn)
          }

          const rightContainer = document.createElement('div')
          rightContainer.style.cssText = 'display: flex; align-items: center;'
          rightContainer.appendChild(stats)
          if (actions.children.length > 0) rightContainer.appendChild(actions)

          row.appendChild(left)
          row.appendChild(rightContainer)
          listContainer.appendChild(row)
        }
      } catch (err) {
        console.error(err)
      }
    }

    // Refresh when visible
    const observer = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting) {
        refreshList()
        refreshInterval = setInterval(refreshList, 2000)
      } else {
        clearInterval(refreshInterval)
      }
    })
    observer.observe(section)

    return section
  }

  
  private createAppSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const title = document.createElement('h3')
    title.textContent = 'App'
    title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0 0 1rem; text-transform: uppercase; letter-spacing: 0.05em;'
    section.appendChild(title)

    // Screen Mode Dropdown
    const screenModeRow = document.createElement('div')
    screenModeRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem;'
    const smLabel = document.createElement('label')
    smLabel.textContent = 'Screen Mode'
    smLabel.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    screenModeRow.appendChild(smLabel)

    this.smSelect = document.createElement('select')
    this.smSelect.style.cssText = this.selectStyle()
    this.smSelect.style.width = '140px'
    const opts = [
      { v: 'fullscreen', l: 'Fullscreen' },
      { v: 'windowed-fullscreen', l: 'Windowed FS' },
      { v: 'windowed', l: 'Windowed' }
    ]
    opts.forEach(o => {
      const opt = document.createElement('option')
      opt.value = o.v
      opt.textContent = o.l
      this.smSelect.appendChild(opt)
    })
    
    this.smSelect.value = this.settings.screenMode || 'windowed'

    this.smSelect.addEventListener('change', () => {
      this.settings.screenMode = this.smSelect.value as any
      this.markDirty()
      if (window.snapsync?.setScreenMode) {
        window.snapsync.setScreenMode(this.smSelect.value as any)
      }
    })
    screenModeRow.appendChild(this.smSelect)
    section.appendChild(screenModeRow)

    // Inactivity Timeout
    const timeoutRow = document.createElement('div')
    timeoutRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; margin-bottom: 1rem;'
    
    const timeoutLabel = document.createElement('div')
    const tTitle = document.createElement('div')
    tTitle.textContent = 'Inactivity Timeout (s)'
    tTitle.style.cssText = 'font-size: 0.875rem; color: var(--color-text-sub); font-weight: 500;'
    const tDesc = document.createElement('div')
    tDesc.textContent = '0 to disable'
    tDesc.style.cssText = 'font-size: 0.75rem; color: var(--color-text-muted);'
    timeoutLabel.appendChild(tTitle)
    timeoutLabel.appendChild(tDesc)
    timeoutRow.appendChild(timeoutLabel)

    const timeoutInput = document.createElement('input')
    timeoutInput.type = 'number'
    timeoutInput.min = '0'
    timeoutInput.value = String(this.settings.inactivityTimeout ?? 30)
    timeoutInput.style.cssText = `
      width: 60px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600;
      outline: none; text-align: center; box-sizing: border-box;
    `
    timeoutInput.addEventListener('change', () => {
      let val = parseInt(timeoutInput.value, 10)
      if (isNaN(val) || val < 0) val = 30
      timeoutInput.value = String(val)
      this.settings.inactivityTimeout = val
      this.markDirty()
    })
    this.numInputs.push(timeoutInput) // Add to numInputs to be updated on loadSettings
    timeoutRow.appendChild(timeoutInput)
    section.appendChild(timeoutRow)

    // Close Client Button
    const closeBtn = document.createElement('button')
    closeBtn.textContent = 'Close Photobooth'
    closeBtn.style.cssText = `
      width: 100%; padding: 0.75rem; border: none; border-radius: 6px;
      background: var(--color-error); color: white; font-size: 0.875rem; font-weight: 600;
      cursor: pointer; margin-top: 0.5rem; transition: background 0.1s;
    `
    closeBtn.addEventListener('mouseenter', () => closeBtn.style.background = 'var(--color-error)')
    closeBtn.addEventListener('mouseleave', () => closeBtn.style.background = 'var(--color-error)')
    closeBtn.addEventListener('click', () => {
      if (confirm('Are you sure you want to close the photobooth client?')) {
        window.snapsync?.closeApp()
      }
    })
    section.appendChild(closeBtn)

    return section
  }

  private createServerSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const label = document.createElement('h3')
    label.textContent = 'SERVER URL'
    label.style.cssText = 'font-size: 0.8125rem; font-weight: 700; color: var(--color-text-sub); margin: 0 0 1rem; letter-spacing: 0.05em;'
    section.appendChild(label)

    const row = document.createElement('div')
    row.style.cssText = 'display: flex; gap: 0.5rem;'

    this.serverInput = document.createElement('input')
    this.serverInput.type = 'text'
    this.serverInput.value = this.settings.serverUrl
    this.serverInput.style.cssText = `
      flex: 1; padding: 0.625rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-surface); color: var(--color-accent); font-size: 0.875rem; outline: none;
    `
    row.appendChild(this.serverInput)

    const testBtn = document.createElement('button')
    testBtn.textContent = 'Test'
    testBtn.style.cssText = `
      padding: 0.625rem 1rem; border: 1px solid var(--color-text-muted); border-radius: 6px;
      background: var(--color-surface-alt); color: var(--color-accent); font-size: 0.8125rem; cursor: pointer;
      white-space: nowrap;
    `
    row.appendChild(testBtn)

    this.statusText = document.createElement('span')
    this.statusText.style.cssText = 'font-size: 0.75rem; margin-top: 0.375rem; display: block;'

    testBtn.addEventListener('click', async () => {
      const url = this.serverInput.value.replace(/\/+$/, '')
      this.serverInput.value = url
      testBtn.disabled = true
      testBtn.textContent = 'Testing...'
      testBtn.style.opacity = '0.5'
      this.statusText.textContent = ''
      try {
        const res = await fetch(`${url}/api/health`)
        if (res.ok) {
          this.statusText.style.color = 'var(--color-success)'
          this.statusText.textContent = 'Connected'
        } else {
          this.statusText.style.color = 'var(--color-error)'
          this.statusText.textContent = `Server returned ${res.status}`
        }
      } catch {
        this.statusText.style.color = 'var(--color-error)'
        this.statusText.textContent = 'Could not reach server'
      }
      testBtn.disabled = false
      testBtn.textContent = 'Test'
      testBtn.style.opacity = '1'
    })

    section.appendChild(row)
    section.appendChild(this.statusText)

    this.serverInput.addEventListener('change', () => {
      this.settings.serverUrl = this.serverInput.value.replace(/\/+$/, '')
      this.markDirty()
    })

    return section
  }

  private createOtpSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const label = document.createElement('h3')
    label.textContent = 'EVENT OTP'
    label.style.cssText = 'font-size: 0.8125rem; font-weight: 700; color: var(--color-text-sub); margin: 0 0 1rem; letter-spacing: 0.05em;'
    section.appendChild(label)

    const desc = document.createElement('p')
    desc.textContent = '6-digit code from the operator dashboard.'
    desc.style.cssText = 'font-size: 0.75rem; color: var(--color-text-muted); margin: 0 0 0.5rem; line-height: 1.4;'
    section.appendChild(desc)

    const row = document.createElement('div')
    row.style.cssText = 'display: flex; gap: 0.5rem; align-items: stretch;'

    const input = document.createElement('input')
    input.type = 'text'
    input.maxLength = 6
    input.placeholder = '000000'
    input.value = this.settings.otp || ''
    input.style.cssText = `
      flex: 1; font-size: 1.5rem; font-family: monospace; letter-spacing: 0.5rem;
      padding: 0.625rem; background: var(--color-surface); border: 1px solid var(--color-border);
      border-radius: 8px; color: var(--color-accent); text-align: center;
      outline: none;
    `
    input.addEventListener('input', () => {
      this.settings.otp = input.value.slice(0, 6)
      this.markDirty()
    })
    row.appendChild(input)

    const testBtn = document.createElement('button')
    testBtn.textContent = 'Test'
    testBtn.style.cssText = `
      padding: 0.625rem 1rem; border: 1px solid var(--color-text-muted); border-radius: 8px;
      background: var(--color-surface-alt); color: var(--color-accent); font-size: 0.8125rem; cursor: pointer;
      white-space: nowrap;
    `
    row.appendChild(testBtn)
    section.appendChild(row)

    const result = document.createElement('div')
    result.style.cssText = 'margin-top: 0.5rem;'
    section.appendChild(result)

    testBtn.addEventListener('click', async () => {
      const otpVal = input.value.trim()
      if (otpVal.length !== 6) {
        result.innerHTML = '<div style="color:var(--color-error);font-size:0.75rem;">Enter a 6-digit OTP</div>'
        return
      }
      testBtn.disabled = true
      testBtn.textContent = 'Validating...'
      testBtn.style.opacity = '0.5'
      result.innerHTML = ''
      const url = this.settings.serverUrl.replace(/\/+$/, '')
      try {
        const res = await fetch(`${url}/api/booth/validate-otp?otp=${otpVal}`)
        const data = await res.json()
        if (data.valid) {
          this.connectedEvent = { name: data.event.name, date: data.event.date, description: data.event.description || '' }
          connectBoothSocket(url, otpVal)
          this.refreshConnectionStatus()
        } else {
          result.innerHTML = `<div style="background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;padding:0.75rem;color:var(--color-error);font-size:0.8125rem;">${data.error || 'Invalid OTP'}</div>`
        }
      } catch {
        result.innerHTML = '<div style="background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;padding:0.75rem;color:var(--color-error);font-size:0.8125rem;">Could not reach server</div>'
      }
      testBtn.disabled = false
      testBtn.textContent = 'Test'
      testBtn.style.opacity = '1'
    })

    return section
  }

  private createPasscodeSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const label = document.createElement('h3')
    label.textContent = 'APP SETTINGS PASSCODE'
    label.style.cssText = 'font-size: 0.8125rem; font-weight: 700; color: var(--color-text-sub); margin: 0 0 1rem; letter-spacing: 0.05em;'
    section.appendChild(label)

    const desc = document.createElement('p')
    desc.textContent = 'Optional. Lock settings page with a passcode. (Bypassed if not connected to an event)'
    desc.style.cssText = 'font-size: 0.75rem; color: var(--color-text-muted); margin: 0 0 0.5rem; line-height: 1.4;'
    section.appendChild(desc)

    const row = document.createElement('div')
    row.style.cssText = 'display: flex; gap: 0.5rem; align-items: stretch;'

    const input = document.createElement('input')
    this.passcodeInput = input
    input.type = 'password'
    input.placeholder = 'Leave blank to disable'
    input.value = this.settings.settingsPasscode || ''
    input.style.cssText = `
      flex: 1; font-size: 1rem; padding: 0.625rem;
      background: var(--color-surface); border: 1px solid var(--color-border);
      border-radius: 8px; color: var(--color-accent); text-align: center;
      outline: none;
    `

    input.addEventListener('input', () => {
      this.settings.settingsPasscode = input.value.trim() || undefined
      this.markDirty()
    })

    const revealBtn = document.createElement('button')
    revealBtn.textContent = 'Show'
    revealBtn.style.cssText = `
      padding: 0.625rem 1rem; border: 1px solid var(--color-text-muted); border-radius: 8px;
      background: var(--color-surface-alt); color: var(--color-accent); font-size: 0.8125rem; cursor: pointer;
    `
    revealBtn.addEventListener('click', () => {
      if (input.type === 'password') {
        input.type = 'text'
        revealBtn.textContent = 'Hide'
      } else {
        input.type = 'password'
        revealBtn.textContent = 'Show'
      }
    })

    row.appendChild(input)
    row.appendChild(revealBtn)
    section.appendChild(row)

    return section
  }

  // -------------------------------------------------------------------------
  // Camera Source section — segmented control: Webcam vs DSLR
  // -------------------------------------------------------------------------

  private createCameraSourceSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const title = document.createElement('h3')
    title.textContent = 'Camera Source'
    title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0 0 0.75rem; text-transform: uppercase; letter-spacing: 0.05em;'
    section.appendChild(title)

    // Segmented control
    const segRow = document.createElement('div')
    segRow.style.cssText = `
      display: flex; border: 1px solid var(--color-border); border-radius: 8px; overflow: hidden;
      margin-bottom: 0.75rem;
    `

    this.webcamModeBtn = document.createElement('button')
    this.webcamModeBtn.textContent = 'Webcam'
    this.webcamModeBtn.id = 'cam-mode-webcam'

    this.dslrModeBtn = document.createElement('button')
    this.dslrModeBtn.textContent = 'DSLR / Mirrorless'
    this.dslrModeBtn.id = 'cam-mode-dslr'

    const segBtnBase = `
      flex: 1; padding: 0.625rem; font-size: 0.8125rem; font-weight: 600;
      border: none; cursor: pointer; transition: background 150ms;
    `
    this.webcamModeBtn.style.cssText = segBtnBase
    this.dslrModeBtn.style.cssText = segBtnBase

    segRow.appendChild(this.webcamModeBtn)
    segRow.appendChild(this.dslrModeBtn)
    section.appendChild(segRow)

    // DSLR status line (model name or "Not detected")
    this.dslrStatusEl = document.createElement('div')
    this.dslrStatusEl.style.cssText = 'font-size: 0.75rem; color: var(--color-text-muted); min-height: 1.2em; margin-bottom: 0.375rem;'
    section.appendChild(this.dslrStatusEl)

    this.dslrSelectContainer = document.createElement('div')
    this.dslrSelectContainer.style.cssText = 'margin-bottom: 0.75rem; display: none;'
    
    this.dslrSelect = document.createElement('select')
    this.dslrSelect.style.cssText = `
      width: 100%; padding: 0.625rem; border: 1px solid var(--color-border);
      border-radius: 8px; background: var(--color-surface-alt); color: var(--color-accent);
      font-size: 0.8125rem; outline: none; margin-top: 0.375rem;
    `
    this.dslrSelect.addEventListener('change', () => {
      if (window.snapsync && window.snapsync.setDslrCameraPort) {
        window.snapsync.setDslrCameraPort(this.dslrSelect.value)
      }
    })
    this.dslrSelectContainer.appendChild(this.dslrSelect)
    section.appendChild(this.dslrSelectContainer)

    // Scan button
    this.dslrScanBtn = document.createElement('button')
    this.dslrScanBtn.textContent = 'Scan for Camera'
    this.dslrScanBtn.id = 'dslr-scan-btn'
    this.dslrScanBtn.style.cssText = `
      padding: 0.375rem 0.875rem; border: 1px solid var(--color-text-muted); border-radius: 6px;
      background: var(--color-surface-alt); color: var(--color-text-sub); font-size: 0.75rem; cursor: pointer;
    `
    const updateWbChoices = (choices?: string[]) => {
      if (choices && choices.length > 0) {
        this.whiteBalanceChoices = choices
      }
      // Rebuild dropdown preserving current selection
      const currentVal = this.settings.dslrWhiteBalance
      const opts = this.whiteBalanceChoices.length > 0 ? [...this.whiteBalanceChoices] : ['Auto', 'Daylight', 'Shadow', 'Cloudy', 'Tungsten', 'Fluorescent', 'Flash']
      if (!opts.includes('Custom')) opts.push('Custom')
      this.wbSelect.innerHTML = ''
      for (const opt of opts) {
        const el = document.createElement('option')
        el.value = opt
        el.textContent = opt
        this.wbSelect.appendChild(el)
      }
      if (currentVal && opts.includes(currentVal)) {
        this.wbSelect.value = currentVal
      }
      const isCustomWb = this.wbSelect.value === 'Custom' || this.wbSelect.value === 'Color Temperature'
      this.wbKelvinRow.style.display = isCustomWb ? 'flex' : 'none'
    }

    this.dslrScanBtn.addEventListener('click', async () => {
      this.dslrScanBtn.disabled = true
      this.dslrScanBtn.textContent = 'Scanning…'
      try {
        const result = await window.snapsync?.detectDslr()
        this.dslrSelectContainer.style.display = 'none'
        this.dslrModel = result?.model || ''
        this.refreshLvToggle()
        
        if (result?.whiteBalanceChoices) {
          updateWbChoices(result.whiteBalanceChoices)
        }

        if (result?.connected) {
          this.dslrStatusEl.style.color = 'var(--color-success)'
          this.dslrStatusEl.textContent = `● Connected — ${result.model || 'Unknown camera'}`

          if (result.cameras && result.cameras.length > 1) {
            this.dslrSelect.innerHTML = ''
            result.cameras.forEach((c: any) => {
              const opt = document.createElement('option')
              opt.value = c.port
              opt.textContent = `${c.model} (${c.port})`
              if (c.model === result.model) opt.selected = true
              this.dslrSelect.appendChild(opt)
            })
            this.dslrSelectContainer.style.display = 'block'
          }
        } else {
          this.dslrStatusEl.style.color = 'var(--color-error)'
          this.dslrStatusEl.textContent = '● No camera detected — check USB cable'
        }
      } catch {
        this.dslrStatusEl.style.color = 'var(--color-error)'
        this.dslrStatusEl.textContent = '● Detection failed'
      }
      this.dslrScanBtn.disabled = false
      this.dslrScanBtn.textContent = 'Scan for Camera'
    })
    section.appendChild(this.dslrScanBtn)

    // Kill PTPCamera button (macOS: PTPCamera daemon steals USB from gphoto2)
    this.dslrKillPtpBtn = document.createElement('button')
    this.dslrKillPtpBtn.textContent = 'Kill Camera Daemon'
    this.dslrKillPtpBtn.id = 'dslr-kill-ptp-btn'
    this.dslrKillPtpBtn.style.cssText = `
      padding: 0.375rem 0.875rem; border: 1px solid var(--color-error); border-radius: 6px;
      background: var(--color-surface); color: var(--color-error); font-size: 0.75rem; cursor: pointer;
      margin-left: 0.5rem;
    `
    this.dslrKillPtpBtn.addEventListener('click', async () => {
      this.dslrKillPtpBtn.disabled = true
      this.dslrKillPtpBtn.textContent = 'Killing…'
      try {
        const result = await window.snapsync?.killPtpDaemon()
        if (result?.success) {
          this.dslrStatusEl.textContent = '● Daemon killed — re-scanning…'
          this.dslrStatusEl.style.color = 'var(--color-warning)'
          // Auto re-scan after killing
          const detectResult = await window.snapsync?.detectDslr()
          this.dslrModel = detectResult?.model || ''
          this.refreshLvToggle()
          if (detectResult?.connected) {
            this.dslrStatusEl.style.color = 'var(--color-success)'
            this.dslrStatusEl.textContent = `● Connected — ${detectResult.model || 'Unknown camera'}`
          } else {
            this.dslrStatusEl.style.color = 'var(--color-error)'
            this.dslrStatusEl.textContent = '● No camera detected — check USB cable'
          }
        } else {
          this.dslrStatusEl.style.color = 'var(--color-error)'
          this.dslrStatusEl.textContent = '● Failed to kill daemon'
        }
      } catch {
        this.dslrStatusEl.style.color = 'var(--color-error)'
        this.dslrStatusEl.textContent = '● Failed to kill daemon'
      }
      this.dslrKillPtpBtn.disabled = false
      this.dslrKillPtpBtn.textContent = 'Kill Camera Daemon'
    })
    section.appendChild(this.dslrKillPtpBtn)

    // Wire up button events
    this.webcamModeBtn.addEventListener('click', () => {
      this.settings.cameraMode = 'webcam'
      this.refreshCameraSourceUI()
      this.markDirty()
    })
    this.dslrModeBtn.addEventListener('click', () => {
      this.settings.cameraMode = 'dslr'
      this.refreshCameraSourceUI()
      this.markDirty()
    })

    this.refreshCameraSourceUI()
    return section
  }

  /**
   * Update the segmented control and webcam row visibility to reflect
   * the current settings.cameraMode value.
   */
  private refreshCameraSourceUI() {
    const isDslr = this.settings.cameraMode === 'dslr'

    const active = 'background: var(--color-accent); color: var(--color-accent-fg);'
    const inactive = 'background: var(--color-surface); color: var(--color-text-sub);'
    this.webcamModeBtn.style.cssText = `flex: 1; padding: 0.625rem; font-size: 0.8125rem; font-weight: 600; border: none; cursor: pointer; transition: background 150ms; ${isDslr ? inactive : active}`
    this.dslrModeBtn.style.cssText = `flex: 1; padding: 0.625rem; font-size: 0.8125rem; font-weight: 600; border: none; cursor: pointer; transition: background 150ms; ${isDslr ? active : inactive}`

    if (this.webcamDeviceRow && this.cameraSelect) {
      if (isDslr) {
        this.webcamDeviceRow.style.display = ''
        this.cameraSelect.disabled = true
        this.cameraSelect.style.opacity = '0.45'
        this.cameraSelect.innerHTML = '<option value="">N/A</option>'
      } else {
        this.cameraSelect.disabled = false
        this.cameraSelect.style.opacity = '1'
        this.populateDevices()
      }
    }

    if (this.dslrScanBtn) {
      this.dslrScanBtn.disabled = !isDslr
      this.dslrScanBtn.style.opacity = isDslr ? '1' : '0.35'
      this.dslrScanBtn.style.cursor = isDslr ? 'pointer' : 'default'
    }
    if (this.dslrKillPtpBtn) {
      this.dslrKillPtpBtn.disabled = !isDslr
      this.dslrKillPtpBtn.style.opacity = isDslr ? '1' : '0.35'
      this.dslrKillPtpBtn.style.cursor = isDslr ? 'pointer' : 'default'
    }

    // Removed dimming so it's always interactable in the limited modal
  }

  // -------------------------------------------------------------------------
  // Devices section
  // -------------------------------------------------------------------------

  private createDevicesSection(): HTMLDivElement {
    const section = document.createElement('div')
    section.style.cssText = 'margin-bottom: 1.5rem; padding-bottom: 1.5rem; border-bottom: 1px solid var(--color-border);'

    const title = document.createElement('h3')
    title.textContent = 'Devices'
    title.style.cssText = 'font-size: 0.8125rem; font-weight: 600; color: var(--color-text-sub); margin: 0 0 1rem; text-transform: uppercase; letter-spacing: 0.05em;'
    section.appendChild(title)

    // Wrap webcam camera select so we can hide it in DSLR mode
    this.webcamDeviceRow = document.createElement('div')

    this.cameraSelect = document.createElement('select')
    this.cameraSelect.style.cssText = this.selectStyle()
    const cameraLabel = this.createSelectLabel('Webcam Device', this.cameraSelect)
    this.webcamDeviceRow.appendChild(cameraLabel)
    this.webcamDeviceRow.appendChild(this.cameraSelect)
    section.appendChild(this.webcamDeviceRow)

    this.audioSelect = document.createElement('select')
    this.audioSelect.style.cssText = this.selectStyle()
    const audioLabel = this.createSelectLabel('Audio Output', this.audioSelect)
    section.appendChild(audioLabel)
    section.appendChild(this.audioSelect)

    this.cameraSelect.addEventListener('change', () => {
      this.settings.cameraDeviceId = this.cameraSelect.value || undefined
      this.markDirty()
    })

    this.audioSelect.addEventListener('change', () => {
      this.settings.audioDeviceId = this.audioSelect.value || undefined
      this.markDirty()
    })

    return section
  }

  private selectStyle(): string {
    return `
      width: 100%; padding: 0.5rem; margin-bottom: 0.75rem;
      border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-surface); color: var(--color-accent); font-size: 0.8125rem; outline: none;
    `
  }

  private createSelectLabel(text: string, select: HTMLSelectElement): HTMLLabelElement {
    const label = document.createElement('label')
    label.textContent = text
    label.style.cssText = 'display: block; font-size: 0.75rem; color: var(--color-text-sub); margin-bottom: 0.25rem;'
    return label
  }

  private async populateDevices() {
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()

      this.cameraSelect.innerHTML = ''
      const defaultCam = document.createElement('option')
      defaultCam.value = ''
      defaultCam.textContent = 'Default Camera'
      this.cameraSelect.appendChild(defaultCam)
      for (const d of devices.filter((d) => d.kind === 'videoinput')) {
        const opt = document.createElement('option')
        opt.value = d.deviceId
        opt.textContent = d.label || `Camera ${this.cameraSelect.options.length}`
        if (d.deviceId === this.settings.cameraDeviceId) opt.selected = true
        this.cameraSelect.appendChild(opt)
      }

      this.audioSelect.innerHTML = ''
      const defaultAudio = document.createElement('option')
      defaultAudio.value = ''
      defaultAudio.textContent = 'Default Audio Output'
      this.audioSelect.appendChild(defaultAudio)
      for (const d of devices.filter((d) => d.kind === 'audiooutput')) {
        const opt = document.createElement('option')
        opt.value = d.deviceId
        opt.textContent = d.label || `Audio ${this.audioSelect.options.length}`
        if (d.deviceId === this.settings.audioDeviceId) opt.selected = true
        this.audioSelect.appendChild(opt)
      }
    } catch {
      this.cameraSelect.innerHTML = '<option value="">Camera list unavailable</option>'
      this.audioSelect.innerHTML = '<option value="">Audio list unavailable</option>'
    }
  }

  private createField(
    label: string,
    min: number,
    max: number,
    currentValue: number,
    onChange: (value: number) => void,
    isEven: boolean
  ): HTMLDivElement {
    const field = document.createElement('div')
    field.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0.75rem; background: ${isEven ? 'var(--color-surface-alt)' : 'var(--color-surface)'}; border-bottom: 1px solid var(--color-border);`

    const lbl = document.createElement('label')
    lbl.textContent = label
    lbl.style.cssText = 'font-size: 0.8125rem; color: var(--color-text-sub); font-weight: 500;'
    field.appendChild(lbl)

    const input = document.createElement('input')
    input.type = 'number'
    input.min = String(min)
    input.max = String(max)
    input.value = String(currentValue)
    input.style.cssText = `
      width: 60px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600;
      outline: none; text-align: center; box-sizing: border-box;
    `

    this.numInputs.push(input)

    input.addEventListener('focus', () => { input.style.borderColor = 'var(--color-text-muted)'; input.style.boxShadow = '0 0 0 1px var(--color-text-muted)' })
    input.addEventListener('blur', () => { input.style.borderColor = 'var(--color-border)'; input.style.boxShadow = 'none' })

    input.addEventListener('change', () => {
      let val = parseInt(input.value, 10)
      if (isNaN(val)) val = min
      val = Math.max(min, Math.min(max, val))
      input.value = String(val)
      onChange(val)
    })

    field.appendChild(input)
    return field
  }

  private createFloatField(
    label: string,
    min: number,
    max: number,
    step: number,
    currentValue: number,
    onChange: (value: number) => void,
    isEven: boolean
  ): HTMLDivElement {
    const field = document.createElement('div')
    field.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0.75rem; background: ${isEven ? 'var(--color-surface-alt)' : 'var(--color-surface)'}; border-bottom: 1px solid var(--color-border);`

    const lbl = document.createElement('label')
    lbl.textContent = label
    lbl.style.cssText = 'font-size: 0.8125rem; color: var(--color-text-sub); font-weight: 500;'
    field.appendChild(lbl)

    const input = document.createElement('input')
    input.type = 'number'
    input.min = String(min)
    input.max = String(max)
    input.step = String(step)
    input.value = String(currentValue)
    input.style.cssText = `
      width: 60px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600;
      outline: none; text-align: center; box-sizing: border-box;
    `

    this.numInputs.push(input)

    input.addEventListener('focus', () => { input.style.borderColor = 'var(--color-text-muted)'; input.style.boxShadow = '0 0 0 1px var(--color-text-muted)' })
    input.addEventListener('blur', () => { input.style.borderColor = 'var(--color-border)'; input.style.boxShadow = 'none' })

    input.addEventListener('change', () => {
      let val = parseFloat(input.value)
      if (isNaN(val)) val = min
      val = Math.max(min, Math.min(max, val))
      input.value = String(val)
      onChange(val)
    })

    field.appendChild(input)
    return field
  }

  private createStringField(
    label: string,
    currentValue: string,
    onChange: (value: string) => void,
    isEven: boolean
  ): HTMLDivElement {
    const field = document.createElement('div')
    field.style.cssText = `display: flex; align-items: center; justify-content: space-between; padding: 0.5rem 0.75rem; background: ${isEven ? 'var(--color-surface-alt)' : 'var(--color-surface)'}; border-bottom: 1px solid var(--color-border);`

    const lbl = document.createElement('label')
    lbl.textContent = label
    lbl.style.cssText = 'font-size: 0.8125rem; color: var(--color-text-sub); font-weight: 500;'
    field.appendChild(lbl)

    const input = document.createElement('input')
    input.type = 'text'
    input.value = currentValue
    input.style.cssText = `
      width: 100px; padding: 0.375rem 0.5rem; border: 1px solid var(--color-border); border-radius: 6px;
      background: var(--color-bg); color: var(--color-accent); font-size: 0.875rem; font-weight: 600;
      outline: none; text-align: center; box-sizing: border-box;
    `

    this.strInputs.push(input)

    input.addEventListener('focus', () => { input.style.borderColor = 'var(--color-text-muted)'; input.style.boxShadow = '0 0 0 1px var(--color-text-muted)' })
    input.addEventListener('blur', () => { input.style.borderColor = 'var(--color-border)'; input.style.boxShadow = 'none' })

    input.addEventListener('change', () => {
      let val = input.value.trim()
      if (!val) val = 'auto'
      input.value = val
      onChange(val)
    })

    field.appendChild(input)
    return field
  }

  private refreshLvToggle() {
    const mode = this.settings.liveviewMode || 'mjpeg'
    const isCanon = this.dslrModel.toLowerCase().includes('canon')
    this.mjpegBtn.style.cssText = `padding: 0.375rem 0.75rem; font-size: 0.75rem; font-weight: 600; border: none; cursor: pointer; ${mode === 'mjpeg' ? 'background: var(--color-accent); color: var(--color-accent-fg);' : 'background: var(--color-surface); color: var(--color-text-sub);'}`
    this.pollingBtn.style.cssText = `padding: 0.375rem 0.75rem; font-size: 0.75rem; font-weight: 600; border: none; cursor: ${isCanon ? 'not-allowed' : 'pointer'}; ${mode === 'polling' ? 'background: var(--color-accent); color: var(--color-accent-fg);' : isCanon ? 'background: var(--color-surface); color: var(--color-text-muted);' : 'background: var(--color-surface); color: var(--color-text-sub);'}`
    this.pollingBtn.title = isCanon ? 'Polling not supported on Canon DSLRs (fires shutter instead of live preview)' : ''
  }

  private refreshFields() {
    this.refreshLvToggle()
    if (this.autoPreviewTrack) {
      const on = !!this.settings.autoPreview
      this.autoPreviewTrack.style.background = on ? 'var(--color-accent)' : 'var(--color-border)'
      this.autoPreviewThumb.style.left = on ? '23px' : '3px'
      this.autoPreviewThumb.style.background = on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'
    }

    if (this.mirrorLiveTrack) {
      const on = !!this.settings.mirrorLivePreview
      this.mirrorLiveTrack.style.background = on ? 'var(--color-accent)' : 'var(--color-border)'
      this.mirrorLiveThumb.style.left = on ? '23px' : '3px'
      this.mirrorLiveThumb.style.background = on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'
    }

    if (this.mirrorPostSessionTrack) {
      const on = !!this.settings.mirrorPostSessionPreview
      this.mirrorPostSessionTrack.style.background = on ? 'var(--color-accent)' : 'var(--color-border)'
      this.mirrorPostSessionThumb.style.left = on ? '23px' : '3px'
      this.mirrorPostSessionThumb.style.background = on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'
    }

    if (this.disableShutterCueTrack) {
      const on = !!this.settings.disableShutterCue
      this.disableShutterCueTrack.style.background = on ? 'var(--color-accent)' : 'var(--color-border)'
      this.disableShutterCueThumb.style.left = on ? '23px' : '3px'
      this.disableShutterCueThumb.style.background = on ? 'var(--color-accent-fg)' : 'var(--color-text-sub)'
    }

    if (this.passcodeInput) {
      this.passcodeInput.value = this.settings.settingsPasscode || ''
    }

    if (this.smSelect) {
      this.smSelect.value = this.settings.screenMode || 'windowed'
    }

    if (this.serverInput) {
      this.serverInput.value = this.settings.serverUrl || ''
    }

    const numValues = [
      this.settings.photoCount,
      this.settings.countdown,
      this.settings.captureInterval,
      this.settings.postCapturePreview,
      this.settings.shutterOffsetDelay || 0,
      this.settings.liveviewRetryAttempts || 1,
      this.settings.inactivityTimeout ?? 30
    ]
    for (let i = 0; i < this.numInputs.length; i++) {
      this.numInputs[i].value = String(numValues[i])
    }

    const dslrVals = [this.settings.dslrShutterSpeed || 'auto', this.settings.dslrIso || 'auto', this.settings.dslrAperture || 'auto']
    for (let i = 0; i < this.dslrSliderRefs.length; i++) {
      const { input, display, choices } = this.dslrSliderRefs[i]
      const val = dslrVals[i] || 'auto'
      const idx = choices.indexOf(val)
      input.value = String(idx >= 0 ? idx : 0)
      display.textContent = choices[parseInt(input.value)]
    }
    if (this.wbSelect) {
      this.wbSelect.value = this.settings.dslrWhiteBalance || 'Auto'
      const isCustomWb = this.wbSelect.value === 'Custom' || this.wbSelect.value === 'Color Temperature'
      this.wbKelvinRow.style.display = isCustomWb ? 'flex' : 'none'
    }
    if (this.wbKelvinInput) {
      const kv = this.settings.dslrWhiteBalanceKelvin || 5200
      this.wbKelvinInput.value = String(kv)
      this.wbKelvinDisplay.textContent = kv + 'K'
    }
  }

  private async fetchConnectedEvent(otp: string) {
    const url = this.settings.serverUrl.replace(/\/+$/, '')
    try {
      const res = await fetch(`${url}/api/booth/validate-otp?otp=${otp}`)
      const data = await res.json()
      if (data.valid) {
        this.connectedEvent = { name: data.event.name, date: data.event.date, description: data.event.description || '' }
        if (this.visible) this.refreshConnectionStatus()
      }
    } catch {}
  }

  private disconnect() {
    disconnectBoothSocket()
    this.settings.otp = ''
    window.snapsync?.saveSettings(this.settings)
    this.connectedEvent = null
    this.refreshConnectionStatus()
    // Also clear the OTP input value
    const otpInput = this.overlay.querySelector<HTMLInputElement>('input[maxlength="6"]')
    if (otpInput) otpInput.value = ''
  }

  private refreshConnectionStatus() {
    if (!this.connectionStatus) return
    if (boothSocket?.connected) {
      if (this.connectedEvent) {
        this.connectionStatus.innerHTML = `
          <div style="width:100%;background:var(--color-surface);border:1px solid var(--color-border);border-radius:8px;padding:0.75rem;box-sizing:border-box;">
            <div style="display:flex;align-items:center;gap:0.375rem;margin-bottom:0.5rem;">
              <span style="color:var(--color-success);font-size:0.8125rem;">●</span>
              <span style="color:var(--color-success);font-size:0.8125rem;font-weight:500;">Connected</span>
            </div>
            <div style="color:var(--color-accent);font-weight:600;font-size:0.9375rem;margin-bottom:0.25rem;">${this.connectedEvent.name}</div>
            <div style="color:var(--color-text-sub);font-size:0.75rem;margin-bottom:0.125rem;">${this.connectedEvent.date}</div>
            <div style="color:var(--color-text-muted);font-size:0.75rem;margin-bottom:0.5rem;">${this.connectedEvent.description}</div>
            <button id="disconnect-otp-btn" style="padding:0.375rem 0.75rem;background:var(--color-border);color:var(--color-error);border:1px solid var(--color-border);border-radius:6px;font-size:0.75rem;cursor:pointer;">Disconnect</button>
          </div>
        `
      } else {
        this.connectionStatus.innerHTML = `
          <div style="display:flex;align-items:center;gap:0.5rem;">
            <span style="color:var(--color-success);font-size:0.8125rem;">●</span>
            <span style="color:var(--color-text-sub);font-size:0.8125rem;">Connected</span>
            <button id="disconnect-otp-btn" style="margin-left:auto;padding:0.25rem 0.625rem;background:var(--color-border);color:var(--color-error);border:1px solid var(--color-border);border-radius:6px;font-size:0.6875rem;cursor:pointer;">Disconnect</button>
          </div>
        `
      }
      const btn = this.overlay.querySelector('#disconnect-otp-btn')
      if (btn) btn.addEventListener('click', () => this.disconnect())
    } else if (boothSocket) {
      this.connectionStatus.innerHTML = '<span style="color:var(--color-error);">●</span> Disconnected'
    } else {
      this.connectionStatus.innerHTML = '<span style="color:var(--color-text-muted);">○</span> Not connected'
    }
  }

  private markDirty() {
    this.dirty = true
  }

  private save() {
    this.settings.serverUrl = this.serverInput.value.replace(/\/+$/, '')
    if (this.smSelect) {
      this.settings.screenMode = this.smSelect.value as any
      if (this.settings.screenMode) {
        window.snapsync?.setScreenMode(this.settings.screenMode)
      }
    }
    this.onChange(this.settings)
    window.snapsync?.saveSettings(this.settings)
    if (this.settings.otp) {
      connectBoothSocket(this.settings.serverUrl, this.settings.otp)
      if (!this.connectedEvent) this.fetchConnectedEvent(this.settings.otp)
    } else if (boothSocket) {
      this.connectedEvent = null
      disconnectBoothSocket()
    }
    this.refreshConnectionStatus()
  }

  toggle(mode: 'full' | 'exposure' = 'full') {
    this.visible = !this.visible
    
    if (this.visible) {
      if (mode === 'exposure') {
        this.overlay.style.cssText = `
          position: absolute; right: 20px; bottom: 20px; background: var(--color-bg);
          flex-direction: column; border-radius: 12px;
          z-index: 30; pointer-events: all; width: 420px;
          box-shadow: var(--shadow-lg); border: 1px solid var(--color-border);
        `
        this.panel.style.cssText = `
          padding: 1.5rem;
          width: 100%; box-sizing: border-box;
          overflow-y: auto; max-height: 80vh;
        `
        this.layoutEl.style.display = 'none'
        this.devBtn.style.display = 'none'
        this.headerLogsBtn.style.display = 'none'
        this.panel.appendChild(this.dslrExposureSection)
        this.panel.appendChild(this.cardLogsRow)
        this.cardLogsRow.style.display = 'block'
      } else {
        this.overlay.style.cssText = `
          position: absolute; inset: 0; background: var(--color-bg);
          flex-direction: column;
          z-index: 30; pointer-events: all;
        `
        this.panel.style.cssText = `
          background: var(--color-bg); padding: 0;
          width: 100%; box-sizing: border-box;
          flex: 1; display: flex; flex-direction: column; min-height: 0;
        `
        this.layoutEl.style.display = 'flex'
        this.devBtn.style.display = 'inline-block'
        this.headerLogsBtn.style.display = 'inline-block'
        this.cardLogsRow.style.display = 'none'
        if (this.dslrExposureSection.parentElement !== this.panes.camera) {
          this.panes.camera.appendChild(this.dslrExposureSection)
        }
        this.switchTab('app')
      }
    }

    this.overlay.style.display = this.visible ? 'flex' : 'none'
    
    if (this.visible) {
      this.dirty = false
      window.snapsync?.getSettings().then((s) => {
        this.settings = { ...this.settings, ...s }
        // The Print section binds to a snapshot of printSettings captured at
        // construction time — rebuild it so edits mutate the freshly-loaded
        // settings object that save() actually persists.
        this.rebuildPrintPane()
        this.refreshFields()
        this.refreshConnectionStatus()
        this.refreshCameraSourceUI()
        if (this.settings.otp && boothSocket?.connected && !this.connectedEvent) {
          this.fetchConnectedEvent(this.settings.otp)
        }
      })
      this.populateDevices()
      // Show current DSLR detection status when panel opens
      window.snapsync?.detectDslr().then((result) => {
        if (!this.visible) return
        this.dslrModel = result?.model || ''
        this.refreshLvToggle()
        if (result?.connected) {
          this.dslrStatusEl.style.color = 'var(--color-success)'
          this.dslrStatusEl.textContent = `● ${result.model || 'Camera'} connected`
        } else {
          this.dslrStatusEl.style.color = 'var(--color-text-muted)'
          this.dslrStatusEl.textContent = '○ No DSLR detected'
        }
      }).catch(() => {})
    }
  }

  private logModal: HTMLDivElement | null = null

  public async showLogs() {
    if (!this.logModal) {
      this.logModal = document.createElement('div')
      this.logModal.style.cssText = `
        position: fixed; inset: 0; z-index: 200;
        display: none; align-items: center; justify-content: center;
        background: rgba(0,0,0,0.85); backdrop-filter: blur(8px);
      `
      this.logModal.addEventListener('click', (e) => {
        if (e.target === this.logModal) this.logModal!.style.display = 'none'
      })
      document.body.appendChild(this.logModal)
    }

    const result = await window.snapsync?.getLogs()
    let lines = result?.lines || []
    const logFilePath = result?.logFilePath || ''

    this.logModal.innerHTML = `
      <div style="background:var(--color-surface); border:1px solid var(--color-border); border-radius:12px; width:92%; max-width:900px; height:85vh; display:flex; flex-direction:column; overflow:hidden; box-shadow:var(--shadow-lg);">
        <div style="display:flex; align-items:center; justify-content:space-between; padding:0.875rem 1.25rem; border-bottom:1px solid var(--color-border); background:var(--color-surface);">
          <div>
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <span style="font-size:1rem; font-weight:700; color:var(--color-accent);">Application Logs</span>
              <span id="log-badge" style="font-size:0.75rem; background:var(--color-border); color:var(--color-text-sub); padding:0.15rem 0.5rem; border-radius:20px;">${lines.length} lines</span>
            </div>
            ${logFilePath ? `<div style="font-size:0.6875rem; color:var(--color-text-muted); margin-top:0.2rem; font-family:monospace; word-break:break-all;">${logFilePath}</div>` : ''}
          </div>
          <div style="display:flex; gap:0.5rem; align-items:center;">
            <button id="log-copy-btn" style="padding:0.4rem 0.8rem; background:var(--color-surface-alt); border:1px solid var(--color-text-muted); color:var(--color-text-sub); border-radius:6px; font-size:0.8125rem; cursor:pointer;">Copy</button>
            <button id="log-folder-btn" style="padding:0.4rem 0.8rem; background:var(--color-surface-alt); border:1px solid var(--color-text-muted); color:var(--color-text-sub); border-radius:6px; font-size:0.8125rem; cursor:pointer;">Open Folder</button>
            <button id="log-clear-btn" style="padding:0.4rem 0.8rem; background:var(--color-surface-alt); border:1px solid var(--color-text-muted); color:var(--color-text-sub); border-radius:6px; font-size:0.8125rem; cursor:pointer;">Clear</button>
            <button id="log-refresh-btn" style="padding:0.4rem 0.8rem; background:var(--color-accent); border:none; color:var(--color-accent-fg); border-radius:6px; font-size:0.8125rem; font-weight:600; cursor:pointer;">Refresh</button>
            <button id="close-logs-btn" style="background:none; border:none; color:var(--color-text-sub); cursor:pointer; font-size:1.25rem; padding:0 0.5rem;">✕</button>
          </div>
        </div>
        <div style="padding:0.6rem 1.25rem; border-bottom:1px solid var(--color-surface-alt); background:var(--color-surface); display:flex; gap:0.75rem; align-items:center;">
          <input id="log-filter-input" type="text" placeholder="Filter logs (e.g. DSLR, ERR, sony, upload)..." style="flex:1; padding:0.4rem 0.75rem; background:var(--color-bg); border:1px solid var(--color-border); border-radius:6px; color:var(--color-accent); font-size:0.8125rem; outline:none;" />
          <span id="log-matched-text" style="font-size:0.75rem; color:var(--color-text-muted);"></span>
        </div>
        <pre id="log-pre" style="flex:1; overflow:auto; padding:1rem 1.25rem; margin:0; font-size:0.75rem; line-height:1.55; color:var(--color-text-sub); font-family:ui-monospace,SFMono-Regular,Menlo,Monaco,monospace; background:var(--color-bg); white-space:pre-wrap; word-break:break-word;"></pre>
      </div>
    `

    const pre = this.logModal.querySelector<HTMLPreElement>('#log-pre')!
    const filterInput = this.logModal.querySelector<HTMLInputElement>('#log-filter-input')!
    const matchedText = this.logModal.querySelector<HTMLSpanElement>('#log-matched-text')!
    const badge = this.logModal.querySelector<HTMLSpanElement>('#log-badge')!
    const copyBtn = this.logModal.querySelector<HTMLButtonElement>('#log-copy-btn')!
    const folderBtn = this.logModal.querySelector<HTMLButtonElement>('#log-folder-btn')!
    const clearBtn = this.logModal.querySelector<HTMLButtonElement>('#log-clear-btn')!
    const refreshBtn = this.logModal.querySelector<HTMLButtonElement>('#log-refresh-btn')!
    const closeBtn = this.logModal.querySelector<HTMLButtonElement>('#close-logs-btn')!

    const render = () => {
      const q = filterInput.value.trim().toLowerCase()
      const filtered = q ? lines.filter((l: string) => l.toLowerCase().includes(q)) : lines
      matchedText.textContent = q ? `${filtered.length} matched` : ''
      pre.textContent = filtered.join('\n') || (q ? '(no matching log entries)' : '(no logs recorded yet)')
      pre.scrollTop = pre.scrollHeight
    }

    render()

    filterInput.addEventListener('input', render)

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(lines.join('\n'))
        copyBtn.textContent = 'Copied!'
        setTimeout(() => { copyBtn.textContent = 'Copy' }, 2000)
      } catch {
        copyBtn.textContent = 'Failed'
      }
    })

    folderBtn.addEventListener('click', () => {
      window.snapsync?.openLogFolder?.()
    })

    clearBtn.addEventListener('click', async () => {
      await window.snapsync?.clearLogs?.()
      lines = []
      badge.textContent = '0 lines'
      render()
    })

    refreshBtn.addEventListener('click', async () => {
      const fresh = await window.snapsync?.getLogs()
      lines = fresh?.lines || []
      badge.textContent = `${lines.length} lines`
      render()
    })

    closeBtn.addEventListener('click', () => {
      this.logModal!.style.display = 'none'
    })

    this.logModal.style.display = 'flex'
    filterInput.focus()
  }

  hide() {
    this.visible = false
    this.overlay.style.display = 'none'
  }

  private async showDiagnosticsModal() {
    const overlay = document.createElement('div')
    overlay.style.cssText = 'position: fixed; inset: 0; background: var(--color-bg); z-index: 100; display: flex; flex-direction: column; pointer-events: all; padding: 2rem; box-sizing: border-box;'

    const headerRow = document.createElement('div')
    headerRow.style.cssText = 'display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.5rem;'

    const closeBtn = document.createElement('button')
    closeBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`
    closeBtn.style.cssText = 'background: none; border: none; color: var(--color-text-sub); cursor: pointer; padding: 0.25rem; display: flex; align-items: center; border-radius: 6px;'
    closeBtn.addEventListener('click', () => overlay.remove())
    headerRow.appendChild(closeBtn)

    const title = document.createElement('h2')
    title.textContent = 'Upload Diagnostics'
    title.style.cssText = 'font-size: 1.25rem; font-weight: 700; margin: 0; flex: 1;'
    headerRow.appendChild(title)
    overlay.appendChild(headerRow)

    const listContainer = document.createElement('div')
    listContainer.style.cssText = 'flex: 1; overflow-y: auto;'
    overlay.appendChild(listContainer)

    const table = document.createElement('table')
    table.style.cssText = 'width: 100%; border-collapse: collapse; font-size: 0.8125rem; text-align: left;'
    
    const thead = document.createElement('thead')
    thead.innerHTML = `
      <tr style="color: var(--color-text-sub); border-bottom: 1px solid var(--color-border);">
        <th style="padding: 0.75rem;">Session ID</th>
        <th style="padding: 0.75rem;">Status</th>
        <th style="padding: 0.75rem;">Created</th>
        <th style="padding: 0.75rem;">Started</th>
        <th style="padding: 0.75rem; width: 200px;">Progress</th>
        <th style="padding: 0.75rem;">Retries</th>
        <th style="padding: 0.75rem;">Actions</th>
      </tr>
    `
    table.appendChild(thead)

    const tbody = document.createElement('tbody')
    table.appendChild(tbody)
    listContainer.appendChild(table)

    document.body.appendChild(overlay)

    const refreshDiagList = async () => {
      try {
        const history = await window.snapsync?.getRecentUploads(100) || []
        tbody.innerHTML = ''
        
        history.forEach((job, index) => {
          const tr = document.createElement('tr')
          const bg = index % 2 === 0 ? 'transparent' : 'rgba(255, 255, 255, 0.02)'
          tr.style.cssText = `border-bottom: 1px solid var(--color-surface-alt); color: var(--color-text-sub); background: ${bg};`
          
          let statusColor = 'var(--color-text-sub)'
          if (job.status === 'completed') statusColor = 'var(--color-success)'
          else if (job.status === 'failed') statusColor = 'var(--color-error)'
          else if (job.status === 'uploading') statusColor = 'var(--color-info)'

          const formatTime = (ts: number | null) => ts ? formatDateTime(ts) : '--'
          
          let progressHtml = '--'
          if (job.status === 'uploading' || job.status === 'completed') {
            const isDone = job.status === 'completed'
            const progData = Settings.progressMap[job.sessionId] || { percent: isDone ? 100 : 0, speed: '--', eta: '--' }
            const percentStr = isDone ? '100%' : `${progData.percent}%`
            const infoStr = isDone 
              ? `Done (${job.sizeBytes ? (job.sizeBytes / (1024 * 1024)).toFixed(2) + ' MB' : ''})` 
              : `${progData.percent}% · ${progData.speed} · ETA ${progData.eta}s`

            progressHtml = `
              <div style="width: 100%; min-width: 120px; background: var(--color-border); height: 6px; border-radius: 3px; overflow: hidden; margin-bottom: 0.25rem;">
                <div style="width: ${percentStr}; height: 100%; background: ${isDone ? 'var(--color-success)' : 'var(--color-info)'}; transition: width 0.2s linear;"></div>
              </div>
              <div style="font-size: 0.65rem; color: var(--color-text-sub);">${infoStr}</div>
            `
          }

          tr.innerHTML = `
            <td style="padding: 0.75rem;">${job.sessionId}</td>
            <td style="padding: 0.75rem; color: ${statusColor}; font-weight: 500;">${job.status.toUpperCase()}</td>
            <td style="padding: 0.75rem;">${formatDateTime(job.createdAt)}</td>
            <td style="padding: 0.75rem;">${formatTime(job.startedAt)}</td>
            <td style="padding: 0.75rem;">${progressHtml}</td>
            <td style="padding: 0.75rem;">${job.retryCount}</td>
            <td style="padding: 0.75rem; width: 120px;" class="actions-cell"></td>
          `

          const actionsCell = tr.querySelector('.actions-cell') as HTMLTableCellElement
          actionsCell.style.cssText = 'display: flex; gap: 0.5rem; padding: 0.75rem; align-items: center;'
          
          if (job.status === 'failed') {
            const retryBtn = document.createElement('button')
            retryBtn.textContent = 'Retry'
            retryBtn.style.cssText = 'padding: 0.25rem 0.5rem; border: none; background: var(--color-border); color: var(--color-accent); border-radius: 4px; cursor: pointer;'
            retryBtn.addEventListener('click', async () => {
              await window.snapsync?.retryUploadJob(job.id)
              refreshDiagList()
            })
            actionsCell.appendChild(retryBtn)
          } else if (job.status === 'uploading' || job.status === 'pending') {
            const stopBtn = document.createElement('button')
            stopBtn.textContent = 'Stop'
            stopBtn.style.cssText = 'padding: 0.25rem 0.5rem; border: none; background: var(--color-surface-alt); color: var(--color-error); border-radius: 4px; cursor: pointer;'
            stopBtn.addEventListener('click', async () => {
              await window.snapsync?.cancelUploadJob(job.id)
              refreshDiagList()
            })
            actionsCell.appendChild(stopBtn)
          }

          tbody.appendChild(tr)
        })
      } catch (err) {
        console.error(err)
      }
    }

    refreshDiagList()
    const intervalId = setInterval(refreshDiagList, 2000)

    closeBtn.addEventListener('click', () => {
      clearInterval(intervalId)
      overlay.remove()
    })
  }
  private async promptForDevOptions() {
    const overlay = document.createElement('div')
    overlay.style.cssText = 'position: fixed; inset: 0; background: var(--color-bg); z-index: 100; display: flex; flex-direction: column; pointer-events: all; padding: 2rem; box-sizing: border-box;'

    const headerRow = document.createElement('div')
    headerRow.style.cssText = 'display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.5rem;'

    const closeBtn = document.createElement('button')
    closeBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`
    closeBtn.style.cssText = 'background: none; border: none; color: var(--color-text-sub); cursor: pointer; padding: 0.25rem; display: flex; align-items: center; border-radius: 6px;'
    closeBtn.addEventListener('click', () => overlay.remove())
    headerRow.appendChild(closeBtn)

    const title = document.createElement('h2')
    title.textContent = 'Developer Access'
    title.style.cssText = 'font-size: 1.25rem; font-weight: 700; margin: 0; flex: 1;'
    headerRow.appendChild(title)

    overlay.appendChild(headerRow)

    const container = document.createElement('div')
    container.style.cssText = 'flex: 1; display: flex; align-items: center; justify-content: center;'

    const modal = document.createElement('div')
    modal.style.cssText = 'display: flex; flex-direction: column; gap: 1rem; width: 400px;'
    
    const input = document.createElement('input')
    input.type = 'password'
    input.placeholder = 'Enter Password'
    input.style.cssText = 'padding: 0.75rem; background: transparent; border: 1px solid var(--color-border); color: var(--color-accent); border-radius: 8px; width: 100%; box-sizing: border-box; outline: none;'
    input.addEventListener('focus', () => { input.style.borderColor = 'var(--color-text-muted)' })
    input.addEventListener('blur', () => { input.style.borderColor = 'var(--color-border)' })
    
    const err = document.createElement('div')
    err.style.cssText = 'color: var(--color-error); font-size: 0.8125rem; min-height: 1.2rem;'

    const row = document.createElement('div')
    row.style.cssText = 'display: flex; justify-content: flex-end; gap: 0.5rem;'
    
    const cancelBtn = document.createElement('button')
    cancelBtn.textContent = 'Cancel'
    cancelBtn.style.cssText = 'padding: 0.5rem 1rem; background: transparent; color: var(--color-text-sub); border: none; cursor: pointer; border-radius: 6px;'
    cancelBtn.addEventListener('click', () => overlay.remove())
    
    const submitBtn = document.createElement('button')
    submitBtn.textContent = 'Submit'
    submitBtn.style.cssText = 'padding: 0.5rem 1rem; background: var(--color-accent); color: var(--color-accent-fg); border: none; border-radius: 8px; font-weight: 600; cursor: pointer;'
    
    const checkPassword = async () => {
      const pw = input.value
      const hashBuffer = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(pw))
      const hashArray = Array.from(new Uint8Array(hashBuffer))
      const hashHex = hashArray.map(b => b.toString(16).padStart(2, '0')).join('')
      
      // Target hash for "snapsync12345"
      if (hashHex === '0511be070cf1f6d7744eeeb1db04c6d9ef1c03bb559fe9b471e09c10019aed81') {
        overlay.remove()
        this.showDevOptionsModal()
      } else {
        err.textContent = 'Incorrect password'
        input.value = ''
        input.focus()
      }
    }
    
    submitBtn.addEventListener('click', checkPassword)
    input.addEventListener('keydown', (e) => {
      e.stopPropagation()
      if (e.key === 'Enter') checkPassword()
      if (e.key === 'Escape') overlay.remove()
    })
    
    row.appendChild(cancelBtn)
    row.appendChild(submitBtn)
    modal.appendChild(input)
    modal.appendChild(err)
    modal.appendChild(row)
    container.appendChild(modal)
    overlay.appendChild(container)
    document.body.appendChild(overlay)
    input.focus()
  }

  private showDevOptionsModal() {
    const overlay = document.createElement('div')
    overlay.style.cssText = 'position: fixed; inset: 0; background: var(--color-bg); z-index: 100; display: flex; flex-direction: column; pointer-events: all; padding: 2rem; box-sizing: border-box;'

    const headerRow = document.createElement('div')
    headerRow.style.cssText = 'display: flex; align-items: center; gap: 0.75rem; margin-bottom: 1.5rem;'

    const closeBtn = document.createElement('button')
    closeBtn.innerHTML = `<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 12H5"/><path d="m12 19-7-7 7-7"/></svg>`
    closeBtn.style.cssText = 'background: none; border: none; color: var(--color-text-sub); cursor: pointer; padding: 0.25rem; display: flex; align-items: center; border-radius: 6px;'
    closeBtn.addEventListener('click', () => overlay.remove())
    headerRow.appendChild(closeBtn)

    const title = document.createElement('h2')
    title.textContent = 'Advanced Dev Options'
    title.style.cssText = 'font-size: 1.25rem; font-weight: 700; margin: 0; flex: 1;'
    headerRow.appendChild(title)

    const saveBtn = document.createElement('button')
    saveBtn.textContent = 'Apply Settings'
    saveBtn.style.cssText = `
      padding: 0.5rem 1.25rem;
      background: var(--color-accent); color: var(--color-accent-fg); border: none; border-radius: 8px;
      font-size: 0.875rem; font-weight: 600; cursor: pointer;
    `
    headerRow.appendChild(saveBtn)
    overlay.appendChild(headerRow)

    const listContainer = document.createElement('div')
    listContainer.style.cssText = 'flex: 1; overflow-y: auto;'
    overlay.appendChild(listContainer)

    const form = document.createElement('div')
    form.style.cssText = 'display: flex; flex-direction: column; gap: 1.5rem; max-width: 600px;'

    // Helper to style inputs
    const applyInputStyle = (el: HTMLInputElement) => {
      el.style.cssText = 'padding: 0.75rem; background: transparent; border: 1px solid var(--color-border); color: var(--color-accent); border-radius: 8px; width: 100%; box-sizing: border-box; outline: none; margin-top: 0.5rem;'
      el.addEventListener('focus', () => { el.style.borderColor = 'var(--color-text-muted)' })
      el.addEventListener('blur', () => { el.style.borderColor = 'var(--color-border)' })
      el.addEventListener('keydown', (e) => e.stopPropagation())
    }

    // Logs
    const logsRow = document.createElement('div')
    logsRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between; border: 1px solid var(--color-border); border-radius: 8px; padding: 1rem;'
    const logsLabel = document.createElement('label')
    logsLabel.textContent = 'Application Logs'
    logsLabel.style.color = 'var(--color-text-sub)'
    const logsBtn = document.createElement('button')
    logsBtn.textContent = 'View Logs'
    logsBtn.style.cssText = 'padding: 0.5rem 1rem; background: transparent; color: var(--color-text-sub); border: 1px solid var(--color-border); border-radius: 6px; cursor: pointer;'
    logsBtn.addEventListener('click', () => {
      overlay.remove()
      this.showLogs()
    })
    logsRow.appendChild(logsLabel)
    logsRow.appendChild(logsBtn)
    form.appendChild(logsRow)

    // Master Toggle
    const masterRow = document.createElement('div')
    masterRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between;'
    const masterLabel = document.createElement('label')
    masterLabel.textContent = 'Enable Network Simulations'
    masterLabel.style.color = 'var(--color-text-sub)'
    const masterToggle = document.createElement('input')
    masterToggle.type = 'checkbox'
    masterToggle.checked = !!this.settings.devSimulationEnabled
    masterRow.appendChild(masterLabel)
    masterRow.appendChild(masterToggle)
    form.appendChild(masterRow)

    // Offline Toggle
    const offlineRow = document.createElement('div')
    offlineRow.style.cssText = 'display: flex; align-items: center; justify-content: space-between;'
    const offlineLabel = document.createElement('label')
    offlineLabel.textContent = 'Simulate Complete Offline'
    offlineLabel.style.color = 'var(--color-text-sub)'
    const offlineToggle = document.createElement('input')
    offlineToggle.type = 'checkbox'
    offlineToggle.checked = !!this.settings.devSimulateOffline
    offlineRow.appendChild(offlineLabel)
    offlineRow.appendChild(offlineToggle)
    form.appendChild(offlineRow)

    // Latency
    const latencyRow = document.createElement('div')
    const latencyLabel = document.createElement('label')
    latencyLabel.textContent = 'Latency (ms, 0 = disabled)'
    latencyLabel.style.color = 'var(--color-text-sub)'
    const latencyInput = document.createElement('input')
    latencyInput.type = 'number'
    latencyInput.value = String(this.settings.devLatencyMs || 0)
    applyInputStyle(latencyInput)
    latencyRow.appendChild(latencyLabel)
    latencyRow.appendChild(latencyInput)
    form.appendChild(latencyRow)

    // Throttle
    const throttleRow = document.createElement('div')
    const throttleLabel = document.createElement('label')
    throttleLabel.textContent = 'Upload Throttle (KB/s, 0 = disabled)'
    throttleLabel.style.color = 'var(--color-text-sub)'
    const throttleInput = document.createElement('input')
    throttleInput.type = 'number'
    throttleInput.value = String(this.settings.devUploadThrottleKbps || 0)
    applyInputStyle(throttleInput)
    throttleRow.appendChild(throttleLabel)
    throttleRow.appendChild(throttleInput)
    form.appendChild(throttleRow)

    // Packet Loss
    const lossRow = document.createElement('div')
    const lossLabel = document.createElement('label')
    lossLabel.textContent = 'Packet Loss Rate (%)'
    lossLabel.style.color = 'var(--color-text-sub)'
    const lossInput = document.createElement('input')
    lossInput.type = 'number'
    lossInput.min = '0'
    lossInput.max = '100'
    lossInput.value = String(this.settings.devPacketLossPercent || 0)
    applyInputStyle(lossInput)
    lossRow.appendChild(lossLabel)
    lossRow.appendChild(lossInput)
    form.appendChild(lossRow)
    
    // Server Error
    const errRow = document.createElement('div')
    const errLabel = document.createElement('label')
    errLabel.textContent = 'Server Error Rate (5xx) (%)'
    errLabel.style.color = 'var(--color-text-sub)'
    const errInput = document.createElement('input')
    errInput.type = 'number'
    errInput.min = '0'
    errInput.max = '100'
    errInput.value = String(this.settings.devServerErrorPercent || 0)
    applyInputStyle(errInput)
    errRow.appendChild(errLabel)
    errRow.appendChild(errInput)
    form.appendChild(errRow)

    // Timeout Rate
    const timeoutRow = document.createElement('div')
    const timeoutLabel = document.createElement('label')
    timeoutLabel.textContent = 'Timeout Rate (%)'
    timeoutLabel.style.color = 'var(--color-text-sub)'
    const timeoutInput = document.createElement('input')
    timeoutInput.type = 'number'
    timeoutInput.min = '0'
    timeoutInput.max = '100'
    timeoutInput.value = String(this.settings.devTimeoutPercent || 0)
    applyInputStyle(timeoutInput)
    timeoutRow.appendChild(timeoutLabel)
    timeoutRow.appendChild(timeoutInput)
    form.appendChild(timeoutRow)

    saveBtn.addEventListener('click', () => {
      this.settings.devSimulationEnabled = masterToggle.checked
      this.settings.devSimulateOffline = offlineToggle.checked
      this.settings.devLatencyMs = parseInt(latencyInput.value, 10) || 0
      this.settings.devUploadThrottleKbps = parseInt(throttleInput.value, 10) || 0
      this.settings.devPacketLossPercent = parseInt(lossInput.value, 10) || 0
      this.settings.devServerErrorPercent = parseInt(errInput.value, 10) || 0
      this.settings.devTimeoutPercent = parseInt(timeoutInput.value, 10) || 0
      this.save()
      overlay.remove()
    })

    listContainer.appendChild(form)
    document.body.appendChild(overlay)
  }
}