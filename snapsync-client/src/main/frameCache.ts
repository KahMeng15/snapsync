import fs from 'fs'
import path from 'path'

/**
 * Caches frame configs + PNGs from the server into userData so the client
 * can composite offline. Structure:
 *   <userData>/frame-cache/<frameId>/config.json
 *   <userData>/frame-cache/<frameId>/frame.png
 */
export class FrameCache {
  private dir: string

  constructor(userDataPath: string) {
    this.dir = path.join(userDataPath, 'frame-cache')
    fs.mkdirSync(this.dir, { recursive: true })
  }

  /** Fetch all frames + images from the server. Returns the list cached. */
  async sync(serverUrl: string, otp: string, fetchFn: typeof fetch): Promise<{ id: string; name: string }[]> {
    const res = await fetchFn(`${serverUrl}/api/booth/frames`, { headers: { 'x-booth-otp': otp } })
    if (!res.ok) throw new Error(`Frames fetch failed: ${res.status}`)
    const data = await res.json() as { frames: any[] }
    const cached: { id: string; name: string }[] = []
    for (const frame of data.frames ?? []) {
      if (!frame?.id) continue
      const frameDir = path.join(this.dir, frame.id)
      fs.mkdirSync(frameDir, { recursive: true })
      const { imageUrl, ...config } = frame
      fs.writeFileSync(path.join(frameDir, 'config.json'), JSON.stringify(config, null, 2))
      try {
        const imgRes = await fetchFn(`${serverUrl}${imageUrl}`, { headers: { 'x-booth-otp': otp } })
        if (imgRes.ok) {
          const buf = Buffer.from(await imgRes.arrayBuffer())
          fs.writeFileSync(path.join(frameDir, 'frame.png'), buf)
        }
      } catch {
        // keep stale image if present
      }
      cached.push({ id: frame.id, name: frame.name ?? frame.id })
    }
    // Prune frames no longer on the server
    const validIds = new Set((data.frames ?? []).map((f: any) => f.id).filter(Boolean))
    for (const entry of fs.readdirSync(this.dir)) {
      if (!validIds.has(entry)) {
        try { fs.rmSync(path.join(this.dir, entry), { recursive: true, force: true }) } catch {}
      }
    }
    return cached
  }

  listCached(): { id: string; config: any }[] {
    try {
      return fs.readdirSync(this.dir)
        .filter(entry => fs.existsSync(path.join(this.dir, entry, 'config.json')))
        .map(entry => {
          try {
            return { id: entry, config: JSON.parse(fs.readFileSync(path.join(this.dir, entry, 'config.json'), 'utf-8')) }
          } catch { return null }
        })
        .filter(Boolean) as { id: string; config: any }[]
    } catch {
      return []
    }
  }

  getFrameImagePath(frameId: string): string | null {
    const p = path.join(this.dir, frameId, 'frame.png')
    return fs.existsSync(p) ? p : null
  }

  readFrameImage(frameId: string): Buffer | null {
    try { return fs.readFileSync(path.join(this.dir, frameId, 'frame.png')) } catch { return null }
  }
}
