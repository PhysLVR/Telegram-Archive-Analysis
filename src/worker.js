/* Streaming Web Worker + Embedded WebAssembly Kernel (100% Offline) */
const WASM_B64 = 'AGFzbQEAAAABJAdgAAF/YAF/AX9gAABgAn9/AGACf38BfGADf398AXxgAXwBfAMKCQABAgMEBQYEBAUFAQEQgBAGBwF/AUGACAsHdQkGbWVtb3J5AgAMdGFhX2hlYXBfdG9wAAAJdGFhX2FsbG9jAAEJdGFhX3Jlc2V0AAIIdGFhX3NvcnQAAwh0YWFfZ2luaQAEDHRhYV9xdWFudGlsZQAFC3RhYV9lbnRyb3B5AAcOdGFhX2J1cnN0aW5lc3MACAroCQkEACMACxUBAX8jAEEHakF4cSIBIABqJAAgAQsHAEGACCQAC6MBAgN/AnwgAEUEQA8LIAFBAUwEQA8LIAFBAm0hAgJAA0AgAkEATA0BIAIhAwJAA0AgAyABTg0BIAAgA0EDdGorAwAhBSADIQQCQANAIAQgAkgNASAAIAQgAmtBA3RqKwMAIgYgBWUNASAAIARBA3RqIAY5AwAgBCACayEEDAALCyAAIARBA3RqIAU5AwAgA0EBaiEDDAALCyACQQJtIQIMAAsLC7UBAgF/A3wgAEUEQEQAAAAAAAAAAA8LIAFBAEwEQEQAAAAAAAAAAA8LIAAgARADRAAAAAAAAAAAIQNEAAAAAAAAAAAhBEEAIQICQANAIAIgAU4NASAAIAJBA3RqKwMAIgUgA6AhAyACQQFqtyAFoiAEoCEEIAJBAWohAgwACwsgA0QAAAAAAAAAAGUEQEQAAAAAAAAAAA8LRAAAAAAAAABAIASiIAG3IAOioyABQQFqtyABt6OhC7ABAgJ/A3wgAEUEQEQAAAAAAAAAAA8LIAFBAEwEQEQAAAAAAAAAAA8LIAJEAAAAAAAAAABjBEBEAAAAAAAAAAAhAgsgAkQAAAAAAADwP2QEQEQAAAAAAADwPyECCyAAIAEQAyABQQFrtyACoiIFqiIDQQFqIQQgBCABTgRAIAAgA0EDdGorAwAPCyAFIAO3oSEGIAAgA0EDdGorAwAiByAAIARBA3RqKwMAIAehIAaioAv7AQIBfwV8IABEAAAAAAAAAABlBEBEAAAAAAAAAAAPC0EAIQECQANAIABEAAAAAAAA+D9lDQEgAEQAAAAAAADgP6IhACABQQFqIQEMAAsLAkADQCAARAAAAAAAAOg/Zg0BIABEAAAAAAAAAECiIQAgAUEBayEBDAALCyAARAAAAAAAAPA/oSAARAAAAAAAAPA/oKMiAiACoiEDIAIhBCACIQVEAAAAAAAA8D8hBgJAA0AgBkQAAAAAAAA1QGYNASAEIAOiIQQgBkQAAAAAAAAAQKAiBiAEIAajIAWgIQUMAAsLRAAAAAAAAABAIAWiIAG3RO85+v5CLuY/oqAL4wECAX8EfCAARQRARAAAAAAAAAAADwsgAUEBTARARAAAAAAAAAAADwtEAAAAAAAAAAAhA0EAIQICQANAIAIgAU4NASAAIAJBA3RqKwMAIgZEAAAAAAAAAABkBEAgAyAGoCEDCyACQQFqIQIMAAsLIANEAAAAAAAAAABlBEBEAAAAAAAAAAAPC0QAAAAAAAAAACEEQQAhAgJAA0AgAiABTg0BIAAgAkEDdGorAwAiBkQAAAAAAAAAAGQEQCAEIAYgA6MiBRAGRO85+v5CLuY/oyAFoqEhBAsgAkEBaiECDAALCyAEC9IBAgF/BXwgAEUEQEQAAAAAAAAAAA8LIAFBAUwEQEQAAAAAAAAAAA8LRAAAAAAAAAAAIQNBACECAkADQCACIAFODQEgACACQQN0aisDACADoCEDIAJBAWohAgwACwsgAyABt6MhBEQAAAAAAAAAACEFQQAhAgJAA0AgAiABTg0BIAAgAkEDdGorAwAgBKEiBiAGoiAFoCEFIAJBAWohAgwACwsgBSABt6OfIQcgByAEoEQAAAAAAAAAAGUEQEQAAAAAAAAAAA8LIAcgBKEgByAEoKML';

let wasmExports = null;
let streamMessages = [];
let streamTitle = '';
let streamLastSender = null;
let streamEmojiFreq = new Map();
let streamStartTime = 0;

async function ensureWasm() {
  if (wasmExports) return wasmExports;
  const binStr = atob(WASM_B64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  const res = await WebAssembly.instantiate(bytes, {});
  wasmExports = res.instance.exports;
  return wasmExports;
}

function wasmPut(w, arr) {
  w.taa_reset();
  const bytes = arr.length * 8;
  const top = w.taa_heap_top();
  const cur = w.memory.buffer.byteLength;
  if (top + bytes > cur) w.memory.grow(Math.ceil((top + bytes - cur) / 65536));
  const ptr = w.taa_alloc(bytes);
  new Float64Array(w.memory.buffer, ptr, arr.length).set(arr);
  return ptr;
}

const INVISIBLE_RE = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g;
const DIACRITICS_RE = /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const DIGIT_MAP = {
  '\u0660':'0','\u0661':'1','\u0662':'2','\u0663':'3','\u0664':'4',
  '\u0665':'5','\u0666':'6','\u0667':'7','\u0668':'8','\u0669':'9',
  '\u06F0':'0','\u06F1':'1','\u06F2':'2','\u06F3':'3','\u06F4':'4',
  '\u06F5':'5','\u06F6':'6','\u06F7':'7','\u06F8':'8','\u06F9':'9'
};

function normalizeKey(input) {
  if (!input) return '';
  let s = String(input);
  try { s = s.normalize('NFKC'); } catch (_) {}
  return s.replace(INVISIBLE_RE, '')
    .replace(DIACRITICS_RE, '')
    .replace(/\u064A/g, '\u06CC')
    .replace(/\u0643/g, '\u06A9')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u06BE/g, '\u0647')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u06CC')
    .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, ch => DIGIT_MAP[ch] || ch)
    .replace(/\u200C+/g, '')
    .replace(/[\s\u00A0\u202F]+/g, ' ')
    .trim()
    .toLowerCase();
}

const STOPWORDS = new Set([
  'و','در','به','از','که','این','را','با','برای','است','یک','آن','ها','های','می','نمی',
  'شد','شده','شود','بود','بودن','هم','تا','یا','ولی','اما','اگر','رو','تو','من','ما','شما',
  'او','ایشان','چی','چه','چرا','کی','کجا','هر','همه','هیچ','دیگه','دیگر','باشه','هست','نیست',
  'کن','کنه','کرد','کردم','کردی','کردن','بکن','بشه','میشه','نمیشه','داره','نداره','داشته',
  'باید','شاید','فقط','خیلی','کم','بعد','قبل','الان','امروز','فردا','دیروز','اینجا','آنجا',
  'وقتی','چون','پس','البته','مثلا','مثل','چیزی','چیز','کسی','کسانی','روی','زیر','بالا','پایین',
  'سلام','خداحافظ','مرسی','ممنون','لطفا','خواهش','اره','آره','نه','اوکی','باش','خب','چطور',
  'the','and','for','that','this','with','you','are','was','were','from','have','has','had',
  'not','but','all','can','will','just','your','what','when','who','how','why','about','http','https','www'
]);

function tokenize(text) {
  const n = normalizeKey(text);
  if (!n) return [];
  return n.split(/[^\p{L}\p{N}]+/u).filter(t => t.length >= 2);
}

const KNOWN_INLINE_BOTS = new Set(['gif','pic','vid','bing','imdb','youtube','like','vote','wiki','bold','coub','music','sticker','yandex']);
function cleanName(name) {
  return String(name || '').replace(INVISIBLE_RE, '').replace(/\s+/g, ' ').trim();
}
function stripInlineBotFromSender(rawSender) {
  let s = cleanName(rawSender);
  let viaBot = null;
  const m = s.match(/^(.*?)\s+via\s+(@?[A-Za-z0-9_]{3,})\s*$/i);
  if (m) {
    s = cleanName(m[1]);
    viaBot = m[2].startsWith('@') ? m[2] : '@' + m[2];
  }
  return { sender: s, viaBot };
}
function isBotIdentity(name, fromId) {
  const s = cleanName(name);
  if (!s && !fromId) return false;
  const lower = s.toLowerCase();
  const handleMatch = lower.match(/@([a-z0-9_]+)/);
  if (handleMatch && handleMatch[1].endsWith('bot')) return true;
  if (/[a-z0-9_]bot$/i.test(lower)) return true;
  if (/\bbot\b/i.test(lower) || lower.includes('ربات')) return true;
  if (fromId && /^bot/i.test(String(fromId))) return true;
  if (lower.startsWith('@') && KNOWN_INLINE_BOTS.has(lower.slice(1))) return true;
  return false;
}
function isValidSender(name) {
  const s = cleanName(name);
  if (s.length < 2) return false;
  if (/^[\d\s./:-]+$/.test(s)) return false;
  const l = s.toLowerCase();
  return !['channel','group','chat','telegram','system','unknown','null','undefined'].includes(l);
}

const ENTITIES = { '&amp;':'&', '&lt;':'<', '&gt;':'>', '&quot;':'"', '&#39;':"'", '&apos;':"'", '&nbsp;':' ', '&laquo;':'«', '&raquo;':'»' };
function decodeHtml(str) {
  if (!str) return '';
  return str
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (m, code) => {
      if (ENTITIES[m]) return ENTITIES[m];
      if (code.startsWith('#x')) return String.fromCodePoint(parseInt(code.slice(2), 16) || 32);
      if (code.startsWith('#')) return String.fromCodePoint(parseInt(code.slice(1), 10) || 32);
      return m;
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseTimestamp(str) {
  if (!str) return null;
  const t = str.trim();
  let m = t.match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+UTC([+-])(\d{2}):(\d{2})$/);
  if (m) {
    const sign = m[7] === '-' ? -1 : 1;
    const off = sign * (+m[8] * 60 + +m[9]);
    const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]));
    d.setUTCMinutes(d.getUTCMinutes() - off);
    return d.getTime();
  }
  m = t.match(/^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (m) return Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0));
  m = t.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/);
  if (m) return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0));
  const p = Date.parse(t);
  return isNaN(p) ? null : p;
}

function parseHtmlIntoStream(html) {
  if (!streamTitle) {
    const titleM = html.match(/<div class="page_header">[\s\S]*?<div class="text bold">([\s\S]*?)<\/div>/i)
                || html.match(/<title>([\s\S]*?)<\/title>/i);
    if (titleM) {
      const t = decodeHtml(titleM[1]).replace(/\s*[-–—]\s*Telegram.*$/i, '').trim();
      if (t && !/^exported data$/i.test(t)) streamTitle = t;
    }
  }

  const msgStartRe = /<div class="message\s+([^"]+)"(?:\s+id="message(-?\d+)")?/g;
  const indices = [];
  let m;
  while ((m = msgStartRe.exec(html)) !== null) {
    indices.push({ idx: m.index, cls: m[1], id: m[2] || '' });
  }

  for (let i = 0; i < indices.length; i++) {
    const start = indices[i].idx;
    const end = i + 1 < indices.length ? indices[i + 1].idx : html.length;
    const chunk = html.slice(start, end);
    const isService = /\bservice\b/.test(indices[i].cls);
    const msgId = indices[i].id || String(streamMessages.length + 1);

    let tsMs = null;
    const dateM = chunk.match(/class="[^"]*\bdate\b[^"]*"[^>]*title="([^"]+)"/i);
    if (dateM) tsMs = parseTimestamp(dateM[1]);

    let sender = null;
    let viaBot = null;
    const fwdIdx = chunk.search(/<div class="forwarded/i);
    const headerPart = fwdIdx > 0 ? chunk.slice(0, fwdIdx) : chunk;
    const fromM = headerPart.match(/<div class="from_name">([\s\S]*?)<\/div>/i);
    if (fromM) {
      const stripped = stripInlineBotFromSender(decodeHtml(fromM[1]));
      sender = stripped.sender;
      viaBot = stripped.viaBot;
    }
    if (!viaBot) {
      const viaM = headerPart.match(/via\s+(@[A-Za-z0-9_]{3,})/i);
      if (viaM) viaBot = viaM[1];
    }

    if (isService) {
      sender = 'System';
    } else {
      if (sender && !isValidSender(sender)) sender = null;
      if (!sender && streamLastSender) sender = streamLastSender;
      if (sender && sender !== 'System') streamLastSender = sender;
    }

    let replyToId = null;
    const repM = chunk.match(/(?:go_to_message|#message)(\d+)/);
    if (repM) replyToId = repM[1];

    let forwardedFrom = null;
    if (fwdIdx > 0) {
      const fnM = chunk.slice(fwdIdx).match(/<div class="from_name">([\s\S]*?)<\/div>/i);
      if (fnM) forwardedFrom = cleanName(decodeHtml(fnM[1]));
    }

    let text = null;
    const textPart = fwdIdx > 0 ? chunk.slice(0, fwdIdx) : chunk;
    const textM = textPart.match(/<div class="text">([\s\S]*?)<\/div>/i) || chunk.match(/<div class="text">([\s\S]*?)<\/div>/i);
    if (textM) text = decodeHtml(textM[1]);
    if (!text && isService) {
      const detM = chunk.match(/<div class="body details">([\s\S]*?)<\/div>/i);
      if (detM) text = decodeHtml(detM[1]);
    }

    let type = isService ? 'service' : 'text';
    let mediaPath = null;
    if (!isService) {
      if (/media_voice_message/i.test(chunk)) type = 'voice';
      else if (/media_photo|photo_wrap/i.test(chunk)) {
        type = 'photo';
        const hrefM = chunk.match(/<a[^>]+class="[^"]*photo_wrap[^"]*"[^>]+href="([^"]+)"/i) || chunk.match(/<img[^>]+src="([^"]+)"/i);
        if (hrefM) mediaPath = hrefM[1];
      }
      else if (/media_video/i.test(chunk)) type = 'video';
      else if (/media_audio_file/i.test(chunk)) type = 'audio';
      else if (/Sticker/i.test(chunk) && /media_photo|sticker/i.test(chunk)) type = 'sticker';
      else if (/media_file|media_document/i.test(chunk)) type = 'file';
    }

    if (chunk.includes('class="reaction')) {
      const reactRe = /<span class="emoji">([\s\S]*?)<\/span>[\s\S]*?<span class="count">(\d+)<\/span>/g;
      let rm;
      while ((rm = reactRe.exec(chunk)) !== null) {
        const em = decodeHtml(rm[1]);
        if (em) streamEmojiFreq.set(em, (streamEmojiFreq.get(em) || 0) + (parseInt(rm[2], 10) || 1));
      }
    }

    if (!tsMs && !text && type === 'text' && !isService) continue;

    const finalSender = sender || (isService ? 'System' : (streamTitle || 'چت تلگرام'));
    streamMessages.push({
      id: msgId, ts: tsMs, sender: finalSender,
      isBot: finalSender !== 'System' && isBotIdentity(finalSender, null),
      viaBot, type, text: text || null, replyTo: replyToId, fwd: forwardedFrom, media: mediaPath
    });
  }
}

function flattenJsonText(t) {
  if (!t) return null;
  if (typeof t === 'string') return t.trim() || null;
  if (Array.isArray(t)) return t.map(p => typeof p === 'string' ? p : (p && p.text ? p.text : '')).join('').trim() || null;
  return null;
}

function parseJsonIntoStream(jsonStr) {
  const data = JSON.parse(jsonStr);
  if (!streamTitle && (data.name || data.title)) streamTitle = cleanName(data.name || data.title);
  const rawMsgs = Array.isArray(data.messages) ? data.messages : [];
  for (const m of rawMsgs) {
    const isService = m.type === 'service';
    const tsMs = m.date_unixtime ? Number(m.date_unixtime) * 1000 : parseTimestamp(m.date);
    let sender = isService ? 'System' : cleanName(m.from || m.actor || streamTitle || 'چت تلگرام');
    let viaBot = m.via_bot ? (String(m.via_bot).startsWith('@') ? m.via_bot : '@' + m.via_bot) : null;
    const stripped = stripInlineBotFromSender(sender);
    sender = stripped.sender || sender;
    if (!viaBot && stripped.viaBot) viaBot = stripped.viaBot;
    const text = flattenJsonText(m.text) || (isService ? (m.action || 'Service') : null);
    let type = isService ? 'service' : 'text';
    let mediaPath = null;
    if (!isService) {
      if (m.media_type === 'voice_message') type = 'voice';
      else if (m.media_type === 'video_message' || m.media_type === 'video_file' || m.media_type === 'animation') type = 'video';
      else if (m.media_type === 'audio_file') type = 'audio';
      else if (m.media_type === 'sticker') type = 'sticker';
      else if (m.photo) { type = 'photo'; mediaPath = m.photo; }
      else if (m.file) { type = 'file'; mediaPath = m.file; }
    }
    if (Array.isArray(m.reactions)) {
      for (const r of m.reactions) {
        if (r.emoji) streamEmojiFreq.set(r.emoji, (streamEmojiFreq.get(r.emoji) || 0) + (r.count || 1));
      }
    }
    streamMessages.push({
      id: String(m.id ?? (streamMessages.length + 1)),
      ts: tsMs, sender, isBot: !isService && isBotIdentity(sender, m.from_id),
      viaBot, type, text,
      replyTo: m.reply_to_message_id != null ? String(m.reply_to_message_id) : null,
      fwd: m.forwarded_from ? cleanName(m.forwarded_from) : null,
      media: mediaPath
    });
  }
}

function calcMTLD(tokens, threshold = 0.72) {
  if (!tokens.length) return 0;
  const pass = (seq) => {
    let factors = 0, types = new Set(), count = 0;
    for (const tk of seq) {
      count++; types.add(tk);
      if (count >= 10 && types.size / count <= threshold) { factors++; count = 0; types = new Set(); }
    }
    return factors + (count ? (1 - types.size / count) / (1 - threshold) : 0);
  };
  const f = (pass(tokens) + pass([...tokens].reverse())) / 2;
  return f ? tokens.length / f : tokens.length;
}

async function finalizeAnalysis() {
  const t0 = performance.now();
  const messages = streamMessages;
  const title = streamTitle || 'چت تلگرام';
  messages.sort((a, b) => (a.ts || 0) - (b.ts || 0));

  const byId = new Map();
  const participants = new Map();
  const inlineBotUsage = new Map();
  const timelineMap = new Map();
  const heatmap = Array.from({ length: 7 }, () => new Array(24).fill(0));
  const typeCounts = {};
  const wordFreq = new Map();
  const emojiFreq = streamEmojiFreq;
  const replyEdges = new Map();

  const n = messages.length;
  const sampleStep = n > 250000 ? Math.ceil(n / 250000) : 1;
  const textLengths = [];
  const gapsSec = [];
  let totalReplies = 0, totalInlineUses = 0, prevTs = null;

  for (let i = 0; i < n; i++) {
    const m = messages[i];
    byId.set(m.id, m);
    typeCounts[m.type] = (typeCounts[m.type] || 0) + 1;

    if (m.viaBot) {
      totalInlineUses++;
      inlineBotUsage.set(m.viaBot, (inlineBotUsage.get(m.viaBot) || 0) + 1);
    }

    if (m.ts) {
      const d = new Date(m.ts);
      const dayKey = d.toISOString().slice(0, 10);
      timelineMap.set(dayKey, (timelineMap.get(dayKey) || 0) + 1);
      const wd = (d.getDay() + 1) % 7;
      heatmap[wd][d.getHours()]++;
      if (prevTs && m.ts > prevTs && (i % sampleStep === 0)) {
        const gap = (m.ts - prevTs) / 1000;
        if (gap < 86400 * 7) gapsSec.push(gap);
      }
      prevTs = m.ts;
    }

    if (m.text && m.type !== 'service' && i % sampleStep === 0) {
      textLengths.push(m.text.length);
      const tks = tokenize(m.text);
      for (const tk of tks) {
        if (!STOPWORDS.has(tk) && !/^\d+$/.test(tk)) wordFreq.set(tk, (wordFreq.get(tk) || 0) + 1);
      }
      const ems = m.text.match(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu);
      if (ems) for (const e of ems) emojiFreq.set(e, (emojiFreq.get(e) || 0) + 1);
    }

    if (m.sender && m.sender !== 'System') {
      if (!participants.has(m.sender)) {
        participants.set(m.sender, {
          name: m.sender, isBot: m.isBot, count: 0, textCount: 0, mediaCount: 0,
          replyCount: 0, fwdCount: 0, totalChars: 0, questions: 0, exclaims: 0,
          hourHist: new Array(24).fill(0), inlineBots: new Map(),
          tokens: [], words: new Map(), firstSeen: m.ts, lastSeen: m.ts
        });
      }
      const p = participants.get(m.sender);
      p.count++;
      if (m.ts) {
        if (!p.firstSeen || m.ts < p.firstSeen) p.firstSeen = m.ts;
        if (!p.lastSeen || m.ts > p.lastSeen) p.lastSeen = m.ts;
        p.hourHist[new Date(m.ts).getHours()]++;
      }
      if (m.type !== 'text' && m.type !== 'service') p.mediaCount++;
      if (m.replyTo) p.replyCount++;
      if (m.fwd) p.fwdCount++;
      if (m.viaBot) p.inlineBots.set(m.viaBot, (p.inlineBots.get(m.viaBot) || 0) + 1);
      if (m.text && m.type !== 'service') {
        p.textCount++;
        p.totalChars += m.text.length;
        if (m.text.includes('?') || m.text.includes('؟')) p.questions++;
        if (m.text.includes('!') || m.text.includes('！')) p.exclaims++;
        if (p.tokens.length < 3000) {
          const tks = tokenize(m.text);
          for (const tk of tks) {
            p.tokens.push(tk);
            if (!STOPWORDS.has(tk)) p.words.set(tk, (p.words.get(tk) || 0) + 1);
          }
        }
      }
    }
  }

  for (let i = 0; i < n; i++) {
    const m = messages[i];
    if (!m.replyTo || !m.sender || m.sender === 'System') continue;
    const target = byId.get(m.replyTo);
    if (!target || !target.sender || target.sender === 'System') continue;
    totalReplies++;
    const key = m.sender + '|||' + target.sender;
    replyEdges.set(key, (replyEdges.get(key) || 0) + 1);
  }

  const humans = [];
  const bots = [];
  for (const p of participants.values()) {
    const prof = {
      name: p.name, isBot: p.isBot, count: p.count, textCount: p.textCount,
      mediaCount: p.mediaCount, replyCount: p.replyCount, fwdCount: p.fwdCount,
      avgLen: p.textCount ? Math.round(p.totalChars / p.textCount) : 0,
      replyRate: p.count ? p.replyCount / p.count : 0,
      mediaRate: p.count ? p.mediaCount / p.count : 0,
      qRate: p.textCount ? p.questions / p.textCount : 0,
      mtld: p.tokens.length >= 20 ? Number(calcMTLD(p.tokens).toFixed(1)) : 0,
      hourHist: p.hourHist,
      topWords: [...p.words.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 12).map(([w,c])=>({w,c})),
      inlineUsed: [...p.inlineBots.entries()].sort((a,b)=>b[1]-a[1]).map(([bot,c])=>({bot,c})),
      firstSeen: p.firstSeen, lastSeen: p.lastSeen
    };
    if (p.isBot) bots.push(prof);
    else humans.push(prof);
  }
  humans.sort((a, b) => b.count - a.count);
  bots.sort((a, b) => b.count - a.count);

  const wasm = await ensureWasm();
  const humanCounts = humans.map(h => h.count);
  const gini = humanCounts.length > 1 ? wasm.taa_gini(wasmPut(wasm, humanCounts), humanCounts.length) : 0;
  const entropy = humanCounts.length > 1 ? wasm.taa_entropy(wasmPut(wasm, humanCounts), humanCounts.length) : 0;
  const lenMedian = textLengths.length ? wasm.taa_quantile(wasmPut(wasm, textLengths), textLengths.length, 0.5) : 0;
  const lenP75 = textLengths.length ? wasm.taa_quantile(wasmPut(wasm, textLengths), textLengths.length, 0.75) : 0;
  const lenP90 = textLengths.length ? wasm.taa_quantile(wasmPut(wasm, textLengths), textLengths.length, 0.9) : 0;
  const lenP99 = textLengths.length ? wasm.taa_quantile(wasmPut(wasm, textLengths), textLengths.length, 0.99) : 0;
  const gapP50 = gapsSec.length ? wasm.taa_quantile(wasmPut(wasm, gapsSec), gapsSec.length, 0.5) : 0;
  const gapP90 = gapsSec.length ? wasm.taa_quantile(wasmPut(wasm, gapsSec), gapsSec.length, 0.9) : 0;
  const burstiness = gapsSec.length > 2 ? wasm.taa_burstiness(wasmPut(wasm, gapsSec), gapsSec.length) : 0;

  const chatType = humans.length <= 1 ? 'channel' : (humans.length === 2 ? 'private' : 'group');
  const edges = [...replyEdges.entries()].map(([k, weight]) => {
    const [source, target] = k.split('|||');
    return { source, target, weight, hasBot: (participants.get(source)?.isBot || participants.get(target)?.isBot) || false };
  }).sort((a, b) => b.weight - a.weight).slice(0, 2500);

  const totalElapsedMs = Math.max(1, Math.round(performance.now() - streamStartTime));
  const analyzeMs = Math.max(1, Math.round(performance.now() - t0));

  return {
    totalMessages: n,
    chat: { title, type: chatType, firstTs: messages[0]?.ts || null, lastTs: messages[n - 1]?.ts || null },
    humans, bots,
    inlineBotUsage: [...inlineBotUsage.entries()].sort((a,b)=>b[1]-a[1]).map(([bot,count])=>({bot,count})),
    timeline: [...timelineMap.entries()].sort((a,b)=>a[0].localeCompare(b[0])),
    heatmap, typeCounts, totalReplies, totalInlineUses, edges,
    keywords: [...wordFreq.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 60).map(([word,count])=>({word,count})),
    emojis: [...emojiFreq.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 32).map(([emoji,count])=>({emoji,count})),
    wasmStats: { gini, entropy, lenMedian, lenP75, lenP90, lenP99, gapP50, gapP90, burstiness, elapsedMs: analyzeMs, totalElapsedMs, throughput: Math.round((n / totalElapsedMs) * 1000) }
  };
}

function filterMessages(qRaw, sender, msgType, botMode) {
  const q = normalizeKey(qRaw);
  const out = [];
  for (let i = 0; i < streamMessages.length; i++) {
    const m = streamMessages[i];
    if (botMode === 'humans' && (m.isBot || m.sender === 'System')) continue;
    if (botMode === 'bots' && !m.isBot) continue;
    if (sender && m.sender !== sender) continue;
    if (msgType === 'inline_bot' && !m.viaBot) continue;
    else if (msgType === 'reply' && !m.replyTo) continue;
    else if (msgType === 'forward' && !m.fwd) continue;
    else if (!['all','inline_bot','reply','forward'].includes(msgType) && m.type !== msgType) continue;
    if (q) {
      const matchText = m.text && normalizeKey(m.text).includes(q);
      const matchSender = normalizeKey(m.sender).includes(q);
      if (!matchText && !matchSender) continue;
    }
    out.push(m);
  }
  return out;
}

function buildLightMsg(m, schema) {
  if (schema === 'ultralight') {
    const obj = { id: m.id };
    if (m.ts) obj.t = Math.floor(m.ts / 1000);
    if (m.text) obj.text = m.text;
    if (m.replyTo) obj.reply_to = m.replyTo;
    if (m.viaBot) obj.via = m.viaBot;
    return obj;
  }
  const obj = { id: m.id, t: m.ts ? new Date(m.ts).toISOString() : null, type: m.type };
  if (m.text) obj.text = m.text;
  if (m.replyTo) obj.reply_to = m.replyTo;
  if (m.fwd) obj.fwd = m.fwd;
  if (m.viaBot) obj.via_bot = m.viaBot;
  if (m.media) obj.media = m.media;
  return obj;
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  try {
    if (msg.type === 'init_stream') {
      streamMessages = []; streamTitle = ''; streamLastSender = null; streamEmojiFreq = new Map();
      streamStartTime = performance.now();
      self.postMessage({ type: 'stream_ready' });
    } else if (msg.type === 'parse_batch') {
      for (const f of (msg.files || [])) {
        if (f.isJson) parseJsonIntoStream(f.content);
        else parseHtmlIntoStream(f.content);
      }
      self.postMessage({ type: 'batch_ack', parsedCount: streamMessages.length });
    } else if (msg.type === 'finish_stream') {
      const summary = await finalizeAnalysis();
      self.postMessage({ type: 'complete', result: summary });
    } else if (msg.type === 'clear_all') {
      streamMessages = []; streamEmojiFreq = new Map();
    } else if (msg.type === 'query_messages') {
      const filtered = filterMessages(msg.q, msg.sender, msg.msgType, msg.botMode);
      if (msg.sort === 'desc') filtered.sort((a,b) => (b.ts || 0) - (a.ts || 0));
      else if (msg.sort === 'asc') filtered.sort((a,b) => (a.ts || 0) - (b.ts || 0));
      else if (msg.sort === 'longest') filtered.sort((a,b) => (b.text?.length || 0) - (a.text?.length || 0));
      const start = (msg.page || 0) * (msg.pageSize || 40);
      self.postMessage({ type: 'query_result', totalMatched: filtered.length, rows: filtered.slice(start, start + (msg.pageSize || 40)), page: msg.page || 0 });
    } else if (msg.type === 'export_filtered') {
      const filtered = filterMessages(msg.q, msg.sender, msg.msgType, msg.botMode);
      const out = filtered.map(m => ({ id: m.id, sender: m.sender, via: m.viaBot || undefined, t: m.ts, text: m.text || undefined }));
      const buf = new TextEncoder().encode(JSON.stringify(out)).buffer;
      self.postMessage({ type: 'export_blob_ready', filename: 'filtered-messages-light.json', buffer: buf }, [buf]);
    } else if (msg.type === 'search_triggers') {
      const terms = (msg.terms || []).map(t => ({ raw: t.trim(), key: normalizeKey(t) })).filter(t => t.key.length >= 2);
      const out = [];
      for (const { raw, key } of terms) {
        let count = 0; const bySender = new Map();
        for (let i = 0; i < streamMessages.length; i++) {
          const m = streamMessages[i];
          if (m.text && normalizeKey(m.text).includes(key)) { count++; bySender.set(m.sender, (bySender.get(m.sender) || 0) + 1); }
        }
        out.push({ term: raw, count, topSenders: [...bySender.entries()].sort((a,b)=>b[1]-a[1]).slice(0, 4) });
      }
      self.postMessage({ type: 'triggers_result', results: out });
    } else if (msg.type === 'preview_export' || msg.type === 'build_export') {
      const { target, exService, textOnly, schema, minify, mode } = msg;
      const grouped = {}; let totalOut = 0;
      for (let i = 0; i < streamMessages.length; i++) {
        const m = streamMessages[i];
        if (exService && m.type === 'service') continue;
        if (textOnly && !m.text) continue;
        if (target === '__ALL_HUMANS__' && (m.isBot || m.sender === 'System')) continue;
        if (target !== '__ALL_HUMANS__' && target !== '__ALL_INCLUDING_BOTS__' && m.sender !== target) continue;
        if (!grouped[m.sender]) grouped[m.sender] = { count: 0, is_bot: m.isBot, messages: [] };
        grouped[m.sender].count++; totalOut++;
        if (msg.type === 'build_export' || grouped[m.sender].messages.length < 3) grouped[m.sender].messages.push(buildLightMsg(m, schema));
      }
      if (msg.type === 'preview_export') {
        const sample = { chat: streamTitle || 'چت تلگرام', schema, total_messages: totalOut, participants: {} };
        for (const k of Object.keys(grouped).slice(0, 2)) sample.participants[k] = grouped[k];
        self.postMessage({ type: 'export_preview_ready', totalOut, previewJson: JSON.stringify(sample, null, 2) });
      } else if (mode === 'single_json') {
        const payload = { chat: streamTitle || 'چت تلگرام', exported_at: new Date().toISOString(), schema, participants: grouped };
        const buf = new TextEncoder().encode(JSON.stringify(payload, null, minify ? 0 : 2)).buffer;
        const fname = (target !== '__ALL_HUMANS__' && target !== '__ALL_INCLUDING_BOTS__')
          ? target.replace(/[^\p{L}\p{N}_-]+/gu, '_') + '.json' : 'telegram-by-person-light.json';
        self.postMessage({ type: 'export_blob_ready', filename: fname, buffer: buf }, [buf]);
      } else if (mode === 'zip_entries') {
        const entries = Object.entries(grouped).map(([person, info]) => ({
          name: (person.replace(/[^\p{L}\p{N}_-]+/gu, '_') || 'user') + '.json',
          text: JSON.stringify({ chat: streamTitle || 'چت تلگرام', person, ...info }, null, minify ? 0 : 2)
        }));
        self.postMessage({ type: 'export_zip_entries_ready', entries });
      }
    }
  } catch (err) {
    self.postMessage({ type: 'error', error: err?.message || String(err) });
  }
};
