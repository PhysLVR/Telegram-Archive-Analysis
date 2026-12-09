/**
 * SQLite (sql.js WASM) persistence layer
 * Stores chats, messages, participants with useful indexes for fast queries.
 */

let SQL = null;
let db = null;
const DB_NAME = 'telegram_archive_v1';

// Capture the global initSqlJs from sql-wasm.js before we define anything
const sqlJsLoader = typeof window !== 'undefined' ? window.initSqlJs : null;

async function loadSqlJs() {
  if (SQL) return SQL;
  if (typeof sqlJsLoader !== 'function') {
    throw new Error('sql.js failed to load. Check network / CDN access.');
  }
  SQL = await sqlJsLoader({
    locateFile: (file) => `https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.10.3/${file}`,
  });
  return SQL;
}

async function openDatabase() {
  await loadSqlJs();

  const saved = await loadFromIndexedDB();
  if (saved) {
    db = new SQL.Database(new Uint8Array(saved));
    migrateSchema();
  } else {
    db = new SQL.Database();
    createSchema();
  }
  return db;
}

/** Add missing columns on older IndexedDB snapshots without wiping user data unnecessarily. */
function migrateSchema() {
  createSchema(); // CREATE IF NOT EXISTS for tables/indexes
  const cols = db.exec(`PRAGMA table_info(messages)`);
  const names = cols[0] ? cols[0].values.map((r) => r[1]) : [];
  if (!names.includes('text_norm')) {
    try {
      db.run(`ALTER TABLE messages ADD COLUMN text_norm TEXT`);
    } catch (e) {
      console.warn('migrate text_norm', e);
    }
  }
  const pCols = db.exec(`PRAGMA table_info(participants)`);
  const pNames = pCols[0] ? pCols[0].values.map((r) => r[1]) : [];
  if (!pNames.includes('is_bot')) {
    try { db.run(`ALTER TABLE participants ADD COLUMN is_bot INTEGER DEFAULT 0`); } catch (e) { console.warn('migrate participants is_bot', e); }
  }
  const mCols = db.exec(`PRAGMA table_info(messages)`);
  const mNames = mCols[0] ? mCols[0].values.map((r) => r[1]) : [];
  if (!mNames.includes('is_bot')) {
    try { db.run(`ALTER TABLE messages ADD COLUMN is_bot INTEGER DEFAULT 0`); } catch (e) { console.warn('migrate messages is_bot', e); }
  }
  // If schema is still too old / broken, rebuild empty
  try {
    db.exec(`SELECT text_norm FROM messages LIMIT 0`);
  } catch (_) {
    db.close();
    db = new SQL.Database();
    createSchema();
  }
}

function createSchema() {
  db.run(`
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      type TEXT DEFAULT 'unknown',
      source_files TEXT,
      imported_at TEXT,
      message_count INTEGER DEFAULT 0,
      participant_count INTEGER DEFAULT 0,
      first_message_at TEXT,
      last_message_at TEXT
    );

    CREATE TABLE IF NOT EXISTS participants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      chat_id TEXT NOT NULL,
      name TEXT NOT NULL,
      is_bot INTEGER DEFAULT 0,
      message_count INTEGER DEFAULT 0,
      first_seen TEXT,
      last_seen TEXT,
      UNIQUE(chat_id, name)
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT NOT NULL,
      chat_id TEXT NOT NULL,
      timestamp TEXT,
      timestamp_ms INTEGER,
      sender TEXT,
      is_bot INTEGER DEFAULT 0,
      type TEXT DEFAULT 'text',
      text TEXT,
      reply_to_id TEXT,
      forwarded_from TEXT,
      edited_at TEXT,
      attachments_json TEXT,
      links_json TEXT,
      reactions_json TEXT,
      source_file TEXT,
      text_norm TEXT,
      PRIMARY KEY (chat_id, id)
    );

    CREATE INDEX IF NOT EXISTS idx_messages_chat_time ON messages(chat_id, timestamp_ms);
    CREATE INDEX IF NOT EXISTS idx_messages_sender ON messages(chat_id, sender);
    CREATE INDEX IF NOT EXISTS idx_messages_reply ON messages(chat_id, reply_to_id);
    CREATE INDEX IF NOT EXISTS idx_messages_type ON messages(chat_id, type);
    CREATE INDEX IF NOT EXISTS idx_messages_text ON messages(text);
    CREATE INDEX IF NOT EXISTS idx_participants_chat ON participants(chat_id);
  `);
}

function clearAll() {
  if (!db) return;
  db.run('DELETE FROM messages');
  db.run('DELETE FROM participants');
  db.run('DELETE FROM chats');
  persist();
}

/**
 * Import a full parse result into the DB (replaces previous data for simplicity).
 */
function importData(result) {
  if (!db) throw new Error('Database not ready');

  migrateSchema();
  // Clear previous
  clearAll();

  const { chat, messages, participants } = result;
  const chatId = chat.id || chat.title || 'default';

  const first = messages.find(m => m.timestamp)?.timestamp || null;
  const last = [...messages].reverse().find(m => m.timestamp)?.timestamp || null;

  db.run(
    `INSERT INTO chats (id, title, type, source_files, imported_at, message_count, participant_count, first_message_at, last_message_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      chatId,
      chat.title,
      chat.type || 'unknown',
      JSON.stringify(chat.source_files || []),
      new Date().toISOString(),
      messages.length,
      participants.length,
      first,
      last,
    ]
  );

  // Participants
  const stmtP = db.prepare(
    `INSERT OR REPLACE INTO participants (chat_id, name, is_bot, message_count, first_seen, last_seen)
     VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const p of participants) {
    stmtP.run([chatId, p.name, p.isBot ? 1 : 0, p.message_count, p.first_seen, p.last_seen]);
  }
  stmtP.free();

  // Messages — batch insert for speed
  const normFn = (window.TAA_Norm && window.TAA_Norm.normalizeKey) ? window.TAA_Norm.normalizeKey : (s) => (s || '').toLowerCase();

  const stmtM = db.prepare(
    `INSERT OR REPLACE INTO messages
     (id, chat_id, timestamp, timestamp_ms, sender, is_bot, type, text, reply_to_id, forwarded_from, edited_at, attachments_json, links_json, reactions_json, source_file, text_norm)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  db.run('BEGIN TRANSACTION');
  for (const m of messages) {
    stmtM.run([
      m.id,
      chatId,
      m.timestamp,
      m.timestampMs,
      m.sender,
      m.isBot ? 1 : 0,
      m.type,
      m.text,
      m.reply_to_id,
      m.forwarded_from,
      m.edited_at,
      JSON.stringify(m.attachments || []),
      JSON.stringify(m.links || []),
      JSON.stringify(m.reactions || []),
      m.source_file,
      m.text ? normFn(m.text) : null,
    ]);
  }
  db.run('COMMIT');
  stmtM.free();

  persist();
  return { chatId, messageCount: messages.length };
}

/* -------------------- Query helpers -------------------- */

function getChat() {
  const res = db.exec('SELECT * FROM chats LIMIT 1');
  if (!res.length || !res[0].values.length) return null;
  const row = Object.fromEntries(res[0].columns.map((c, i) => [c, res[0].values[0][i]]));
  row.source_files = JSON.parse(row.source_files || '[]');
  return row;
}

function getStats() {
  const chat = getChat();
  if (!chat) return null;

  const totalMessages = chat.message_count;
  const participants = chat.participant_count;

  // Message type breakdown
  const typeRes = db.exec(`
    SELECT type, COUNT(*) as cnt FROM messages WHERE chat_id = ? GROUP BY type ORDER BY cnt DESC
  `, [chat.id]);
  const types = {};
  if (typeRes[0]) {
    typeRes[0].values.forEach(([t, c]) => { types[t] = c; });
  }

  // Top senders
  const topRes = db.exec(`
    SELECT name, message_count FROM participants WHERE chat_id = ? ORDER BY message_count DESC LIMIT 30
  `, [chat.id]);
  const topSenders = topRes[0]
    ? topRes[0].values.map(([name, count]) => ({ name, count })).slice(0, 15)
    : [];

  // Activity by day of week
  const dowRes = db.exec(`
    SELECT CAST(strftime('%w', timestamp) AS INTEGER) as dow, COUNT(*) as cnt
    FROM messages WHERE chat_id = ? AND timestamp IS NOT NULL
    GROUP BY dow
  `, [chat.id]);
  const byDow = Array(7).fill(0);
  if (dowRes[0]) {
    dowRes[0].values.forEach(([d, c]) => { byDow[d] = c; });
  }

  // Activity by hour
  const hourRes = db.exec(`
    SELECT CAST(strftime('%H', timestamp) AS INTEGER) as h, COUNT(*) as cnt
    FROM messages WHERE chat_id = ? AND timestamp IS NOT NULL
    GROUP BY h
  `, [chat.id]);
  const byHour = Array(24).fill(0);
  if (hourRes[0]) {
    hourRes[0].values.forEach(([h, c]) => { byHour[h] = c; });
  }

  // Messages per day (last 90 days or all if fewer)
  const dailyRes = db.exec(`
    SELECT date(timestamp) as d, COUNT(*) as cnt
    FROM messages WHERE chat_id = ? AND timestamp IS NOT NULL
    GROUP BY d ORDER BY d
  `, [chat.id]);
  const daily = dailyRes[0]
    ? dailyRes[0].values.map(([d, c]) => ({ date: d, count: c }))
    : [];

  // Links & media counts
  const mediaRes = db.exec(`
    SELECT
      SUM(CASE WHEN type IN ('photo','video','audio','file','sticker','media') THEN 1 ELSE 0 END) as media,
      SUM(CASE WHEN json_array_length(links_json) > 0 THEN 1 ELSE 0 END) as with_links,
      SUM(CASE WHEN reply_to_id IS NOT NULL THEN 1 ELSE 0 END) as replies,
      SUM(CASE WHEN forwarded_from IS NOT NULL THEN 1 ELSE 0 END) as forwards,
      SUM(CASE WHEN type = 'service' THEN 1 ELSE 0 END) as service
    FROM messages WHERE chat_id = ?
  `, [chat.id]);
  const extras = mediaRes[0]?.values[0] || [0, 0, 0, 0, 0];

  return {
    chat,
    totalMessages,
    participants,
    types,
    topSenders,
    byDow,
    byHour,
    daily,
    mediaCount: extras[0] || 0,
    linksCount: extras[1] || 0,
    repliesCount: extras[2] || 0,
    forwardsCount: extras[3] || 0,
    serviceCount: extras[4] || 0,
  };
}

/**
 * @param {object} opts
 * @param {string} [opts.query]
 * @param {string} [opts.type] - text|photo|video|audio|voice|file|sticker|media|service|links|forwards|all
 * @param {string} [opts.sender]
 * @param {'asc'|'desc'} [opts.sort]
 * @param {number} [opts.limit]
 * @param {number} [opts.offset]
 */
function searchMessages(opts = {}) {
  const chat = getChat();
  if (!chat) return { rows: [], total: 0 };

  const query = (opts.query || '').trim();
  const type = opts.type || 'all';
  const sender = (opts.sender || '').trim();
  const sort = opts.sort === 'asc' ? 'ASC' : 'DESC';
  const limit = opts.limit ?? 50;
  const offset = opts.offset ?? 0;

  const where = ['chat_id = ?'];
  const params = [chat.id];

  if (query) {
    const normFn = (window.TAA_Norm && window.TAA_Norm.normalizeKey) ? window.TAA_Norm.normalizeKey : (s) => s.toLowerCase();
    const qRaw = `%${query}%`;
    const qNorm = `%${normFn(query)}%`;
    where.push('(text LIKE ? OR text_norm LIKE ? OR sender LIKE ? OR attachments_json LIKE ? OR forwarded_from LIKE ? OR links_json LIKE ? OR reactions_json LIKE ?)');
    params.push(qRaw, qNorm, qRaw, qRaw, qRaw, qRaw, qRaw);
  }
  if (sender) {
    where.push('sender = ?');
    params.push(sender);
  }
  if (type === 'links') {
    where.push("json_array_length(links_json) > 0");
  } else if (type === 'forwards') {
    where.push('forwarded_from IS NOT NULL AND forwarded_from != ""');
  } else if (type === 'media') {
    where.push("type IN ('photo','video','audio','voice','file','sticker','media')");
  } else if (type && type !== 'all') {
    where.push('type = ?');
    params.push(type);
  }

  const whereSql = where.join(' AND ');

  const sql = `
    SELECT id, timestamp, sender, type, text, reply_to_id, forwarded_from,
           attachments_json, links_json, reactions_json
    FROM messages
    WHERE ${whereSql}
    ORDER BY timestamp_ms ${sort}
    LIMIT ? OFFSET ?
  `;
  const res = db.exec(sql, [...params, limit, offset]);
  const rows = res[0]
    ? res[0].values.map((v) => {
        const obj = Object.fromEntries(res[0].columns.map((c, i) => [c, v[i]]));
        try { obj.attachments = JSON.parse(obj.attachments_json || '[]'); } catch { obj.attachments = []; }
        try { obj.links = JSON.parse(obj.links_json || '[]'); } catch { obj.links = []; }
        try { obj.reactions = JSON.parse(obj.reactions_json || '[]'); } catch { obj.reactions = []; }
        return obj;
      })
    : [];

  const countRes = db.exec(`SELECT COUNT(*) FROM messages WHERE ${whereSql}`, params);
  const total = countRes[0]?.values[0][0] || 0;

  return { rows, total };
}


function getAnalysisBatch(offset = 0, limit = 5000) {
  const chat = getChat(); if (!chat) return [];
  const res = db.exec(`SELECT id, timestamp, sender, type, text, reply_to_id, forwarded_from, links_json FROM messages WHERE chat_id = ? ORDER BY timestamp_ms ASC LIMIT ? OFFSET ?`, [chat.id, limit, offset]);
  if (!res[0]) return [];
  return res[0].values.map(v => Object.fromEntries(res[0].columns.map((c,i)=>[c,v[i]])));
}

function getReplyEdges(includeBots = false) {
  const chat = getChat(); if (!chat) return [];
  const botClause = includeBots ? '' : 'AND pm.is_bot = 0 AND pt.is_bot = 0';
  const res = db.exec(`SELECT m.sender AS source, t.sender AS target, COUNT(*) AS weight
    FROM messages m
    JOIN messages t ON t.chat_id=m.chat_id AND t.id=m.reply_to_id
    JOIN participants pm ON pm.chat_id=m.chat_id AND pm.name=m.sender
    JOIN participants pt ON pt.chat_id=t.chat_id AND pt.name=t.sender
    WHERE m.chat_id=? AND m.sender IS NOT NULL AND t.sender IS NOT NULL
      AND m.sender != t.sender AND m.sender != 'System' AND t.sender != 'System'
      ${botClause}
    GROUP BY m.sender,t.sender ORDER BY weight DESC LIMIT 20000`, [chat.id]);
  return res[0] ? res[0].values.map(([source,target,weight])=>({source,target,weight})) : [];
}

function getSenderList() {
  const chat = getChat();
  if (!chat) return [];
  const res = db.exec(
    `SELECT name, message_count, is_bot FROM participants WHERE chat_id = ? ORDER BY message_count DESC`,
    [chat.id]
  );
  if (!res[0]) return [];
  // Preserve every sender label found in the export. Bots are flagged so UI can hide/tag them.
  return res[0].values.map(([name, message_count, isBot]) => ({ name, message_count, isBot: !!isBot }));
}

function getParticipants(limit = 100) {
  const chat = getChat();
  if (!chat) return [];
  const res = db.exec(
    `SELECT name, message_count, first_seen, last_seen FROM participants WHERE chat_id = ? ORDER BY message_count DESC LIMIT ?`,
    [chat.id, limit]
  );
  if (!res[0]) return [];
  return res[0].values.map(([name, message_count, first_seen, last_seen]) => ({
    name, message_count, first_seen, last_seen,
  }));
}

/* -------------------- Persistence (IndexedDB) -------------------- */

function persist() {
  if (!db) return;
  const data = db.export();
  saveToIndexedDB(data);
}

function saveToIndexedDB(uint8Array) {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('TelegramArchiveDB', 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains('sqlite')) {
        idb.createObjectStore('sqlite');
      }
    };
    req.onsuccess = () => {
      const idb = req.result;
      const tx = idb.transaction('sqlite', 'readwrite');
      tx.objectStore('sqlite').put(uint8Array, DB_NAME);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
}

function loadFromIndexedDB() {
  return new Promise((resolve) => {
    const req = indexedDB.open('TelegramArchiveDB', 1);
    req.onupgradeneeded = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains('sqlite')) {
        idb.createObjectStore('sqlite');
      }
    };
    req.onsuccess = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains('sqlite')) {
        resolve(null);
        return;
      }
      const tx = idb.transaction('sqlite', 'readonly');
      const getReq = tx.objectStore('sqlite').get(DB_NAME);
      getReq.onsuccess = () => resolve(getReq.result || null);
      getReq.onerror = () => resolve(null);
    };
    req.onerror = () => resolve(null);
  });
}

async function clearPersisted() {
  clearAll();
  return new Promise((resolve) => {
    const req = indexedDB.open('TelegramArchiveDB', 1);
    req.onsuccess = () => {
      const idb = req.result;
      if (!idb.objectStoreNames.contains('sqlite')) {
        resolve();
        return;
      }
      const tx = idb.transaction('sqlite', 'readwrite');
      tx.objectStore('sqlite').delete(DB_NAME);
      tx.oncomplete = () => resolve();
    };
    req.onerror = () => resolve();
  });
}

// Global
window.TAA_DB = {
  openDatabase,
  importData,
  getChat,
  getStats,
  searchMessages,
  getSenderList,
  getParticipants,
  getAnalysisBatch,
  getReplyEdges,
  clearAll,
  clearPersisted,
  persist,
};
