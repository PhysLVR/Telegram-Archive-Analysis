/**
 * Telegram Desktop HTML Export Parser (streaming-friendly)
 * Inspired by the original Python T_A_A streaming parser.
 * Supports messages.html structure from Telegram Desktop exports.
 */

const TIMESTAMP_RE = {
  tz: /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2}):(\d{2})\s+UTC([+-])(\d{2}):(\d{2})$/,
  euro: /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})(?::(\d{2}))?$/,
  us: /^(\w+)\s+(\d{1,2}),\s+(\d{4}),\s+(\d{1,2}):(\d{2})\s*(AM|PM)?$/i,
  iso: /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?/,
};

const MONTHS = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

function parseTimestamp(str) {
  if (!str) return null;
  const text = str.trim();

  let m = text.match(TIMESTAMP_RE.tz);
  if (m) {
    const sign = m[7] === '-' ? -1 : 1;
    const offsetMin = sign * (parseInt(m[8], 10) * 60 + parseInt(m[9], 10));
    const d = new Date(Date.UTC(
      +m[3], +m[2] - 1, +m[1], +m[4], +m[5], +m[6]
    ));
    d.setUTCMinutes(d.getUTCMinutes() - offsetMin);
    return d;
  }

  m = text.match(TIMESTAMP_RE.euro);
  if (m) {
    return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5], +(m[6] || 0)));
  }

  m = text.match(TIMESTAMP_RE.us);
  if (m) {
    let hour = +m[4];
    const ampm = (m[6] || '').toUpperCase();
    if (ampm === 'PM' && hour < 12) hour += 12;
    if (ampm === 'AM' && hour === 12) hour = 0;
    const month = MONTHS[m[1].toLowerCase().slice(0, 3)] || 1;
    return new Date(Date.UTC(+m[3], month - 1, +m[2], hour, +m[5]));
  }

  m = text.match(TIMESTAMP_RE.iso);
  if (m) {
    return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] || 0)));
  }

  const fallback = Date.parse(text);
  return isNaN(fallback) ? null : new Date(fallback);
}

function extractDomain(url) {
  try {
    const u = new URL(url);
    return u.hostname;
  } catch {
    return null;
  }
}


function cleanSenderName(name) {
  if (!name) return '';
  // Strip bidi / invisible marks common in Telegram exports (e.g. U+061C in "؜fake.exe")
  return name
    .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function isValidSenderName(name) {
  if (!name) return false;
  const s = cleanSenderName(name);
  if (s.length < 2) return false;
  // Pure numbers / dates fragments (e.g. "20", "30") are NOT people
  if (/^[\d\s./:-]+$/.test(s)) return false;
  // Generic UI leftovers
  const lower = s.toLowerCase();
  if (['channel', 'group', 'chat', 'telegram', 'system', 'unknown', 'null', 'undefined'].includes(lower)) {
    return false;
  }
  return true;
}

/**
 * Heuristic bot detection for Telegram exports.
 * Inline-bot results and bot accounts often appear as separate senders.
 * We flag them so they are NOT mistaken for distinct human users.
 */
const BOT_NAME_HINTS = ['bot', 'ربات', 'ربات'];
function isBotName(name) {
  if (!name) return false;
  const s = cleanSenderName(name);
  if (!s) return false;
  const lower = s.toLowerCase();
  if (BOT_NAME_HINTS.some((t) => lower.includes(t))) return true;
  // Telegram bot usernames typically end with "bot" (e.g. gif_bot, wikiBot)
  if (/bot$/.test(lower)) return true;
  return false;
}

function extractReplyId(href) {
  if (!href) return null;
  let m = href.match(/go_to_message(\d+)/);
  if (m) return m[1];
  m = href.match(/#message(\d+)/);
  return m ? m[1] : null;
}

/**
 * Detect chat type from HTML content and structure.
 * Returns: 'channel' | 'group' | 'private' | 'supergroup' | 'unknown'
 */
function detectChatType(doc, title, messages) {
  const htmlHead = (doc.documentElement?.outerHTML || '').slice(0, 12000).toLowerCase();
  const titleL = (title || '').toLowerCase();

  // Explicit channel creation / labels in export
  const channelHint =
    /channel\s*&laquo;|channel title changed|channel photo changed|subscribers/i.test(htmlHead) ||
    /\bchannel\b|کانال/.test(titleL);

  const humans = new Set();
  let joinLeave = 0;
  for (const msg of messages) {
    if (msg.type === 'service') {
      const tx = (msg.text || '').toLowerCase();
      // Date separators like "1 August 2026" are service but NOT group signals
      if (/joined|left|invited|removed|kicked|pinned|group/.test(tx)) joinLeave++;
      continue;
    }
    if (msg.sender && msg.sender !== 'System' && msg.sender !== 'Unknown' && isValidSenderName(msg.sender)) {
      humans.add(msg.sender);
    }
  }

  if (channelHint && humans.size <= 1) return 'channel';
  if (humans.size <= 2 && joinLeave < 3) return 'private';
  if (humans.size === 1) return 'channel';
  if (humans.size <= 2) return 'private';
  return 'group';
}

/**
 * Parse a single Telegram messages.html (or messagesN.html) string.
 * Returns { chat, messages, participants }
 */
function parseTelegramHtml(htmlString, sourceFile = 'messages.html') {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlString, 'text/html');

  // Title / Chat name
  let title =
    doc.querySelector('.page_header .text.bold, .page_header .text')?.textContent?.trim() ||
    doc.querySelector('meta[name="title"]')?.getAttribute('content') ||
    doc.querySelector('title')?.textContent?.trim() ||
    doc.querySelector('h1')?.textContent?.trim() ||
    'Unknown Chat';

  title = title.replace(/\s*[-–—]\s*Telegram.*$/i, '').trim();
  if (!title || /^exported data$/i.test(title)) {
    const bold = doc.querySelector('.from_name')?.textContent?.trim();
    if (bold) title = bold;
  }
  title = title || 'Unknown Chat';

  const messages = [];
  const participantsMap = new Map();

  // Telegram uses div.message (sometimes with extra classes)
  const messageEls = doc.querySelectorAll('div.message, div[class*="message"]');

  // Carry sender across "joined" messages (Telegram omits .from_name on consecutive posts)
  let lastSender = null;

  for (const el of messageEls) {
    const classes = (el.className || '').toString();
    // Must be a real message root
    if (!/\bmessage\b/.test(classes) && !(el.id || '').startsWith('message')) continue;
    // Skip pure date separators sometimes marked as service without id content
    const isService = /\bservice\b/.test(classes);

    const idAttr = el.id || el.getAttribute('data-id') || '';
    const messageId = idAttr.replace(/^message-?/, '') || String(messages.length + 1);

    // Date — prefer title attribute on .date
    const dateEl = el.querySelector('.body > .pull_right.date, .body > .date, .pull_right.date.details, span.date[title], .date[title]');
    let timestamp = null;
    let timestampStr = '';
    if (dateEl) {
      timestampStr = dateEl.getAttribute('title') || dateEl.textContent?.trim() || '';
      timestamp = parseTimestamp(timestampStr);
    }

    // Sender: ONLY .from_name (never generic .name / .author — those match file names & noise)
    const fromEl = el.querySelector(':scope > .body > .from_name, :scope .from_name');
    let sender = null;
    if (fromEl) {
      // Avoid forwarded nested from_name as primary when it's inside .forwarded
      const inForwarded = fromEl.closest('.forwarded, .forwarded_body, .forwarded.body');
      if (!inForwarded || !el.querySelector(':scope > .body > .from_name')) {
        sender = cleanSenderName(fromEl.textContent);
      }
      // Prefer direct body > from_name if present
      const direct = el.querySelector(':scope > .body > .from_name');
      if (direct) sender = cleanSenderName(direct.textContent);
    }

    if (sender && !isValidSenderName(sender)) {
      sender = null;
    }

    if (isService) {
      sender = 'System';
    } else if (!sender && lastSender) {
      // joined message — inherit previous speaker
      sender = lastSender;
    }

    if (sender && sender !== 'System') {
      lastSender = sender;
    }

    // Text content
    const textEl = el.querySelector('.text, .body .text, div.text');
    let text = textEl ? textEl.textContent.trim() : null;
    if (!text && isService) {
      text = el.querySelector('.body.details, .body .details, .details')?.textContent?.trim() || null;
    }

    // Reply
    let replyToId = null;
    const replyEl = el.querySelector('.reply_to, .reply, a[href*="go_to_message"], a[href*="#message"]');
    if (replyEl) {
      const href = replyEl.getAttribute('href') || replyEl.querySelector('a')?.getAttribute('href');
      replyToId = extractReplyId(href);
    }

    // Forwarded
    let forwardedFrom = null;
    const fwdEl = el.querySelector('.forwarded, .forwarded.body, .forwarded_body');
    if (fwdEl) {
      const fwdName = fwdEl.querySelector('.from_name')?.textContent?.trim();
      forwardedFrom = fwdName || fwdEl.textContent.trim().slice(0, 80);
    }

    // Media — covers channel-style .media_* AND private photo_wrap links
    const attachments = [];
    const seen = new Set();

    // 1) Explicit media blocks (video/audio/file/voice/sticker-as-photo title)
    el.querySelectorAll(
      '.media_wrap .media, .media_photo, .media_video, .media_audio_file, .media_voice_message, .media_file, .media_document'
    ).forEach((node) => {
      const cls = node.className || '';
      const fileLabel = (node.querySelector('.title')?.textContent || '').trim();
      const status = (node.querySelector('.status')?.textContent || '').trim();
      const key = 'm:' + fileLabel + '|' + status + '|' + cls;
      if (seen.has(key)) return;
      seen.add(key);

      let type = 'media';
      if (/media_voice_message/i.test(cls) || /^voice message$/i.test(fileLabel)) type = 'voice';
      else if (/media_photo/i.test(cls) || /^photo$/i.test(fileLabel)) type = 'photo';
      else if (/media_video/i.test(cls) || /video message/i.test(fileLabel)) type = 'video';
      else if (/animation|gif/i.test(fileLabel)) type = 'video';
      else if (/media_audio/i.test(cls) || /audio/i.test(fileLabel)) type = 'audio';
      else if (/^sticker$/i.test(fileLabel)) type = 'sticker';
      else if (/media_file|media_document/i.test(cls) || /\.(zip|pdf|rar|docx?|xlsx?|pptx?)$/i.test(fileLabel)) type = 'file';
      else if (/video/i.test(fileLabel)) type = 'video';
      else if (/file|document/i.test(fileLabel)) type = 'file';

      attachments.push({
        type,
        file_path: null,
        file_name: fileLabel || status || type,
        status: status || null,
      });
    });

    // 2) Inline photo_wrap (common in private chats when media is included)
    el.querySelectorAll('a.photo_wrap, .photo_wrap').forEach((node) => {
      const href = node.getAttribute('href') || node.querySelector('a')?.getAttribute('href') || null;
      const img = node.querySelector('img.photo, img');
      const src = img?.getAttribute('src') || null;
      const key = 'p:' + (href || src || Math.random());
      if (seen.has(key)) return;
      seen.add(key);
      const name = (href || src || 'photo').split('/').pop();
      attachments.push({
        type: 'photo',
        file_path: href || src,
        file_name: name,
        status: null,
      });
    });

    // Links
    const links = [];
    const linkEls = (textEl || el).querySelectorAll('a[href^="http"]');
    linkEls.forEach((a) => {
      const url = a.getAttribute('href');
      if (url) {
        links.push({
          url,
          text: a.textContent.trim() || null,
          domain: extractDomain(url),
        });
      }
    });

    // Reactions (newer exports)
    const reactions = [];
    el.querySelectorAll('.reaction, .reactions .reaction').forEach((r) => {
      const emoji = r.querySelector('.emoji')?.textContent?.trim() || r.textContent.trim().replace(/\d+/g, '').trim();
      const count = parseInt(r.querySelector('.count')?.textContent || r.textContent.match(/\d+/)?.[0] || '1', 10);
      if (emoji) reactions.push({ emoji, count });
    });

    // Edited
    let editedAt = null;
    const editedEl = el.querySelector('.edited');
    if (editedEl) {
      const editedStr = editedEl.getAttribute('title') || editedEl.textContent.replace(/^edited\s*/i, '').trim();
      editedAt = parseTimestamp(editedStr);
    }

    if (!timestamp && !text && attachments.length === 0 && !isService) {
      // Likely not a real message
      continue;
    }

    const msg = {
      id: messageId,
      timestamp: timestamp ? timestamp.toISOString() : null,
      timestampMs: timestamp ? timestamp.getTime() : null,
      sender: (sender && cleanSenderName(sender)) || 'Unknown',
      type: isService ? 'service' : (attachments.length ? attachments[0].type : 'text'),
      text: text || null,
      reply_to_id: replyToId,
      forwarded_from: forwardedFrom,
      edited_at: editedAt ? editedAt.toISOString() : null,
      attachments,
      links,
      reactions,
      source_file: sourceFile,
      isBot: isBotName(sender),
    };

    messages.push(msg);

    if (sender && sender !== 'System' && sender !== 'Unknown' && isValidSenderName(sender)) {
      if (!participantsMap.has(sender)) {
        participantsMap.set(sender, { name: sender, message_count: 0, first_seen: msg.timestamp, last_seen: msg.timestamp, isBot: isBotName(sender) });
      }
      const p = participantsMap.get(sender);
      p.message_count++;
      if (msg.timestamp && (!p.first_seen || msg.timestamp < p.first_seen)) p.first_seen = msg.timestamp;
      if (msg.timestamp && (!p.last_seen || msg.timestamp > p.last_seen)) p.last_seen = msg.timestamp;
    }
  }

  // Sort by time
  messages.sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));

  const chatType = detectChatType(doc, title, messages);

  // Fill Unknown senders: for channels use chat title; always drop invalid names
  for (const m of messages) {
    if (!m.sender || m.sender === 'Unknown' || !isValidSenderName(m.sender)) {
      if (m.type === 'service') m.sender = 'System';
      else if (chatType === 'channel') m.sender = title;
      else if (!m.sender || m.sender === 'Unknown') m.sender = title;
    }
  }
  // Rebuild participants from cleaned messages
  participantsMap.clear();
  for (const m of messages) {
    if (!m.sender || m.sender === 'System' || !isValidSenderName(m.sender)) continue;
    if (!participantsMap.has(m.sender)) {
      participantsMap.set(m.sender, { name: m.sender, message_count: 0, first_seen: m.timestamp, last_seen: m.timestamp, isBot: isBotName(m.sender) });
    }
    const p = participantsMap.get(m.sender);
    p.message_count++;
    if (m.timestamp && (!p.first_seen || m.timestamp < p.first_seen)) p.first_seen = m.timestamp;
    if (m.timestamp && (!p.last_seen || m.timestamp > p.last_seen)) p.last_seen = m.timestamp;
  }

  const chat = {
    id: title,
    title,
    type: chatType,
    source_files: [sourceFile],
  };

  return {
    chat,
    messages,
    participants: Array.from(participantsMap.values()),
  };
}

/**
 * Parse multiple HTML files (multi-part exports: messages.html, messages2.html …)
 */
function parseMultipleFiles(files) {
  // files = [{ name, content }]
  const allMessages = [];
  const participantsMap = new Map();
  let chat = null;

  // Sort so messages.html comes first, then messages2, messages3…
  files.sort((a, b) => {
    const na = a.name.match(/messages(\d*)\.html$/i);
    const nb = b.name.match(/messages(\d*)\.html$/i);
    if (na && nb) {
      return (parseInt(na[1] || '1', 10)) - (parseInt(nb[1] || '1', 10));
    }
    return a.name.localeCompare(b.name);
  });

  for (const file of files) {
    const result = parseTelegramHtml(file.content, file.name);
    if (!chat) chat = result.chat;
    else {
      chat.source_files.push(file.name);
      // Prefer more specific type if later file gives better signal
      if (chat.type === 'unknown' && result.chat.type !== 'unknown') {
        chat.type = result.chat.type;
      }
    }

    allMessages.push(...result.messages);

    for (const p of result.participants) {
      if (!participantsMap.has(p.name)) {
        participantsMap.set(p.name, { ...p });
      } else {
        const existing = participantsMap.get(p.name);
        existing.message_count += p.message_count;
        if (p.first_seen && (!existing.first_seen || p.first_seen < existing.first_seen)) {
          existing.first_seen = p.first_seen;
        }
        if (p.last_seen && (!existing.last_seen || p.last_seen > existing.last_seen)) {
          existing.last_seen = p.last_seen;
        }
      }
    }
  }

  allMessages.sort((a, b) => (a.timestampMs || 0) - (b.timestampMs || 0));

  // Always re-evaluate type from full participant set (ignore date-service noise)
  if (chat) {
    const humans = new Set(
      allMessages
        .filter((m) => m.type !== 'service' && m.sender && m.sender !== 'System' && m.sender !== 'Unknown')
        .map((m) => m.sender)
        .filter(isValidSenderName)
        .filter((s) => !isBotName(s))
    );
    if (humans.size <= 2) chat.type = humans.size === 1 ? (chat.type === 'channel' ? 'channel' : 'private') : 'private';
    if (humans.size === 1 && chat.type !== 'channel') {
      // single human author without channel markers → still private or channel; prefer private unless title says channel
      chat.type = /channel|کانال/i.test(chat.title || '') ? 'channel' : 'private';
    }
    if (humans.size > 2) chat.type = 'group';
    if (humans.size === 2) chat.type = 'private';
  }

  return {
    chat,
    messages: allMessages,
    participants: Array.from(participantsMap.values()).sort((a, b) => b.message_count - a.message_count),
  };
}

// Export for modules / global
if (typeof window !== 'undefined') {
  window.TelegramParser = { parseTelegramHtml, parseMultipleFiles, parseTimestamp, detectChatType };
}
