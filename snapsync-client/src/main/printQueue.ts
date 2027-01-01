import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'

export interface PrintJob {
  id: string
  session_id: string
  image_path: string
  frame_name: string | null
  preset_id: string
  paper_size: string
  copies: number
  status: 'pending' | 'printing' | 'completed' | 'failed'
  retries: number
  error: string | null
  created_at: string
  updated_at: string
}

/**
 * Persistent print job queue, mirroring the OfflineQueue pattern (queue.db in userData).
 */
export class PrintQueue {
  private db: Database.Database

  constructor(userDataPath: string) {
    const dbPath = path.join(userDataPath, 'print-queue.db')
    this.db = new Database(dbPath)
    this.db.pragma('journal_mode = WAL')
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS print_jobs (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL,
        image_path TEXT NOT NULL,
        frame_name TEXT,
        preset_id TEXT NOT NULL DEFAULT '',
        paper_size TEXT NOT NULL DEFAULT '4x6',
        copies INTEGER NOT NULL DEFAULT 1,
        status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','printing','completed','failed')),
        retries INTEGER NOT NULL DEFAULT 0,
        error TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `)
    this.migrate()
  }

  private migrate() {
    const cols = this.db.pragma('table_info(print_jobs)') as { name: string }[]
    const has = (c: string) => cols.some(x => x.name === c)
    const add = (sql: string) => { try { this.db.exec(sql) } catch (e: any) { if (!String(e.message).includes('duplicate column name')) throw e } }
    if (!has('preset_id')) add(`ALTER TABLE print_jobs ADD COLUMN preset_id TEXT NOT NULL DEFAULT ''`)
    if (!has('paper_size')) add(`ALTER TABLE print_jobs ADD COLUMN paper_size TEXT NOT NULL DEFAULT '4x6'`)
    if (!has('copies')) add(`ALTER TABLE print_jobs ADD COLUMN copies INTEGER NOT NULL DEFAULT 1`)
    if (!has('retries')) add(`ALTER TABLE print_jobs ADD COLUMN retries INTEGER NOT NULL DEFAULT 0`)
    if (!has('error')) add(`ALTER TABLE print_jobs ADD COLUMN error TEXT`)
    this.db.exec(`CREATE INDEX IF NOT EXISTS idx_print_jobs_status ON print_jobs(status)`)
  }

  enqueue(job: { sessionId: string; imagePath: string; frameName?: string | null; presetId?: string; paperSize?: string; copies?: number }): string {
    const id = `pj_${Date.now()}_${Math.floor(Math.random() * 9000 + 1000)}`
    this.db.prepare(`
      INSERT INTO print_jobs (id, session_id, image_path, frame_name, preset_id, paper_size, copies)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      job.sessionId,
      job.imagePath,
      job.frameName ?? null,
      job.presetId ?? '',
      job.paperSize ?? '4x6',
      Math.max(1, Math.min(20, Math.round(job.copies ?? 1)))
    )
    console.log(`[print:queue] inserted job ${id} (session=${job.sessionId})`)
    return id
  }

  getPending(limit = 20): PrintJob[] {
    return this.db.prepare(`
      SELECT * FROM print_jobs WHERE status = 'pending' ORDER BY created_at ASC LIMIT ?
    `).all(limit) as PrintJob[]
  }

  markPrinting(id: string) {
    this.db.prepare(`UPDATE print_jobs SET status = 'printing', updated_at = datetime('now') WHERE id = ?`).run(id)
  }

  markCompleted(id: string) {
    this.db.prepare(`UPDATE print_jobs SET status = 'completed', error = NULL, updated_at = datetime('now') WHERE id = ?`).run(id)
  }

  markFailed(id: string, error: string, retry = false) {
    if (retry) {
      // WHERE retries < 3 means the update matches nothing once retries hit 3;
      // fall through to a permanent failure in that case (no stuck 'printing').
      const res = this.db.prepare(`UPDATE print_jobs SET status = 'pending', retries = retries + 1, error = ?, updated_at = datetime('now') WHERE id = ? AND retries < 3 AND status IN ('printing','pending')`).run(error, id)
      if (res.changes > 0) {
        console.warn(`[print:queue] job ${id} marked for retry (retries incremented, error=${error})`)
        return
      }
    }
    this.db.prepare(`UPDATE print_jobs SET status = 'failed', error = ?, updated_at = datetime('now') WHERE id = ?`).run(error, id)
    console.warn(`[print:queue] job ${id} marked FAILED (error=${error})`)
  }

  /** Recover a job from 'printing' to 'pending' after a backoff wait. */
  markPendingAgain(id: string) {
    this.db.prepare(`UPDATE print_jobs SET status = 'pending', updated_at = datetime('now') WHERE id = ? AND status = 'printing'`).run(id)
  }

  /** Reset jobs stuck in 'printing' after a crash/restart back to pending. */
  recoverPrinting(): number {
    const res = this.db.prepare(`UPDATE print_jobs SET status = 'pending', updated_at = datetime('now') WHERE status = 'printing'`).run()
    if (res.changes > 0) console.warn(`[print:queue] recovered ${res.changes} job(s) stuck in 'printing' after restart`)
    return res.changes
  }

  remove(id: string) {
    this.db.prepare(`DELETE FROM print_jobs WHERE id = ?`).run(id)
  }

  /** Clear finished jobs. Failed jobs are kept (they carry diagnostic info);
   * use clearAll to wipe everything. */
  clearCompleted() {
    this.db.prepare(`DELETE FROM print_jobs WHERE status = 'completed'`).run()
  }

  clearAll() {
    this.db.prepare(`DELETE FROM print_jobs`).run()
  }

  getAll(limit = 100): PrintJob[] {
    return this.db.prepare(`SELECT * FROM print_jobs ORDER BY created_at DESC LIMIT ?`).all(limit) as PrintJob[]
  }

  getDepth(): number {
    const row = this.db.prepare(`SELECT COUNT(*) as n FROM print_jobs WHERE status IN ('pending','printing')`).get() as { n: number }
    return row.n
  }

  cleanupOld(days = 7) {
    this.db.prepare(`DELETE FROM print_jobs WHERE status = 'completed' AND created_at < datetime('now', ?)`).run(`-${days} days`)
  }

  close() {
    this.db.close()
  }
}

export function fileExists(p: string): boolean {
  try { fs.accessSync(p); return true } catch { return false }
}
