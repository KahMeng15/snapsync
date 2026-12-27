import { Router, Request, Response } from 'express'
import multer from 'multer'
import path from 'path'
import fs from 'fs/promises'
import { v4 as uuidv4 } from 'uuid'
import { config, resolveMessages, getGlobalSettings, updateSessionShareTitle, getShareBaseUrl } from '@snapsync/shared'
import { logger } from '@snapsync/shared'
import { boothAuthMiddleware, authMiddleware, checkOtpRateLimit, recordFailedOtpAttempt } from '../middleware/authMiddleware'
import { io, operatorSubscriptions } from '../server'
import { processSinglePhoto, generateThumbnail, compileVerticalStrip, applyFrame } from '../pipeline'
import { getActiveFrames } from '../utils/frames'
import { parsePrintSettings, getPrintSettingsRaw, updatePrintSettingsRaw, type PrintSettings } from '@snapsync/shared'
import { ensurePhotoSession, getEventByOtp, updateEventSettingsById, getCameraSettings, updateCameraSettings, reservePhotoSession, updateUploadStatus, listEventPhotoSessions, setSessionDimensions, getEmailSendsBySession, createSessionShare, getSessionShares, createEmailSend, updateEmailSendStatus, getGlobalEmailDefaults, getPhotoSession, formatDate, formatTime, formatDateTime, getServerTimeZone } from '@snapsync/shared'
import sharp from 'sharp'
import { isSmtpConfigured, sendShareEmail, resolveEmailContent, renderTemplate } from '../utils/email'
import { resolveSafePath, isSafeSegment } from '../utils/safePath'

const router = Router()

export const pendingCommands: { id: string; type: string; settings?: any; createdAt: number }[] = []

function ensureEventDir(eventId: string): Promise<string> {
  const dir = config.eventPhotosDir(eventId)
  return fs.mkdir(dir, { recursive: true }).then(() => dir)
}

const storage = multer.diskStorage({
  destination: async (req, file, cb) => {
    const eventId = (req as any).eventId
    if (!eventId) return cb(new Error('No event ID'), '')
    try {
      const dir = await ensureEventDir(eventId)
      cb(null, dir)
    } catch (err: any) {
      cb(err, '')
    }
  },
  filename: (req, file, cb) => {
    const uniqueName = `${uuidv4()}${path.extname(file.originalname)}`
    cb(null, uniqueName)
  },
})

const upload = multer({
  storage,
  limits: { fileSize: config.upload.maxFileSize, files: config.upload.maxFiles },
  fileFilter: (req, file, cb) => {
    const allowed = ['.jpg', '.jpeg', '.png', '.webp', '.avif']
    const ext = path.extname(file.originalname).toLowerCase()
    cb(null, allowed.includes(ext))
  },
})

router.post('/session/reserve', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const rawSessionId = req.body?.sessionId
    if (typeof rawSessionId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(rawSessionId)) {
      return res.status(400).json({ error: 'Valid sessionId required' })
    }
    const sessionId = rawSessionId
    const eventId = (req as any).eventId
    const shareId = reservePhotoSession(sessionId, eventId)
    const baseUrl = getShareBaseUrl()
    const shareUrl = `${baseUrl.replace(/\/$/, '')}/${shareId}`

    const io = req.app.get('io')
    if (io) {
      io.emit('new-media', { eventId, sessionId, shareId, shareUrl, inProgress: true })
    }

    res.json({ shareId, shareUrl, sessionId })
  } catch (error: any) {
    logger.error(`Session reserve error: ${error.message}`)
    res.status(500).json({ error: error.message })
  }
})

router.get('/frames', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const eventId = (req as any).eventId
    const activeFrames = await getActiveFrames(eventId)
    
    const frames = activeFrames.map(f => ({
      ...f.config,
      imageUrl: `/api/booth/frames/${f.id}/image`
    }))

    res.json({ frames })
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to list frames' })
  }
})

router.get('/frames/:frameId/image', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const eventId = (req as any).eventId
    const frameId = req.params.frameId
    
    const framePath = path.join(config.eventFrames(eventId), frameId, 'frame.png')
    const resolvedPath = path.resolve(framePath)
    const resolvedFramesDir = path.resolve(config.eventFrames(eventId))
    if (resolvedPath !== resolvedFramesDir && !resolvedPath.startsWith(resolvedFramesDir + path.sep)) {
      return res.status(400).json({ error: 'Invalid path' })
    }
    
    res.sendFile(framePath)
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to serve frame image' })
  }
})

router.get('/sessions', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const eventId = (req as any).eventId
    const eventDir = config.eventPhotosDir(eventId)
    
    let files: string[] = []
    try { files = await fs.readdir(eventDir) } catch {}
    
    const photoCounts = new Map<string, number>()
    for (const name of files) {
      if (name.includes('_thumb') || name.includes('_strip')) continue
      const match = name.match(/^(.+)_(\d+)\.\w+$/)
      if (match) {
        const sessionId = match[1]
        photoCounts.set(sessionId, (photoCounts.get(sessionId) || 0) + 1)
      }
    }

    const dbSessions = listEventPhotoSessions(eventId, false)
    const sessions = dbSessions.map(s => ({
      sessionId: s.id,
      shareId: (s as any).share_id || null,
      createdAt: s.created_at,
      photoCount: photoCounts.get(s.id) || 0
    }))

    res.json({ sessions })
  } catch (error: any) {
    logger.error(`Failed to list booth sessions: ${error.message}`)
    res.status(500).json({ error: error.message })
  }
})

// Serve original session photos so the booth client can reprint past sessions
router.get('/sessions/:sessionId/photos', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const eventId = (req as any).eventId
    const sessionId = req.params.sessionId
    if (!isSafeSegment(sessionId)) return res.status(400).json({ error: 'Invalid session id' })

    const eventDir = config.eventPhotosDir(eventId)
    let files: string[] = []
    try { files = await fs.readdir(eventDir) } catch {}

    const photos = files
      .filter((f) => f.startsWith(`${sessionId}_`) && !f.includes('_thumb') && !f.includes('_strip'))
      .filter((f) => /^\d+\.\w+$/.test(f.slice(sessionId.length + 1)))
      .sort((a, b) => {
        const na = parseInt(a.slice(sessionId.length + 1), 10)
        const nb = parseInt(b.slice(sessionId.length + 1), 10)
        return na - nb
      })
      .map((f) => ({ filename: f, url: `/api/booth/sessions/${sessionId}/photos/${f}` }))

    res.json({ photos })
  } catch (error: any) {
    logger.error(`Failed to list session photos: ${error.message}`)
    res.status(500).json({ error: error.message })
  }
})

router.get('/sessions/:sessionId/photos/:filename', boothAuthMiddleware, async (req: Request, res: Response) => {
  try {
    const eventId = (req as any).eventId
    const sessionId = req.params.sessionId
    if (!isSafeSegment(sessionId) || !isSafeSegment(req.params.filename)) {
      return res.status(400).json({ error: 'Invalid path' })
    }

    const eventDir = path.resolve(config.eventPhotosDir(eventId))
    const filePath = resolveSafePath(eventDir, req.params.filename)
    if (!filePath || filePath !== path.resolve(eventDir, req.params.filename)) {
      return res.status(400).json({ error: 'Invalid path' })
    }

    // Ensure the file actually belongs to this session
    if (!req.params.filename.startsWith(`${sessionId}_`)) {
      return res.status(400).json({ error: 'Photo does not belong to session' })
    }

    res.sendFile(filePath)
  } catch (error: any) {
    res.status(500).json({ error: 'Failed to serve session photo' })
  }
})

router.post('/upload', boothAuthMiddleware, upload.array('photos', config.upload.maxFiles), async (req: Request, res: Response) => {
  let activeSessionId: string | undefined
  try {
    const files = req.files as Express.Multer.File[]
    if (!files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'No photos uploaded' })
    }

    const eventId = typeof (req as any).eventId === 'string' ? (req as any).eventId : undefined
    if (!eventId) {
      return res.status(400).json({ error: 'Valid eventId required' })
    }

    const rawSessionId = req.body?.sessionId
    const sessionId = typeof rawSessionId === 'string' && /^[a-zA-Z0-9_-]+$/.test(rawSessionId) ? rawSessionId : uuidv4()
    activeSessionId = sessionId

    const rawPhotoCount = req.body?.photoCount
    let parsedCount = files.length
    if (typeof rawPhotoCount === 'string' || typeof rawPhotoCount === 'number') {
      const parsed = parseInt(String(rawPhotoCount), 10)
      if (Number.isInteger(parsed) && parsed > 0) {
        parsedCount = parsed
      }
    }
    const count = parsedCount

    logger.info(`Booth upload: ${files.length} photos, event=${eventId}, session=${sessionId}`)

    const shareId = ensurePhotoSession(sessionId, eventId)
    const rawShareTitle = req.body?.shareTitle
    const shareTitle = typeof rawShareTitle === 'string' && rawShareTitle.trim() ? rawShareTitle.trim() : null
    if (shareTitle) {
      updateSessionShareTitle(sessionId, shareTitle)
    }

    const uploadStartTime = Date.now()
    const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0)
    updateUploadStatus(sessionId, 'uploading', { upload_started_at: uploadStartTime })

    const results: any[] = []
    const eventDir = config.eventPhotosDir(eventId)
    const framedDir = config.eventFramedPhotos(eventId)

    // Process original photos
    const rawPaths: string[] = []
    for (let i = 0; i < files.length; i++) {
      const file = files[i]
      const outputName = `${sessionId}_${i + 1}.webp`
      const thumbName = `${sessionId}_${i + 1}_thumb.webp`

      await processSinglePhoto(file.path, outputName, eventDir)
      await generateThumbnail(file.path, thumbName, eventDir)

      rawPaths.push(path.join(eventDir, outputName))

      results.push({
        raw: file.filename,
        output: outputName,
        thumbnail: thumbName,
      })
    }

    // Store dimensions from first processed photo
    try {
      const firstPhotoPath = path.join(eventDir, `${sessionId}_1.webp`)
      const meta = await sharp(firstPhotoPath).metadata()
      if (meta.width && meta.height) {
        setSessionDimensions(sessionId, meta.width, meta.height)
      }
    } catch (e: any) {
      logger.warn(`Could not store photo dimensions: ${e.message}`)
    }

    if (files.length >= 2) {
      const stripName = `${sessionId}_strip.webp`
      results.push({ strip: stripName })
      await compileVerticalStrip(
        files.slice(0, count).map((f) => f.path),
        Math.min(count, files.length),
        stripName,
        eventDir
      )
    }

    // Apply active frames
    const activeFrames = await getActiveFrames(eventId)
    const framedResults: { frameId: string; output: string; thumbnail: string }[] = []

    if (activeFrames.length > 0) {
      for (const frame of activeFrames) {
        try {
          if (frame.config.placeholders.length === 1 && rawPaths.length > 1) {
            for (let j = 0; j < rawPaths.length; j++) {
              const outputBaseName = `${sessionId}_${frame.id}_${j + 1}`
              await applyFrame([rawPaths[j]], frame.config, frame.imagePath, outputBaseName, framedDir)
              framedResults.push({
                frameId: frame.id,
                output: `${outputBaseName}.webp`,
                thumbnail: `${outputBaseName}_thumb.webp`
              })
            }
          } else if (rawPaths.length >= frame.config.placeholders.length) {
            const outputBaseName = `${sessionId}_${frame.id}`
            await applyFrame(rawPaths.slice(0, frame.config.placeholders.length), frame.config, frame.imagePath, outputBaseName, framedDir)
            framedResults.push({
              frameId: frame.id,
              output: `${outputBaseName}.webp`,
              thumbnail: `${outputBaseName}_thumb.webp`
            })
          } else {
            logger.warn(`Skipping frame ${frame.id}: Session has ${rawPaths.length} photos, but frame requires ${frame.config.placeholders.length}`)
          }
        } catch (err: any) {
          logger.error(`Failed to apply frame ${frame.id}: ${err.message}`)
        }
      }
    }

    const newMediaPayload = {
      eventId,
      sessionId,
      shareId,
      photoCount: files.length,
      timestamp: new Date().toISOString(),
      results: results.map((r) => ({
        output: r.output,
        thumbnail: r.thumbnail,
        strip: r.strip,
      })),
      framed: framedResults,
    }
    // Notify operator subscriptions for this event
    const subs = operatorSubscriptions.get(eventId)
    if (subs) {
      for (const sid of subs) {
        io.to(sid).emit('new-media', newMediaPayload)
      }
    }
    // Also broadcast to all connected sockets as fallback
    io.emit('new-media', newMediaPayload)

    for (const file of files) {
      await fs.unlink(file.path).catch(() => {})
    }

    const uploadElapsedMs = Date.now() - uploadStartTime
    const avgSpeedKbps = uploadElapsedMs > 0 ? (totalBytes / uploadElapsedMs) : 0
    updateUploadStatus(sessionId, 'complete', {
      upload_completed_at: Date.now(),
      upload_size_bytes: totalBytes,
      upload_avg_speed_kbps: avgSpeedKbps
    })

    res.json({ success: true, eventId, sessionId, shareId, photoCount: files.length, results })
  } catch (error: any) {
    logger.error(`Upload error: ${error.stack || error.message}`)
    try { if (activeSessionId) updateUploadStatus(activeSessionId, 'failed') } catch {}
    res.status(500).json({ error: error.message })
  }
})

router.post('/heartbeat', (req: Request, res: Response) => {
  res.json({ online: true, serverTime: new Date().toISOString() })
})

router.get('/status', (req: Request, res: Response) => {
  res.json({
    online: true,
    serverTime: new Date().toISOString(),
    version: '3.0.0',
  })
})

router.post('/remote-capture', authMiddleware, (req: Request, res: Response) => {
  const id = uuidv4()
  pendingCommands.push({ id, type: 'capture', createdAt: Date.now() })
  logger.info(`Remote capture command queued: ${id}`)
  res.json({ success: true, commandId: id })
})

router.post('/remote-start', authMiddleware, (req: Request, res: Response) => {
  const id = uuidv4()
  pendingCommands.push({ id, type: 'start', createdAt: Date.now() })
  logger.info(`Remote start command queued: ${id}`)
  res.json({ success: true, commandId: id })
})

router.post('/remote-go-home', authMiddleware, (req: Request, res: Response) => {
  const id = uuidv4()
  pendingCommands.push({ id, type: 'go-home', createdAt: Date.now() })
  logger.info(`Remote go-home command queued: ${id}`)
  res.json({ success: true, commandId: id })
})

router.post('/remote-pause', authMiddleware, (req: Request, res: Response) => {
  const id = uuidv4()
  const paused = req.body?.paused !== false
  pendingCommands.push({ id, type: paused ? 'pause' : 'resume', createdAt: Date.now() })
  logger.info(`Remote pause command queued: ${id} (paused=${paused})`)
  res.json({ success: true, commandId: id })
})

router.get('/commands', boothAuthMiddleware, (req: Request, res: Response) => {
  const commands = pendingCommands.splice(0)
  res.json({ commands })
})

router.get('/validate-otp', (req: Request, res: Response) => {
  if (checkOtpRateLimit(req, res)) return
  
  const otp = (req.query.otp || '').toString().trim()
  if (!otp || otp.length !== 6) {
    recordFailedOtpAttempt(req)
    return res.status(400).json({ valid: false, error: 'Invalid OTP format' })
  }
  const event = getEventByOtp(otp)
  if (!event) {
    recordFailedOtpAttempt(req)
    return res.json({ valid: false, error: 'OTP not found or expired' })
  }
  res.json({
    valid: true,
    event: {
      id: event.id,
      name: event.name,
      date: event.date,
      description: event.description,
    },
  })
})

router.get('/camera-settings', boothAuthMiddleware, async (req: Request, res: Response) => {
  const model = req.query.model as string
  if (!model) return res.status(400).json({ error: 'Model required' })
  const settings = getCameraSettings(model)
  if (settings) {
    res.json({ success: true, settings })
  } else {
    res.json({ success: false })
  }
})

router.post('/camera-settings', boothAuthMiddleware, async (req: Request, res: Response) => {
  const { model, dslrIso, dslrShutterSpeed, dslrAperture, dslrFocusMode, dslrWhiteBalance, dslrWhiteBalanceKelvin } = req.body
  if (!model) return res.status(400).json({ error: 'Model required' })
  updateCameraSettings(model, { dslrIso, dslrShutterSpeed, dslrAperture, dslrFocusMode, dslrWhiteBalance, dslrWhiteBalanceKelvin })
  res.json({ success: true })
})

router.get('/settings', async (req: Request, res: Response) => {
  if (checkOtpRateLimit(req, res)) return
  
  const otp = (req.query.otp as string || '').trim()
  if (otp.length !== 6) {
    recordFailedOtpAttempt(req)
    return res.status(400).json({ error: 'OTP required as query param' })
  }
  const event = getEventByOtp(otp)
  if (!event) {
    recordFailedOtpAttempt(req)
    return res.status(404).json({ error: 'Event not found for OTP' })
  }
    const globals = getGlobalSettings();
  res.json({
    eventName: event.name,
    photoCount: event.photo_count,
    countdown: event.countdown,
    captureInterval: event.capture_interval,
    postCapturePreview: event.post_capture_preview,
    dslrIso: event.dslr_iso,
    dslrShutterSpeed: event.dslr_shutterspeed,
    dslrAperture: event.dslr_aperture,
    dslrFocusMode: event.dslr_focus_mode,
    dslrWhiteBalance: event.dslr_whitebalance,
    dslrWhiteBalanceKelvin: event.dslr_whitebalance_kelvin,
    messages: {
      homepage: resolveMessages(event, globals, 'homepage'),
      countdown: resolveMessages(event, globals, 'countdown'),
      postSession: resolveMessages(event, globals, 'post_session'),
      shareTitle: resolveMessages(event, globals, 'share_title')
    },
    msgOrder: (event as any).msg_order || (globals as any).msg_order || 'random',
    printSettings: parsePrintSettings(getPrintSettingsRaw(event.id))
  })
})

router.post('/settings', async (req: Request, res: Response) => {
  if (checkOtpRateLimit(req, res)) return

  const { photoCount, countdown, captureInterval, postCapturePreview, dslrIso, dslrShutterSpeed, dslrAperture, dslrFocusMode, dslrWhiteBalance, dslrWhiteBalanceKelvin, otp } = req.body
  if (!otp) {
    recordFailedOtpAttempt(req)
    return res.status(400).json({ error: 'OTP required' })
  }
  const event = getEventByOtp(otp)
  if (!event) {
    recordFailedOtpAttempt(req)
    return res.status(404).json({ error: 'Event not found for OTP' })
  }
  const settings: any = {
    photoCount: Math.max(1, Math.min(4, photoCount ?? event.photo_count)),
    countdown: Math.max(3, Math.min(10, countdown ?? event.countdown)),
    captureInterval: Math.max(0, Math.min(5, captureInterval ?? event.capture_interval)),
    postCapturePreview: Math.max(1, Math.min(5, postCapturePreview ?? event.post_capture_preview)),
  }
  
  settings.dslrIso = dslrIso ?? event.dslr_iso
  settings.dslrShutterSpeed = dslrShutterSpeed ?? event.dslr_shutterspeed
  settings.dslrAperture = dslrAperture ?? event.dslr_aperture
  settings.dslrFocusMode = dslrFocusMode ?? event.dslr_focus_mode
  settings.dslrWhiteBalance = dslrWhiteBalance ?? event.dslr_whitebalance
  settings.dslrWhiteBalanceKelvin = dslrWhiteBalanceKelvin ?? event.dslr_whitebalance_kelvin
  
  updateEventSettingsById(event.id, settings)
  logger.info('Booth settings synced to event', { eventId: event.id, ...settings })

  // Print settings: persist + include in the broadcast when provided
  let printSettings: PrintSettings | undefined
  if (req.body.printSettings !== undefined) {
    printSettings = parsePrintSettings(req.body.printSettings)
    updatePrintSettingsRaw(event.id, JSON.stringify(printSettings))
    logger.info('Print settings synced to event', { eventId: event.id })
  }

  io.emit('settings-updated', { eventId: event.id, settings, printSettings })
  res.json({ success: true, settings, printSettings })
})


router.post('/email-session', async (req: Request, res: Response) => {
  if (checkOtpRateLimit(req, res)) return

  const rawSessionId = req.body?.sessionId
  const rawEmail = req.body?.recipientEmail
  const otpHeader = req.headers['x-booth-otp']
  const otp = typeof otpHeader === 'string' ? otpHeader : Array.isArray(otpHeader) ? otpHeader[0] : ''

  if (typeof rawSessionId !== 'string' || !/^[a-zA-Z0-9_-]+$/.test(rawSessionId)) {
    return res.status(400).json({ error: 'Valid sessionId required' })
  }
  const sessionId = rawSessionId

  if (!otp) {
    recordFailedOtpAttempt(req)
    return res.status(400).json({ error: 'OTP required' })
  }
  const event = getEventByOtp(otp)
  if (!event) {
    recordFailedOtpAttempt(req)
    return res.status(404).json({ error: 'Event not found for OTP' })
  }
  if (event.email_enabled === 0) return res.status(403).json({ error: 'Email is disabled for this event' })

  if (!isSmtpConfigured()) {
    return res.status(503).json({ error: 'Email is not configured on this server' })
  }

  const emailRegex = /^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+$/
  if (typeof rawEmail !== 'string' || rawEmail.length > 254 || !emailRegex.test(rawEmail)) {
    return res.status(400).json({ error: 'Invalid email address' })
  }
  const recipientEmail = rawEmail

  const emails = getEmailSendsBySession(sessionId)
  if (emails.length >= 20) {
    return res.status(429).json({ error: 'Too many emails for this session' })
  }

  let shareId: string | null = null
  const existingFailed = emails.find(e => e.recipient_email === recipientEmail && e.status === 'failed')
  if (existingFailed) {
    shareId = existingFailed.share_id
  } else {
    const shares = getSessionShares(sessionId)
    const primaryShare = shares.find(s => s.is_active === 1)
    if (primaryShare) {
      shareId = primaryShare.id
    } else {
      shareId = createSessionShare(sessionId)
    }
  }

  const globalDefaults = getGlobalEmailDefaults()
  const template = resolveEmailContent(event, globalDefaults)

  const baseUrl = getShareBaseUrl()
  const shareUrl = `${baseUrl.replace(/\/$/, '')}/${shareId}`

  try {
    const { getSessionPhotoAttachments } = await import('../utils/email')
    const attachments = await getSessionPhotoAttachments(event, sessionId)
    const photoCount = attachments.length || 1

    const session = getPhotoSession(sessionId)
    const sessionTimeRaw = session?.created_at || (sessionId.startsWith('session_') ? Number(sessionId.replace('session_', '')) : null) || event.created_at || Date.now()
    const serverTz = getServerTimeZone()
    const eventDate = formatDate(sessionTimeRaw, serverTz)
    const eventTime = formatTime(sessionTimeRaw, serverTz)
    const eventDateTime = formatDateTime(sessionTimeRaw, serverTz)

    const renderedBody = renderTemplate(template.body, {
      shareUrl,
      eventName: event.name,
      photoCount,
      organizer: event.organizer || '',
      contactInfo: event.contact_info || '',
      eventDate,
      eventTime,
      eventDateTime,
      shareTitle: ''
    })

    const renderedSubject = renderTemplate(template.subject, {
      eventName: event.name,
      photoCount,
      organizer: event.organizer || '',
      eventDate,
      eventTime,
      eventDateTime
    })

    const emailSendId = createEmailSend({
      sessionId,
      eventId: event.id,
      shareId: shareId!,
      recipientEmail,
      sentByName: 'Booth Guest'
    })

    const result = await sendShareEmail({
      to: recipientEmail,
      subject: renderedSubject,
      body: renderedBody,
      fromName: template.fromName,
      attachments
    })

    updateEmailSendStatus(emailSendId, result.success ? 'sent' : 'failed', {
      errorCode: result.errorCode,
      errorMessage: result.errorMessage,
      sentAt: result.sentAt
    })

    if (!result.success) {
      return res.status(500).json({ success: false, error: result.errorMessage })
    }

    res.json({ success: true })
  } catch (err: any) {
    logger.error('Error in booth email route', err)
    res.status(500).json({ error: err.message })
  }
})

export default router
