import Database from 'better-sqlite3'
import path from 'path'
import fs from 'fs'
import { randomInt, randomBytes } from 'crypto'
import { config } from './config'
import { logger } from './logger'

const dbDir = path.join(config.storage.logs, '..', 'db')
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true })
}

const dbPath = path.join(dbDir, 'snapsync.db')
const db = new Database(dbPath)

function addColumn(table: string, def: string) {
  try {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${def}`)
  } catch (e: any) {
    if (!e.message.includes('duplicate column name')) throw e;
  }
}

db.pragma('journal_mode = WAL')
db.pragma('foreign_keys = ON')

// Remove old tables
db.exec(`DROP TABLE IF EXISTS share_tokens`)
db.exec(`DROP TABLE IF EXISTS sessions`)

db.exec(`
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    date TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    otp TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','upcoming','completed','inactive')),
    photo_count INTEGER NOT NULL DEFAULT 4,
    countdown INTEGER NOT NULL DEFAULT 5,
    capture_interval INTEGER NOT NULL DEFAULT 1,
    post_capture_preview INTEGER NOT NULL DEFAULT 2,
    dslr_iso TEXT NOT NULL DEFAULT 'auto',
    dslr_shutterspeed TEXT NOT NULL DEFAULT 'auto',
    dslr_aperture TEXT NOT NULL DEFAULT 'auto',
    dslr_focus_mode TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    share_originals INTEGER NOT NULL DEFAULT 1
  )
`)

try {
  db.exec(`ALTER TABLE events ADD COLUMN share_originals INTEGER NOT NULL DEFAULT 1`)
} catch (e: any) {
  // Column already exists
}

db.exec(`
  CREATE TABLE IF NOT EXISTS global_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    photo_count INTEGER NOT NULL DEFAULT 4,
    countdown INTEGER NOT NULL DEFAULT 5,
    capture_interval INTEGER NOT NULL DEFAULT 1,
    post_capture_preview INTEGER NOT NULL DEFAULT 2,
    dslr_iso TEXT NOT NULL DEFAULT 'auto',
    dslr_shutterspeed TEXT NOT NULL DEFAULT 'auto',
    dslr_aperture TEXT NOT NULL DEFAULT 'auto',
    dslr_focus_mode TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS camera_settings (
    model TEXT PRIMARY KEY,
    dslr_iso TEXT NOT NULL DEFAULT 'auto',
    dslr_shutterspeed TEXT NOT NULL DEFAULT 'auto',
    dslr_aperture TEXT NOT NULL DEFAULT 'auto',
    dslr_focus_mode TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance TEXT NOT NULL DEFAULT 'auto',
    dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS audit_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_email TEXT,
    action TEXT NOT NULL,
    ip_address TEXT,
    details TEXT,
    created_at TEXT DEFAULT (datetime('now'))
  )
`)

export function logAuditAction(userEmail: string, action: string, ipAddress: string, details?: string) {
  try {
    const stmt = db.prepare(`
      INSERT INTO audit_log (user_email, action, ip_address, details)
      VALUES (?, ?, ?, ?)
    `)
    stmt.run(userEmail, action, ipAddress, details ? JSON.stringify(details) : null)
  } catch (error) {
    logger.error('Failed to write audit log', { error })
  }
}

// Add new columns if missing (for existing DBs)
try { db.exec(`ALTER TABLE events ADD COLUMN photo_count INTEGER NOT NULL DEFAULT 4`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN countdown INTEGER NOT NULL DEFAULT 5`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN capture_interval INTEGER NOT NULL DEFAULT 1`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN post_capture_preview INTEGER NOT NULL DEFAULT 2`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN dslr_iso TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN dslr_shutterspeed TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN dslr_aperture TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN dslr_focus_mode TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE global_settings ADD COLUMN dslr_aperture TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN dslr_focus_mode TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE events ADD COLUMN dslr_whitebalance TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN dslr_whitebalance TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE camera_settings ADD COLUMN dslr_whitebalance TEXT NOT NULL DEFAULT 'auto'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE events ADD COLUMN dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE events ADD COLUMN obfuscate_links INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN expiry_type TEXT NOT NULL DEFAULT 'none'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN expiry_value TEXT NOT NULL DEFAULT ''`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN organizer TEXT NOT NULL DEFAULT ''`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN contact_info TEXT NOT NULL DEFAULT ''`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN operator_password TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }


try { db.exec(`ALTER TABLE global_settings ADD COLUMN dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN organizer TEXT NOT NULL DEFAULT ''`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN contact_info TEXT NOT NULL DEFAULT ''`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

// Phase 2: Rate Limits & Bandwidth
try { db.exec(`ALTER TABLE global_settings ADD COLUMN api_rate_limit_admin INTEGER NOT NULL DEFAULT 2000`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN api_rate_limit_share INTEGER NOT NULL DEFAULT 300`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN bw_limit_admin INTEGER NOT NULL DEFAULT 10000`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; } // in MB/15m
try { db.exec(`ALTER TABLE global_settings ADD COLUMN bw_limit_share INTEGER NOT NULL DEFAULT 100`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; } // in MB/15m
try { db.exec(`ALTER TABLE global_settings ADD COLUMN lockout_duration INTEGER NOT NULL DEFAULT 5`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; } // in minutes
try { db.exec(`ALTER TABLE global_settings ADD COLUMN remote_preview_max_viewers INTEGER NOT NULL DEFAULT 3`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

// Auto-upgrade legacy restrictive defaults for admin if still set to old phase-2 limits
try { db.exec(`UPDATE global_settings SET api_rate_limit_admin = 2000 WHERE id = 1 AND api_rate_limit_admin <= 500`) } catch (e) {}
try { db.exec(`UPDATE global_settings SET bw_limit_admin = 10000 WHERE id = 1 AND bw_limit_admin <= 1000`) } catch (e) {}

try { db.exec(`ALTER TABLE camera_settings ADD COLUMN dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

// --- Motivational Messages Migrations --- (must run BEFORE the UPDATE that seeds msg_ defaults below)
try { db.exec(`ALTER TABLE events ADD COLUMN msg_homepage TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN msg_countdown TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN msg_post_session TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN msg_share_title TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE events ADD COLUMN msg_order TEXT NOT NULL DEFAULT 'random'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_homepage TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_countdown TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_post_session TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_share_title TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_order TEXT NOT NULL DEFAULT 'random'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_seq_index_homepage INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_seq_index_countdown INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_seq_index_post_session INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE global_settings ADD COLUMN msg_seq_index_share_title INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

// Seed defaults row
db.exec(`
  INSERT OR IGNORE INTO global_settings (id, photo_count, countdown, capture_interval, post_capture_preview, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode, dslr_whitebalance, dslr_whitebalance_kelvin)
  VALUES (1, 4, 5, 1, 2, 'auto', 'auto', 'auto', 'auto', 'auto', 5200) /* organizer/contact_info added below */
`)

// Seed message defaults
db.exec(`
  UPDATE global_settings SET 
    msg_homepage = COALESCE(msg_homepage, '["The spotlight is yours. Show your smile!", "Ready to show off that stunning smile?", "Unleash your inner superstar and let loose!", "Unleash your inner superstar and have some fun!", "epic vibes await you here!", "Ready for the best vibes of the day?", "Get in frame and show your smile!", "Create a unforgettable memory today!", "Ready for the best vibes of the event?", "Grab a prop, grab a friend, and let loose!", "Time to shine! Strike a pose!", "Let''s capture some incredible magic!", "Don''t be shy, have a blast!", "Ready for the best moments of the day?", "Your unforgettable moment starts now!", "Ready to show off that epic smile?", "Your gorgeous moment starts now!", "The spotlight is yours. Have some fun!", "Unleash your inner superstar and have a blast!", "Your epic moment starts now!", "Ready for the best photos of the night?", "Ready to show off that unforgettable smile?", "gorgeous photos await you here!", "Ready for the best moments of the event?", "epic moments await you here!", "Ready for the best snapshots of the event?", "Step right up and have some fun!", "The spotlight is yours. Strike a pose!", "stunning vibes await you here!", "Time to shine! Make a memory!", "Create a beautiful memory today!", "We''re here to make moments. Let''s go!", "Don''t be shy, capture the vibe!", "Unleash your inner superstar and strike a pose!", "It''s photo time! Make a memory!", "Ready to show off that beautiful smile?", "Ready to show off that incredible smile?", "Unleash your inner superstar and show your smile!", "Let''s capture some beautiful magic!", "Unleash your inner superstar and get creative!", "fabulous keepsakes await you here!", "Let''s capture some epic magic!", "Create a fabulous memory today!", "Your hilarious moment starts now!", "Get in frame and have some fun!", "Get in frame and capture the vibe!", "Unleash your inner superstar and capture the vibe!", "We''re here to make photos. Let''s go!", "Ready for the best photos of the evening?", "Time to shine! Have some fun!", "incredible moments await you here!", "Grab a prop, grab a friend, and strike a pose!", "The spotlight is yours. Have a blast!", "It''s photo time! Have some fun!", "Create a epic memory today!", "Your stunning moment starts now!", "Let''s capture some unforgettable magic!", "The spotlight is yours. Make a memory!", "We''re here to make vibes. Let''s go!", "Grab a prop, grab a friend, and capture the vibe!", "Don''t be shy, make a memory!", "Ready for the best keepsakes of the day?", "Let''s capture some hilarious magic!", "fabulous photos await you here!", "Grab a prop, grab a friend, and have a blast!", "It''s photo time! Have a blast!", "Don''t be shy, strike a pose!", "Your beautiful moment starts now!", "Get in frame and get creative!", "Ready for the best moments of the night?", "Grab a prop, grab a friend, and make a memory!", "The spotlight is yours. Capture the vibe!", "unforgettable keepsakes await you here!", "Step right up and have a blast!", "Let''s capture some stunning magic!", "Let''s capture some gorgeous magic!", "Get in frame and make a memory!", "Time to shine! Show your smile!", "The spotlight is yours. Let loose!", "Ready for the best moments of the party?", "Step right up and strike a pose!", "Don''t be shy, show your smile!", "Ready for the best vibes of the party?", "It''s photo time! Let loose!", "Get in frame and have a blast!", "Ready to show off that fabulous smile?", "Don''t be shy, have some fun!", "Get in frame and let loose!", "Time to shine! Let loose!", "Ready for the best snapshots of the celebration?", "Time to shine! Have a blast!", "Ready for the best memories of the event?", "Grab a prop, grab a friend, and show your smile!", "The spotlight is yours. Get creative!", "Create a gorgeous memory today!", "Ready for the best memories of the day?", "Don''t be shy, get creative!", "Let''s capture some fabulous magic!", "Create a stunning memory today!", "unforgettable snapshots await you here!"]'),
    msg_countdown = COALESCE(msg_countdown, '["Ready... Set... Hug!", "Work the camera! Goofy vibes only!", "Stay completely still... and smile big!", "Look right here, here we go!", "Don''t blink! Looking sharp!", "Last chance to pose!", "Give me your best goofy look!", "Stay completely still... and act natural!", "Show me what you got! Hug!", "Get close, get fun, and pose!", "Don''t blink! Looking fantastic!", "Stay completely still... and laugh!", "Show me what you got! Act natural!", "Last chance to laugh!", "Looking sharp! Hold it right there!", "Work the camera! Fierce vibes only!", "Big crazy energy! 3, 2, 1..!", "Here comes the flash! Look stunning!", "Flash that sharp smile!", "3, 2, 1... look up!", "Last chance to act natural!", "Perfection! Now act natural!", "Say cheese, here we go!", "Give me your best silly look!", "3, 2, 1... shine!", "Big goofy energy! 3, 2, 1..!", "Here comes the flash! Look sharp!", "Here comes the flash! Look gorgeous!", "Here comes the flash! Look flawless!", "Work the camera! Fun vibes only!", "Last chance to look up!", "3, 2, 1... hug!", "Get close, get serious, and pose!", "Get ready for the flash, here we go!", "Give me your best crazy look!", "Don''t blink! Looking amazing!", "Looking fantastic! Hold it right there!", "Flash that stunning smile!", "Here comes the flash! Look fantastic!", "Looking amazing! Hold it right there!", "Get close, get dramatic, and pose!", "Ready... Set... Shine!", "Eyes on the lens, here we go!", "Ready... Set... Say cheese!", "Ready... Set... Smile big!", "Perfection! Now shine!", "Looking stunning! Hold it right there!", "Get close, get crazy, and pose!", "Looking gorgeous! Hold it right there!", "Give me your best serious look!", "Last chance to smile big!", "Work the camera! Joyful vibes only!", "Ready... Set... Pose!", "Stay completely still... and say cheese!", "Give me your best fun look!", "Big serious energy! 3, 2, 1..!", "Show me what you got! Say cheese!", "Big fun energy! 3, 2, 1..!", "Ready... Set... Laugh!", "Stay completely still... and pose!", "3, 2, 1... say cheese!", "Big dramatic energy! 3, 2, 1..!", "Looking flawless! Hold it right there!", "Show me what you got! Smile big!", "Here comes the flash! Look amazing!", "Perfection! Now look up!", "Flash that amazing smile!", "Watch the birdie, here we go!", "Flash that fantastic smile!", "3, 2, 1... smile big!", "Show me what you got! Shine!", "Stay completely still... and shine!", "Last chance to hug!", "Stay completely still... and hug!", "Don''t blink! Looking gorgeous!", "3, 2, 1... pose!", "Work the camera! Dramatic vibes only!", "Here comes the flash! Look fabulous!", "Ready... Set... Look up!", "Show me what you got! Pose!", "Perfection! Now hug!", "Flash that fabulous smile!", "3, 2, 1... act natural!", "Flash that flawless smile!", "Don''t blink! Looking flawless!", "Work the camera! Crazy vibes only!", "Big joyful energy! 3, 2, 1..!", "Last chance to shine!", "Give me your best dramatic look!", "Work the camera! Serious vibes only!", "3, 2, 1... laugh!", "Work the camera! Silly vibes only!", "Perfection! Now smile big!", "Ready... Set... Act natural!", "Last chance to say cheese!", "Perfection! Now laugh!", "Get close, get silly, and pose!", "Show me what you got! Laugh!", "Don''t blink! Looking stunning!", "Big fierce energy! 3, 2, 1..!"]'),
    msg_post_session = COALESCE(msg_post_session, '["Incredible! Great energy!", "Nailed it! Pure perfection!", "What a session! Looking absolutely epic!", "All done! Picture perfect!", "Processing your hilarious photos now..!", "Fantastic! That belongs in a magazine!", "Processing your fabulous photos now..!", "Processing your epic photos now..!", "Nailed it! You''re a natural at this!", "Amazing! Picture perfect!", "What a session! Looking absolutely hilarious!", "Wow, Picture perfect every single time!", "That was fun! So photogenic!", "What a session! Looking absolutely brilliant!", "Nailed it! Absolutely stunning!", "Those turned out stellar!", "Wow! You''re a natural at this!", "All done! Looking sharp!", "What a session! Looking absolutely classic!", "Wow! Absolutely stunning!", "Amazing! You''re a natural at this!", "Fantastic! You''re a natural at this!", "We captured some stellar moments!", "Wow, Absolutely stunning every single time!", "Those turned out fabulous!", "Incredible! Looking sharp!", "Just beautiful. Absolutely stunning!", "Fantastic! Picture perfect!", "Wow, Flawless poses every single time!", "Incredible! Absolutely stunning!", "Wow, Such a great vibe every single time!", "Just beautiful. So photogenic!", "Just beautiful. Such a great vibe!", "Fantastic! Pure perfection!", "I think we got some hilarious ones there!", "Incredible! Picture perfect!", "Wow! You completely nailed it!", "I think we got some fabulous ones there!", "Gorgeous! Pure perfection!", "All done! Great energy!", "Wow, Looking sharp every single time!", "Gorgeous! Looking sharp!", "Incredible! You''re a natural at this!", "Uploading your fabulous captures!", "Processing your classic photos now..!", "Perfect! You completely nailed it!", "That was fun! Looking sharp!", "Amazing! That belongs in a magazine!", "Those turned out beautiful!", "That was fun! Such a great vibe!", "Processing your beautiful photos now..!", "Those turned out epic!", "Wow, So photogenic every single time!", "Processing your brilliant photos now..!", "Perfect! That belongs in a magazine!", "That was fun! Flawless poses!", "We captured some classic moments!", "Gorgeous! That belongs in a magazine!", "Incredible! You completely nailed it!", "Wow, Great energy every single time!", "Uploading your beautiful captures!", "Uploading your hilarious captures!", "Those turned out unforgettable!", "What a session! Looking absolutely stellar!", "Gorgeous! You''re a natural at this!", "Perfect! Pure perfection!", "Perfect! Such a great vibe!", "Processing your stellar photos now..!", "Wow! Picture perfect!", "We captured some unforgettable moments!", "Processing your unforgettable photos now..!", "We captured some hilarious moments!", "What a session! Looking absolutely fabulous!", "Just beautiful. Flawless poses!", "Amazing! Pure perfection!", "I think we got some stellar ones there!", "All done! Flawless poses!", "Perfect! Absolutely stunning!", "I think we got some brilliant ones there!", "Nailed it! That belongs in a magazine!", "Just beautiful. Picture perfect!", "What a session! Looking absolutely unforgettable!", "All done! Such a great vibe!", "What a session! Looking absolutely beautiful!", "All done! Absolutely stunning!", "Those turned out hilarious!", "Just beautiful. Looking sharp!", "Perfect! You''re a natural at this!", "Nailed it! You completely nailed it!", "Gorgeous! Great energy!", "Incredible! Flawless poses!", "Oh snap! You''re a natural at this!", "Amazing! Absolutely stunning!", "Uploading your epic captures!", "I think we got some classic ones there!", "Amazing! So photogenic!", "Uploading your classic captures!", "That was fun! Picture perfect!", "Oh snap! Pure perfection!", "That was fun! Absolutely stunning!"]'),
    msg_share_title = COALESCE(msg_share_title, '["Your photo booth memories are live!", "Relive the perfect moments!", "Your unforgettable captures have arrived!", "Memories secured. Enjoy your pictures!", "Relive the amazing moments!", "Memories secured. Enjoy your snapshots!", "Take these unforgettable snapshots home with you!", "Here they are: your unforgettable photos!", "Your beautiful captures have arrived!", "A collection of beautiful moments!", "Your fabulous captures have arrived!", "Relive the unforgettable moments!", "The keepsakes from your beautiful session!", "Your silly captures have arrived!", "Download your keepsakes below!", "A collection of fun keepsakes!", "A collection of fun memories!", "Download your snapshots below!", "Success! Your snapshots are saved!", "Success! Your photos are saved!", "Memories secured. Enjoy your photos!", "Success! Your keepsakes are saved!", "Your photo booth snapshots are live!", "Here they are: your epic moments!", "Your digital snapshots are ready to share!", "Here is your personal gallery of captures!", "The pictures from your epic session!", "Your digital photos are ready to share!", "Download your memories below!", "Take these unforgettable keepsakes home with you!", "Your digital keepsakes are ready to share!", "Your perfect photos are ready!", "Your digital captures are ready to share!", "Take these perfect moments home with you!", "Relive the epic moments!", "Your perfect captures have arrived!", "Here is your personal gallery of snapshots!", "The memories from your fabulous session!", "Here they are: your fun moments!", "Your photo booth pictures are live!", "Download your pictures below!", "Your beautiful photos are ready!", "Here they are: your fun snapshots!", "Freshly captured keepsakes just for you!", "Take these fun memories home with you!", "The captures from your epic session!", "Success! Your moments are saved!", "Here is your personal gallery of keepsakes!", "Here they are: your amazing memories!", "Take these fabulous moments home with you!", "Here they are: your fun captures!", "A collection of unforgettable captures!", "A collection of unforgettable memories!", "A collection of perfect photos!", "Grab your snapshots right here!", "Freshly captured pictures just for you!", "Memories secured. Enjoy your memories!", "Freshly captured memories just for you!", "Your digital pictures are ready to share!", "Take these silly moments home with you!", "A collection of fabulous pictures!", "Your digital memories are ready to share!", "Freshly captured captures just for you!", "Freshly captured photos just for you!", "Your fabulous photos are ready!", "Take these fun photos home with you!", "Take these fun captures home with you!", "Your digital moments are ready to share!", "A collection of epic snapshots!", "Your amazing captures have arrived!", "Grab your photos right here!", "The snapshots from your unforgettable session!", "Your photo booth keepsakes are live!", "Your photo booth captures are live!", "The moments from your amazing session!", "Grab your moments right here!", "Your fun photos are ready!", "Here they are: your silly snapshots!", "Here they are: your perfect moments!", "Memories secured. Enjoy your captures!", "Success! Your captures are saved!", "Your unforgettable photos are ready!", "Take these epic snapshots home with you!", "The memories from your beautiful session!", "Take these amazing memories home with you!", "Your photo booth moments are live!", "Here is your personal gallery of pictures!", "Take these silly keepsakes home with you!", "Take these amazing pictures home with you!", "Grab your captures right here!", "The pictures from your beautiful session!", "Memories secured. Enjoy your moments!", "Success! Your pictures are saved!", "The captures from your fun session!", "Download your photos below!", "Your silly photos are ready!", "Your fun captures have arrived!", "Here is your personal gallery of memories!", "Freshly captured snapshots just for you!", "The photos from your amazing session!"]')
  WHERE id = 1
`)

// Status CHECK constraint migration for existing DBs
try {
  const eventsTableInfo = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='events'").get() as { sql: string } | undefined
  if (eventsTableInfo?.sql && !eventsTableInfo.sql.includes("'upcoming'")) {
    db.pragma('foreign_keys = OFF')
    db.exec(`
      BEGIN TRANSACTION;
      CREATE TABLE events_status_migrated (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        date TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        otp TEXT NOT NULL UNIQUE,
        status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','upcoming','completed','inactive')),
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        photo_count INTEGER NOT NULL DEFAULT 4,
        countdown INTEGER NOT NULL DEFAULT 5,
        capture_interval INTEGER NOT NULL DEFAULT 1,
        post_capture_preview INTEGER NOT NULL DEFAULT 2,
        dslr_iso TEXT NOT NULL DEFAULT 'auto',
        dslr_shutterspeed TEXT NOT NULL DEFAULT 'auto',
        dslr_aperture TEXT NOT NULL DEFAULT 'auto',
        dslr_focus_mode TEXT NOT NULL DEFAULT 'auto',
        dslr_whitebalance TEXT NOT NULL DEFAULT 'auto',
        dslr_whitebalance_kelvin INTEGER NOT NULL DEFAULT 5200,
        obfuscate_links INTEGER NOT NULL DEFAULT 0,
        expiry_type TEXT NOT NULL DEFAULT 'none',
        expiry_value TEXT NOT NULL DEFAULT '',
        organizer TEXT NOT NULL DEFAULT '',
        contact_info TEXT NOT NULL DEFAULT '',
        share_originals INTEGER NOT NULL DEFAULT 1,
        operator_password TEXT,
        msg_homepage TEXT,
        msg_countdown TEXT,
        msg_post_session TEXT,
        msg_share_title TEXT,
        msg_order TEXT NOT NULL DEFAULT 'random',
        email_subject TEXT,
        email_body TEXT,
        email_from_name TEXT,
        email_enabled INTEGER NOT NULL DEFAULT 1
      );
      INSERT INTO events_status_migrated SELECT 
        id, name, date, description, otp, status, created_at, photo_count, countdown, capture_interval,
        post_capture_preview, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode,
        dslr_whitebalance, dslr_whitebalance_kelvin, obfuscate_links, expiry_type, expiry_value,
        organizer, contact_info, share_originals, operator_password, msg_homepage, msg_countdown,
        msg_post_session, msg_share_title, msg_order, email_subject, email_body, email_from_name, email_enabled
      FROM events;
      DROP TABLE events;
      ALTER TABLE events_status_migrated RENAME TO events;
      COMMIT;
    `)
    db.pragma('foreign_keys = ON')
  }
} catch (e: any) {
  logger.error('Failed to migrate events status CHECK constraint', { error: e.message })
}



db.exec(`
  CREATE TABLE IF NOT EXISTS photo_sessions (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_photo_sessions_event
    ON photo_sessions(event_id)
`)

try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN archived INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN share_id TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN upload_status TEXT NOT NULL DEFAULT 'reserved'`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN upload_started_at INTEGER`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN upload_completed_at INTEGER`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN upload_size_bytes INTEGER`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN upload_avg_speed_kbps REAL`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN width INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN height INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

try { db.exec(`ALTER TABLE photo_sessions ADD COLUMN share_title TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
// ----------------------------------------

db.exec(`
  CREATE TABLE IF NOT EXISTS event_shares (
    token TEXT PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES events(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

db.exec(`
  CREATE UNIQUE INDEX IF NOT EXISTS idx_photo_sessions_share_id
    ON photo_sessions(share_id)
    WHERE share_id IS NOT NULL
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS session_shares (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES photo_sessions(id) ON DELETE CASCADE,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

try {
  const existingWithShareId = db.prepare('SELECT id, share_id, created_at FROM photo_sessions WHERE share_id IS NOT NULL').all() as any[]
  const checkShare = db.prepare('SELECT 1 FROM session_shares WHERE id = ?')
  const insertShare = db.prepare('INSERT INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, ?)')
  db.transaction(() => {
    for (const session of existingWithShareId) {
      if (!checkShare.get(session.share_id)) {
        insertShare.run(session.share_id, session.id, session.created_at)
      }
    }
  })()
} catch (e) {
  logger.error('Migration failed for session_shares', e)
}

db.exec(`
  CREATE TABLE IF NOT EXISTS email_sends (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES photo_sessions(id) ON DELETE CASCADE,
    event_id TEXT NOT NULL,
    share_id TEXT NOT NULL REFERENCES session_shares(id) ON DELETE CASCADE,
    recipient_email TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','sent','failed')),
    error_code TEXT,
    error_message TEXT,
    sent_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    sent_by_name TEXT
  )
`)

db.exec(`
  CREATE INDEX IF NOT EXISTS idx_email_sends_session
    ON email_sends(session_id)
`)

try { db.exec(`ALTER TABLE global_settings ADD COLUMN email_subject_default TEXT`) } catch {}
try { db.exec(`ALTER TABLE global_settings ADD COLUMN email_body_default TEXT`) } catch {}
try { db.exec(`ALTER TABLE global_settings ADD COLUMN email_from_name TEXT`) } catch {}

try { db.exec(`ALTER TABLE events ADD COLUMN email_subject TEXT`) } catch {}
try { db.exec(`ALTER TABLE events ADD COLUMN email_body TEXT`) } catch {}
try { db.exec(`ALTER TABLE events ADD COLUMN email_from_name TEXT`) } catch {}
try { db.exec(`ALTER TABLE events ADD COLUMN email_enabled INTEGER NOT NULL DEFAULT 1`) } catch {}

// --- Print settings (JSON column; see shared/print.ts for the shape) ---
try { db.exec(`ALTER TABLE events ADD COLUMN print_settings TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin','operator')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

try { db.exec(`ALTER TABLE users ADD COLUMN name TEXT`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE users ADD COLUMN is_disabled INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }
try { db.exec(`ALTER TABLE users ADD COLUMN is_superadmin INTEGER NOT NULL DEFAULT 0`) } catch (e: any) { if (!e.message.includes("duplicate column name")) throw e; }

db.exec(`
  CREATE TABLE IF NOT EXISTS share_analytics (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    share_id TEXT NOT NULL,
    ip_address TEXT,
    device_type TEXT,
    os TEXT,
    browser TEXT,
    action TEXT NOT NULL,
    target_file TEXT,
    source TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  )
`)

db.exec(`
  CREATE TABLE IF NOT EXISTS event_operators (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    access_token TEXT NOT NULL UNIQUE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    FOREIGN KEY(event_id) REFERENCES events(id) ON DELETE CASCADE
  )
`)

const insertEvent = db.prepare(`
  INSERT INTO events (id, name, date, description, otp, status, photo_count, countdown, capture_interval, post_capture_preview, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode, dslr_whitebalance, dslr_whitebalance_kelvin, obfuscate_links, expiry_type, expiry_value, organizer, contact_info)
  VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`)

const updateEvent = db.prepare(`
  UPDATE events SET name = ?, date = ?, description = ?, photo_count = ?, countdown = ?, capture_interval = ?, post_capture_preview = ?, dslr_iso = ?, dslr_shutterspeed = ?, dslr_aperture = ?, dslr_focus_mode = ?, dslr_whitebalance = ?, dslr_whitebalance_kelvin = ?, obfuscate_links = ?, expiry_type = ?, expiry_value = ?, organizer = ?, contact_info = ?, status = ? WHERE id = ?
`)

const updateEventSettings = db.prepare(`
  UPDATE events SET photo_count = ?, countdown = ?, capture_interval = ?, post_capture_preview = ?, dslr_iso = ?, dslr_shutterspeed = ?, dslr_aperture = ?, dslr_focus_mode = ?, dslr_whitebalance = ?, dslr_whitebalance_kelvin = ?, obfuscate_links = ?, expiry_type = ?, expiry_value = ?, organizer = ?, contact_info = ? WHERE id = ?
`)

const findEventById = db.prepare('SELECT * FROM events WHERE id = ?')

const findEventByOtp = db.prepare('SELECT * FROM events WHERE otp = ? AND status = \'active\'')

const listActiveEvents = db.prepare("SELECT * FROM events WHERE status = 'active' ORDER BY created_at DESC")

const listAllEvents = db.prepare('SELECT * FROM events ORDER BY created_at DESC')

const endEventStmt = db.prepare("UPDATE events SET status = 'ended' WHERE id = ?")

const deleteEventStmt = db.prepare('DELETE FROM events WHERE id = ?')

const archiveSessionStmt = db.prepare("UPDATE photo_sessions SET archived = 1 WHERE id = ?")
const restoreSessionStmt = db.prepare("UPDATE photo_sessions SET archived = 0 WHERE id = ?")

const insertOperatorStmt = db.prepare('INSERT INTO event_operators (id, event_id, name, password_hash, access_token) VALUES (?, ?, ?, ?, ?)')
const listOperatorsStmt = db.prepare('SELECT id, event_id, name, access_token, created_at FROM event_operators WHERE event_id = ? ORDER BY created_at ASC')
const getOperatorByTokenStmt = db.prepare('SELECT * FROM event_operators WHERE access_token = ?')
const deleteOperatorStmt = db.prepare('DELETE FROM event_operators WHERE id = ? AND event_id = ?')

export function addEventOperator(eventId: string, name: string, passwordHash: string, accessToken: string) {
  const id = `op_${Date.now()}_${randomInt(1000, 9999)}`
  insertOperatorStmt.run(id, eventId, name, passwordHash, accessToken)
  return id
}

export function listEventOperators(eventId: string) {
  return listOperatorsStmt.all(eventId) as { id: string; event_id: string; name: string; access_token: string; created_at: string }[]
}

export function getEventOperatorByToken(token: string) {
  return getOperatorByTokenStmt.get(token) as { id: string; event_id: string; name: string; password_hash: string; access_token: string; created_at: string } | undefined
}

export function deleteEventOperator(id: string, eventId: string) {
  deleteOperatorStmt.run(id, eventId)
}

const insertPhotoSession = db.prepare(`
  INSERT INTO photo_sessions (id, event_id, share_id) VALUES (?, ?, ?)
`)

const findPhotoSession = db.prepare('SELECT * FROM photo_sessions WHERE id = ?')
const findPhotoSessionByShareId = db.prepare('SELECT * FROM photo_sessions WHERE share_id = ?')

const listPhotoSessionsByEvent = db.prepare(
  'SELECT * FROM photo_sessions WHERE event_id = ? ORDER BY created_at DESC'
)
const listActivePhotoSessionsByEvent = db.prepare(
  "SELECT * FROM photo_sessions WHERE event_id = ? AND archived = 0 ORDER BY created_at DESC"
)

export function generateOtp(): string {
  const digits = randomInt(0, 1000000).toString().padStart(6, '0')
  const exists = db.prepare('SELECT 1 FROM events WHERE otp = ?').get(digits)
  if (exists) return generateOtp()
  return digits
}

export function regenerateEventOtp(id: string, customOtp?: string): string {
  const event = getEvent(id)
  if (!event) throw new Error('Event not found')
  let otp = customOtp?.trim()
  if (otp) {
    if (!/^\d{6}$/.test(otp)) {
      throw new Error('OTP must be exactly 6 digits')
    }
    const exists = db.prepare('SELECT id FROM events WHERE otp = ? AND id != ?').get(otp, id)
    if (exists) {
      throw new Error('This OTP is already in use by another event')
    }
  } else {
    otp = generateOtp()
  }
  db.prepare('UPDATE events SET otp = ? WHERE id = ?').run(otp, id)
  logger.info(`Event OTP updated: ${id} otp=${otp}`)
  return otp
}

export function createEvent(name: string, date: string, description: string, settings?: { photoCount?: number; countdown?: number; captureInterval?: number; postCapturePreview?: number; dslrIso?: string; dslrShutterSpeed?: string; dslrAperture?: string; dslrFocusMode?: string; dslrWhiteBalance?: string; dslrWhiteBalanceKelvin?: number; obfuscateLinks?: number; expiryType?: string; expiryValue?: string; organizer?: string; contactInfo?: string }) {
  const id = `evt_${Date.now()}_${randomInt(1000, 9999)}`
  const otp = generateOtp()
  const defaults = getGlobalSettings()
  const photoCount = settings?.photoCount ?? defaults.photoCount
  const countdown = settings?.countdown ?? defaults.countdown
  const captureInterval = settings?.captureInterval ?? defaults.captureInterval
  const postCapturePreview = settings?.postCapturePreview ?? defaults.postCapturePreview
  const dslrIso = settings?.dslrIso ?? defaults.dslrIso
  const dslrShutterSpeed = settings?.dslrShutterSpeed ?? defaults.dslrShutterSpeed
  const dslrAperture = settings?.dslrAperture ?? defaults.dslrAperture
  const dslrFocusMode = settings?.dslrFocusMode ?? defaults.dslrFocusMode
  const dslrWhiteBalance = settings?.dslrWhiteBalance ?? defaults.dslrWhiteBalance
  const dslrWhiteBalanceKelvin = settings?.dslrWhiteBalanceKelvin ?? defaults.dslrWhiteBalanceKelvin
  const obfuscateLinks = settings?.obfuscateLinks ?? 0
  const expiryType = settings?.expiryType ?? 'none'
  const expiryValue = settings?.expiryValue ?? ''
  insertEvent.run(id, name, date, description, otp, photoCount, countdown, captureInterval, postCapturePreview, dslrIso, dslrShutterSpeed, dslrAperture, dslrFocusMode, dslrWhiteBalance, dslrWhiteBalanceKelvin, obfuscateLinks, expiryType, expiryValue, settings?.organizer ?? '', settings?.contactInfo ?? '')
  logger.info(`Event created: ${id} (${name}) otp=${otp}`)
  return { id, otp }
}

export function updateEventById(id: string, name: string, date: string, description: string, settings?: { photoCount?: number; countdown?: number; captureInterval?: number; postCapturePreview?: number; dslrIso?: string; dslrShutterSpeed?: string; dslrAperture?: string; dslrFocusMode?: string; dslrWhiteBalance?: string; dslrWhiteBalanceKelvin?: number; obfuscateLinks?: number; expiryType?: string; expiryValue?: string; organizer?: string; contactInfo?: string; status?: string }) {
  const existing = getEvent(id)!
  updateEvent.run(
    name, date, description,
    settings?.photoCount ?? existing.photo_count,
    settings?.countdown ?? existing.countdown,
    settings?.captureInterval ?? existing.capture_interval,
    settings?.postCapturePreview ?? existing.post_capture_preview,
    settings?.dslrIso ?? existing.dslr_iso,
    settings?.dslrShutterSpeed ?? existing.dslr_shutterspeed,
    settings?.dslrAperture ?? existing.dslr_aperture,
    settings?.dslrFocusMode ?? existing.dslr_focus_mode,
    settings?.dslrWhiteBalance ?? existing.dslr_whitebalance,
    settings?.dslrWhiteBalanceKelvin ?? existing.dslr_whitebalance_kelvin,
    settings?.obfuscateLinks ?? existing.obfuscate_links,
    settings?.expiryType ?? existing.expiry_type,
    settings?.expiryValue ?? existing.expiry_value,
    settings?.organizer ?? existing.organizer,
    settings?.contactInfo ?? existing.contact_info,
    settings?.status ?? existing.status,
    id
  )
}

export function updateEventStatus(id: string, status: string) {
  db.prepare('UPDATE events SET status = ? WHERE id = ?').run(status, id)
}

const getPrintSettingsStmt = db.prepare('SELECT print_settings FROM events WHERE id = ?')
const setPrintSettingsStmt = db.prepare('UPDATE events SET print_settings = ? WHERE id = ?')

export function getPrintSettingsRaw(id: string): string | null {
  const row = getPrintSettingsStmt.get(id) as { print_settings: string | null } | undefined
  return row?.print_settings ?? null
}

export function updatePrintSettingsRaw(id: string, json: string) {
  setPrintSettingsStmt.run(json, id)
  logger.info(`Print settings updated: ${id}`)
}

export function updateEventSettingsById(id: string, settings: { photoCount: number; countdown: number; captureInterval: number; postCapturePreview: number; dslrIso: string; dslrShutterSpeed: string; dslrAperture: string; dslrFocusMode?: string; dslrWhiteBalance?: string; dslrWhiteBalanceKelvin?: number; obfuscateLinks?: number; expiryType?: string; expiryValue?: string; organizer?: string; contactInfo?: string }) {
  const existing = getEvent(id)!
  updateEventSettings.run(settings.photoCount, settings.countdown, settings.captureInterval, settings.postCapturePreview, settings.dslrIso, settings.dslrShutterSpeed, settings.dslrAperture, settings.dslrFocusMode ?? existing.dslr_focus_mode, settings.dslrWhiteBalance ?? existing.dslr_whitebalance ?? 'auto', settings.dslrWhiteBalanceKelvin ?? existing.dslr_whitebalance_kelvin ?? 5200, settings.obfuscateLinks ?? existing.obfuscate_links ?? 0, settings.expiryType ?? existing.expiry_type ?? 'none', settings.expiryValue ?? existing.expiry_value ?? '', settings.organizer ?? existing.organizer ?? '', settings.contactInfo ?? existing.contact_info ?? '', id)
}

export function getEvent(id: string) {
  return findEventById.get(id) as {
    id: string; name: string; date: string; description: string;
    otp: string; status: string; photo_count: number; countdown: number;
    capture_interval: number; post_capture_preview: number;
    dslr_iso: string; dslr_shutterspeed: string; dslr_aperture: string;
    dslr_focus_mode: string; dslr_whitebalance: string; dslr_whitebalance_kelvin: number;
    obfuscate_links: number; expiry_type: string; expiry_value: string; organizer: string; contact_info: string;
    email_subject: string | null; email_body: string | null; email_from_name: string | null; email_enabled: number;
    operator_password?: string; created_at: string
  } | undefined
}

export function getEventByOtp(otp: string) {
  return findEventByOtp.get(otp) as {
    id: string; name: string; date: string; description: string;
    otp: string; status: string; photo_count: number; countdown: number;
    capture_interval: number; post_capture_preview: number;
    dslr_iso: string; dslr_shutterspeed: string; dslr_aperture: string;
    dslr_focus_mode: string; dslr_whitebalance: string; dslr_whitebalance_kelvin: number;
    obfuscate_links: number; expiry_type: string; expiry_value: string; organizer: string; contact_info: string;
    email_subject: string | null; email_body: string | null; email_from_name: string | null; email_enabled: number;
    created_at: string; share_originals: number
  } | undefined
}

export function listEvents(includeEnded = false) {
  const stmt = includeEnded ? listAllEvents : listActiveEvents
  return stmt.all() as Array<{
    id: string; name: string; date: string; description: string;
    otp: string; status: string; photo_count: number; countdown: number;
    capture_interval: number; post_capture_preview: number;
    dslr_iso: string; dslr_shutterspeed: string; dslr_aperture: string;
    dslr_focus_mode: string; dslr_whitebalance: string; dslr_whitebalance_kelvin: number;
    obfuscate_links: number; expiry_type: string; expiry_value: string; organizer: string; contact_info: string;
    email_subject: string | null; email_body: string | null; email_from_name: string | null; email_enabled: number;
    created_at: string; share_originals: number
  }>
}

export function endEvent(id: string) {
  endEventStmt.run(id)
  logger.info(`Event ended: ${id}`)
}

export function deletePhotoSessions(sessionIds: string[]) {
  if (!sessionIds.length) return
  const txn = db.transaction((ids: string[]) => {
    const delSession = db.prepare('DELETE FROM photo_sessions WHERE id = ?')
    for (const id of ids) delSession.run(id)
  })
  txn(sessionIds)
  logger.info(`Deleted ${sessionIds.length} photo session(s): ${sessionIds.join(', ')}`)
}

export function deleteEvent(id: string) {
  deleteEventStmt.run(id)
  logger.info(`Event deleted: ${id}`)
}

export function ensurePhotoSession(sessionId: string, eventId: string): string {
  const existing = findPhotoSession.get(sessionId)
  if (existing) {
    const hasShares = db.prepare('SELECT 1 FROM session_shares WHERE session_id = ?').get(sessionId)
    let shareId = (existing as any).share_id
    if (!shareId) {
      shareId = require('uuid').v4()
      db.prepare('UPDATE photo_sessions SET share_id = ? WHERE id = ?').run(shareId, sessionId)
    }
    if (!hasShares) {
      db.prepare("INSERT OR IGNORE INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, datetime('now'))").run(shareId, sessionId)
    }
    return shareId
  }
  const shareId = require('uuid').v4()
  insertPhotoSession.run(sessionId, eventId, shareId)
  db.prepare("INSERT INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, datetime('now'))").run(shareId, sessionId)
  return shareId
}

export function reservePhotoSession(sessionId: string, eventId: string): string {
  const existing = findPhotoSession.get(sessionId) as any
  if (existing) return existing.share_id as string
  const shareId = require('uuid').v4()
  insertPhotoSession.run(sessionId, eventId, shareId)
  db.prepare("INSERT INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, datetime('now'))").run(shareId, sessionId)
  return shareId
}

export function updateUploadStatus(
  sessionId: string,
  status: 'reserved' | 'uploading' | 'complete' | 'failed',
  extra?: {
    upload_started_at?: number
    upload_completed_at?: number
    upload_size_bytes?: number
    upload_avg_speed_kbps?: number
  }
) {
  const fields: string[] = ['upload_status = ?']
  const values: any[] = [status]
  if (extra?.upload_started_at !== undefined) { fields.push('upload_started_at = ?'); values.push(extra.upload_started_at) }
  if (extra?.upload_completed_at !== undefined) { fields.push('upload_completed_at = ?'); values.push(extra.upload_completed_at) }
  if (extra?.upload_size_bytes !== undefined) { fields.push('upload_size_bytes = ?'); values.push(extra.upload_size_bytes) }
  if (extra?.upload_avg_speed_kbps !== undefined) { fields.push('upload_avg_speed_kbps = ?'); values.push(extra.upload_avg_speed_kbps) }
  values.push(sessionId)
  db.prepare(`UPDATE photo_sessions SET ${fields.join(', ')} WHERE id = ?`).run(...values)
}

const setSessionDimensionsStmt = db.prepare(`UPDATE photo_sessions SET width = ?, height = ? WHERE id = ?`)
export function setSessionDimensions(sessionId: string, width: number, height: number) {
  setSessionDimensionsStmt.run(width, height, sessionId)
}

const getSessionDimensionsStmt = db.prepare('SELECT width, height FROM photo_sessions WHERE id = ?')
export function getSessionDimensions(sessionId: string): { width: number; height: number } {
  const row = getSessionDimensionsStmt.get(sessionId) as any
  return { width: row?.width || 0, height: row?.height || 0 }
}

export function getSessionUploadStatus(token: string): { id: string; upload_status: string; upload_started_at: number | null; upload_completed_at: number | null; upload_size_bytes: number | null; upload_avg_speed_kbps: number | null; share_id: string } | null {
  // Try by shareId via session_shares first
  let row = db.prepare(`
    SELECT ps.id, ps.upload_status, ps.upload_started_at, ps.upload_completed_at,
           ps.upload_size_bytes, ps.upload_avg_speed_kbps, ss.id as share_id
    FROM photo_sessions ps
    JOIN session_shares ss ON ss.session_id = ps.id
    WHERE ss.id = ? AND ss.is_active = 1
  `).get(token) as any
  if (!row) {
    row = db.prepare(`
      SELECT ps.id, ps.upload_status, ps.upload_started_at, ps.upload_completed_at,
             ps.upload_size_bytes, ps.upload_avg_speed_kbps, ss.id as share_id
      FROM photo_sessions ps
      LEFT JOIN session_shares ss ON ss.session_id = ps.id AND ss.is_active = 1
      WHERE ps.id = ?
    `).get(token) as any
  }
  return row || null
}

export function getPhotoSession(sessionId: string) {
  return findPhotoSession.get(sessionId) as {
    id: string; event_id: string; created_at: string
  } | undefined
}

export function listEventPhotoSessions(eventId: string, includeArchived = false) {
  const stmt = includeArchived ? listPhotoSessionsByEvent : listActivePhotoSessionsByEvent
  return stmt.all(eventId) as Array<{
    id: string; event_id: string; created_at: string; archived: number; share_id: string; width: number; height: number
  }>
}

export function archiveSession(sessionId: string) {
  archiveSessionStmt.run(sessionId)
}

export function restoreSession(sessionId: string) {
  restoreSessionStmt.run(sessionId)
}

const getDefaultsStmt = db.prepare('SELECT * FROM global_settings WHERE id = 1')
const upsertDefaultsStmt = db.prepare(`
  INSERT INTO global_settings (id, photo_count, countdown, capture_interval, post_capture_preview, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode, dslr_whitebalance, dslr_whitebalance_kelvin, organizer, contact_info, api_rate_limit_admin, api_rate_limit_share, bw_limit_admin, bw_limit_share, lockout_duration, remote_preview_max_viewers)
  VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(id) DO UPDATE SET
    photo_count = excluded.photo_count,
    countdown = excluded.countdown,
    capture_interval = excluded.capture_interval,
    post_capture_preview = excluded.post_capture_preview,
    dslr_iso = excluded.dslr_iso,
    dslr_shutterspeed = excluded.dslr_shutterspeed,
    dslr_aperture = excluded.dslr_aperture,
    dslr_focus_mode = excluded.dslr_focus_mode,
    dslr_whitebalance = excluded.dslr_whitebalance,
    dslr_whitebalance_kelvin = excluded.dslr_whitebalance_kelvin,
    organizer = excluded.organizer,
    contact_info = excluded.contact_info,
    api_rate_limit_admin = excluded.api_rate_limit_admin,
    api_rate_limit_share = excluded.api_rate_limit_share,
    bw_limit_admin = excluded.bw_limit_admin,
    bw_limit_share = excluded.bw_limit_share,
    lockout_duration = excluded.lockout_duration,
    remote_preview_max_viewers = excluded.remote_preview_max_viewers
`)

export function getGlobalSettings() {
  const row = getDefaultsStmt.get() as any
  return {
    photoCount: row?.photo_count ?? 4,
    countdown: row?.countdown ?? 5,
    captureInterval: row?.capture_interval ?? 1,
    postCapturePreview: row?.post_capture_preview ?? 2,
    dslrIso: row?.dslr_iso ?? 'auto',
    dslrShutterSpeed: row?.dslr_shutterspeed ?? 'auto',
    dslrAperture: row?.dslr_aperture ?? 'auto',
    dslrFocusMode: row?.dslr_focus_mode ?? 'auto',
    dslrWhiteBalance: row?.dslr_whitebalance ?? 'auto',
    dslrWhiteBalanceKelvin: row?.dslr_whitebalance_kelvin ?? 5200,
    organizer: row?.organizer ?? '',
    contactInfo: row?.contact_info ?? '',
    apiRateLimitAdmin: row?.api_rate_limit_admin ? Math.max(row.api_rate_limit_admin, 2000) : 2000,
    apiRateLimitShare: row?.api_rate_limit_share ?? 300,
    bwLimitAdmin: row?.bw_limit_admin ? Math.max(row.bw_limit_admin, 10000) : 10000,
    bwLimitShare: row?.bw_limit_share ?? 100,
    lockoutDuration: row?.lockout_duration ?? 5,
    remotePreviewMaxViewers: row?.remote_preview_max_viewers ?? 3,
    emailSubjectDefault: row?.email_subject_default ?? null,
    emailBodyDefault: row?.email_body_default ?? null,
    emailFromName: row?.email_from_name ?? null,
  }
}

export function updateGlobalSettings(settings: { photoCount: number; countdown: number; captureInterval: number; postCapturePreview: number; dslrIso: string; dslrShutterSpeed: string; dslrAperture: string; dslrFocusMode?: string; dslrWhiteBalance?: string; dslrWhiteBalanceKelvin?: number; organizer?: string; contactInfo?: string; apiRateLimitAdmin?: number; apiRateLimitShare?: number; bwLimitAdmin?: number; bwLimitShare?: number; lockoutDuration?: number; remotePreviewMaxViewers?: number }) {
  upsertDefaultsStmt.run(settings.photoCount, settings.countdown, settings.captureInterval, settings.postCapturePreview, settings.dslrIso, settings.dslrShutterSpeed, settings.dslrAperture, settings.dslrFocusMode ?? 'auto', settings.dslrWhiteBalance ?? 'auto', settings.dslrWhiteBalanceKelvin ?? 5200, settings.organizer ?? '', settings.contactInfo ?? '', settings.apiRateLimitAdmin ?? 500, settings.apiRateLimitShare ?? 300, settings.bwLimitAdmin ?? 1000, settings.bwLimitShare ?? 100, settings.lockoutDuration ?? 5, settings.remotePreviewMaxViewers ?? 3)
  logger.info('Global defaults updated', settings)
}

const getCameraSettingsStmt = db.prepare('SELECT * FROM camera_settings WHERE model = ?')
const upsertCameraSettingsStmt = db.prepare(`
  INSERT INTO camera_settings (model, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode, dslr_whitebalance, dslr_whitebalance_kelvin, updated_at)
  VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
  ON CONFLICT(model) DO UPDATE SET
    dslr_iso = excluded.dslr_iso,
    dslr_shutterspeed = excluded.dslr_shutterspeed,
    dslr_aperture = excluded.dslr_aperture,
    dslr_focus_mode = excluded.dslr_focus_mode,
    dslr_whitebalance = excluded.dslr_whitebalance,
    dslr_whitebalance_kelvin = excluded.dslr_whitebalance_kelvin,
    updated_at = excluded.updated_at
`)

export function getCameraSettings(model: string) {
  const row = getCameraSettingsStmt.get(model) as { dslr_iso: string; dslr_shutterspeed: string; dslr_aperture: string; dslr_focus_mode: string; dslr_whitebalance: string; dslr_whitebalance_kelvin: number; organizer: string; contact_info: string } | undefined
  if (!row) return null
  return {
    dslrIso: row.dslr_iso,
    dslrShutterSpeed: row.dslr_shutterspeed,
    dslrAperture: row.dslr_aperture,
    dslrFocusMode: row.dslr_focus_mode,
    dslrWhiteBalance: row.dslr_whitebalance,
    dslrWhiteBalanceKelvin: row.dslr_whitebalance_kelvin,
  }
}

export function updateCameraSettings(model: string, settings: { dslrIso: string; dslrShutterSpeed: string; dslrAperture: string; dslrFocusMode?: string; dslrWhiteBalance?: string; dslrWhiteBalanceKelvin?: number; organizer?: string; contactInfo?: string }) {
  upsertCameraSettingsStmt.run(model, settings.dslrIso, settings.dslrShutterSpeed, settings.dslrAperture, settings.dslrFocusMode ?? 'auto', settings.dslrWhiteBalance ?? 'auto', settings.dslrWhiteBalanceKelvin ?? 5200)
  logger.info(`Camera settings updated for model ${model}`, settings)
}

export function closeDb() {
  db.close()
}

export function regenerateSessionShareId(sessionId: string) {
  // Legacy function: We now use createSessionShare
  const newShareId = randomBytes(4).toString('hex')
  db.prepare('UPDATE photo_sessions SET share_id = ? WHERE id = ?').run(newShareId, sessionId)
  db.prepare('INSERT INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, datetime("now"))').run(newShareId, sessionId)
  return newShareId
}

export function createSessionShare(sessionId: string) {
  const shareId = randomBytes(4).toString('hex')
  db.prepare('INSERT INTO session_shares (id, session_id, is_active, created_at) VALUES (?, ?, 1, datetime("now"))').run(shareId, sessionId)
  return shareId
}

export function getSessionShares(sessionId: string) {
  return db.prepare('SELECT * FROM session_shares WHERE session_id = ? ORDER BY created_at DESC').all(sessionId) as Array<{
    id: string; session_id: string; is_active: number; created_at: string
  }>
}

export function setSessionShareStatus(shareId: string, isActive: boolean) {
  db.prepare('UPDATE session_shares SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, shareId)
}

export function deleteSessionShare(shareId: string) {
  db.prepare('DELETE FROM session_shares WHERE id = ?').run(shareId)
}

export function getPhotoSessionByShareId(shareId: string) {
  const share = db.prepare('SELECT * FROM session_shares WHERE id = ? AND is_active = 1').get(shareId) as { session_id: string } | undefined
  if (!share) return undefined
  return findPhotoSession.get(share.session_id) as {
    id: string; event_id: string; created_at: string; share_id: string; archived: number;
  } | undefined
}

const insertShareAnalytics = db.prepare(`
  INSERT INTO share_analytics (share_id, ip_address, device_type, os, browser, action, target_file, source)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?)
`)

export function logShareAnalytics(
  shareId: string, 
  ipAddress: string | null, 
  deviceType: string | null, 
  os: string | null, 
  browser: string | null, 
  action: string, 
  targetFile: string | null = null,
  source: string | null = null
) {
  insertShareAnalytics.run(shareId, ipAddress, deviceType, os, browser, action, targetFile, source)
}

export function getAllEventShareTokens(eventId: string): string[] {
  const tokens = new Set<string>()
  try {
    const sessionShares = db.prepare('SELECT share_id FROM photo_sessions WHERE event_id = ? AND share_id IS NOT NULL').all(eventId) as { share_id: string }[]
    for (const s of sessionShares) if (s.share_id) tokens.add(s.share_id)
  } catch {}

  try {
    const sessionIds = db.prepare('SELECT id FROM photo_sessions WHERE event_id = ?').all(eventId) as { id: string }[]
    for (const s of sessionIds) if (s.id) tokens.add(s.id)
  } catch {}

  try {
    const eventShares = db.prepare('SELECT token FROM event_shares WHERE event_id = ?').all(eventId) as { token: string }[]
    for (const e of eventShares) if (e.token) tokens.add(e.token)
  } catch {}

  try {
    const directShares = db.prepare('SELECT ss.id FROM session_shares ss JOIN photo_sessions ps ON ss.session_id = ps.id WHERE ps.event_id = ?').all(eventId) as { id: string }[]
    for (const d of directShares) if (d.id) tokens.add(d.id)
  } catch {}

  return Array.from(tokens)
}

export function getEventAnalytics(eventId: string) {
  const event = getEvent(eventId)
  
  // Session statistics
  const sessionStats = db.prepare(`
    SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN upload_status = 'complete' THEN 1 ELSE 0 END) as completed,
      SUM(CASE WHEN archived = 1 THEN 1 ELSE 0 END) as archived,
      SUM(COALESCE(upload_size_bytes, 0)) as total_bytes,
      AVG(CASE WHEN upload_avg_speed_kbps > 0 THEN upload_avg_speed_kbps ELSE NULL END) as avg_speed,
      MIN(created_at) as first_session,
      MAX(created_at) as last_session
    FROM photo_sessions 
    WHERE event_id = ?
  `).get(eventId) as any || { total: 0, completed: 0, archived: 0, total_bytes: 0, avg_speed: 0 }

  const photoCountPerSession = event?.photo_count || 4
  const totalPhotos = (sessionStats.completed || 0) * photoCountPerSession

  // Email statistics
  let emailStats = { total: 0, sent: 0, failed: 0 }
  try {
    const emails = db.prepare(`
      SELECT 
        COUNT(*) as total,
        SUM(CASE WHEN status = 'sent' THEN 1 ELSE 0 END) as sent,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM email_sends 
      WHERE event_id = ?
    `).get(eventId) as any
    if (emails) {
      emailStats = {
        total: emails.total || 0,
        sent: emails.sent || 0,
        failed: emails.failed || 0
      }
    }
  } catch {}

  const shareTokens = getAllEventShareTokens(eventId)
  
  let totalVisits = 0
  let uniqueVisitors = 0
  let totalDownloads = 0
  let photoDownloads = 0
  let zipDownloads = 0
  let qrScans = 0
  let directVisits = 0
  let logs: any[] = []
  let devicesBreakdown: any[] = []
  let osBreakdown: any[] = []
  let browsersBreakdown: any[] = []
  let topDownloads: any[] = []

  if (shareTokens.length > 0) {
    const placeholders = shareTokens.map(() => '?').join(',')

    const counts = db.prepare(`
      SELECT 
        SUM(CASE WHEN action = 'view' THEN 1 ELSE 0 END) as views,
        COUNT(DISTINCT CASE WHEN ip_address IS NOT NULL AND ip_address != '' THEN ip_address ELSE NULL END) as uniques,
        SUM(CASE WHEN action = 'download' THEN 1 ELSE 0 END) as downloads,
        SUM(CASE WHEN action = 'download' AND (target_file != 'all' OR target_file IS NULL) THEN 1 ELSE 0 END) as photo_downloads,
        SUM(CASE WHEN action = 'download' AND target_file = 'all' THEN 1 ELSE 0 END) as zip_downloads,
        SUM(CASE WHEN source = 'qr' THEN 1 ELSE 0 END) as qr_count,
        SUM(CASE WHEN source != 'qr' OR source IS NULL THEN 1 ELSE 0 END) as direct_count
      FROM share_analytics 
      WHERE share_id IN (${placeholders})
    `).get(...shareTokens) as any

    if (counts) {
      totalVisits = counts.views || 0
      uniqueVisitors = counts.uniques || 0
      totalDownloads = counts.downloads || 0
      photoDownloads = counts.photo_downloads || 0
      zipDownloads = counts.zip_downloads || 0
      qrScans = counts.qr_count || 0
      directVisits = counts.direct_count || 0
    }

    logs = db.prepare(`
      SELECT id, share_id, ip_address, device_type, os, browser, action, target_file, source, created_at 
      FROM share_analytics 
      WHERE share_id IN (${placeholders}) 
      ORDER BY created_at DESC 
      LIMIT 100
    `).all(...shareTokens)

    devicesBreakdown = db.prepare(`
      SELECT COALESCE(NULLIF(device_type, ''), 'Desktop') as name, COUNT(*) as count 
      FROM share_analytics 
      WHERE share_id IN (${placeholders}) 
      GROUP BY name 
      ORDER BY count DESC
    `).all(...shareTokens)

    osBreakdown = db.prepare(`
      SELECT COALESCE(NULLIF(os, ''), 'Unknown') as name, COUNT(*) as count 
      FROM share_analytics 
      WHERE share_id IN (${placeholders}) 
      GROUP BY name 
      ORDER BY count DESC
    `).all(...shareTokens)

    browsersBreakdown = db.prepare(`
      SELECT COALESCE(NULLIF(browser, ''), 'Unknown') as name, COUNT(*) as count 
      FROM share_analytics 
      WHERE share_id IN (${placeholders}) 
      GROUP BY name 
      ORDER BY count DESC
    `).all(...shareTokens)

    topDownloads = db.prepare(`
      SELECT target_file as file, COUNT(*) as count 
      FROM share_analytics 
      WHERE share_id IN (${placeholders}) AND action = 'download' AND target_file IS NOT NULL AND target_file != ''
      GROUP BY target_file 
      ORDER BY count DESC 
      LIMIT 8
    `).all(...shareTokens)
  }

  // Calculate percentages
  const totalDeviceActions = devicesBreakdown.reduce((sum, d) => sum + d.count, 0) || 1
  devicesBreakdown = devicesBreakdown.map(d => ({ ...d, percent: Math.round((d.count / totalDeviceActions) * 100) }))

  const totalOsActions = osBreakdown.reduce((sum, d) => sum + d.count, 0) || 1
  osBreakdown = osBreakdown.map(d => ({ ...d, percent: Math.round((d.count / totalOsActions) * 100) }))

  const totalBrowserActions = browsersBreakdown.reduce((sum, d) => sum + d.count, 0) || 1
  browsersBreakdown = browsersBreakdown.map(d => ({ ...d, percent: Math.round((d.count / totalBrowserActions) * 100) }))

  const sourcesTotal = (qrScans + directVisits) || 1
  const sourcesBreakdown = [
    { name: 'QR Code', count: qrScans, percent: Math.round((qrScans / sourcesTotal) * 100) },
    { name: 'Direct Link', count: directVisits, percent: Math.round((directVisits / sourcesTotal) * 100) }
  ]

  // Hourly timeline aggregation (sessions created + views + downloads)
  const hourlyMap = new Map<string, { hour: string, sessions: number, views: number, downloads: number }>()

  // 1. Sessions timeline
  const sessionHours = db.prepare(`
    SELECT strftime('%Y-%m-%d %H:00', created_at) as hour, COUNT(*) as count
    FROM photo_sessions
    WHERE event_id = ?
    GROUP BY hour
    ORDER BY hour ASC
  `).all(eventId) as { hour: string, count: number }[]

  for (const s of sessionHours) {
    if (!hourlyMap.has(s.hour)) {
      hourlyMap.set(s.hour, { hour: s.hour, sessions: 0, views: 0, downloads: 0 })
    }
    hourlyMap.get(s.hour)!.sessions += s.count
  }

  // 2. Share analytics timeline
  if (shareTokens.length > 0) {
    const placeholders = shareTokens.map(() => '?').join(',')
    const logHours = db.prepare(`
      SELECT 
        strftime('%Y-%m-%d %H:00', created_at) as hour,
        SUM(CASE WHEN action = 'view' THEN 1 ELSE 0 END) as views,
        SUM(CASE WHEN action = 'download' THEN 1 ELSE 0 END) as downloads
      FROM share_analytics
      WHERE share_id IN (${placeholders})
      GROUP BY hour
      ORDER BY hour ASC
    `).all(...shareTokens) as { hour: string, views: number, downloads: number }[]

    for (const l of logHours) {
      if (!hourlyMap.has(l.hour)) {
        hourlyMap.set(l.hour, { hour: l.hour, sessions: 0, views: 0, downloads: 0 })
      }
      const entry = hourlyMap.get(l.hour)!
      entry.views += l.views
      entry.downloads += l.downloads
    }
  }

  const hourlyTimeline = Array.from(hourlyMap.values()).sort((a, b) => a.hour.localeCompare(b.hour))

  // Find peak hour
  let peakHour: string | null = null
  let maxActivity = 0
  for (const h of hourlyTimeline) {
    const act = h.sessions + h.views + h.downloads
    if (act > maxActivity) {
      maxActivity = act
      peakHour = h.hour
    }
  }

  // Combined rich recent activity (sessions + views + downloads + emails)
  const combinedActivity: any[] = []
  for (const l of logs) {
    combinedActivity.push({
      id: `share_${l.id}`,
      type: l.action === 'download' ? 'download' : 'view',
      title: l.action === 'download' ? `Downloaded ${l.target_file === 'all' ? 'All Photos (.zip)' : (l.target_file || 'photo')}` : 'Viewed Photo Gallery',
      created_at: l.created_at,
      source: l.source || 'direct',
      device: `${l.device_type || 'Desktop'} · ${l.os || 'Unknown'}`,
      browser: l.browser || 'Unknown',
      ip: l.ip_address || '-',
      target: l.target_file || null
    })
  }

  // Per-session statistics (views, unique visitors, individual downloads, zip downloads)
  const perSessionRows = db.prepare(`
    SELECT 
      ps.id,
      ps.share_id,
      ps.created_at,
      ps.upload_status,
      ps.archived,
      ps.share_title,
      (
        SELECT COUNT(*) FROM share_analytics sa 
        WHERE (sa.share_id = ps.share_id OR sa.share_id = ps.id OR sa.share_id IN (SELECT id FROM session_shares WHERE session_id = ps.id))
          AND sa.action = 'view'
      ) as views,
      (
        SELECT COUNT(DISTINCT sa.ip_address) FROM share_analytics sa 
        WHERE (sa.share_id = ps.share_id OR sa.share_id = ps.id OR sa.share_id IN (SELECT id FROM session_shares WHERE session_id = ps.id))
          AND sa.ip_address IS NOT NULL AND sa.ip_address != ''
      ) as unique_visitors,
      (
        SELECT COUNT(*) FROM share_analytics sa 
        WHERE (
          ((sa.share_id = ps.share_id OR sa.share_id = ps.id OR sa.share_id IN (SELECT id FROM session_shares WHERE session_id = ps.id)) AND (sa.target_file != 'all' OR sa.target_file IS NULL))
          OR (sa.target_file LIKE ps.id || '_%')
        ) AND sa.action = 'download'
      ) as individual_downloads,
      (
        SELECT COUNT(*) FROM share_analytics sa 
        WHERE (sa.share_id = ps.share_id OR sa.share_id = ps.id OR sa.share_id IN (SELECT id FROM session_shares WHERE session_id = ps.id))
          AND sa.action = 'download' AND sa.target_file = 'all'
      ) as zip_downloads
    FROM photo_sessions ps
    WHERE ps.event_id = ?
    ORDER BY ps.created_at DESC
  `).all(eventId) as any[]

  const perSessionStats = perSessionRows.map(r => ({
    ...r,
    views: r.views || 0,
    unique_visitors: r.unique_visitors || 0,
    individual_downloads: r.individual_downloads || 0,
    zip_downloads: r.zip_downloads || 0,
    total_downloads: (r.individual_downloads || 0) + (r.zip_downloads || 0)
  }))

  // Also include recent booth sessions
  const recentSessions = db.prepare(`
    SELECT id, created_at, upload_status, upload_size_bytes
    FROM photo_sessions
    WHERE event_id = ?
    ORDER BY created_at DESC
    LIMIT 20
  `).all(eventId) as any[]

  for (const s of recentSessions) {
    combinedActivity.push({
      id: `session_${s.id}`,
      type: 'session',
      title: `Booth Session Captured (${photoCountPerSession} photos)`,
      created_at: s.created_at,
      source: 'booth',
      device: 'Photo Booth',
      browser: s.upload_status === 'complete' ? 'Completed' : s.upload_status,
      ip: 'Local Booth',
      target: s.id
    })
  }

  // Sort combined activity by created_at DESC
  combinedActivity.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())

  return {
    eventId,
    eventName: event?.name || 'Event',
    eventDate: event?.date || '',
    summary: {
      totalSessions: sessionStats.total || 0,
      completedSessions: sessionStats.completed || 0,
      archivedSessions: sessionStats.archived || 0,
      totalPhotos,
      totalViews: totalVisits,
      uniqueVisitors,
      totalDownloads,
      photoDownloads,
      zipDownloads,
      qrScans,
      directVisits,
      emailsSent: emailStats.sent,
      emailsTotal: emailStats.total,
      avgSessionSpeedKbps: Math.round(sessionStats.avg_speed || 0),
      totalDataBytes: sessionStats.total_bytes || 0,
      firstSessionAt: sessionStats.first_session,
      lastSessionAt: sessionStats.last_session
    },
    breakdowns: {
      devices: devicesBreakdown,
      os: osBreakdown,
      browsers: browsersBreakdown,
      sources: sourcesBreakdown
    },
    timeline: {
      hourly: hourlyTimeline,
      peakHour
    },
    topDownloads,
    sessions: perSessionStats,
    activity: combinedActivity.slice(0, 100),
    // Backward compatibility properties:
    totalVisits,
    uniqueVisitors,
    logs
  }
}

export function seedEventAnalytics(eventId: string, options: { count?: number } = {}) {
  const event = getEvent(eventId)
  if (!event) throw new Error('Event not found')

  let sessions = db.prepare('SELECT id, share_id, created_at FROM photo_sessions WHERE event_id = ?').all(eventId) as { id: string, share_id: string, created_at: string }[]

  if (sessions.length === 0) {
    const now = Date.now()
    for (let i = 0; i < 6; i++) {
      const sessId = `session_${now - (6 - i) * 18 * 60 * 1000}`
      const shareId = require('uuid').v4()
      const sessTime = new Date(now - (6 - i) * 18 * 60 * 1000).toISOString().replace('T', ' ').substring(0, 19)
      db.prepare(`
        INSERT INTO photo_sessions (id, event_id, created_at, share_id, upload_status, width, height, upload_size_bytes, upload_avg_speed_kbps)
        VALUES (?, ?, ?, ?, 'complete', 1760, 1328, 1500000 + abs(random() % 300000), 500 + abs(random() % 400))
      `).run(sessId, eventId, sessTime, shareId)
    }
    sessions = db.prepare('SELECT id, share_id, created_at FROM photo_sessions WHERE event_id = ?').all(eventId) as { id: string, share_id: string, created_at: string }[]
  }

  const eventShareToken = getOrCreateEventShareToken(eventId)

  const devices = [
    { type: 'Mobile', os: 'iOS', browser: 'Mobile Safari', ipBase: '172.56.21.' },
    { type: 'Mobile', os: 'Android', browser: 'Chrome Mobile', ipBase: '107.122.45.' },
    { type: 'Desktop', os: 'macOS', browser: 'Chrome', ipBase: '192.168.1.' },
    { type: 'Desktop', os: 'Windows', browser: 'Edge', ipBase: '73.189.20.' },
    { type: 'Tablet', os: 'iOS', browser: 'Mobile Safari', ipBase: '172.56.22.' },
    { type: 'Mobile', os: 'iOS', browser: 'Instagram in-app', ipBase: '174.204.11.' }
  ]

  const count = options.count || 24
  for (let i = 0; i < count; i++) {
    const session = sessions[i % sessions.length]
    const token = (i % 5 === 0) ? eventShareToken : (session.share_id || session.id)
    const dev = devices[i % devices.length]
    const ip = `${dev.ipBase}${10 + (i % 15)}`
    const source = (i % 3 === 0) ? 'direct' : 'qr'
    
    const baseTime = new Date(session.created_at || event.created_at || new Date()).getTime()
    const offsetMs = (i * 7 * 60 * 1000) + ((i % 4) * 45 * 1000)
    const logTime = new Date(baseTime + offsetMs).toISOString().replace('T', ' ').substring(0, 19)

    db.prepare(`
      INSERT INTO share_analytics (share_id, ip_address, device_type, os, browser, action, target_file, source, created_at)
      VALUES (?, ?, ?, ?, ?, 'view', null, ?, ?)
    `).run(token, ip, dev.type, dev.os, dev.browser, source, logTime)

    if (i % 2 === 0) {
      const isZip = i % 4 === 0
      const target = isZip ? 'all' : `${session.id}_1.jpg`
      const dlTime = new Date(baseTime + offsetMs + 45000).toISOString().replace('T', ' ').substring(0, 19)
      db.prepare(`
        INSERT INTO share_analytics (share_id, ip_address, device_type, os, browser, action, target_file, source, created_at)
        VALUES (?, ?, ?, ?, ?, 'download', ?, ?, ?)
      `).run(token, ip, dev.type, dev.os, dev.browser, target, source, dlTime)
    }
  }

  return { success: true, count }
}

const findUserByEmailStmt = db.prepare('SELECT * FROM users WHERE email = ?')
const findUserByIdStmt = db.prepare('SELECT * FROM users WHERE id = ?')
const insertUserStmt = db.prepare('INSERT INTO users (id, email, password_hash, role, name, is_disabled, is_superadmin) VALUES (?, ?, ?, ?, ?, ?, ?)')
const getAllUsersStmt = db.prepare('SELECT id, email, role, name, is_disabled, is_superadmin, created_at FROM users')
const deleteUserStmt = db.prepare('DELETE FROM users WHERE id = ?')
const updateUserStmt = db.prepare('UPDATE users SET name = ?, email = ?, password_hash = ?, role = ?, is_disabled = ?, is_superadmin = ? WHERE id = ?')

export function findUserByEmail(email: string) {
  return findUserByEmailStmt.get(email) as any
}

export function findUserById(id: string) {
  return findUserByIdStmt.get(id) as any
}

export function insertUser(id: string, email: string, passwordHash: string, role: string, name: string = '', isDisabled: number = 0, isSuperAdmin: number = 0) {
  insertUserStmt.run(id, email, passwordHash, role, name, isDisabled, isSuperAdmin)
}

export function getAllUsers() {
  return getAllUsersStmt.all()
}

export function deleteUser(id: string) {
  deleteUserStmt.run(id)
}

export function countUsers() {
  return (db.prepare('SELECT COUNT(*) as count FROM users').get() as any).count
}

export function updateUser(id: string, name: string, email: string, passwordHash: string, role: string, isDisabled: number, isSuperAdmin: number) {
  updateUserStmt.run(name, email, passwordHash, role, isDisabled, isSuperAdmin, id)
}

export function clearSuperAdmins() {
  db.prepare('UPDATE users SET is_superadmin = 0').run()
}

export function setEventShareOriginals(id: string, value: number) {
  try {
    db.prepare(`UPDATE events SET share_originals = ? WHERE id = ?`).run(value, id)
  } catch (e: any) {
    logger.error('Failed to update share_originals: ' + e.message)
  }
}

export function getOrCreateEventShareToken(eventId: string): string {
  const existing = db.prepare('SELECT token FROM event_shares WHERE event_id = ?').get(eventId) as any
  if (existing) return existing.token

  const token = require('uuid').v4()
  db.prepare('INSERT INTO event_shares (token, event_id) VALUES (?, ?)').run(token, eventId)
  return token
}

export function getEventIdByShareToken(token: string): string | null {
  const row = db.prepare('SELECT event_id FROM event_shares WHERE token = ?').get(token) as any
  return row ? row.event_id : null
}

// --- Motivational Messages Helpers ---
export function parseMessageTextarea(raw: string): string[] {
  if (!raw) return []
  return raw.split('\n').map(l => l.trim()).filter(l => l.length > 0)
}

export function resolveMessages(event: any, globals: any, slot: 'homepage' | 'countdown' | 'post_session' | 'share_title'): string[] {
  const col = `msg_${slot}`
  const FALLBACKS = {
    homepage: ["The spotlight is yours. Show your smile!", "Ready to show off that stunning smile?", "Unleash your inner superstar and let loose!", "Unleash your inner superstar and have some fun!", "epic vibes await you here!", "Ready for the best vibes of the day?", "Get in frame and show your smile!", "Create a unforgettable memory today!", "Ready for the best vibes of the event?", "Grab a prop, grab a friend, and let loose!", "Time to shine! Strike a pose!", "Let's capture some incredible magic!", "Don't be shy, have a blast!", "Ready for the best moments of the day?", "Your unforgettable moment starts now!", "Ready to show off that epic smile?", "Your gorgeous moment starts now!", "The spotlight is yours. Have some fun!", "Unleash your inner superstar and have a blast!", "Your epic moment starts now!", "Ready for the best photos of the night?", "Ready to show off that unforgettable smile?", "gorgeous photos await you here!", "Ready for the best moments of the event?", "epic moments await you here!", "Ready for the best snapshots of the event?", "Step right up and have some fun!", "The spotlight is yours. Strike a pose!", "stunning vibes await you here!", "Time to shine! Make a memory!", "Create a beautiful memory today!", "We're here to make moments. Let's go!", "Don't be shy, capture the vibe!", "Unleash your inner superstar and strike a pose!", "It's photo time! Make a memory!", "Ready to show off that beautiful smile?", "Ready to show off that incredible smile?", "Unleash your inner superstar and show your smile!", "Let's capture some beautiful magic!", "Unleash your inner superstar and get creative!", "fabulous keepsakes await you here!", "Let's capture some epic magic!", "Create a fabulous memory today!", "Your hilarious moment starts now!", "Get in frame and have some fun!", "Get in frame and capture the vibe!", "Unleash your inner superstar and capture the vibe!", "We're here to make photos. Let's go!", "Ready for the best photos of the evening?", "Time to shine! Have some fun!", "incredible moments await you here!", "Grab a prop, grab a friend, and strike a pose!", "The spotlight is yours. Have a blast!", "It's photo time! Have some fun!", "Create a epic memory today!", "Your stunning moment starts now!", "Let's capture some unforgettable magic!", "The spotlight is yours. Make a memory!", "We're here to make vibes. Let's go!", "Grab a prop, grab a friend, and capture the vibe!", "Don't be shy, make a memory!", "Ready for the best keepsakes of the day?", "Let's capture some hilarious magic!", "fabulous photos await you here!", "Grab a prop, grab a friend, and have a blast!", "It's photo time! Have a blast!", "Don't be shy, strike a pose!", "Your beautiful moment starts now!", "Get in frame and get creative!", "Ready for the best moments of the night?", "Grab a prop, grab a friend, and make a memory!", "The spotlight is yours. Capture the vibe!", "unforgettable keepsakes await you here!", "Step right up and have a blast!", "Let's capture some stunning magic!", "Let's capture some gorgeous magic!", "Get in frame and make a memory!", "Time to shine! Show your smile!", "The spotlight is yours. Let loose!", "Ready for the best moments of the party?", "Step right up and strike a pose!", "Don't be shy, show your smile!", "Ready for the best vibes of the party?", "It's photo time! Let loose!", "Get in frame and have a blast!", "Ready to show off that fabulous smile?", "Don't be shy, have some fun!", "Get in frame and let loose!", "Time to shine! Let loose!", "Ready for the best snapshots of the celebration?", "Time to shine! Have a blast!", "Ready for the best memories of the event?", "Grab a prop, grab a friend, and show your smile!", "The spotlight is yours. Get creative!", "Create a gorgeous memory today!", "Ready for the best memories of the day?", "Don't be shy, get creative!", "Let's capture some fabulous magic!", "Create a stunning memory today!", "unforgettable snapshots await you here!"],
    countdown: ["Ready... Set... Hug!", "Work the camera! Goofy vibes only!", "Stay completely still... and smile big!", "Look right here, here we go!", "Don't blink! Looking sharp!", "Last chance to pose!", "Give me your best goofy look!", "Stay completely still... and act natural!", "Show me what you got! Hug!", "Get close, get fun, and pose!", "Don't blink! Looking fantastic!", "Stay completely still... and laugh!", "Show me what you got! Act natural!", "Last chance to laugh!", "Looking sharp! Hold it right there!", "Work the camera! Fierce vibes only!", "Big crazy energy! 3, 2, 1..!", "Here comes the flash! Look stunning!", "Flash that sharp smile!", "3, 2, 1... look up!", "Last chance to act natural!", "Perfection! Now act natural!", "Say cheese, here we go!", "Give me your best silly look!", "3, 2, 1... shine!", "Big goofy energy! 3, 2, 1..!", "Here comes the flash! Look sharp!", "Here comes the flash! Look gorgeous!", "Here comes the flash! Look flawless!", "Work the camera! Fun vibes only!", "Last chance to look up!", "3, 2, 1... hug!", "Get close, get serious, and pose!", "Get ready for the flash, here we go!", "Give me your best crazy look!", "Don't blink! Looking amazing!", "Looking fantastic! Hold it right there!", "Flash that stunning smile!", "Here comes the flash! Look fantastic!", "Looking amazing! Hold it right there!", "Get close, get dramatic, and pose!", "Ready... Set... Shine!", "Eyes on the lens, here we go!", "Ready... Set... Say cheese!", "Ready... Set... Smile big!", "Perfection! Now shine!", "Looking stunning! Hold it right there!", "Get close, get crazy, and pose!", "Looking gorgeous! Hold it right there!", "Give me your best serious look!", "Last chance to smile big!", "Work the camera! Joyful vibes only!", "Ready... Set... Pose!", "Stay completely still... and say cheese!", "Give me your best fun look!", "Big serious energy! 3, 2, 1..!", "Show me what you got! Say cheese!", "Big fun energy! 3, 2, 1..!", "Ready... Set... Laugh!", "Stay completely still... and pose!", "3, 2, 1... say cheese!", "Big dramatic energy! 3, 2, 1..!", "Looking flawless! Hold it right there!", "Show me what you got! Smile big!", "Here comes the flash! Look amazing!", "Perfection! Now look up!", "Flash that amazing smile!", "Watch the birdie, here we go!", "Flash that fantastic smile!", "3, 2, 1... smile big!", "Show me what you got! Shine!", "Stay completely still... and shine!", "Last chance to hug!", "Stay completely still... and hug!", "Don't blink! Looking gorgeous!", "3, 2, 1... pose!", "Work the camera! Dramatic vibes only!", "Here comes the flash! Look fabulous!", "Ready... Set... Look up!", "Show me what you got! Pose!", "Perfection! Now hug!", "Flash that fabulous smile!", "3, 2, 1... act natural!", "Flash that flawless smile!", "Don't blink! Looking flawless!", "Work the camera! Crazy vibes only!", "Big joyful energy! 3, 2, 1..!", "Last chance to shine!", "Give me your best dramatic look!", "Work the camera! Serious vibes only!", "3, 2, 1... laugh!", "Work the camera! Silly vibes only!", "Perfection! Now smile big!", "Ready... Set... Act natural!", "Last chance to say cheese!", "Perfection! Now laugh!", "Get close, get silly, and pose!", "Show me what you got! Laugh!", "Don't blink! Looking stunning!", "Big fierce energy! 3, 2, 1..!"],
    post_session: ["Incredible! Great energy!", "Nailed it! Pure perfection!", "What a session! Looking absolutely epic!", "All done! Picture perfect!", "Processing your hilarious photos now..!", "Fantastic! That belongs in a magazine!", "Processing your fabulous photos now..!", "Processing your epic photos now..!", "Nailed it! You're a natural at this!", "Amazing! Picture perfect!", "What a session! Looking absolutely hilarious!", "Wow, Picture perfect every single time!", "That was fun! So photogenic!", "What a session! Looking absolutely brilliant!", "Nailed it! Absolutely stunning!", "Those turned out stellar!", "Wow! You're a natural at this!", "All done! Looking sharp!", "What a session! Looking absolutely classic!", "Wow! Absolutely stunning!", "Amazing! You're a natural at this!", "Fantastic! You're a natural at this!", "We captured some stellar moments!", "Wow, Absolutely stunning every single time!", "Those turned out fabulous!", "Incredible! Looking sharp!", "Just beautiful. Absolutely stunning!", "Fantastic! Picture perfect!", "Wow, Flawless poses every single time!", "Incredible! Absolutely stunning!", "Wow, Such a great vibe every single time!", "Just beautiful. So photogenic!", "Just beautiful. Such a great vibe!", "Fantastic! Pure perfection!", "I think we got some hilarious ones there!", "Incredible! Picture perfect!", "Wow! You completely nailed it!", "I think we got some fabulous ones there!", "Gorgeous! Pure perfection!", "All done! Great energy!", "Wow, Looking sharp every single time!", "Gorgeous! Looking sharp!", "Incredible! You're a natural at this!", "Uploading your fabulous captures!", "Processing your classic photos now..!", "Perfect! You completely nailed it!", "That was fun! Looking sharp!", "Amazing! That belongs in a magazine!", "Those turned out beautiful!", "That was fun! Such a great vibe!", "Processing your beautiful photos now..!", "Those turned out epic!", "Wow, So photogenic every single time!", "Processing your brilliant photos now..!", "Perfect! That belongs in a magazine!", "That was fun! Flawless poses!", "We captured some classic moments!", "Gorgeous! That belongs in a magazine!", "Incredible! You completely nailed it!", "Wow, Great energy every single time!", "Uploading your beautiful captures!", "Uploading your hilarious captures!", "Those turned out unforgettable!", "What a session! Looking absolutely stellar!", "Gorgeous! You're a natural at this!", "Perfect! Pure perfection!", "Perfect! Such a great vibe!", "Processing your stellar photos now..!", "Wow! Picture perfect!", "We captured some unforgettable moments!", "Processing your unforgettable photos now..!", "We captured some hilarious moments!", "What a session! Looking absolutely fabulous!", "Just beautiful. Flawless poses!", "Amazing! Pure perfection!", "I think we got some stellar ones there!", "All done! Flawless poses!", "Perfect! Absolutely stunning!", "I think we got some brilliant ones there!", "Nailed it! That belongs in a magazine!", "Just beautiful. Picture perfect!", "What a session! Looking absolutely unforgettable!", "All done! Such a great vibe!", "What a session! Looking absolutely beautiful!", "All done! Absolutely stunning!", "Those turned out hilarious!", "Just beautiful. Looking sharp!", "Perfect! You're a natural at this!", "Nailed it! You completely nailed it!", "Gorgeous! Great energy!", "Incredible! Flawless poses!", "Oh snap! You're a natural at this!", "Amazing! Absolutely stunning!", "Uploading your epic captures!", "I think we got some classic ones there!", "Amazing! So photogenic!", "Uploading your classic captures!", "That was fun! Picture perfect!", "Oh snap! Pure perfection!", "That was fun! Absolutely stunning!"],
    share_title: ["Your photo booth memories are live!", "Relive the perfect moments!", "Your unforgettable captures have arrived!", "Memories secured. Enjoy your pictures!", "Relive the amazing moments!", "Memories secured. Enjoy your snapshots!", "Take these unforgettable snapshots home with you!", "Here they are: your unforgettable photos!", "Your beautiful captures have arrived!", "A collection of beautiful moments!", "Your fabulous captures have arrived!", "Relive the unforgettable moments!", "The keepsakes from your beautiful session!", "Your silly captures have arrived!", "Download your keepsakes below!", "A collection of fun keepsakes!", "A collection of fun memories!", "Download your snapshots below!", "Success! Your snapshots are saved!", "Success! Your photos are saved!", "Memories secured. Enjoy your photos!", "Success! Your keepsakes are saved!", "Your photo booth snapshots are live!", "Here they are: your epic moments!", "Your digital snapshots are ready to share!", "Here is your personal gallery of captures!", "The pictures from your epic session!", "Your digital photos are ready to share!", "Download your memories below!", "Take these unforgettable keepsakes home with you!", "Your digital keepsakes are ready to share!", "Your perfect photos are ready!", "Your digital captures are ready to share!", "Take these perfect moments home with you!", "Relive the epic moments!", "Your perfect captures have arrived!", "Here is your personal gallery of snapshots!", "The memories from your fabulous session!", "Here they are: your fun moments!", "Your photo booth pictures are live!", "Download your pictures below!", "Your beautiful photos are ready!", "Here they are: your fun snapshots!", "Freshly captured keepsakes just for you!", "Take these fun memories home with you!", "The captures from your epic session!", "Success! Your moments are saved!", "Here is your personal gallery of keepsakes!", "Here they are: your amazing memories!", "Take these fabulous moments home with you!", "Here they are: your fun captures!", "A collection of unforgettable captures!", "A collection of unforgettable memories!", "A collection of perfect photos!", "Grab your snapshots right here!", "Freshly captured pictures just for you!", "Memories secured. Enjoy your memories!", "Freshly captured memories just for you!", "Your digital pictures are ready to share!", "Take these silly moments home with you!", "A collection of fabulous pictures!", "Your digital memories are ready to share!", "Freshly captured captures just for you!", "Freshly captured photos just for you!", "Your fabulous photos are ready!", "Take these fun photos home with you!", "Take these fun captures home with you!", "Your digital moments are ready to share!", "A collection of epic snapshots!", "Your amazing captures have arrived!", "Grab your photos right here!", "The snapshots from your unforgettable session!", "Your photo booth keepsakes are live!", "Your photo booth captures are live!", "The moments from your amazing session!", "Grab your moments right here!", "Your fun photos are ready!", "Here they are: your silly snapshots!", "Here they are: your perfect moments!", "Memories secured. Enjoy your captures!", "Success! Your captures are saved!", "Your unforgettable photos are ready!", "Take these epic snapshots home with you!", "The memories from your beautiful session!", "Take these amazing memories home with you!", "Your photo booth moments are live!", "Here is your personal gallery of pictures!", "Take these silly keepsakes home with you!", "Take these amazing pictures home with you!", "Grab your captures right here!", "The pictures from your beautiful session!", "Memories secured. Enjoy your moments!", "Success! Your pictures are saved!", "The captures from your fun session!", "Download your photos below!", "Your silly photos are ready!", "Your fun captures have arrived!", "Here is your personal gallery of memories!", "Freshly captured snapshots just for you!", "The photos from your amazing session!"],
  }

  for (const source of [event, globals]) {
    const raw = source?.[col]
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as string[]
        const filtered = parsed.filter(l => l.trim().length > 0)
        if (filtered.length > 0) return filtered
      } catch (e) {
        // invalid json, ignore
      }
    }
  }
  return FALLBACKS[slot]
}

export function getGlobalMessages() {
  const row = db.prepare('SELECT msg_homepage, msg_countdown, msg_post_session, msg_share_title, msg_order FROM global_settings WHERE id = 1').get() as any;
  return {
    msgHomepage: row?.msg_homepage,
    msgCountdown: row?.msg_countdown,
    msgPostSession: row?.msg_post_session,
    msgShareTitle: row?.msg_share_title,
    msgOrder: row?.msg_order ?? 'random'
  }
}

export function updateGlobalMessages(msgs: { msgHomepage: string | null; msgCountdown: string | null; msgPostSession: string | null; msgShareTitle: string | null; msgOrder: string }) {
  db.prepare(`
    UPDATE global_settings SET 
      msg_homepage = ?, 
      msg_countdown = ?, 
      msg_post_session = ?, 
      msg_share_title = ?, 
      msg_order = ? 
    WHERE id = 1
  `).run(msgs.msgHomepage, msgs.msgCountdown, msgs.msgPostSession, msgs.msgShareTitle, msgs.msgOrder);
}

export function updateEventMessages(eventId: string, msgs: { msgHomepage: string | null; msgCountdown: string | null; msgPostSession: string | null; msgShareTitle: string | null; msgOrder: string }) {
  db.prepare(`
    UPDATE events SET 
      msg_homepage = ?, 
      msg_countdown = ?, 
      msg_post_session = ?, 
      msg_share_title = ?, 
      msg_order = ? 
    WHERE id = ?
  `).run(msgs.msgHomepage, msgs.msgCountdown, msgs.msgPostSession, msgs.msgShareTitle, msgs.msgOrder, eventId);
}

export function updateSessionShareTitle(sessionId: string, shareTitle: string) {
  db.prepare('UPDATE photo_sessions SET share_title = ? WHERE id = ?').run(shareTitle, sessionId);
}

// --- Email Functions ---

const insertEmailSendStmt = db.prepare(`
  INSERT INTO email_sends (id, session_id, event_id, share_id, recipient_email, sent_by_name)
  VALUES (?, ?, ?, ?, ?, ?)
`)

export function createEmailSend(data: {
  sessionId: string
  eventId: string
  shareId: string
  recipientEmail: string
  sentByName?: string
}): string {
  const id = require('crypto').randomBytes(8).toString('hex')
  insertEmailSendStmt.run(id, data.sessionId, data.eventId, data.shareId, data.recipientEmail, data.sentByName ?? null)
  return id
}

export function getEmailSendsBySession(sessionId: string) {
  return db.prepare(`
    SELECT es.*, ss.is_active as share_is_active 
    FROM email_sends es
    LEFT JOIN session_shares ss ON ss.id = es.share_id
    WHERE es.session_id = ?
    ORDER BY es.created_at DESC
  `).all(sessionId) as Array<{
    id: string
    session_id: string
    event_id: string
    share_id: string
    recipient_email: string
    status: 'pending' | 'sent' | 'failed'
    error_code: string | null
    error_message: string | null
    sent_at: string | null
    created_at: string
    sent_by_name: string | null
    share_is_active: number
  }>
}

export function updateEmailSendStatus(
  id: string,
  status: 'sent' | 'failed',
  opts?: { errorCode?: string; errorMessage?: string; sentAt?: string }
) {
  const fields = ['status = ?']
  const values: any[] = [status]
  
  if (opts?.errorCode !== undefined) { fields.push('error_code = ?'); values.push(opts.errorCode) }
  if (opts?.errorMessage !== undefined) { fields.push('error_message = ?'); values.push(opts.errorMessage) }
  if (opts?.sentAt !== undefined) { fields.push('sent_at = ?'); values.push(opts.sentAt) }
  
  values.push(id)
  db.prepare(`UPDATE email_sends SET ${fields.join(', ')} WHERE id = ?`).run(...values)
}

export function getGlobalEmailDefaults() {
  const row = db.prepare('SELECT email_subject_default, email_body_default, email_from_name FROM global_settings WHERE id = 1').get() as any
  return {
    emailSubject: row?.email_subject_default ?? null,
    emailBody: row?.email_body_default ?? null,
    emailFromName: row?.email_from_name ?? null
  }
}

export function updateGlobalEmailDefaults(data: {
  emailSubject: string | null
  emailBody: string | null
  emailFromName: string | null
}) {
  db.prepare(`
    UPDATE global_settings SET 
      email_subject_default = ?, 
      email_body_default = ?, 
      email_from_name = ?
    WHERE id = 1
  `).run(data.emailSubject, data.emailBody, data.emailFromName)
}

export function updateEventEmailSettings(eventId: string, data: {
  emailSubject?: string | null
  emailBody?: string | null
  emailFromName?: string | null
  emailEnabled?: number
}) {
  const fields = []
  const values = []
  if (data.emailSubject !== undefined) { fields.push('email_subject = ?'); values.push(data.emailSubject) }
  if (data.emailBody !== undefined) { fields.push('email_body = ?'); values.push(data.emailBody) }
  if (data.emailFromName !== undefined) { fields.push('email_from_name = ?'); values.push(data.emailFromName) }
  if (data.emailEnabled !== undefined) { fields.push('email_enabled = ?'); values.push(data.emailEnabled) }
  
  if (fields.length > 0) {
    values.push(eventId)
    db.prepare(`UPDATE events SET ${fields.join(', ')} WHERE id = ?`).run(...values)
  }
}

export function resolveEmailTemplate(
  event: any,
  globals: any,
  field: 'email_subject' | 'email_body' | 'email_from_name'
): string | null {
  const globalField = field === 'email_subject' ? 'emailSubjectDefault' : (field === 'email_body' ? 'emailBodyDefault' : 'emailFromName')
  if (event?.[field] && event[field].trim() !== '') return event[field]
  if (globals?.[globalField] && globals[globalField].trim() !== '') return globals[globalField]
  return null
}

export interface EventExportPackage {
  version: number
  exportedAt: string
  event: any
  photoSessions?: any[]
  sessionShares?: any[]
  eventShares?: any[]
  emailSends?: any[]
  operators?: any[]
}

export function getEventFullExportData(eventId: string): EventExportPackage | null {
  const event = getEvent(eventId)
  if (!event) return null

  const photoSessions = db.prepare('SELECT * FROM photo_sessions WHERE event_id = ? ORDER BY created_at ASC').all(eventId)
  const sessionShares = db.prepare(`
    SELECT ss.* FROM session_shares ss 
    JOIN photo_sessions ps ON ps.id = ss.session_id 
    WHERE ps.event_id = ?
    ORDER BY ss.created_at ASC
  `).all(eventId)
  const eventShares = db.prepare('SELECT * FROM event_shares WHERE event_id = ? ORDER BY created_at ASC').all(eventId)
  const emailSends = db.prepare('SELECT * FROM email_sends WHERE event_id = ? ORDER BY created_at ASC').all(eventId)
  const operators = db.prepare('SELECT id, event_id, name, password_hash, access_token, created_at FROM event_operators WHERE event_id = ?').all(eventId)

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    event,
    photoSessions,
    sessionShares,
    eventShares,
    emailSends,
    operators
  }
}

export function importEventData(exportData: any, options: { overwrite?: boolean } = {}) {
  const { event, photoSessions = [], sessionShares = [], eventShares = [], emailSends = [], operators = [] } = exportData
  if (!event || !event.name) {
    throw new Error('Invalid event data package: missing event information')
  }

  const existingEvent = getEvent(event.id)
  let targetEventId = event.id

  if (existingEvent) {
    if (options.overwrite) {
      deleteEvent(event.id)
    } else {
      targetEventId = `evt_${Date.now()}_${randomInt(1000, 9999)}`
    }
  }

  // Ensure unique OTP across events
  let targetOtp = event.otp
  if (!targetOtp || options.overwrite !== true || !existingEvent) {
    const otpConflict = db.prepare('SELECT id FROM events WHERE otp = ? AND id != ?').get(targetOtp || '', targetEventId)
    if (otpConflict || !targetOtp) {
      targetOtp = generateOtp()
    }
  }

  const insertFullEvent = db.prepare(`
    INSERT INTO events (
      id, name, date, description, otp, status, created_at, photo_count, countdown, capture_interval,
      post_capture_preview, dslr_iso, dslr_shutterspeed, dslr_aperture, dslr_focus_mode,
      dslr_whitebalance, dslr_whitebalance_kelvin, obfuscate_links, expiry_type, expiry_value,
      organizer, contact_info, share_originals, operator_password, msg_homepage, msg_countdown,
      msg_post_session, msg_share_title, msg_order, email_subject, email_body, email_from_name, email_enabled
    ) VALUES (
      ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?,
      ?, ?, ?, ?, ?, ?, ?
    )
  `)

  const eventName = (targetEventId !== event.id && !options.overwrite) ? `${event.name} (Imported)` : event.name

  insertFullEvent.run(
    targetEventId,
    eventName,
    event.date || new Date().toISOString().split('T')[0],
    event.description || '',
    targetOtp,
    event.status || 'active',
    event.created_at || new Date().toISOString(),
    event.photo_count ?? 4,
    event.countdown ?? 5,
    event.capture_interval ?? 1,
    event.post_capture_preview ?? 2,
    event.dslr_iso || 'auto',
    event.dslr_shutterspeed || 'auto',
    event.dslr_aperture || 'auto',
    event.dslr_focus_mode || 'auto',
    event.dslr_whitebalance || 'auto',
    event.dslr_whitebalance_kelvin ?? 5200,
    event.obfuscate_links ?? 0,
    event.expiry_type || 'none',
    event.expiry_value || '',
    event.organizer || '',
    event.contact_info || '',
    event.share_originals ?? 1,
    event.operator_password || null,
    event.msg_homepage || null,
    event.msg_countdown || null,
    event.msg_post_session || null,
    event.msg_share_title || null,
    event.msg_order || 'random',
    event.email_subject || null,
    event.email_body || null,
    event.email_from_name || null,
    event.email_enabled ?? 1
  )

  const insertSession = db.prepare(`
    INSERT OR REPLACE INTO photo_sessions (
      id, event_id, share_id, created_at, archived, upload_status,
      upload_started_at, upload_completed_at, upload_size_bytes, upload_avg_speed_kbps, width, height
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const s of photoSessions) {
    insertSession.run(
      s.id,
      targetEventId,
      s.share_id || null,
      s.created_at || new Date().toISOString(),
      s.archived ?? 0,
      s.upload_status || 'complete',
      s.upload_started_at || null,
      s.upload_completed_at || null,
      s.upload_size_bytes || null,
      s.upload_avg_speed_kbps || null,
      s.width || 0,
      s.height || 0
    )
  }

  const insertSessionShare = db.prepare(`
    INSERT OR IGNORE INTO session_shares (id, session_id, created_at, is_active)
    VALUES (?, ?, ?, ?)
  `)
  for (const ss of sessionShares) {
    insertSessionShare.run(ss.id, ss.session_id, ss.created_at || new Date().toISOString(), ss.is_active ?? 1)
  }

  const insertEventShare = db.prepare(`
    INSERT OR IGNORE INTO event_shares (token, event_id, created_at)
    VALUES (?, ?, ?)
  `)
  for (const es of eventShares) {
    insertEventShare.run(es.token, targetEventId, es.created_at || new Date().toISOString())
  }

  const insertEmailSend = db.prepare(`
    INSERT OR IGNORE INTO email_sends (
      id, session_id, event_id, share_id, recipient_email, status,
      error_code, error_message, sent_at, created_at, sent_by_name
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  for (const es of emailSends) {
    insertEmailSend.run(
      es.id,
      es.session_id,
      targetEventId,
      es.share_id,
      es.recipient_email,
      es.status || 'sent',
      es.error_code || null,
      es.error_message || null,
      es.sent_at || null,
      es.created_at || new Date().toISOString(),
      es.sent_by_name || null
    )
  }

  const insertOp = db.prepare(`
    INSERT OR IGNORE INTO event_operators (id, event_id, name, password_hash, access_token, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `)
  for (const op of operators) {
    insertOp.run(op.id, targetEventId, op.name, op.password_hash, op.access_token, op.created_at || new Date().toISOString())
  }

  return { targetEventId, originalEventId: event.id }
}
