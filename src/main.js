import Chart from 'chart.js/auto';
import JSZip from 'jszip';
import {
  createIcons,
  SunMoon, Menu, FolderInput, LayoutDashboard, MessageSquare, Users,
  BarChart3, Share2, Download, Database, X, XCircle, Bookmark, BookmarkPlus,
  Loader, UploadCloud, FileUp, FolderOpen, Sparkles, Search, Table2,
  FileJson, FileSpreadsheet, RefreshCw, Maximize2, FileDown, Archive, Copy, Trash2,
  HardDrive, ArrowLeft, Layers, PanelRight, PanelLeft, Settings, Image, Star,
  ShieldCheck, Cpu, Command, RotateCcw, Palette, SlidersHorizontal, Keyboard, Info,
  Film, Mic, Music, Smile, Paperclip
} from 'lucide';
import { FloatingGraph } from './graph.js';
import {
  CHUNK_SIZE,
  getCacheSettings,
  saveCacheSettings,
  estimateBytesFromMessages,
  getStorageEstimate,
  listCachedArchives,
  touchCachedArchive,
  saveArchiveMeta,
  putArchiveChunk,
  getArchiveChunk,
  deleteCachedArchive,
  clearAllCache,
  ensureCacheCapacity,
  makeArchiveId,
  formatBytes,
} from './cache.js';

const ICON_SET = {
  SunMoon, Menu, FolderInput, LayoutDashboard, MessageSquare, Users,
  BarChart3, Share2, Download, Database, X, XCircle, Bookmark, BookmarkPlus,
  Loader, UploadCloud, FileUp, FolderOpen, Sparkles, Search, Table2,
  FileJson, FileSpreadsheet, RefreshCw, Maximize2, FileDown, Archive, Copy, Trash2,
  HardDrive, ArrowLeft, Layers, PanelRight, PanelLeft, Settings, Image, Star,
  ShieldCheck, Cpu, Command, RotateCcw, Palette, SlidersHorizontal, Keyboard, Info,
  Film, Mic, Music, Smile, Paperclip
};

function refreshIcons() {
  try { createIcons({ icons: ICON_SET }); } catch (_) {}
}

/* ---------------- Persistent Settings Store ---------------- */
const SETTINGS_KEY = 'taa_settings_v1';
const BOOKMARKS_KEY = 'taa_bookmarks_v1';

const DEFAULT_SETTINGS = {
  theme: 'dark',
  accent: 'neutral',
  density: 'comfortable',
  fontScale: 'md',
  reduceMotion: false,
  digits: 'fa',
  calendar: 'fa-IR',
  showStatusBar: true,
  msgViewMode: 'bubble',
  msgPageSize: 40,
  showDateDividers: true,
  showReplyPreview: true,
  showReactions: true,
  autoSplitPv: true,
  defaultBotMode: 'humans',
  hideDeletedAccounts: false,
  maxKeywords: 40,
  autoOpenInspector: false,
  graphMaxNodes: 90,
  graphMinWeight: 1,
  graphFloating: true,
  graphExcludeBots: true,
  exportSchema: 'ultralight',
  exportMinify: true,
  exportExcludeService: true,
  sidebarCollapsed: false,
  inspectorOpen: false,
};

function loadSettings() {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    return { ...DEFAULT_SETTINGS, ...raw };
  } catch (_) {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings() {
  try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (_) {}
}

const settings = loadSettings();

function applySettingsToDOM() {
  const html = document.documentElement;
  html.dataset.theme = settings.theme;
  if (settings.accent && settings.accent !== 'neutral') {
    html.dataset.accent = settings.accent;
  } else {
    delete html.dataset.accent;
  }
  html.dataset.density = settings.density;
  html.dataset.fontScale = settings.fontScale;
  html.dataset.reducedMotion = String(!!settings.reduceMotion);

  const metaTheme = document.querySelector('meta[name=theme-color]');
  if (metaTheme) metaTheme.setAttribute('content', settings.theme === 'light' ? '#edeff2' : '#0c0d10');

  const footer = document.getElementById('app-footer');
  if (footer) footer.classList.toggle('hidden', !settings.showStatusBar);

  const sb = document.getElementById('sidebar');
  if (sb && window.innerWidth >= 1024) {
    sb.classList.toggle('collapsed', !!settings.sidebarCollapsed);
  }

  const insp = document.getElementById('inspector-drawer');
  if (insp) insp.classList.toggle('collapsed', !settings.inspectorOpen);

  state.msgPageSize = Number(settings.msgPageSize) || 40;
  state.msgViewMode = settings.msgViewMode || 'bubble';

  syncSettingsUI();
}

function syncSettingsUI() {
  document.querySelectorAll('[data-seg-setting]').forEach(group => {
    const key = group.dataset.segSetting;
    group.querySelectorAll('.seg-btn').forEach(btn => {
      btn.classList.toggle('active', String(settings[key]) === btn.dataset.val);
    });
  });
  document.querySelectorAll('[data-accent-val]').forEach(btn => {
    btn.classList.toggle('active', (settings.accent || 'neutral') === btn.dataset.accentVal);
  });
  document.querySelectorAll('[data-bool-setting]').forEach(el => {
    el.checked = !!settings[el.dataset.boolSetting];
  });
  document.querySelectorAll('[data-num-setting]').forEach(el => {
    el.value = String(settings[el.dataset.numSetting]);
  });
  document.querySelectorAll('[data-str-setting]').forEach(el => {
    el.value = String(settings[el.dataset.strSetting]);
  });

  const cs = getCacheSettings();
  const sLim = document.getElementById('settings-cache-limit');
  const sAuto = document.getElementById('settings-cache-auto-evict');
  if (sLim) sLim.value = String(cs.maxBytes);
  if (sAuto) sAuto.checked = !!cs.autoEvict;
}

/* ---------------- Bookmarks Store ---------------- */
function loadBookmarksMap() {
  try { return JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || '{}'); } catch (_) { return {}; }
}
function saveBookmarksMap(map) {
  try { localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(map)); } catch (_) {}
}
function getArchiveBookmarks() {
  if (!state.currentArchiveId) return [];
  const map = loadBookmarksMap();
  return Array.isArray(map[state.currentArchiveId]) ? map[state.currentArchiveId] : [];
}
function isMsgBookmarked(msg) {
  const key = `${msg.id || ''}_${msg.ts || ''}_${msg.sender || ''}`;
  return getArchiveBookmarks().some(b => b._k === key);
}
function toggleBookmark(msg) {
  if (!state.currentArchiveId) { showToast('ابتدا آرشیو را بارگذاری کنید.'); return false; }
  const map = loadBookmarksMap();
  const list = Array.isArray(map[state.currentArchiveId]) ? map[state.currentArchiveId] : [];
  const key = `${msg.id || ''}_${msg.ts || ''}_${msg.sender || ''}`;
  const idx = list.findIndex(b => b._k === key);
  let added = false;
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.unshift({
      _k: key,
      id: msg.id,
      ts: msg.ts,
      sender: msg.sender,
      text: msg.text || '',
      type: msg.type || 'text',
      fwd: msg.fwd || '',
    });
    added = true;
  }
  map[state.currentArchiveId] = list;
  saveBookmarksMap(map);
  updateBookmarkBadge();
  return added;
}
function updateBookmarkBadge() {
  const badge = document.getElementById('nav-bookmark-count');
  if (!badge) return;
  const cnt = getArchiveBookmarks().length;
  badge.textContent = cnt;
  badge.classList.toggle('hidden', cnt === 0);
}

/* ---------------- Worker & App State ---------------- */
const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

const state = {
  data: null,
  currentArchiveId: null,
  sourceBytes: 0,
  chatType: 'group',
  view: 'import',
  msgPage: 0,
  msgPageSize: Number(settings.msgPageSize) || 40,
  msgViewMode: settings.msgViewMode || 'bubble',
  msgTotalMatched: 0,
  msgHasMore: false,
  msgLoadingMore: false,
  msgLastDay: '',
  lastMsgSlice: [],
  mediaMap: new Map(),
  mediaEntries: [], // [{ path, url, kind: 'photo'|'video', name }]
  mediaTab: 'all',
  charts: {},
  graph: null,
  cacheReady: true,
  isSavingCache: false,
  isLoadingCache: false,
  cachedArchivesCache: [],
};

let ackResolver = null;
let cacheChunkResolver = null;
let cacheLoadAckResolver = null;

function waitWorkerAck() { return new Promise(res => { ackResolver = res; }); }
function waitCacheChunk() { return new Promise(res => { cacheChunkResolver = res; }); }
function waitCacheLoadAck() { return new Promise(res => { cacheLoadAckResolver = res; }); }

function registerMediaFile(file, pathHint) {
  const name = (pathHint || file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
  if (!/\.(jpe?g|png|gif|webp|mp4|webm)$/i.test(name)) return;
  if (/^(?:.*\/)?images\/(?:back|media_|section_)/i.test(name)) return;
  try {
    const url = URL.createObjectURL(file);
    state.mediaMap.set(name, url);
    const base = name.split('/').pop();
    if (base) state.mediaMap.set(base, url);
    const kind = /\.(mp4|webm)$/i.test(name) ? 'video' : 'photo';
    state.mediaEntries.push({ path: name, url, kind, name: base || name });
  } catch (_) {}
}

function resolveMedia(path) {
  if (!path) return null;
  const p = path.replace(/\\/g, '/');
  return state.mediaMap.get(p) || state.mediaMap.get(p.split('/').pop()) || null;
}

function updateMediaBadge() {
  const b = document.getElementById('nav-media-count');
  if (!b) return;
  const n = state.mediaEntries.length;
  b.textContent = n;
  b.classList.toggle('hidden', n === 0);
}

/* ---------------- Formatting Helpers ---------------- */
function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtNum(n) {
  const locale = settings.digits === 'en' ? 'en-US' : 'fa-IR';
  return new Intl.NumberFormat(locale).format(Math.round(n || 0));
}
function fmtDec(n, d = 2) { return Number(n || 0).toFixed(d); }
function fmtDate(ts) {
  if (!ts) return '—';
  try {
    const loc = settings.calendar === 'en-CA' ? 'en-CA' : 'fa-IR';
    return new Intl.DateTimeFormat(loc, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts));
  } catch (_) {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}
function fmtShortDate(ts) {
  if (!ts) return '—';
  try {
    const loc = settings.calendar === 'en-CA' ? 'en-CA' : 'fa-IR';
    return new Intl.DateTimeFormat(loc, { dateStyle: 'medium' }).format(new Date(ts));
  } catch (_) {
    return new Date(ts).toISOString().slice(0, 10);
  }
}
function fmtDurationSec(sec) {
  if (!sec || sec < 60) return `${Math.round(sec || 0)} ثانیه`;
  if (sec < 3600) return `${Math.round(sec / 60)} دقیقه`;
  if (sec < 86400) return `${(sec / 3600).toFixed(1)} ساعت`;
  return `${(sec / 86400).toFixed(1)} روز`;
}
function normalizeClientKey(s) {
  return String(s || '')
    .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF\u200C]/g, '')
    .replace(/\u064A/g, '\u06CC').replace(/\u0643/g, '\u06A9')
    .replace(/[\u0622\u0623\u0625\u0671]/g, '\u0627')
    .replace(/[\u06F0-\u06F9]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x06F0 + 48))
    .replace(/[\u0660-\u0669]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0x0660 + 48))
    .toLowerCase().trim();
}
function chatTypeLabel(t) {
  return t === 'private' ? 'پی‌وی' : t === 'channel' ? 'کانال' : 'گروه';
}

function showToast(msg) {
  const host = document.getElementById('toast-host');
  if (!host) return;
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function toggleTheme() {
  settings.theme = settings.theme === 'dark' ? 'light' : 'dark';
  saveSettings();
  applySettingsToDOM();
  if (state.data && state.view === 'dashboard') renderDashboard();
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function closeMobileSidebar() {
  document.getElementById('sidebar').classList.remove('open-mobile');
  document.getElementById('sidebar-backdrop').classList.add('hidden');
}

function toggleSidebar() {
  const sb = document.getElementById('sidebar');
  if (window.innerWidth < 1024) {
    sb.classList.toggle('open-mobile');
    document.getElementById('sidebar-backdrop').classList.toggle('hidden');
  } else {
    settings.sidebarCollapsed = !settings.sidebarCollapsed;
    sb.classList.toggle('collapsed', settings.sidebarCollapsed);
    saveSettings();
  }
}

function setInspectorOpen(open) {
  settings.inspectorOpen = !!open;
  document.getElementById('inspector-drawer').classList.toggle('collapsed', !settings.inspectorOpen);
  saveSettings();
}

/* ---------------- Contextual Inspector Drawer ---------------- */
function renderInspectorArchiveSummary() {
  const titleEl = document.getElementById('inspector-title');
  const bodyEl = document.getElementById('inspector-body');
  if (!state.data) {
    titleEl.textContent = 'خلاصه آرشیو';
    bodyEl.innerHTML = `<div class="cache-empty"><i data-lucide="layers"></i><div class="text-xs">یک آرشیو بارگذاری کنید یا روی هر پیام کلیک کنید تا جزئیات آن اینجا نمایش داده شود.</div></div>`;
    refreshIcons();
    return;
  }
  const d = state.data;
  const spanDays = d.chat.firstTs && d.chat.lastTs ? Math.max(1, Math.ceil((d.chat.lastTs - d.chat.firstTs) / 86400000)) : 1;
  titleEl.textContent = 'خلاصه آرشیو';
  bodyEl.innerHTML = `
    <div class="stack-sm">
      <strong class="text-sm">${escapeHtml(d.chat.title)}</strong>
      <div class="row-gap wrap">
        <span class="badge-clean badge-accent">${chatTypeLabel(state.chatType)}</span>
        <span class="badge-clean mono">${fmtNum(d.totalMessages)} پیام</span>
      </div>
    </div>
    <div class="insp-kv">
      <div class="insp-row"><span class="insp-k">بازه زمانی</span><span class="insp-v mono">${fmtNum(spanDays)} روز</span></div>
      <div class="insp-row"><span class="insp-k">شروع</span><span class="insp-v">${fmtShortDate(d.chat.firstTs)}</span></div>
      <div class="insp-row"><span class="insp-k">پایان</span><span class="insp-v">${fmtShortDate(d.chat.lastTs)}</span></div>
      <div class="insp-row"><span class="insp-k">افراد (انسان)</span><span class="insp-v mono">${fmtNum(d.humans.length)}</span></div>
      <div class="insp-row"><span class="insp-k">ریپلای‌ها</span><span class="insp-v mono">${fmtNum(d.totalReplies)}</span></div>
      <div class="insp-row"><span class="insp-k">فایل‌های رسانه</span><span class="insp-v mono">${fmtNum(state.mediaEntries.length)}</span></div>
      <div class="insp-row"><span class="insp-k">نشان‌شده‌ها</span><span class="insp-v mono">${fmtNum(getArchiveBookmarks().length)}</span></div>
      <div class="insp-row"><span class="insp-k">زمان پردازش</span><span class="insp-v mono">${d.wasmStats?.totalElapsedMs ? d.wasmStats.totalElapsedMs + ' ms' : 'کش'}</span></div>
    </div>
    <div class="stack-sm">
      <button class="btn-sec compact w-full" id="insp-goto-export"><i data-lucide="download"></i><span>رفتن به خروجی داده</span></button>
      <button class="btn-ghost compact w-full" id="insp-goto-cache"><i data-lucide="database"></i><span>مدیریت حافظه موقت</span></button>
    </div>`;
  document.getElementById('insp-goto-export')?.addEventListener('click', () => switchView('export'));
  document.getElementById('insp-goto-cache')?.addEventListener('click', () => switchView('cache'));
  refreshIcons();
}

function inspectMessage(msg) {
  if (!msg) return;
  setInspectorOpen(true);
  const titleEl = document.getElementById('inspector-title');
  const bodyEl = document.getElementById('inspector-body');
  const starred = isMsgBookmarked(msg);
  titleEl.textContent = 'جزئیات پیام';
  bodyEl.innerHTML = `
    <div class="stack-sm">
      <div class="status-row">
        <strong class="text-sm">${escapeHtml(msg.sender || '—')}</strong>
        <span class="badge-clean">${escapeHtml(msg.type || 'text')}</span>
      </div>
      <div class="text-xs text-faint mono">${fmtDate(msg.ts)}</div>
    </div>
    ${msg.text ? `<div class="elevated-card text-sm" style="white-space:pre-wrap;max-height:220px;overflow-y:auto">${escapeHtml(msg.text)}</div>` : ''}
    <div class="insp-kv">
      <div class="insp-row"><span class="insp-k">شناسه پیام</span><span class="insp-v mono">${escapeHtml(msg.id || '—')}</span></div>
      ${msg.replyTo ? `<div class="insp-row"><span class="insp-k">ریپلای به</span><span class="insp-v mono">#${escapeHtml(msg.replyTo)}</span></div>` : ''}
      ${msg.fwd ? `<div class="insp-row"><span class="insp-k">فوروارد از</span><span class="insp-v">${escapeHtml(msg.fwd)}</span></div>` : ''}
      ${msg.viaBot ? `<div class="insp-row"><span class="insp-k">اینلاین‌بات</span><span class="insp-v mono">${escapeHtml(msg.viaBot)}</span></div>` : ''}
      ${msg.media ? `<div class="insp-row"><span class="insp-k">مسیر فایل</span><span class="insp-v mono" dir="ltr">${escapeHtml(msg.media)}</span></div>` : ''}
      ${msg.text ? `<div class="insp-row"><span class="insp-k">تعداد حروف</span><span class="insp-v mono">${fmtNum(msg.text.length)}</span></div>` : ''}
    </div>
    <div class="stack-sm">
      <button class="btn-sec compact w-full" id="insp-toggle-star"><i data-lucide="star"></i><span>${starred ? 'حذف از نشان‌شده‌ها' : 'افزودن به نشان‌شده‌ها'}</span></button>
      <button class="btn-ghost compact w-full" id="insp-copy-msg"><i data-lucide="copy"></i><span>کپی متن پیام</span></button>
      <button class="btn-ghost compact w-full" id="insp-filter-sender"><i data-lucide="search"></i><span>همه پیام‌های این فرستنده</span></button>
      <button class="btn-ghost compact w-full" id="insp-back-summary"><i data-lucide="info"></i><span>بازگشت به خلاصه آرشیو</span></button>
    </div>`;
  document.getElementById('insp-toggle-star')?.addEventListener('click', () => {
    const added = toggleBookmark(msg);
    showToast(added ? 'پیام نشان‌گذاری شد.' : 'از نشان‌شده‌ها حذف شد.');
    inspectMessage(msg);
    if (state.view === 'messages') requestMessagesPage();
    if (state.view === 'bookmarks') renderBookmarksView();
  });
  document.getElementById('insp-copy-msg')?.addEventListener('click', () => {
    if (navigator.clipboard && msg.text) navigator.clipboard.writeText(msg.text).then(() => showToast('متن پیام کپی شد.')).catch(() => {});
  });
  document.getElementById('insp-filter-sender')?.addEventListener('click', () => {
    document.getElementById('msg-sender').value = msg.sender || '';
    state.msgPage = 0;
    switchView('messages');
  });
  document.getElementById('insp-back-summary')?.addEventListener('click', renderInspectorArchiveSummary);
  refreshIcons();
}

/* ---------------- View Switching ---------------- */
const VIEW_ORDER = ['import','dashboard','messages','participants','media','bookmarks','analytics','graph','export','cache','settings'];

function switchView(viewName) {
  const requiresData = !['import', 'cache', 'settings'].includes(viewName);
  if (!state.data && requiresData) {
    showToast('ابتدا یک آرشیو را بارگذاری یا از حافظه موقت انتخاب کنید.');
    viewName = 'import';
  }
  if (viewName === 'graph' && state.chatType !== 'group') {
    showToast('گراف تعاملات فقط برای گروه‌ها نمایش داده می‌شود.');
    viewName = 'dashboard';
  }

  state.view = viewName;
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
  document.getElementById(`view-${viewName}`)?.classList.add('active');
  closeMobileSidebar();

  const footStatus = document.getElementById('foot-status');
  const viewNames = {
    import:'ورود دیتا', dashboard:'داشبورد', messages:'پیام‌ها', participants:'افراد',
    media:'گالری رسانه', bookmarks:'نشان‌شده‌ها', analytics:'تحلیل آماری',
    graph:'گراف تعاملات', export:'خروجی داده', cache:'حافظه موقت', settings:'تنظیمات'
  };
  if (footStatus) footStatus.textContent = viewNames[viewName] || 'آماده';

  if (viewName === 'import') refreshCacheSummaryUI();
  if (viewName === 'dashboard') renderDashboard();
  if (viewName === 'messages') requestMessagesPage();
  if (viewName === 'participants') renderParticipants();
  if (viewName === 'media') renderMediaGallery();
  if (viewName === 'bookmarks') renderBookmarksView();
  if (viewName === 'analytics') renderAnalytics();
  if (viewName === 'graph') renderSocialGraph();
  if (viewName === 'export') updateExportPreview();
  if (viewName === 'cache') renderCacheView();
  if (viewName === 'settings') syncSettingsUI();
}

/* ---------------- Chat-Type Aware UI Rules ---------------- */
function applyChatTypeUI() {
  const t = state.chatType;
  const sel = document.getElementById('ctx-chat-type-select');
  if (sel) sel.value = t;
  const sbType = document.getElementById('sb-archive-type');
  if (sbType) sbType.textContent = chatTypeLabel(t);

  const graphBtn = document.getElementById('nav-graph-btn');
  if (graphBtn) graphBtn.classList.toggle('hidden', t !== 'group');

  const partLbl = document.getElementById('nav-participants-label');
  if (partLbl) partLbl.textContent = t === 'private' ? 'طرفین گفتگو' : (t === 'channel' ? 'منابع فوروارد' : 'افراد');

  const botFilter = document.getElementById('msg-bot-filter');
  if (botFilter) {
    botFilter.classList.toggle('hidden', t === 'channel');
    if (t === 'channel') botFilter.value = 'all';
    else botFilter.value = settings.defaultBotMode || 'humans';
  }
}

/* ---------------- Worker Messages ---------------- */
worker.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'stream_ready' || msg.type === 'batch_ack') {
    if (ackResolver) { const r = ackResolver; ackResolver = null; r(msg.parsedCount || 0); }
  } else if (msg.type === 'cache_load_ready' || msg.type === 'cache_chunk_ack') {
    if (cacheLoadAckResolver) { const r = cacheLoadAckResolver; cacheLoadAckResolver = null; r(msg.count || 0); }
  } else if (msg.type === 'cache_chunk_data') {
    if (cacheChunkResolver) { const r = cacheChunkResolver; cacheChunkResolver = null; r(msg); }
  } else if (msg.type === 'complete') {
    state.data = msg.result;
    state.chatType = state.data.chat.type || 'group';
    state.currentArchiveId = makeArchiveId(
      state.data.chat.title, state.data.totalMessages,
      state.data.chat.firstTs, state.data.chat.lastTs
    );
    state.cacheReady = true;
    document.getElementById('import-progress').classList.add('hidden');
    onDataReady();
    showToast(`پردازش ${fmtNum(state.data.totalMessages)} پیام (${chatTypeLabel(state.chatType)}) انجام شد.`);
    if (settings.autoOpenInspector) setInspectorOpen(true);
    switchView('dashboard');
  } else if (msg.type === 'query_result') {
    const rows = msg.rows || [];
    const page = Number(msg.page) || 0;
    const total = Number(msg.totalMatched) || 0;
    const append = page > 0;
    state.msgLoadingMore = false;
    state.msgPage = page;
    state.msgTotalMatched = total;
    if (!append) {
      state.lastMsgSlice = rows.slice();
      state.msgLastDay = '';
    } else {
      state.lastMsgSlice.push(...rows);
    }
    state.msgHasMore = state.lastMsgSlice.length < total && rows.length > 0;
    renderMessagesPage(rows, total, page, append);
  } else if (msg.type === 'triggers_result') {
    renderTriggersResult(msg.results);
  } else if (msg.type === 'export_preview_ready') {
    document.getElementById('export-size-est').textContent = `${fmtNum(msg.totalOut)} پیام`;
    document.getElementById('export-preview-code').textContent = msg.previewJson;
  } else if (msg.type === 'export_blob_ready') {
    triggerDownload(new Blob([msg.buffer], { type: 'application/json' }), msg.filename);
    showToast(`فایل ${msg.filename} دانلود شد.`);
  } else if (msg.type === 'export_zip_entries_ready') {
    const zip = new JSZip();
    for (const ent of msg.entries) zip.file(ent.name, ent.text);
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerDownload(blob, 'telegram-per-person-json.zip');
    showToast('آرشیو ZIP با موفقیت دانلود شد.');
  } else if (msg.type === 'error') {
    document.getElementById('import-progress').classList.add('hidden');
    showToast('خطا: ' + msg.error);
  }
};

function onDataReady() {
  const d = state.data;
  document.getElementById('top-ctx-pills').classList.remove('hidden');
  document.getElementById('btn-save-cache-quick').classList.remove('hidden');
  document.getElementById('sb-archive-card').classList.remove('hidden');
  document.getElementById('btn-clear-all').classList.remove('hidden');

  document.getElementById('sidebar-chat-title').textContent = d.chat.title;
  document.getElementById('ctx-chat-name').textContent = d.chat.title;
  document.getElementById('sb-archive-count').textContent = fmtNum(d.totalMessages);
  const fTxt = d.chat.firstTs ? fmtShortDate(d.chat.firstTs) : '';
  const lTxt = d.chat.lastTs ? fmtShortDate(d.chat.lastTs) : '';
  document.getElementById('ctx-date-range').textContent =
    fTxt && lTxt ? `${fTxt} تا ${lTxt}` : (lTxt || fTxt || 'بازه زمانی نامشخص');
  document.getElementById('perf-readout').textContent = d.wasmStats?.totalElapsedMs ? `${d.wasmStats.totalElapsedMs}ms` : 'کش';
  document.getElementById('foot-archive-info').textContent = `${chatTypeLabel(state.chatType)} · ${fmtNum(d.totalMessages)} پیام`;

  const msgSender = document.getElementById('msg-sender');
  const expPerson = document.getElementById('export-person-select');
  msgSender.innerHTML = '<option value="">همه فرستنده‌ها</option>';
  expPerson.innerHTML = `
    <option value="__ALL_HUMANS__">همه انسان‌ها (${d.humans.length} نفر)</option>
    <option value="__ALL_INCLUDING_BOTS__">همه شامل ربات‌ها</option>
  `;
  d.humans.forEach(h => {
    msgSender.innerHTML += `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)} (${fmtNum(h.count)})</option>`;
    expPerson.innerHTML += `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)} (${fmtNum(h.count)})</option>`;
  });
  d.bots.forEach(b => {
    msgSender.innerHTML += `<option value="${escapeHtml(b.name)}">[ربات] ${escapeHtml(b.name)} (${fmtNum(b.count)})</option>`;
    expPerson.innerHTML += `<option value="${escapeHtml(b.name)}">[ربات] ${escapeHtml(b.name)} (${fmtNum(b.count)})</option>`;
  });

  // Apply export & graph defaults from settings
  document.getElementById('export-exclude-service').checked = !!settings.exportExcludeService;
  document.getElementById('export-minify').checked = !!settings.exportMinify;
  const schemaRadio = document.querySelector(`input[name="export-schema"][value="${settings.exportSchema}"]`);
  if (schemaRadio) schemaRadio.checked = true;
  document.getElementById('graph-max-nodes').value = settings.graphMaxNodes;
  document.getElementById('graph-min-weight').value = settings.graphMinWeight;
  document.getElementById('graph-floating').checked = !!settings.graphFloating;
  document.getElementById('graph-exclude-bots').checked = !!settings.graphExcludeBots;

  updateBookmarkBadge();
  updateMediaBadge();
  applyChatTypeUI();
  renderInspectorArchiveSummary();
}

/* ---------------- File / Folder / Streaming JSON Ingest ---------------- */
function readAllDirEntries(dirReader) {
  return new Promise((resolve) => {
    const all = [];
    function readNext() {
      dirReader.readEntries(batch => {
        if (!batch || !batch.length) resolve(all);
        else { all.push(...batch); readNext(); }
      }, () => resolve(all));
    }
    readNext();
  });
}

async function walkEntry(entry, outFiles, pathPrefix = '') {
  if (entry.isFile) {
    const fullPath = pathPrefix + entry.name;
    if (/^(?:.*\/)?(?:css|js|images)\//i.test(fullPath)) return;
    const file = await new Promise((res, rej) => entry.file(res, rej));
    outFiles.push({ file, path: fullPath });
  } else if (entry.isDirectory) {
    if (['css', 'js', 'images'].includes(entry.name.toLowerCase())) return;
    const entries = await readAllDirEntries(entry.createReader());
    for (const child of entries) await walkEntry(child, outFiles, pathPrefix + entry.name + '/');
  }
}

async function walkDirHandle(dirHandle, outFiles, pathPrefix = '') {
  for await (const [name, handle] of dirHandle.entries()) {
    if (handle.kind === 'directory') {
      if (['css', 'js', 'images'].includes(name.toLowerCase())) continue;
      await walkDirHandle(handle, outFiles, pathPrefix + name + '/');
    } else if (handle.kind === 'file') {
      outFiles.push({ file: await handle.getFile(), path: pathPrefix + name });
    }
  }
}

function setProgress(pct, stage, detail, speed = '') {
  document.getElementById('import-progress').classList.remove('hidden');
  document.getElementById('progress-pct').textContent = Math.min(100, Math.round(pct)) + '%';
  document.getElementById('progress-bar').style.width = Math.min(100, Math.round(pct)) + '%';
  document.getElementById('progress-stage').textContent = stage;
  document.getElementById('progress-detail').textContent = detail;
  if (speed) document.getElementById('progress-speed').textContent = speed;
}

function sortMessageFiles(items) {
  return items.sort((a, b) => {
    const na = a.name.match(/messages(\d*)\.html?$/i);
    const nb = b.name.match(/messages(\d*)\.html?$/i);
    if (na && nb) return (parseInt(na[1] || '1', 10)) - (parseInt(nb[1] || '1', 10));
    return a.name.localeCompare(b.name);
  });
}

async function streamLargeJsonFile(file, t0) {
  const totalBytes = Math.max(1, file.size);
  const reader = file.stream().pipeThrough(new TextDecoderStream('utf-8')).getReader();
  let bytesRead = 0;
  let buffer = '';
  const FLUSH_LEN = 4 * 1024 * 1024;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += value;
    bytesRead += value.length;
    if (buffer.length >= FLUSH_LEN) {
      worker.postMessage({ type: 'parse_json_chunk', chunk: buffer });
      buffer = '';
      const parsedMsgs = await waitWorkerAck();
      const elapsed = Math.max(0.05, (performance.now() - t0) / 1000);
      const pct = Math.min(82, 5 + (bytesRead / totalBytes) * 76);
      setProgress(pct, `خواندن جریانی ${file.name}...`, `${fmtNum(parsedMsgs)} پیام • ${formatBytes(Math.min(bytesRead, totalBytes))} از ${formatBytes(totalBytes)}`, `${fmtNum(parsedMsgs / elapsed)} msg/s`);
    }
  }
  if (buffer.length > 0) {
    worker.postMessage({ type: 'parse_json_chunk', chunk: buffer });
    buffer = '';
    await waitWorkerAck();
  }
}

async function streamIngestFiles(wrappedFiles) {
  if (!wrappedFiles.length) return;
  state.mediaMap.clear();
  state.mediaEntries = [];
  setProgress(2, 'در حال دسته‌بندی فایل‌ها...', `${fmtNum(wrappedFiles.length)} فایل پیدا شد`);

  const msgTargets = [], zipFiles = [];
  let totalSourceBytes = 0;
  for (const item of wrappedFiles) {
    const f = item.file || item;
    const p = (item.path || f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
    const base = p.split('/').pop().toLowerCase();
    if (/^(?:.*\/)?(?:css|js|images)\//i.test(p)) continue;
    if (base.endsWith('.zip')) { zipFiles.push(f); totalSourceBytes += f.size || 0; }
    else if (/^messages\d*\.html?$/i.test(base) || base === 'result.json') {
      msgTargets.push({ name: base, file: f, isJson: base.endsWith('.json') });
      totalSourceBytes += f.size || 0;
    } else if (wrappedFiles.length <= 5 && /\.(html?|json)$/i.test(base)) {
      msgTargets.push({ name: base, file: f, isJson: base.endsWith('.json') });
      totalSourceBytes += f.size || 0;
    } else {
      registerMediaFile(f, p);
    }
  }

  if (!msgTargets.length && !zipFiles.length) {
    document.getElementById('import-progress').classList.add('hidden');
    showToast('هیچ فایل messages*.html یا result.json پیدا نشد.');
    return;
  }

  state.sourceBytes = totalSourceBytes;
  const t0 = performance.now();
  worker.postMessage({ type: 'init_stream' });
  await waitWorkerAck();

  const LARGE_JSON_THRESHOLD = 32 * 1024 * 1024;
  const smallTargets = [], largeJsonTargets = [];
  for (const t of msgTargets) {
    if (t.isJson && (t.file.size || 0) >= LARGE_JSON_THRESHOLD) largeJsonTargets.push(t);
    else smallTargets.push(t);
  }
  for (const lj of largeJsonTargets) await streamLargeJsonFile(lj.file, t0);

  if (smallTargets.length) {
    sortMessageFiles(smallTargets);
    const BATCH_SIZE = 12;
    let processed = 0;
    for (let i = 0; i < smallTargets.length; i += BATCH_SIZE) {
      const slice = smallTargets.slice(i, i + BATCH_SIZE);
      const loaded = await Promise.all(slice.map(async s => ({ name: s.name, isJson: s.isJson, content: await s.file.text() })));
      worker.postMessage({ type: 'parse_batch', files: loaded });
      const parsedMsgs = await waitWorkerAck();
      processed += slice.length;
      const elapsed = Math.max(0.05, (performance.now() - t0) / 1000);
      setProgress(5 + (processed / smallTargets.length) * 78, `پردازش فایل ${fmtNum(processed)} از ${fmtNum(smallTargets.length)}...`, `${fmtNum(parsedMsgs)} پیام استخراج شد`, `${fmtNum(parsedMsgs / elapsed)} msg/s`);
    }
  }

  for (const zf of zipFiles) {
    const zip = await JSZip.loadAsync(zf);
    const zipTargets = [];
    for (const entry of Object.values(zip.files)) {
      if (entry.dir) continue;
      const en = entry.name.toLowerCase();
      if (/^(?:.*\/)?(?:css|js|images)\//i.test(en)) continue;
      const base = en.split('/').pop();
      if (/^messages\d*\.html?$/i.test(base) || base === 'result.json') zipTargets.push({ name: base, entry, isJson: base.endsWith('.json') });
      else if (/\.(jpe?g|png|gif|webp|mp4|webm)$/i.test(en)) registerMediaFile(await entry.async('blob'), entry.name);
    }
    sortMessageFiles(zipTargets);
    const BATCH_SIZE = 12;
    for (let i = 0; i < zipTargets.length; i += BATCH_SIZE) {
      const slice = zipTargets.slice(i, i + BATCH_SIZE);
      const loaded = await Promise.all(slice.map(async s => ({ name: s.name, isJson: s.isJson, content: await s.entry.async('string') })));
      worker.postMessage({ type: 'parse_batch', files: loaded });
      const parsedMsgs = await waitWorkerAck();
      setProgress(15 + ((i + slice.length) / Math.max(1, zipTargets.length)) * 68, `پردازش ZIP: ${fmtNum(i + slice.length)} از ${fmtNum(zipTargets.length)}`, `${fmtNum(parsedMsgs)} پیام استخراج شد`);
    }
  }

  setProgress(88, 'اجرای تحلیل آماری و هسته WebAssembly...', 'نهایی‌سازی شاخص‌ها...');
  worker.postMessage({ type: 'finish_stream' });
}

async function loadDemoData() {
  state.mediaMap.clear();
  state.mediaEntries = [];
  const names = ['علی رضایی','سارا محمدی','امیرحسین','نگار کریمی','مهدی','پویا','دینا','تارا','رامین','سحر','کیان','رها','نیما','یلدا','آرش','مهسا','بهرام','پریسا','سهراب','هانیه'];
  const bots = ['GroupHelp_bot','StickerBot','TGStatBot'];
  const inlineBots = ['@gif','@youtube','@pic','@wiki'];
  const texts = [
    'سلام بچه‌ها! پروژه چطور پیش میره؟',
    'نسخه جدید خیلی روان شده و اصلاً لگ نداره',
    'گراف تعاملات روی Canvas خیلی تمیز کار می‌کنه.',
    'خروجی سبک JSON رو برای تحلیل متن لازم داشتم.',
    'این بخش رو ببینید خیلی خوب شده.',
    'موافقم، بریم برای تست نهایی روی فایل‌های بزرگ.',
    'دقیقاً همینه! سرعت پردازش خیلی خوبه.'
  ];
  let html = `<!DOCTYPE html><html><head><title>جامعه برنامه‌نویسان</title></head><body><div class="page_header"><div class="text bold">جامعه برنامه‌نویسان</div></div><div class="history">`;
  const baseTs = Date.UTC(2026, 9, 1, 8, 0, 0);
  for (let i = 1; i <= 900; i++) {
    const d = new Date(baseTs + i * 180000);
    const pad = n => String(n).padStart(2, '0');
    const dt = `${pad(d.getUTCDate())}.${pad(d.getUTCMonth()+1)}.${d.getUTCFullYear()} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC+03:30`;
    const isBotMsg = i % 37 === 0;
    const sender = isBotMsg ? bots[i % bots.length] : names[(i * 7 + (i % 5)) % names.length];
    const via = (!isBotMsg && i % 11 === 0) ? ` <span class="details">via ${inlineBots[i % inlineBots.length]}</span>` : '';
    const replyTarget = i > 5 && i % 2 === 0 ? Math.max(1, i - ((i * 3) % 18) - 1) : null;
    const repHtml = replyTarget ? `<div class="reply_to details">In reply to <a href="#go_to_message${replyTarget}">msg</a></div>` : '';
    const reactHtml = i % 9 === 0 ? `<span class="reactions"><span class="reaction"><span class="emoji">👍</span><span class="count">${(i % 5) + 1}</span></span></span>` : '';
    html += `<div class="message default" id="message${i}"><div class="body"><div class="pull_right date details" title="${dt}">09:00</div><div class="from_name">${sender}${via}</div>${repHtml}<div class="text">${texts[i % texts.length]}</div>${reactHtml}</div></div>`;
  }
  html += `</div></body></html>`;
  state.sourceBytes = html.length;
  worker.postMessage({ type: 'init_stream' });
  await waitWorkerAck();
  worker.postMessage({ type: 'parse_batch', files: [{ name: 'messages.html', isJson: false, content: html }] });
  await waitWorkerAck();
  worker.postMessage({ type: 'finish_stream' });
}

/* ---------------- Managed Chunked Cache (IndexedDB) ---------------- */
async function saveCurrentArchiveToCache() {
  if (!state.data || state.isSavingCache) return;
  state.isSavingCache = true;
  const d = state.data;
  const id = state.currentArchiveId || makeArchiveId(d.chat.title, d.totalMessages, d.chat.firstTs, d.chat.lastTs);
  const approxBytes = estimateBytesFromMessages(d.totalMessages, state.sourceBytes);

  const progBox = document.getElementById('cache-save-progress');
  const stageEl = document.getElementById('cache-save-stage');
  const pctEl = document.getElementById('cache-save-pct');
  const barEl = document.getElementById('cache-save-bar');
  const detEl = document.getElementById('cache-save-detail');

  try {
    const evicted = await ensureCacheCapacity(approxBytes, id);
    if (evicted.length) showToast(`برای آزادسازی فضا، ${evicted.length} آرشیو قدیمی حذف شد.`);

    if (progBox && state.view === 'cache') progBox.classList.remove('hidden');
    if (stageEl) stageEl.textContent = `در حال ذخیره «${d.chat.title}» در حافظه موقت...`;

    let idx = 0, savedMsgs = 0;
    while (true) {
      worker.postMessage({ type: 'request_cache_chunk', idx, chunkSize: CHUNK_SIZE });
      const res = await waitCacheChunk();
      if (res.messages && res.messages.length) {
        await putArchiveChunk(id, idx, res.messages);
        savedMsgs += res.messages.length;
      }
      const pct = res.total ? Math.min(100, Math.round((savedMsgs / res.total) * 100)) : 100;
      if (pctEl) pctEl.textContent = pct + '%';
      if (barEl) barEl.style.width = pct + '%';
      if (detEl) detEl.textContent = `${fmtNum(savedMsgs)} از ${fmtNum(res.total)} پیام ذخیره شد`;
      idx++;
      if (res.done || !res.messages?.length) break;
    }

    const now = Date.now();
    await saveArchiveMeta({
      id, title: d.chat.title, chatType: state.chatType,
      totalMessages: d.totalMessages, firstTs: d.chat.firstTs, lastTs: d.chat.lastTs,
      chunkCount: idx, approxBytes, createdAt: now, lastOpenedAt: now, summary: d,
    });
    state.currentArchiveId = id;
    showToast(`«${d.chat.title}» در حافظه موقت ذخیره شد.`);
    refreshCacheSummaryUI();
    if (state.view === 'cache') renderCacheView();
  } catch (err) {
    showToast(err?.name === 'QuotaExceededError' ? 'فضای مرورگر پر است.' : 'خطا در ذخیره کش: ' + (err?.message || err));
  } finally {
    state.isSavingCache = false;
    if (progBox) setTimeout(() => progBox.classList.add('hidden'), 600);
  }
}

async function openCachedArchive(meta) {
  if (state.isLoadingCache) return;
  state.isLoadingCache = true;
  try {
    state.data = meta.summary;
    state.chatType = meta.chatType || meta.summary?.chat?.type || 'group';
    state.currentArchiveId = meta.id;
    state.sourceBytes = meta.approxBytes || 0;
    state.cacheReady = false;
    onDataReady();
    switchView('dashboard');
    touchCachedArchive(meta.id).catch(() => {});

    const banner = document.getElementById('cache-stream-banner');
    const txt = document.getElementById('cache-stream-text');
    const fill = document.getElementById('cache-stream-fill');
    banner.classList.remove('hidden');
    fill.style.width = '0%';

    worker.postMessage({ type: 'init_cache_load', title: meta.title, chatType: state.chatType });
    await waitCacheLoadAck();

    const totalChunks = Math.max(1, meta.chunkCount || 1);
    for (let i = 0; i < totalChunks; i++) {
      const chunk = await getArchiveChunk(meta.id, i);
      if (!chunk) break;
      worker.postMessage({ type: 'load_cache_chunk', messages: chunk });
      await waitCacheLoadAck();
      const pct = Math.round(((i + 1) / totalChunks) * 100);
      fill.style.width = pct + '%';
      txt.textContent = `بازیابی پیام‌ها برای جستجو و خروجی (${pct}٪)...`;
    }

    state.cacheReady = true;
    banner.classList.add('hidden');
    showToast(`آرشیو «${meta.title}» آماده مرور و جستجو است.`);
    if (state.view === 'messages') requestMessagesPage();
    if (state.view === 'export') updateExportPreview();
  } catch (err) {
    document.getElementById('cache-stream-banner').classList.add('hidden');
    showToast('خطا در بازیابی آرشیو: ' + (err?.message || err));
  } finally {
    state.isLoadingCache = false;
  }
}

async function refreshCacheSummaryUI() {
  try {
    const list = await listCachedArchives();
    state.cachedArchivesCache = list;
    const totalBytes = list.reduce((acc, a) => acc + (a.approxBytes || 0), 0);
    const cacheSettings = getCacheSettings();

    const countBadge = document.getElementById('nav-cache-count');
    if (countBadge) {
      countBadge.textContent = list.length;
      countBadge.classList.toggle('hidden', list.length === 0);
    }

    const sbUsage = document.getElementById('sb-cache-usage');
    const sbBar = document.getElementById('sb-cache-bar');
    const footCache = document.getElementById('foot-cache-info');
    if (sbUsage) sbUsage.textContent = formatBytes(totalBytes);
    if (footCache) footCache.textContent = `کش: ${formatBytes(totalBytes)}`;
    if (sbBar) {
      const pct = cacheSettings.maxBytes > 0 ? Math.min(100, (totalBytes / cacheSettings.maxBytes) * 100) : 0;
      sbBar.style.width = pct.toFixed(1) + '%';
    }

    const importWrap = document.getElementById('import-recent-cache');
    const importList = document.getElementById('import-cache-list');
    if (importWrap && importList) {
      importWrap.classList.toggle('hidden', list.length === 0);
      importList.innerHTML = list.slice(0, 4).map(a => `
        <div class="cache-item-card clickable" data-load-cache="${escapeHtml(a.id)}">
          <div class="min-w-0">
            <div class="row-gap">
              <strong class="text-sm truncate">${escapeHtml(a.title)}</strong>
              <span class="badge-clean badge-accent">${chatTypeLabel(a.chatType)}</span>
            </div>
            <div class="text-xs text-mut">${fmtNum(a.totalMessages)} پیام • ${formatBytes(a.approxBytes)}</div>
          </div>
          <i data-lucide="arrow-left" class="text-mut"></i>
        </div>
      `).join('');
      refreshIcons();
    }
  } catch (_) {}
}

async function renderCacheView() {
  const cs = getCacheSettings();
  document.getElementById('cache-limit-select').value = String(cs.maxBytes);
  document.getElementById('cache-auto-evict').checked = cs.autoEvict;

  const est = await getStorageEstimate();
  const list = await listCachedArchives();
  const totalBytes = list.reduce((acc, a) => acc + (a.approxBytes || 0), 0);

  document.getElementById('cache-archives-summary').textContent = `${fmtNum(list.length)} آرشیو ذخیره شده`;
  document.getElementById('cache-total-bytes').textContent = formatBytes(totalBytes);

  if (est.supported && est.quota > 0) {
    const pct = Math.min(100, (est.usage / est.quota) * 100);
    document.getElementById('cache-quota-text').textContent = `${formatBytes(est.usage)} / ${formatBytes(est.quota)}`;
    document.getElementById('cache-quota-bar').style.width = pct.toFixed(1) + '%';
  } else {
    document.getElementById('cache-quota-text').textContent = formatBytes(totalBytes);
    const pct = cs.maxBytes > 0 ? Math.min(100, (totalBytes / cs.maxBytes) * 100) : 0;
    document.getElementById('cache-quota-bar').style.width = pct.toFixed(1) + '%';
  }

  const host = document.getElementById('cache-list-host');
  if (!list.length) {
    host.innerHTML = `<div class="surface-card cache-empty"><i data-lucide="layers"></i><div>هنوز آرشیوی در حافظه موقت ذخیره نشده است.</div></div>`;
    refreshIcons();
    return;
  }

  host.innerHTML = list.map(a => `
    <div class="cache-item-card">
      <div class="stack-sm min-w-0" style="gap:0.2rem">
        <div class="row-gap wrap">
          <strong>${escapeHtml(a.title)}</strong>
          <span class="badge-clean badge-accent">${chatTypeLabel(a.chatType)}</span>
          ${a.id === state.currentArchiveId ? '<span class="badge-clean badge-human">باز</span>' : ''}
        </div>
        <div class="text-xs text-mut">${fmtNum(a.totalMessages)} پیام • ${formatBytes(a.approxBytes)} • ${fmtNum(a.chunkCount)} بسته • آخرین استفاده: ${fmtShortDate(a.lastOpenedAt)}</div>
      </div>
      <div class="row-gap">
        <button class="btn-sec compact" data-load-cache="${escapeHtml(a.id)}">باز کردن</button>
        <button class="btn-ghost compact text-rose" data-del-cache="${escapeHtml(a.id)}" title="حذف"><i data-lucide="trash-2"></i></button>
      </div>
    </div>
  `).join('');
  refreshIcons();
}

/* ---------------- Timeline Highlights ---------------- */
function computeTimelineStats(timeline) {
  if (!Array.isArray(timeline) || !timeline.length) return { peakDay: '—', peakCount: 0, longestStreak: 0, activeDays: 0, monthly: [] };
  let peakDay = timeline[0][0], peakCount = timeline[0][1];
  const monthMap = new Map();
  let longestStreak = 1, curStreak = 1;
  let prevTime = Date.parse(timeline[0][0]);

  for (let i = 0; i < timeline.length; i++) {
    const [day, cnt] = timeline[i];
    if (cnt > peakCount) { peakCount = cnt; peakDay = day; }
    const mKey = String(day).slice(0, 7);
    monthMap.set(mKey, (monthMap.get(mKey) || 0) + cnt);
    if (i > 0) {
      const curTime = Date.parse(day);
      const diffDays = Math.round((curTime - prevTime) / 86400000);
      if (diffDays === 1) { curStreak++; if (curStreak > longestStreak) longestStreak = curStreak; }
      else if (diffDays > 1) { curStreak = 1; }
      prevTime = curTime;
    }
  }
  const monthly = Array.from(monthMap.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  return { peakDay, peakCount, longestStreak, activeDays: timeline.length, monthly };
}

/* ---------------- Dashboard ---------------- */
function destroyChart(id) {
  if (state.charts[id]) { state.charts[id].destroy(); delete state.charts[id]; }
}

function renderDashboard() {
  const d = state.data;
  if (!d) return;
  const t = state.chatType;
  const ws = d.wasmStats || {};
  const spanDays = d.chat.firstTs && d.chat.lastTs ? Math.max(1, Math.ceil((d.chat.lastTs - d.chat.firstTs) / 86400000)) : 1;

  let kpis = [];
  if (t === 'private' && d.privateStats) {
    const ps = d.privateStats;
    kpis = [
      { lbl: 'کل پیام‌ها', val: fmtNum(d.totalMessages), sub: `${fmtNum(d.totalMessages / spanDays)} پیام/روز`, cls: '' },
      { lbl: 'توازن گفتگو', val: `${fmtNum(ps.balanceScore)}٪`, sub: `${fmtNum(ps.aSharePct)}٪ / ${fmtNum(ps.bSharePct)}٪`, cls: 'text-emerald' },
      { lbl: 'زمان پاسخ میانه', val: fmtDurationSec(ps.overallMedianReplySec), sub: `${fmtNum(ps.turnSwitches)} جابجایی نوبت`, cls: 'text-sky' },
      { lbl: 'آغازگر مکالمه', val: ps.starterTop, sub: `${fmtNum(ps.starterTopPct)}٪ شروع نشست‌ها`, cls: 'text-indigo', small: true },
      { lbl: 'ریپلای‌ها', val: fmtNum(d.totalReplies), sub: `${d.totalMessages ? Math.round((d.totalReplies / d.totalMessages) * 100) : 0}٪ پیام‌ها`, cls: '' },
    ];
  } else if (t === 'channel') {
    const cs = d.channelStats || { postCount: d.totalMessages, totalForwards: 0, forwardRate: 0, mediaRate: 0, totalReactions: 0 };
    kpis = [
      { lbl: 'کل پست‌ها', val: fmtNum(cs.postCount), sub: `${fmtNum(cs.postCount / spanDays)} پست/روز`, cls: '' },
      { lbl: 'نرخ فوروارد', val: `${Math.round((cs.forwardRate || 0) * 100)}٪`, sub: `${fmtNum(cs.totalForwards)} پست فورواردی`, cls: 'text-indigo' },
      { lbl: 'نرخ رسانه', val: `${Math.round((cs.mediaRate || 0) * 100)}٪`, sub: 'عکس، ویدیو، فایل و...', cls: 'text-sky' },
      { lbl: 'فاصله میانه پست‌ها', val: fmtDurationSec(ws.gapP50), sub: `صدک ۹۰: ${fmtDurationSec(ws.gapP90)}`, cls: '' },
      { lbl: 'مجموع ری‌اکشن', val: fmtNum(cs.totalReactions), sub: `${fmtNum((cs.fwdSources || []).length)} منبع فوروارد`, cls: 'text-emerald' },
    ];
  } else {
    kpis = [
      { lbl: 'کل پیام‌ها', val: fmtNum(d.totalMessages), sub: `${fmtNum(d.totalMessages / spanDays)} پیام/روز`, cls: '' },
      { lbl: 'اعضای فعال (انسان)', val: fmtNum(d.humans.length), sub: 'بدون ربات و سیستمی', cls: 'text-emerald' },
      { lbl: 'ربات‌ها و اینلاین', val: fmtNum(d.bots.length), sub: `${fmtNum(d.totalInlineUses)} استفاده اینلاین`, cls: 'text-amber' },
      { lbl: 'ریپلای‌ها', val: fmtNum(d.totalReplies), sub: `${d.totalMessages ? Math.round((d.totalReplies / d.totalMessages) * 100) : 0}٪ پیام‌ها`, cls: 'text-sky' },
      { lbl: 'شاخص جینی (WASM)', val: fmtDec(ws.gini, 3), sub: ws.gini > 0.55 ? 'تمرکز بالا در چند نفر' : 'توزیع متعادل‌تر', cls: 'text-indigo mono' },
    ];
  }

  document.getElementById('kpi-grid').innerHTML = kpis.map(k => `
    <div class="kpi-card">
      <div class="kpi-lbl">${k.lbl}</div>
      <div class="kpi-val ${k.cls}" style="${k.small ? 'font-size:1.05rem' : ''}">${escapeHtml(k.val)}</div>
      <div class="kpi-sub">${k.sub}</div>
    </div>`).join('');

  // Highlights strip
  const ts = computeTimelineStats(d.timeline);
  document.getElementById('dash-highlights').innerHTML = `
    <div class="hl-card"><span class="hl-lbl">شلوغ‌ترین روز</span><span class="hl-val mono">${escapeHtml(ts.peakDay)} (${fmtNum(ts.peakCount)})</span></div>
    <div class="hl-card"><span class="hl-lbl">طولانی‌ترین استریک پیوسته</span><span class="hl-val mono">${fmtNum(ts.longestStreak)} روز</span></div>
    <div class="hl-card"><span class="hl-lbl">روزهای فعال</span><span class="hl-val mono">${fmtNum(ts.activeDays)} از ${fmtNum(spanDays)}</span></div>
  `;

  const pvBox = document.getElementById('dash-pv-balance');
  if (t === 'private' && d.privateStats) {
    const ps = d.privateStats;
    pvBox.classList.remove('hidden');
    document.getElementById('pv-balance-badge').textContent = `${fmtNum(ps.totalSessions)} نشست گفتگو`;
    document.getElementById('pv-balance-content').innerHTML = `
      <div class="status-row text-xs" style="margin-bottom:0.4rem">
        <span><strong class="text-sky">${escapeHtml(ps.aName)}</strong> — ${fmtNum(ps.aSharePct)}٪</span>
        <span><strong class="text-emerald">${escapeHtml(ps.bName)}</strong> — ${fmtNum(ps.bSharePct)}٪</span>
      </div>
      <div class="balance-bar">
        <div class="balance-seg-a" style="width:${ps.aSharePct}%"></div>
        <div class="balance-seg-b" style="width:${ps.bSharePct}%"></div>
      </div>
      <div class="status-row text-xs text-mut" style="margin-top:0.5rem">
        <span>پاسخ میانه: ${fmtDurationSec(ps.medianReplySec[ps.aName])} • پشت‌سرهم: ${fmtNum(ps.maxStreak[ps.aName])}</span>
        <span>پاسخ میانه: ${fmtDurationSec(ps.medianReplySec[ps.bName])} • پشت‌سرهم: ${fmtNum(ps.maxStreak[ps.bName])}</span>
      </div>`;
  } else {
    pvBox.classList.add('hidden');
  }

  document.getElementById('dash-timeline-title').textContent = t === 'channel' ? 'روند انتشار پست‌ها' : 'روند فعالیت';
  document.getElementById('dash-side-list-title').textContent = t === 'channel' ? 'برترین منابع فوروارد' : (t === 'private' ? 'آمار طرفین' : 'فعال‌ترین اعضا');

  const isDark = settings.theme === 'dark';
  const gridColor = isDark ? 'rgba(255,255,255,0.06)' : 'rgba(20,23,28,0.06)';
  const tickColor = isDark ? '#9aa0ad' : '#505662';
  const accent = isDark ? '#c4ccd9' : '#1c2028';
  const heatRgb = isDark ? '196,204,217' : '28,32,40';

  destroyChart('timeline');
  state.charts.timeline = new Chart(document.getElementById('chart-timeline'), {
    type: 'line',
    data: {
      labels: d.timeline.map(x => x[0]),
      datasets: [{
        label: t === 'channel' ? 'پست‌ها' : 'پیام‌ها',
        data: d.timeline.map(x => x[1]),
        borderColor: accent,
        backgroundColor: isDark ? 'rgba(196,204,217,0.08)' : 'rgba(28,32,40,0.06)',
        borderWidth: 1.75, fill: true, tension: 0.38,
        pointRadius: d.timeline.length > 40 ? 0 : 2
      }]
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      plugins: { legend: { display: false } },
      scales: {
        x: { grid: { color: gridColor }, ticks: { color: tickColor, maxTicksLimit: 8 } },
        y: { grid: { color: gridColor }, ticks: { color: tickColor }, beginAtZero: true }
      }
    }
  });

  destroyChart('types');
  const typeNames = { text:'متن', photo:'عکس', video:'ویدیو', voice:'ویس', audio:'صوت', sticker:'استیکر', file:'فایل', service:'سیستمی' };
  const tEntries = Object.entries(d.typeCounts).sort((a,b)=>b[1]-a[1]);
  const donutPalette = isDark
    ? ['#c4ccd9','#8b95a8','#5bc29a','#d8ae5e','#6c7280','#d97775','#4a505d','#323741']
    : ['#1c2028','#505662','#1b825e','#a67214','#777e8c','#b8423f','#a0a6b2','#c8cdd6'];
  state.charts.types = new Chart(document.getElementById('chart-types'), {
    type: 'doughnut',
    data: {
      labels: tEntries.map(([k]) => typeNames[k] || k),
      datasets: [{ data: tEntries.map(([,v]) => v), backgroundColor: donutPalette, borderWidth: 0 }]
    },
    options: { responsive: true, maintainAspectRatio: false, cutout: '68%', plugins: { legend: { position: 'bottom', labels: { color: tickColor, boxWidth: 8, padding: 12 } } } }
  });

  const days = ['شنبه','یکشنبه','دوشنبه','سه‌شنبه','چهارشنبه','پنج‌شنبه','جمعه'];
  let maxH = 1;
  for (const row of d.heatmap) for (const v of row) if (v > maxH) maxH = v;
  let hmHtml = '<div class="hm-grid"><div class="hm-row text-xs text-mut"><div></div>';
  for (let h = 0; h < 24; h++) hmHtml += `<div style="text-align:center">${h}</div>`;
  hmHtml += '</div>';
  d.heatmap.forEach((row, wi) => {
    hmHtml += `<div class="hm-row"><div class="text-xs text-sec">${days[wi]}</div>`;
    row.forEach((val, h) => {
      const alpha = val === 0 ? 0.04 : 0.14 + (val / maxH) * 0.82;
      hmHtml += `<div class="heat-cell" style="background:rgba(${heatRgb},${alpha.toFixed(2)})" title="${days[wi]} ساعت ${h}:00 — ${fmtNum(val)}"></div>`;
    });
    hmHtml += '</div>';
  });
  hmHtml += '</div>';
  document.getElementById('heatmap-container').innerHTML = hmHtml;

  const sideHost = document.getElementById('dash-top-humans');
  if (t === 'channel') {
    const srcs = d.channelStats?.fwdSources || [];
    if (srcs.length) {
      const maxS = srcs[0]?.count || 1;
      sideHost.innerHTML = srcs.slice(0, 6).map(s => `<div class="stack-sm" style="gap:0.3rem"><div class="status-row text-xs"><strong class="truncate">${escapeHtml(s.name)}</strong><span class="mono text-mut">${fmtNum(s.count)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.count/maxS)*100)}%"></div></div></div>`).join('');
    } else {
      const mTypes = [['عکس', d.typeCounts.photo || 0], ['ویدیو', d.typeCounts.video || 0], ['صوت', d.typeCounts.audio || 0], ['ویس', d.typeCounts.voice || 0], ['فایل', d.typeCounts.file || 0]].filter(x => x[1] > 0);
      const maxM = Math.max(1, ...mTypes.map(x => x[1]));
      sideHost.innerHTML = mTypes.map(([lbl, cnt]) => `<div class="stack-sm" style="gap:0.3rem"><div class="status-row text-xs"><strong>${lbl}</strong><span class="mono text-mut">${fmtNum(cnt)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.round((cnt/maxM)*100)}%"></div></div></div>`).join('') || '<p class="text-xs text-mut">رسانه‌ای یافت نشد.</p>';
    }
  } else {
    const maxC = d.humans[0]?.count || 1;
    sideHost.innerHTML = d.humans.slice(0, 6).map(h => `<div class="stack-sm cursor-pointer" style="gap:0.3rem" data-open-person="${escapeHtml(h.name)}"><div class="status-row text-xs"><strong class="truncate">${escapeHtml(h.name)}</strong><span class="mono text-mut">${fmtNum(h.count)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.round((h.count/maxC)*100)}%"></div></div></div>`).join('');
  }
}

/* ---------------- Messages ---------------- */
function getMessageFilterParams() {
  return {
    q: document.getElementById('msg-search').value,
    sender: document.getElementById('msg-sender').value,
    msgType: document.getElementById('msg-type').value,
    botMode: state.chatType === 'channel' ? 'all' : document.getElementById('msg-bot-filter').value,
    sort: document.getElementById('msg-sort').value,
    page: state.msgPage, pageSize: state.msgPageSize
  };
}

function requestMessagesPage(resetPage = false, append = false) {
  if (!state.data) return;
  if (append) {
    if (state.msgLoadingMore || !state.msgHasMore) return;
    state.msgLoadingMore = true;
    const statusHost = document.getElementById('messages-pagination');
    if (statusHost) {
      statusHost.innerHTML = `<span class="infinite-loader"><i data-lucide="loader" class="spin"></i><span>در حال بارگذاری دسته بعدی...</span></span>`;
      try { createIcons({ icons: ICON_SET, root: statusHost }); } catch (_) {}
    }
    state.msgPage += 1;
    worker.postMessage({ type: 'query_messages', ...getMessageFilterParams() });
    return;
  }
  if (resetPage) state.msgPage = 0;
  state.msgLoadingMore = true;
  state.msgHasMore = false;
  if (state.msgPage === 0) state.msgLastDay = '';
  worker.postMessage({ type: 'query_messages', ...getMessageFilterParams() });
}

function highlightText(text, rawQuery) {
  const safe = escapeHtml(text);
  const q = rawQuery.trim();
  if (!q || q.length < 2) return safe;
  try { return safe.replace(new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark class="hl">$1</mark>'); }
  catch (_) { return safe; }
}

function renderReactionChips(reactions) {
  if (!settings.showReactions || !Array.isArray(reactions) || !reactions.length) return '';
  return `<div class="msg-reactions">${reactions.map(r => `<span class="react-chip" title="${escapeHtml((r.u || []).join('، '))}">${escapeHtml(r.e)} ${fmtNum(r.c)}</span>`).join('')}</div>`;
}

function renderReplyPreview(m) {
  if (!settings.showReplyPreview || !m.replyTo) return '';
  if (m.replyPreview) {
    return `<div class="reply-preview"><strong class="text-sec">${escapeHtml(m.replyPreview.sender)}:</strong> ${escapeHtml(m.replyPreview.text)}</div>`;
  }
  return `<div class="reply-preview">پاسخ به #${escapeHtml(m.replyTo)}</div>`;
}

function renderMessagesPage(slice, totalMatched, page, append = false) {
  document.getElementById('msg-count-label').textContent = `${fmtNum(totalMatched)} پیام`;
  document.getElementById('btn-view-mode-label').textContent = state.msgViewMode === 'bubble' ? 'نمایش جدولی' : 'نمایش حبابی';
  const rawQ = document.getElementById('msg-search').value;
  const host = document.getElementById('messages-list');
  const statusHost = document.getElementById('messages-pagination');

  if (!append && !slice.length) {
    host.innerHTML = '<div class="surface-card text-sec text-sm">پیامی با این فیلترها پیدا نشد.</div>';
    if (statusHost) statusHost.innerHTML = '';
    return;
  }

  const startIdx = append ? state.lastMsgSlice.length - slice.length : 0;
  const effectiveMe = (settings.autoSplitPv && state.chatType === 'private' && state.data?.humans?.[0]?.name) || '';

  const MEDIA_META = {
    photo:   { icon: 'image',     label: 'عکس' },
    video:   { icon: 'film',      label: 'ویدیو' },
    voice:   { icon: 'mic',       label: 'پیام صوتی (ویس)' },
    audio:   { icon: 'music',     label: 'فایل صوتی' },
    sticker: { icon: 'smile',     label: 'استیکر' },
    file:    { icon: 'paperclip', label: 'فایل ضمیمه' },
  };

  const renderMediaBlock = (m, isChannel = false) => {
    const mediaUrl = m.media ? resolveMedia(m.media) : null;
    if (mediaUrl) {
      const isVid = m.type === 'video' || /\.(mp4|webm)$/i.test(m.media || '');
      if (isVid) {
        return `<video src="${mediaUrl}" controls preload="metadata" style="max-height:${isChannel ? 280 : 230}px;max-width:100%;border-radius:4px;align-self:flex-start"></video>`;
      }
      return `<img src="${mediaUrl}" alt="media" class="media-thumb cursor-pointer" style="max-height:${isChannel ? 260 : 220}px;border-radius:4px;align-self:flex-start" data-src="${mediaUrl}" data-label="${escapeHtml(m.sender)}" />`;
    }
    const meta = MEDIA_META[m.type];
    if (!meta && !m.media) return '';
    const info = meta || { icon: 'paperclip', label: 'فایل رسانه' };
    const fileName = m.media ? m.media.split('/').pop() : '';
    const subText = fileName ? `${fileName} · در خروجی موجود نیست` : 'فایل در خروجی موجود نیست';
    return `<div class="media-placeholder">
      <div class="media-ph-icon"><i data-lucide="${info.icon}"></i></div>
      <div class="media-ph-meta">
        <span class="media-ph-title">${info.label}</span>
        <span class="media-ph-sub" title="${escapeHtml(m.media || subText)}">${escapeHtml(subText)}</span>
      </div>
    </div>`;
  };

  if (state.msgViewMode === 'table') {
    const rowsHtml = slice.map((m, i) => {
      const idx = startIdx + i;
      const starred = isMsgBookmarked(m);
      const hasMissingMedia = !resolveMedia(m.media) && (MEDIA_META[m.type] || m.media);
      const mediaNote = hasMissingMedia ? `<span class="badge-clean">${(MEDIA_META[m.type]?.label || 'رسانه')} (بدون فایل)</span> ` : '';
      return `<tr class="cursor-pointer" data-inspect-idx="${idx}"><td><strong>${escapeHtml(m.sender)}</strong> ${m.isBot ? '<span class="badge-clean badge-bot">ربات</span>' : ''}</td><td><span class="badge-clean">${escapeHtml(m.type)}</span> ${m.viaBot ? `<span class="badge-clean badge-inline">${escapeHtml(m.viaBot)}</span>` : ''}</td><td>${mediaNote}${m.text ? highlightText(m.text, rawQ) : (!hasMissingMedia ? '—' : '')}${renderReactionChips(m.reactions)}</td><td class="text-mut mono">${fmtDate(m.ts)}</td><td><button class="msg-ico-btn ${starred ? 'starred' : ''}" data-star-idx="${idx}" title="نشان‌گذاری"><i data-lucide="star"></i></button></td></tr>`;
    }).join('');
    if (append) {
      const tbody = host.querySelector('tbody');
      if (tbody) tbody.insertAdjacentHTML('beforeend', rowsHtml);
      else host.innerHTML = `<div class="surface-card scroll-x" style="padding:0"><table class="msg-table"><thead><tr><th>فرستنده</th><th>نوع</th><th>متن</th><th>زمان</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
    } else {
      host.innerHTML = `<div class="surface-card scroll-x" style="padding:0"><table class="msg-table"><thead><tr><th>فرستنده</th><th>نوع</th><th>متن</th><th>زمان</th><th></th></tr></thead><tbody>${rowsHtml}</tbody></table></div>`;
    }
  } else {
    let lastDay = append ? state.msgLastDay : '';
    const htmlParts = [];
    slice.forEach((m, i) => {
      const idx = startIdx + i;
      if (settings.showDateDividers && m.ts) {
        const day = fmtShortDate(m.ts);
        if (day !== lastDay) { lastDay = day; htmlParts.push(`<div class="date-divider"><span>${day}</span></div>`); }
      }
      if (m.type === 'service') {
        htmlParts.push(`<div class="text-xs text-mut" style="text-align:center">${escapeHtml(m.text || 'رویداد سیستم')}</div>`);
        return;
      }
      const starred = isMsgBookmarked(m);
      const actionsHtml = `<div class="msg-actions"><button class="msg-ico-btn ${starred ? 'starred' : ''}" data-star-idx="${idx}" title="نشان‌گذاری"><i data-lucide="star"></i></button></div>`;
      if (state.chatType === 'channel') {
        htmlParts.push(`<div class="msg-row channel-post"><article class="channel-card stack-sm" data-inspect-idx="${idx}">
          <div class="status-row text-xs"><div class="row-gap"><strong>${escapeHtml(m.sender)}</strong>${m.fwd ? `<span class="badge-clean badge-inline">فوروارد از ${escapeHtml(m.fwd)}</span>` : ''}</div><div class="row-gap"><span class="text-mut mono">${fmtDate(m.ts)}</span>${actionsHtml}</div></div>
          ${renderReplyPreview(m)}
          ${renderMediaBlock(m, true)}
          ${m.text ? `<div style="white-space:pre-wrap">${highlightText(m.text, rawQ)}</div>` : ''}
          ${renderReactionChips(m.reactions)}
        </article></div>`);
      } else {
        const isMe = effectiveMe && m.sender === effectiveMe;
        htmlParts.push(`<div class="msg-row ${isMe ? 'me' : 'other'}"><div class="${isMe ? 'bubble-out' : 'bubble-in'} stack-sm" data-inspect-idx="${idx}">
          <div class="status-row text-xs"><div class="row-gap"><strong class="${isMe ? 'text-sky' : 'text-emerald'}">${escapeHtml(m.sender)}</strong>${m.isBot ? '<span class="badge-clean badge-bot">ربات</span>' : ''}${m.viaBot ? `<span class="badge-clean badge-inline">${escapeHtml(m.viaBot)}</span>` : ''}</div><div class="row-gap"><span class="text-mut mono">${fmtDate(m.ts)}</span>${actionsHtml}</div></div>
          ${renderReplyPreview(m)}
          ${m.fwd ? `<div class="text-xs text-indigo">فوروارد از: ${escapeHtml(m.fwd)}</div>` : ''}
          ${renderMediaBlock(m, false)}
          ${m.text ? `<div style="white-space:pre-wrap">${highlightText(m.text, rawQ)}</div>` : ''}
          ${renderReactionChips(m.reactions)}
        </div></div>`);
      }
    });
    state.msgLastDay = lastDay;
    const chunkHtml = htmlParts.join('');
    if (append) {
      host.insertAdjacentHTML('beforeend', chunkHtml);
    } else {
      host.innerHTML = chunkHtml;
    }
  }
  refreshIcons();

  if (statusHost) {
    const loadedCount = state.lastMsgSlice.length;
    if (state.msgHasMore) {
      statusHost.innerHTML = `
        <span class="mono">نمایش ${fmtNum(loadedCount)} از ${fmtNum(totalMatched)} پیام</span>
        <button class="btn-sec compact" id="btn-load-more-msgs" type="button">بارگذاری بیشتر</button>`;
    } else {
      statusHost.innerHTML = `<span class="mono">پایان پیام‌ها · ${fmtNum(loadedCount)} از ${fmtNum(totalMatched)}</span>`;
    }
  }
}

/* ---------------- Media Gallery ---------------- */
function renderMediaGallery() {
  const all = state.mediaEntries;
  const photos = all.filter(x => x.kind === 'photo');
  const videos = all.filter(x => x.kind === 'video');
  document.getElementById('mtab-all-cnt').textContent = fmtNum(all.length);
  document.getElementById('mtab-photo-cnt').textContent = fmtNum(photos.length);
  document.getElementById('mtab-video-cnt').textContent = fmtNum(videos.length);

  const list = state.mediaTab === 'photo' ? photos : (state.mediaTab === 'video' ? videos : all);
  const grid = document.getElementById('media-gallery-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="surface-card cache-empty" style="grid-column:1/-1"><i data-lucide="image"></i><div class="text-xs">رسانه‌ای در فایل‌های بارگذاری‌شده وجود ندارد. برای مشاهده گالری، کل پوشه ChatExport یا فایل ZIP کامل را انتخاب کنید.</div></div>`;
    refreshIcons();
    return;
  }

  grid.innerHTML = list.slice(0, 120).map(m => m.kind === 'video'
    ? `<div class="media-card"><video src="${m.url}" muted preload="metadata" controls></video><div class="media-card-cap" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</div></div>`
    : `<div class="media-card"><img src="${m.url}" alt="${escapeHtml(m.name)}" class="media-thumb" data-src="${m.url}" data-label="${escapeHtml(m.name)}" loading="lazy" /><div class="media-card-cap" title="${escapeHtml(m.name)}">${escapeHtml(m.name)}</div></div>`
  ).join('');
}

/* ---------------- Bookmarks View ---------------- */
function renderBookmarksView() {
  const list = getArchiveBookmarks();
  const host = document.getElementById('bookmarks-list');
  if (!list.length) {
    host.innerHTML = `<div class="surface-card cache-empty"><i data-lucide="star"></i><div class="text-xs">هنوز پیامی نشان‌گذاری نکرده‌اید. روی آیکون ستاره هر پیام در بخش «پیام‌ها» کلیک کنید.</div></div>`;
    refreshIcons();
    return;
  }
  host.innerHTML = list.map((m, i) => `
    <div class="surface-card stack-sm">
      <div class="status-row text-xs">
        <div class="row-gap"><strong>${escapeHtml(m.sender)}</strong><span class="badge-clean">${escapeHtml(m.type)}</span></div>
        <div class="row-gap">
          <span class="text-mut mono">${fmtDate(m.ts)}</span>
          <button class="msg-ico-btn starred" data-unstar-bm="${i}" title="حذف نشان"><i data-lucide="trash-2"></i></button>
        </div>
      </div>
      ${m.text ? `<div class="text-sm" style="white-space:pre-wrap">${escapeHtml(m.text)}</div>` : '<span class="text-xs text-mut">—</span>'}
    </div>
  `).join('');
  refreshIcons();
}

/* ---------------- Participants / PV Duo / Channel Sources ---------------- */
function getInitials(name) {
  const clean = String(name || '').trim();
  if (!clean) return '?';
  const parts = clean.split(/\s+/);
  if (parts.length >= 2) return (Array.from(parts[0])[0] + Array.from(parts[1])[0]).toUpperCase();
  return Array.from(clean).slice(0, 2).join('').toUpperCase();
}
function renderMiniSpark(hourHist) {
  if (!Array.isArray(hourHist) || !hourHist.length) return '';
  const max = Math.max(1, ...hourHist);
  return `<div class="spark-bars" title="الگوی فعالیت ۲۴ ساعته">${hourHist.map((v, h) => `<div class="spark-bar" style="height:${Math.max(8, Math.round((v / max) * 100))}%" title="ساعت ${h}: ${fmtNum(v)}"></div>`).join('')}</div>`;
}

function renderParticipants() {
  const d = state.data;
  if (!d) return;
  const t = state.chatType;
  const toolbar = document.getElementById('participants-toolbar');
  const humansPanel = document.getElementById('ptab-humans-panel');
  const botsPanel = document.getElementById('ptab-bots-panel');
  const comparePanel = document.getElementById('ptab-compare-panel');
  const channelPanel = document.getElementById('ptab-channel-panel');

  if (t === 'channel') {
    toolbar.classList.add('hidden'); humansPanel.classList.add('hidden'); botsPanel.classList.add('hidden'); comparePanel.classList.add('hidden');
    channelPanel.classList.remove('hidden');
    const srcs = d.channelStats?.fwdSources || [];
    const maxS = srcs[0]?.count || 1;
    const mTypes = [['عکس', d.typeCounts.photo || 0], ['ویدیو', d.typeCounts.video || 0], ['صوت', d.typeCounts.audio || 0], ['ویس', d.typeCounts.voice || 0], ['فایل', d.typeCounts.file || 0]];
    channelPanel.innerHTML = `
      <div class="kpi-grid">${mTypes.map(([l, c]) => `<div class="kpi-card"><div class="kpi-lbl">${l}</div><div class="kpi-val mono">${fmtNum(c)}</div></div>`).join('')}</div>
      <div class="surface-card stack-sm">
        <h3>برترین منابع فوروارد کانال</h3>
        <div class="stack-sm">
          ${srcs.map(s => `<div class="elevated-card stack-sm" style="gap:0.35rem"><div class="status-row text-sm"><strong>${escapeHtml(s.name)}</strong><span class="mono text-mut">${fmtNum(s.count)} پست</span></div><div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.count/maxS)*100)}%"></div></div></div>`).join('') || '<p class="text-xs text-mut">پست فورواردی در این کانال یافت نشد.</p>'}
        </div>
      </div>`;
    return;
  }

  channelPanel.classList.add('hidden'); toolbar.classList.remove('hidden');
  if (t === 'private' && d.humans.length >= 2) {
    document.getElementById('participants-tabs').classList.add('hidden');
    document.getElementById('participants-search-wrap').classList.add('hidden');
    humansPanel.classList.add('hidden'); botsPanel.classList.add('hidden');
    comparePanel.classList.remove('hidden');
    renderPrivateDuo(comparePanel);
    return;
  }

  document.getElementById('participants-tabs').classList.remove('hidden');
  document.getElementById('participants-search-wrap').classList.remove('hidden');
  const filteredHumans = d.humans.filter(h => !(settings.hideDeletedAccounts && /deleted\s*account/i.test(h.name)));
  document.getElementById('ptab-humans-cnt').textContent = fmtNum(filteredHumans.length);
  document.getElementById('ptab-bots-cnt').textContent = fmtNum(d.bots.length + d.inlineBotUsage.length);

  const activeTab = document.querySelector('.ptab-btn.active')?.dataset.ptab || 'humans';
  humansPanel.classList.toggle('hidden', activeTab !== 'humans');
  botsPanel.classList.toggle('hidden', activeTab !== 'bots');
  comparePanel.classList.toggle('hidden', activeTab !== 'compare');

  const q = normalizeClientKey(document.getElementById('part-search').value);
  const sortBy = document.getElementById('part-sort').value;
  const list = filteredHumans.filter(h => !q || normalizeClientKey(h.name).includes(q));
  list.sort((a, b) => (b[sortBy] || 0) - (a[sortBy] || 0));

  humansPanel.innerHTML = list.map(h => `
    <article class="person-card">
      <div class="status-row">
        <div class="person-head">
          <div class="person-avatar">${escapeHtml(getInitials(h.name))}</div>
          <div class="min-w-0">
            <h3 class="truncate">${escapeHtml(h.name)}</h3>
            <div class="text-xs text-mut mono">${fmtNum(h.count)} پیام · ${h.sharePct ?? 0}% سهم</div>
          </div>
        </div>
        <button class="btn-ghost compact" data-dl-person="${escapeHtml(h.name)}" title="دانلود JSON"><i data-lucide="download"></i></button>
      </div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, Math.max(2, h.sharePct || 0))}%"></div></div>
      ${renderMiniSpark(h.hourHist)}
      <div class="person-stats-row">
        <div><div class="person-stat-val mono">${Math.round(h.replyRate * 100)}%</div><div class="person-stat-lbl">ریپلای</div></div>
        <div><div class="person-stat-val mono">${fmtNum(h.mediaCount)}</div><div class="person-stat-lbl">رسانه</div></div>
        <div><div class="person-stat-val mono">${fmtNum(h.reactionsReceived || 0)}</div><div class="person-stat-lbl">ری‌اکشن</div></div>
        <div><div class="person-stat-val mono">${h.mtld || '—'}</div><div class="person-stat-lbl">MTLD</div></div>
      </div>
      <div class="status-row text-xs text-mut">
        <span>اوج: <span class="mono">${String(h.peakHour ?? 0).padStart(2, '0')}:00</span></span>
        <span>میانگین: <span class="mono">${fmtNum(h.avgLen)}</span> حرف</span>
      </div>
      ${h.inlineUsed.length ? `<div class="chip-cloud">${h.inlineUsed.slice(0, 3).map(ib => `<span class="badge-clean badge-inline">${escapeHtml(ib.bot)} (${ib.c})</span>`).join('')}</div>` : ''}
      <div class="row-gap">
        <button class="btn-sec compact flex-1" data-open-person="${escapeHtml(h.name)}">پروفایل</button>
        <button class="btn-ghost compact" data-view-person-msgs="${escapeHtml(h.name)}">پیام‌ها</button>
      </div>
    </article>`).join('');
  refreshIcons();

  botsPanel.innerHTML = `<div class="grid-2">
    <div class="surface-card stack-sm"><h3 class="text-amber">ربات‌های مستقل</h3>${d.bots.map(b => `<div class="elevated-card status-row text-xs"><strong>${escapeHtml(b.name)}</strong><span class="mono text-amber">${fmtNum(b.count)} پیام</span></div>`).join('') || '<p class="text-xs text-mut">یافت نشد</p>'}</div>
    <div class="surface-card stack-sm"><h3 class="text-indigo">اینلاین‌بات‌ها (via @bot)</h3>${d.inlineBotUsage.map(ib => `<div class="elevated-card status-row text-xs"><strong class="mono">${escapeHtml(ib.bot)}</strong><span class="mono">${fmtNum(ib.count)} بار</span></div>`).join('') || '<p class="text-xs text-mut">یافت نشد</p>'}</div>
  </div>`;

  const cmpOpts = d.humans.map(h => `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)}</option>`).join('');
  comparePanel.innerHTML = d.humans.length >= 2
    ? `<div class="row-gap wrap"><select id="cmp-a" class="input-ctrl compact">${cmpOpts}</select><span class="text-xs text-mut">در برابر</span><select id="cmp-b" class="input-ctrl compact">${cmpOpts}</select><button id="btn-run-cmp" class="btn-primary compact">مقایسه</button></div><div id="cmp-output" class="mt-1"></div>`
    : '<p class="text-xs text-mut">حداقل ۲ نفر لازم است.</p>';
  if (d.humans.length >= 2) {
    document.getElementById('cmp-b').selectedIndex = 1;
    document.getElementById('btn-run-cmp').addEventListener('click', runComparison);
    runComparison();
  }
}

function renderPrivateDuo(host) {
  const d = state.data;
  const a = d.humans[0], b = d.humans[1];
  const ps = d.privateStats;
  const ab = d.edges.find(e => e.source === a.name && e.target === b.name)?.weight || 0;
  const ba = d.edges.find(e => e.source === b.name && e.target === a.name)?.weight || 0;
  host.innerHTML = `<div class="stack-md">
    <div class="grid-2">${[a, b].map((p, idx) => `
      <div class="elevated-card stack-sm">
        <div class="status-row"><strong class="${idx === 0 ? 'text-sky' : 'text-emerald'}">${escapeHtml(p.name)}</strong><button class="btn-ghost compact" data-open-person="${escapeHtml(p.name)}">پروفایل</button></div>
        <div class="grid-2 text-xs">
          <div><span class="text-mut">پیام‌ها:</span> <strong>${fmtNum(p.count)}</strong> (${ps ? fmtNum(idx === 0 ? ps.aSharePct : ps.bSharePct) : 50}٪)</div>
          <div><span class="text-mut">میانگین طول:</span> <strong>${fmtNum(p.avgLen)} حرف</strong></div>
          <div><span class="text-mut">زمان پاسخ میانه:</span> <strong>${ps ? fmtDurationSec(ps.medianReplySec[p.name]) : '—'}</strong></div>
          <div><span class="text-mut">شروع نشست:</span> <strong>${ps ? fmtNum(ps.starters[p.name]) : '—'} بار</strong></div>
          <div><span class="text-mut">بیشترین پشت‌سرهم:</span> <strong>${ps ? fmtNum(ps.maxStreak[p.name]) : '—'}</strong></div>
          <div><span class="text-mut">تنوع واژگانی:</span> <strong>${p.mtld || '—'}</strong></div>
        </div>
      </div>`).join('')}</div>
    <div class="elevated-card status-row text-xs wrap">
      <span>ریپلای ${escapeHtml(a.name)} ← ${escapeHtml(b.name)}: <strong class="text-sky mono">${fmtNum(ab)}</strong></span>
      <span>ریپلای ${escapeHtml(b.name)} ← ${escapeHtml(a.name)}: <strong class="text-emerald mono">${fmtNum(ba)}</strong></span>
    </div>
  </div>`;
}

function runComparison() {
  const a = state.data.humans.find(h => h.name === document.getElementById('cmp-a')?.value);
  const b = state.data.humans.find(h => h.name === document.getElementById('cmp-b')?.value);
  if (!a || !b) return;
  const ab = state.data.edges.find(e => e.source === a.name && e.target === b.name)?.weight || 0;
  const ba = state.data.edges.find(e => e.source === b.name && e.target === a.name)?.weight || 0;
  document.getElementById('cmp-output').innerHTML = `<div class="grid-3 text-xs">
    <div class="elevated-card stack-sm"><strong class="text-emerald">${escapeHtml(a.name)}</strong><div>پیام: <strong>${fmtNum(a.count)}</strong></div><div>میانگین طول: <strong>${fmtNum(a.avgLen)}</strong></div><div>MTLD: <strong>${a.mtld || '—'}</strong></div></div>
    <div class="elevated-card stack-sm" style="text-align:center"><div class="text-mut">ریپلای مستقیم</div><div>${escapeHtml(a.name)} ← ${escapeHtml(b.name)}: <strong class="text-sky mono">${fmtNum(ab)}</strong></div><div>${escapeHtml(b.name)} ← ${escapeHtml(a.name)}: <strong class="text-indigo mono">${fmtNum(ba)}</strong></div></div>
    <div class="elevated-card stack-sm"><strong class="text-sky">${escapeHtml(b.name)}</strong><div>پیام: <strong>${fmtNum(b.count)}</strong></div><div>میانگین طول: <strong>${fmtNum(b.avgLen)}</strong></div><div>MTLD: <strong>${b.mtld || '—'}</strong></div></div>
  </div>`;
}

function openPersonModal(name) {
  const p = state.data.humans.find(h => h.name === name) || state.data.bots.find(b => b.name === name);
  if (!p) return;
  document.getElementById('pm-name').textContent = p.name;
  document.getElementById('pm-badges').innerHTML = `<span class="badge-clean ${p.isBot ? 'badge-bot' : 'badge-human'}">${p.isBot ? 'ربات' : 'انسان'}</span><span class="badge-clean badge-accent">${fmtNum(p.count)} پیام</span>`;
  const maxH = Math.max(1, ...p.hourHist);
  const bars = p.hourHist.map((v, h) => `<div class="hour-col" title="ساعت ${h}: ${v}"><div class="bar" style="height:${Math.max(3, Math.round((v/maxH)*46))}px"></div><span>${h % 4 === 0 ? h : ''}</span></div>`).join('');
  document.getElementById('pm-body').innerHTML = `
    <div class="grid-4 text-xs" style="text-align:center">
      <div class="elevated-card"><div class="text-mut">میانگین طول</div><strong>${fmtNum(p.avgLen)}</strong></div>
      <div class="elevated-card"><div class="text-mut">ریپلای</div><strong class="text-sky">${fmtNum(p.replyCount)}</strong></div>
      <div class="elevated-card"><div class="text-mut">رسانه</div><strong class="text-indigo">${fmtNum(p.mediaCount)}</strong></div>
      <div class="elevated-card"><div class="text-mut">MTLD</div><strong class="text-emerald">${p.mtld || '—'}</strong></div>
    </div>
    <div class="elevated-card"><div class="text-xs text-mut">الگوی ساعتی</div><div class="hour-bars">${bars}</div></div>
    <div class="elevated-card stack-sm"><div class="text-xs text-mut">کلمات پرتکرار</div><div class="chip-cloud">${p.topWords.map(w => `<span class="stat-chip">${escapeHtml(w.w)} <span class="mono text-sky">${w.c}</span></span>`).join('')}</div></div>
    <div class="row-gap" style="justify-content:flex-end">
      <button class="btn-sec compact" id="pm-view-msgs">مشاهده پیام‌ها</button>
      <button class="btn-primary compact" id="pm-dl-json">دانلود JSON</button>
    </div>`;
  document.getElementById('pm-view-msgs').addEventListener('click', () => {
    document.getElementById('person-modal').classList.add('hidden');
    document.getElementById('msg-sender').value = p.name;
    document.getElementById('msg-bot-filter').value = 'all';
    state.msgPage = 0; switchView('messages');
  });
  document.getElementById('pm-dl-json').addEventListener('click', () => downloadSinglePersonJson(p.name));
  document.getElementById('person-modal').classList.remove('hidden');
}

/* ---------------- Analytics ---------------- */
function renderAnalytics() {
  const d = state.data;
  if (!d) return;
  const t = state.chatType;
  const w = d.wasmStats || {};

  document.getElementById('analytics-subtitle').textContent =
    t === 'channel' ? 'آمار انتشار و ساختار محتوای کانال'
    : t === 'private' ? 'آمار توزیع زمانی و طول پیام‌های گفتگو'
    : 'محاسبه‌شده با هسته WebAssembly';
  document.getElementById('wasm-telemetry').innerHTML = `<span class="badge-clean badge-human">WASM فعال</span><span class="badge-clean mono">${w.totalElapsedMs || '—'}ms</span>`;

  const cards = [];
  if (t === 'group') {
    cards.push({ k: 'شاخص جینی (Gini)', v: fmtDec(w.gini, 3) });
    cards.push({ k: 'آنتروپی شانون', v: fmtDec(w.entropy, 2) + ' bits' });
  } else if (t === 'private' && d.privateStats) {
    cards.push({ k: 'توازن مشارکت', v: `${fmtNum(d.privateStats.balanceScore)}٪` });
    cards.push({ k: 'تعداد نشست‌ها', v: fmtNum(d.privateStats.totalSessions) });
  } else if (t === 'channel' && d.channelStats) {
    cards.push({ k: 'نرخ فوروارد', v: `${Math.round(d.channelStats.forwardRate * 100)}٪` });
    cards.push({ k: 'نرخ رسانه', v: `${Math.round(d.channelStats.mediaRate * 100)}٪` });
  }
  cards.push(
    { k: 'Burstiness', v: fmtDec(w.burstiness, 3) },
    { k: 'فاصله میانه', v: fmtDurationSec(w.gapP50) },
    { k: 'میانه طول (P50)', v: fmtNum(w.lenMedian) },
    { k: 'صدک ۷۵ طول', v: fmtNum(w.lenP75) },
    { k: 'صدک ۹۰ طول', v: fmtNum(w.lenP90) },
    { k: 'صدک ۹۹ طول', v: fmtNum(w.lenP99) },
  );
  document.getElementById('adv-stats-grid').innerHTML = cards.map(c => `<div class="kpi-card"><div class="kpi-lbl">${c.k}</div><div class="kpi-val text-sky mono" style="font-size:1.15rem">${c.v}</div></div>`).join('');

  // Monthly activity bars
  const ts = computeTimelineStats(d.timeline);
  const mHost = document.getElementById('monthly-bars-host');
  if (ts.monthly.length) {
    const maxM = Math.max(1, ...ts.monthly.map(x => x[1]));
    mHost.innerHTML = ts.monthly.map(([m, c]) => `<div class="month-col" title="${m}: ${fmtNum(c)} پیام"><div class="month-bar" style="height:${Math.max(4, Math.round((c / maxM) * 80))}px"></div><span class="month-lbl">${m}</span></div>`).join('');
  } else {
    mHost.innerHTML = '<span class="text-xs text-mut">داده کافی نیست.</span>';
  }

  document.getElementById('keywords-cloud').innerHTML = d.keywords.slice(0, Number(settings.maxKeywords) || 40).map(k =>
    `<span class="stat-chip clickable" data-kw="${escapeHtml(k.word)}">${escapeHtml(k.word)} <strong class="mono text-sky">${fmtNum(k.count)}</strong></span>`
  ).join('');
  document.getElementById('emoji-grid').innerHTML = d.emojis.map(e =>
    `<span class="stat-chip">${e.emoji} <span class="mono text-mut">${fmtNum(e.count)}</span></span>`
  ).join('') || '<span class="text-xs text-mut">ایموجی ثبت نشده است.</span>';

  // Top reactors leaderboard
  const reactors = [...d.humans]
    .filter(h => (h.reactionsReceived || 0) > 0 || (h.reactionsGiven || 0) > 0)
    .sort((a, b) => ((b.reactionsReceived || 0) + (b.reactionsGiven || 0)) - ((a.reactionsReceived || 0) + (a.reactionsGiven || 0)))
    .slice(0, 6);
  const rHost = document.getElementById('top-reactors-list');
  if (reactors.length) {
    rHost.innerHTML = reactors.map(h => `
      <div class="elevated-card status-row text-xs cursor-pointer" data-open-person="${escapeHtml(h.name)}">
        <strong>${escapeHtml(h.name)}</strong>
        <span class="mono text-mut">دریافتی: ${fmtNum(h.reactionsReceived || 0)} · داده‌شده: ${fmtNum(h.reactionsGiven || 0)}</span>
      </div>`).join('');
  } else {
    rHost.innerHTML = '<span class="text-xs text-mut">داده ری‌اکشن با نام فرد در این آرشیو ثبت نشده است.</span>';
  }
}

function renderTriggersResult(results) {
  document.getElementById('triggers-result').innerHTML = results.map(r => `
    <div class="elevated-card status-row text-xs wrap">
      <strong class="text-sky">${escapeHtml(r.term)}: ${fmtNum(r.count)}</strong>
      <span class="text-mut">${r.topSenders.map(([s,c]) => `${escapeHtml(s)} (${c})`).join('، ') || '—'}</span>
    </div>`).join('');
}

/* ---------------- Social Graph ---------------- */
function renderSocialGraph() {
  const d = state.data;
  if (!d || state.chatType !== 'group') return;
  if (!state.graph) {
    state.graph = new FloatingGraph(document.getElementById('graph-canvas'), document.getElementById('graph-hud'), inspectGraphNode);
  }
  const maxNodes = Number(document.getElementById('graph-max-nodes').value) || 90;
  const minWeight = Number(document.getElementById('graph-min-weight').value) || 1;
  const excludeBots = document.getElementById('graph-exclude-bots').checked;
  document.getElementById('graph-max-nodes-val').textContent = maxNodes;
  document.getElementById('graph-min-weight-val').textContent = minWeight;
  state.graph.setData(d.edges, { maxNodes, minWeight, excludeBots });
}

function inspectGraphNode(name) {
  const edges = state.data.edges.filter(e => e.source === name || e.target === name);
  document.getElementById('graph-inspector').innerHTML = `
    <h3 class="text-sky">${escapeHtml(name)}</h3>
    <div class="text-xs text-mut">${fmtNum(edges.length)} اتصال ریپلای</div>
    <div class="stack-sm" style="max-height:320px;overflow-y:auto">
      ${edges.slice(0, 18).map(e => `<div class="elevated-card status-row text-xs"><span>${e.source === name ? 'پاسخ به' : 'دریافت از'} <strong>${escapeHtml(e.source === name ? e.target : e.source)}</strong></span><strong class="mono text-sky">${fmtNum(e.weight)}</strong></div>`).join('')}
    </div>
    <button class="btn-primary w-full compact" id="btn-graph-msgs">مشاهده پیام‌ها</button>`;
  document.getElementById('btn-graph-msgs')?.addEventListener('click', () => {
    document.getElementById('msg-sender').value = name;
    state.msgPage = 0; switchView('messages');
  });
}

/* ---------------- Export ---------------- */
function getExportOpts() {
  return {
    target: document.getElementById('export-person-select').value,
    exService: document.getElementById('export-exclude-service').checked,
    textOnly: document.getElementById('export-text-only').checked,
    schema: document.querySelector('input[name="export-schema"]:checked')?.value || 'ultralight',
    minify: document.getElementById('export-minify').checked
  };
}
function updateExportPreview() { if (state.data) worker.postMessage({ type: 'preview_export', ...getExportOpts() }); }
function downloadSinglePersonJson(name) {
  worker.postMessage({ type: 'build_export', target: name, exService: true, textOnly: false, schema: 'ultralight', minify: true, mode: 'single_json' });
}
function downloadSummaryCsv() {
  if (!state.data) return;
  const header = ['name','type','messages','share_pct','avg_len','replies','media','reactions_received','reactions_given','mtld','peak_hour'];
  const rows = [...state.data.humans, ...state.data.bots].map(p => [
    `"${String(p.name || '').replace(/"/g, '""')}"`,
    p.isBot ? 'bot' : 'human',
    p.count || 0, p.sharePct || 0, p.avgLen || 0, p.replyCount || 0,
    p.mediaCount || 0, p.reactionsReceived || 0, p.reactionsGiven || 0,
    p.mtld || 0, p.peakHour ?? ''
  ].join(','));
  const csv = '\uFEFF' + [header.join(','), ...rows].join('\n');
  triggerDownload(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'taa-participants-report.csv');
  showToast('گزارش CSV دانلود شد.');
}

/* ---------------- Command Palette (Ctrl+K) ---------------- */
function openCmdPalette() {
  const modal = document.getElementById('cmd-palette');
  const inp = document.getElementById('cmd-input');
  modal.classList.remove('hidden');
  inp.value = '';
  renderCmdResults('');
  setTimeout(() => inp.focus(), 20);
}
function closeCmdPalette() {
  document.getElementById('cmd-palette').classList.add('hidden');
}

function renderCmdResults(raw) {
  const q = normalizeClientKey(raw);
  const items = [];

  const views = [
    { label: 'ورود دیتا', sub: 'بارگذاری فایل یا پوشه', act: () => switchView('import') },
    { label: 'داشبورد', sub: 'نمای کلی و نمودارها', act: () => switchView('dashboard') },
    { label: 'پیام‌ها', sub: 'جستجو و مرور پیام‌ها', act: () => switchView('messages') },
    { label: 'افراد / طرفین', sub: 'کارت‌ها و مقایسه', act: () => switchView('participants') },
    { label: 'گالری رسانه', sub: 'عکس‌ها و ویدیوها', act: () => switchView('media') },
    { label: 'نشان‌شده‌ها', sub: 'پیام‌های ستاره‌دار', act: () => switchView('bookmarks') },
    { label: 'تحلیل آماری', sub: 'شاخص‌های WASM و کلمات', act: () => switchView('analytics') },
    ...(state.chatType === 'group' ? [{ label: 'گراف تعاملات', sub: 'شبکه ریپلای اعضا', act: () => switchView('graph') }] : []),
    { label: 'خروجی داده', sub: 'JSON, ZIP, CSV', act: () => switchView('export') },
    { label: 'حافظه موقت', sub: 'مدیریت کش محلی', act: () => switchView('cache') },
    { label: 'تنظیمات', sub: 'ظاهر، نمایش، تحلیل، گراف', act: () => switchView('settings') },
  ];

  const actions = [
    { label: 'تغییر تم (تیره / روشن)', sub: 'فرمان سریع', act: toggleTheme },
    { label: 'باز/بسته کردن منوی کناری', sub: 'کلید B', act: toggleSidebar },
    { label: 'باز/بسته کردن پنل جزئیات', sub: 'کلید I', act: () => setInspectorOpen(!settings.inspectorOpen) },
    ...(state.data ? [{ label: 'ذخیره آرشیو فعلی در حافظه موقت', sub: 'IndexedDB', act: saveCurrentArchiveToCache }] : []),
  ];

  const matchedViews = views.filter(v => !q || normalizeClientKey(v.label + ' ' + v.sub).includes(q));
  const matchedActions = actions.filter(a => !q || normalizeClientKey(a.label + ' ' + a.sub).includes(q));
  const matchedCaches = (state.cachedArchivesCache || []).filter(a => !q || normalizeClientKey(a.title).includes(q)).slice(0, 4);
  const matchedPeople = state.data ? state.data.humans.filter(h => q && normalizeClientKey(h.name).includes(q)).slice(0, 5) : [];

  const host = document.getElementById('cmd-results');
  let html = '';
  const push = (it, group) => {
    const idx = items.length;
    items.push(it);
    return `<button class="cmd-item" data-cmd-idx="${idx}"><div class="cmd-item-left"><span>${escapeHtml(it.label)}</span></div><span class="cmd-item-sub">${escapeHtml(group || it.sub || '')}</span></button>`;
  };

  if (matchedViews.length) {
    html += '<div class="cmd-group-lbl">صفحات</div>' + matchedViews.map(v => push(v, v.sub)).join('');
  }
  if (matchedPeople.length) {
    html += '<div class="cmd-group-lbl">افراد</div>' + matchedPeople.map(p => push({
      label: p.name, sub: `${fmtNum(p.count)} پیام`,
      act: () => { openPersonModal(p.name); }
    })).join('');
  }
  if (matchedCaches.length) {
    html += '<div class="cmd-group-lbl">آرشیوهای کش‌شده</div>' + matchedCaches.map(a => push({
      label: a.title, sub: `${fmtNum(a.totalMessages)} پیام`,
      act: () => openCachedArchive(a)
    })).join('');
  }
  if (matchedActions.length) {
    html += '<div class="cmd-group-lbl">فرمان‌های سریع</div>' + matchedActions.map(a => push(a, a.sub)).join('');
  }

  host.innerHTML = html || '<div class="cache-empty text-xs">موردی یافت نشد.</div>';
  host._items = items;
}

/* ---------------- Bootstrap ---------------- */
document.addEventListener('DOMContentLoaded', () => {
  applySettingsToDOM();
  refreshIcons();
  refreshCacheSummaryUI();

  // Top Bar & Shell Controls
  document.getElementById('btn-sidebar-toggle').addEventListener('click', toggleSidebar);
  document.getElementById('sidebar-backdrop').addEventListener('click', closeMobileSidebar);
  document.getElementById('btn-theme').addEventListener('click', toggleTheme);
  document.getElementById('btn-inspector-toggle').addEventListener('click', () => setInspectorOpen(!settings.inspectorOpen));
  document.getElementById('btn-inspector-close').addEventListener('click', () => setInspectorOpen(false));
  document.getElementById('btn-top-settings').addEventListener('click', () => switchView('settings'));
  document.getElementById('btn-cmd-palette').addEventListener('click', openCmdPalette);

  // Navigation
  document.querySelectorAll('.nav-btn').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));

  // Command Palette events
  document.getElementById('cmd-input').addEventListener('input', e => renderCmdResults(e.target.value));
  document.getElementById('cmd-palette').addEventListener('click', e => { if (e.target.id === 'cmd-palette') closeCmdPalette(); });
  document.getElementById('cmd-results').addEventListener('click', e => {
    const btn = e.target.closest('[data-cmd-idx]');
    if (!btn) return;
    const it = e.currentTarget._items?.[Number(btn.dataset.cmdIdx)];
    closeCmdPalette();
    it?.act?.();
  });

  // Keyboard shortcut normalizer (layout-independent: EN + FA + AR)
  const FA_KEY_MAP = {
    'ن': 'k', 'ذ': 'b', 'ه': 'i', '؟': '/', 'ظ': 'z', 'ط': 'x',
    '۰': '0', '۱': '1', '۲': '2', '۳': '3', '۴': '4',
    '۵': '5', '۶': '6', '۷': '7', '۸': '8', '۹': '9',
    '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4',
    '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9',
  };

  function normalizeShortcutKey(e) {
    const code = e.code || '';
    if (code === 'Escape') return 'escape';
    if (code === 'Slash' || code === 'NumpadDivide') return '/';
    if (code.startsWith('Key') && code.length === 4) return code.slice(3).toLowerCase();
    if (code.startsWith('Digit') && code.length === 6) return code.slice(5);
    if (code.startsWith('Numpad') && code.length === 7 && /[0-9]/.test(code[6])) return code[6];
    const k = String(e.key || '');
    if (k === 'Escape') return 'escape';
    if (FA_KEY_MAP[k]) return FA_KEY_MAP[k];
    return k.toLowerCase();
  }

  // Global Keyboard Shortcuts (capture phase to block browser Ctrl+K search bar)
  window.addEventListener('keydown', e => {
    const key = normalizeShortcutKey(e);
    const mod = e.ctrlKey || e.metaKey;
    const tag = (document.activeElement?.tagName || '').toLowerCase();
    const typing = tag === 'input' || tag === 'textarea' || tag === 'select' || document.activeElement?.isContentEditable;

    // Ctrl+K / Cmd+K (works in both EN and FA layouts, overrides browser search)
    if (mod && !e.altKey && !e.shiftKey && key === 'k') {
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();
      if (e.repeat) return;
      const open = !document.getElementById('cmd-palette').classList.contains('hidden');
      if (open) closeCmdPalette(); else openCmdPalette();
      return;
    }

    if (key === 'escape') {
      const cmdOpen = !document.getElementById('cmd-palette').classList.contains('hidden');
      const pmOpen = !document.getElementById('person-modal').classList.contains('hidden');
      const lbOpen = !document.getElementById('lightbox').classList.contains('hidden');
      if (cmdOpen || pmOpen || lbOpen) {
        e.preventDefault();
        closeCmdPalette();
        document.getElementById('person-modal').classList.add('hidden');
        document.getElementById('lightbox').classList.add('hidden');
      }
      return;
    }

    if (typing || mod || e.altKey) return;

    if (key === '/') {
      e.preventDefault();
      if (state.data) {
        switchView('messages');
        setTimeout(() => document.getElementById('msg-search')?.focus(), 40);
      }
    } else if (key === 'b' && !e.repeat) {
      e.preventDefault();
      toggleSidebar();
    } else if (key === 'i' && !e.repeat) {
      e.preventDefault();
      setInspectorOpen(!settings.inspectorOpen);
    } else if (/^[1-9]$/.test(key) && !e.repeat) {
      const idx = Number(key) - 1;
      if (VIEW_ORDER[idx]) {
        e.preventDefault();
        switchView(VIEW_ORDER[idx]);
      }
    }
  }, { capture: true });

  // Close current archive (keeps cache intact)
  document.getElementById('btn-clear-all').addEventListener('click', () => {
    state.data = null; state.currentArchiveId = null; state.mediaMap.clear(); state.mediaEntries = [];
    worker.postMessage({ type: 'clear_all' });
    document.getElementById('top-ctx-pills').classList.add('hidden');
    document.getElementById('btn-save-cache-quick').classList.add('hidden');
    document.getElementById('sb-archive-card').classList.add('hidden');
    document.getElementById('btn-clear-all').classList.add('hidden');
    document.getElementById('foot-archive-info').textContent = 'بدون آرشیو';
    document.getElementById('perf-readout').textContent = '—';
    updateBookmarkBadge();
    updateMediaBadge();
    renderInspectorArchiveSummary();
    switchView('import');
    showToast('آرشیو فعلی بسته شد.');
  });

  // Manual Chat Type Override
  document.getElementById('ctx-chat-type-select').addEventListener('change', (e) => {
    const nextType = e.target.value;
    state.chatType = nextType;
    if (state.data && state.data.chat) {
      state.data.chat.type = nextType;
      state.data.chat.typeSource = 'manual';
      if (state.currentArchiveId) touchCachedArchive(state.currentArchiveId, state.data).catch(() => {});
    }
    applyChatTypeUI();
    renderInspectorArchiveSummary();
    document.getElementById('foot-archive-info').textContent = `${chatTypeLabel(nextType)} · ${fmtNum(state.data?.totalMessages || 0)} پیام`;
    showToast(`حالت نمایش روی «${chatTypeLabel(nextType)}» تنظیم شد.`);
    if (state.view === 'graph' && nextType !== 'group') switchView('dashboard');
    else if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'participants') renderParticipants();
    else if (state.view === 'analytics') renderAnalytics();
    else if (state.view === 'messages') requestMessagesPage();
  });

  // Import Dropzone
  const dz = document.getElementById('drop-zone');
  const fi = document.getElementById('file-input');
  const fo = document.getElementById('folder-input');
  document.getElementById('btn-pick-files').addEventListener('click', e => { e.stopPropagation(); fi.click(); });
  document.getElementById('btn-pick-folder').addEventListener('click', async e => {
    e.stopPropagation();
    if (typeof window.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await window.showDirectoryPicker();
        const collected = [];
        setProgress(1, 'در حال اسکن پوشه...', 'جمع‌آوری لیست فایل‌ها...');
        await walkDirHandle(dirHandle, collected);
        await streamIngestFiles(collected);
        return;
      } catch (err) { if (err && err.name === 'AbortError') return; }
    }
    fo.click();
  });
  document.getElementById('btn-load-demo').addEventListener('click', e => { e.stopPropagation(); loadDemoData(); });
  dz.addEventListener('click', () => fi.click());
  dz.addEventListener('dragover', e => { e.preventDefault(); dz.classList.add('drag-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag-over'));
  dz.addEventListener('drop', async e => {
    e.preventDefault(); dz.classList.remove('drag-over');
    const items = e.dataTransfer?.items ? Array.from(e.dataTransfer.items) : [];
    const entries = items.map(it => it.webkitGetAsEntry ? it.webkitGetAsEntry() : null).filter(Boolean);
    if (entries.length) {
      setProgress(1, 'در حال اسکن پوشه و زیرپوشه‌ها...', 'خواندن ساختار فایل‌ها...');
      const collected = [];
      for (const ent of entries) await walkEntry(ent, collected);
      await streamIngestFiles(collected);
    } else {
      await streamIngestFiles(Array.from(e.dataTransfer?.files || []));
    }
  });
  fi.addEventListener('change', () => streamIngestFiles(Array.from(fi.files || [])));
  fo.addEventListener('change', () => streamIngestFiles(Array.from(fo.files || [])));

  document.getElementById('btn-goto-participants').addEventListener('click', () => switchView('participants'));
  document.getElementById('btn-goto-cache-from-import').addEventListener('click', () => switchView('cache'));

  // Media tabs
  document.querySelectorAll('.mtab-btn').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.mtab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    state.mediaTab = btn.dataset.mtab;
    renderMediaGallery();
  }));

  // Bookmarks actions
  document.getElementById('btn-export-bookmarks').addEventListener('click', () => {
    const list = getArchiveBookmarks();
    if (!list.length) { showToast('موردی برای دانلود نیست.'); return; }
    triggerDownload(new Blob([JSON.stringify(list, null, 2)], { type: 'application/json' }), 'taa-bookmarks.json');
  });
  document.getElementById('btn-clear-bookmarks').addEventListener('click', () => {
    if (!state.currentArchiveId) return;
    const map = loadBookmarksMap();
    delete map[state.currentArchiveId];
    saveBookmarksMap(map);
    updateBookmarkBadge();
    renderBookmarksView();
    if (state.view === 'messages') requestMessagesPage();
    showToast('نشان‌شده‌های این آرشیو پاک شدند.');
  });

  // Cache Controls
  document.getElementById('btn-save-cache-quick').addEventListener('click', saveCurrentArchiveToCache);
  document.getElementById('btn-cache-save-current').addEventListener('click', () => {
    if (!state.data) { showToast('ابتدا یک آرشیو را بارگذاری کنید.'); return; }
    saveCurrentArchiveToCache();
  });
  document.getElementById('btn-cache-clear-all').addEventListener('click', async () => {
    await clearAllCache();
    showToast('کل حافظه موقت پاک‌سازی شد.');
    refreshCacheSummaryUI();
    renderCacheView();
  });
  const onCacheLimitChange = (val) => {
    saveCacheSettings({ maxBytes: Number(val) });
    syncSettingsUI();
    showToast('سقف حافظه موقت به‌روزرسانی شد.');
    if (state.view === 'cache') renderCacheView();
    refreshCacheSummaryUI();
  };
  document.getElementById('cache-limit-select').addEventListener('change', e => onCacheLimitChange(e.target.value));
  document.getElementById('settings-cache-limit').addEventListener('change', e => onCacheLimitChange(e.target.value));
  const onCacheAutoEvict = (checked) => { saveCacheSettings({ autoEvict: checked }); syncSettingsUI(); };
  document.getElementById('cache-auto-evict').addEventListener('change', e => onCacheAutoEvict(e.target.checked));
  document.getElementById('settings-cache-auto-evict').addEventListener('change', e => onCacheAutoEvict(e.target.checked));

  // Settings Navigation & Controls
  document.querySelectorAll('.snav-btn').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.snav-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const tab = btn.dataset.stab;
    document.querySelectorAll('.stab-panel').forEach(p => p.classList.toggle('hidden', p.dataset.stabPanel !== tab));
  }));
  document.querySelectorAll('[data-seg-setting]').forEach(group => {
    const key = group.dataset.segSetting;
    group.querySelectorAll('.seg-btn').forEach(btn => btn.addEventListener('click', () => {
      settings[key] = btn.dataset.val;
      saveSettings();
      applySettingsToDOM();
      if (state.data && state.view === 'dashboard') renderDashboard();
      if (state.data && state.view === 'messages') requestMessagesPage();
      if (state.data && state.view === 'participants') renderParticipants();
      if (state.data && state.view === 'analytics') renderAnalytics();
    }));
  });
  document.querySelectorAll('[data-accent-val]').forEach(btn => btn.addEventListener('click', () => {
    settings.accent = btn.dataset.accentVal;
    saveSettings();
    applySettingsToDOM();
  }));
  document.querySelectorAll('[data-bool-setting]').forEach(el => el.addEventListener('change', () => {
    settings[el.dataset.boolSetting] = el.checked;
    saveSettings();
    applySettingsToDOM();
    if (state.data && state.view === 'messages') requestMessagesPage();
    if (state.data && state.view === 'participants') renderParticipants();
  }));
  document.querySelectorAll('[data-num-setting]').forEach(el => el.addEventListener('change', () => {
    settings[el.dataset.numSetting] = Number(el.value);
    saveSettings();
    applySettingsToDOM();
    if (state.data && state.view === 'messages') requestMessagesPage(true);
    if (state.data && state.view === 'analytics') renderAnalytics();
  }));
  document.querySelectorAll('[data-str-setting]').forEach(el => el.addEventListener('change', () => {
    settings[el.dataset.strSetting] = el.value;
    saveSettings();
    applyChatTypeUI();
  }));
  document.getElementById('btn-settings-reset').addEventListener('click', () => {
    Object.assign(settings, DEFAULT_SETTINGS);
    saveSettings();
    applySettingsToDOM();
    showToast('تمام تنظیمات به حالت پیش‌فرض بازگشتند.');
    if (state.data && state.view === 'dashboard') renderDashboard();
  });

  // Messages
  let searchTimer = null;
  document.getElementById('msg-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => requestMessagesPage(true), 220); });
  ['msg-sender','msg-type','msg-bot-filter','msg-sort'].forEach(id => document.getElementById(id).addEventListener('change', () => requestMessagesPage(true)));
  document.getElementById('btn-toggle-view-mode').addEventListener('click', () => { state.msgViewMode = state.msgViewMode === 'bubble' ? 'table' : 'bubble'; requestMessagesPage(true); });
  document.getElementById('messages-pagination').addEventListener('click', e => {
    if (e.target.closest('#btn-load-more-msgs')) requestMessagesPage(false, true);
  });

  // Infinite scroll observer (chunked loading inside #main-area)
  const msgSentinel = document.getElementById('messages-sentinel');
  const mainScrollRoot = document.getElementById('main-area');
  if (msgSentinel && typeof IntersectionObserver === 'function') {
    const msgObserver = new IntersectionObserver((entries) => {
      if (state.view !== 'messages') return;
      if (entries.some(en => en.isIntersecting) && state.msgHasMore && !state.msgLoadingMore) {
        requestMessagesPage(false, true);
      }
    }, { root: mainScrollRoot, rootMargin: '420px 0px', threshold: 0 });
    msgObserver.observe(msgSentinel);
  }
  document.getElementById('btn-export-filtered').addEventListener('click', () => worker.postMessage({ type: 'export_filtered', ...getMessageFilterParams() }));

  // Participants tabs
  document.querySelectorAll('.ptab-btn').forEach(btn => btn.addEventListener('click', () => {
    document.querySelectorAll('.ptab-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    renderParticipants();
  }));
  document.getElementById('part-search').addEventListener('input', renderParticipants);
  document.getElementById('part-sort').addEventListener('change', renderParticipants);

  // Delegated click handlers
  document.body.addEventListener('click', async e => {
    const starBtn = e.target.closest('[data-star-idx]');
    if (starBtn) {
      e.stopPropagation();
      const m = state.lastMsgSlice[Number(starBtn.dataset.starIdx)];
      if (m) {
        const added = toggleBookmark(m);
        starBtn.classList.toggle('starred', added);
        showToast(added ? 'پیام نشان‌گذاری شد.' : 'از نشان‌شده‌ها حذف شد.');
      }
      return;
    }
    const unstarBm = e.target.closest('[data-unstar-bm]');
    if (unstarBm) {
      const idx = Number(unstarBm.dataset.unstarBm);
      const map = loadBookmarksMap();
      const list = Array.isArray(map[state.currentArchiveId]) ? map[state.currentArchiveId] : [];
      list.splice(idx, 1);
      map[state.currentArchiveId] = list;
      saveBookmarksMap(map);
      updateBookmarkBadge();
      renderBookmarksView();
      return;
    }
    const thumb = e.target.closest('img.media-thumb');
    if (thumb) {
      e.stopPropagation();
      document.getElementById('lb-img').src = thumb.dataset.src;
      document.getElementById('lb-caption').textContent = thumb.dataset.label || '';
      document.getElementById('lightbox').classList.remove('hidden');
      return;
    }
    const inspMsg = e.target.closest('[data-inspect-idx]');
    if (inspMsg) {
      const m = state.lastMsgSlice[Number(inspMsg.dataset.inspectIdx)];
      if (m) inspectMessage(m);
      return;
    }
    const openP = e.target.closest('[data-open-person]');
    if (openP) openPersonModal(openP.dataset.openPerson);
    const viewPM = e.target.closest('[data-view-person-msgs]');
    if (viewPM) {
      document.getElementById('msg-sender').value = viewPM.dataset.viewPersonMsgs;
      document.getElementById('msg-bot-filter').value = 'all';
      state.msgPage = 0; switchView('messages');
    }
    const dlP = e.target.closest('[data-dl-person]');
    if (dlP) downloadSinglePersonJson(dlP.dataset.dlPerson);
    const kw = e.target.closest('[data-kw]');
    if (kw) { document.getElementById('msg-search').value = kw.dataset.kw; state.msgPage = 0; switchView('messages'); }
    const delC = e.target.closest('[data-del-cache]');
    if (delC) {
      e.stopPropagation();
      await deleteCachedArchive(delC.dataset.delCache);
      showToast('آرشیو از حافظه موقت حذف شد.');
      refreshCacheSummaryUI();
      renderCacheView();
      return;
    }
    const loadC = e.target.closest('[data-load-cache]');
    if (loadC) {
      const list = await listCachedArchives();
      const meta = list.find(a => a.id === loadC.dataset.loadCache);
      if (meta) openCachedArchive(meta);
    }
  });

  // Modals
  document.getElementById('pm-close').addEventListener('click', () => document.getElementById('person-modal').classList.add('hidden'));
  document.getElementById('person-modal').addEventListener('click', e => { if (e.target.id === 'person-modal') e.currentTarget.classList.add('hidden'); });
  document.getElementById('lb-close').addEventListener('click', () => document.getElementById('lightbox').classList.add('hidden'));

  // Triggers
  document.getElementById('btn-run-triggers').addEventListener('click', () => {
    if (!state.data) return;
    const terms = document.getElementById('trigger-input').value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    if (terms.length) worker.postMessage({ type: 'search_triggers', terms });
  });

  // Graph controls
  document.getElementById('graph-max-nodes').addEventListener('input', renderSocialGraph);
  document.getElementById('graph-min-weight').addEventListener('input', renderSocialGraph);
  document.getElementById('graph-exclude-bots').addEventListener('change', renderSocialGraph);
  document.getElementById('graph-floating').addEventListener('change', e => state.graph?.setFloating(e.target.checked));
  document.getElementById('graph-search-node').addEventListener('input', e => state.graph?.setSearch(e.target.value));
  document.getElementById('btn-graph-reheat').addEventListener('click', () => state.graph?.reheat());
  document.getElementById('btn-graph-reset').addEventListener('click', () => state.graph?.resetView());

  // Export
  ['export-person-select','export-exclude-service','export-text-only','export-minify'].forEach(id => document.getElementById(id).addEventListener('change', updateExportPreview));
  document.querySelectorAll('input[name="export-schema"]').forEach(r => r.addEventListener('change', updateExportPreview));
  document.getElementById('btn-download-grouped-json').addEventListener('click', () => worker.postMessage({ type: 'build_export', ...getExportOpts(), mode: 'single_json' }));
  document.getElementById('btn-download-per-person-zip').addEventListener('click', () => worker.postMessage({ type: 'build_export', ...getExportOpts(), mode: 'zip_entries' }));
  document.getElementById('btn-download-summary-csv').addEventListener('click', downloadSummaryCsv);
  document.getElementById('btn-copy-json-preview').addEventListener('click', () => {
    const txt = document.getElementById('export-preview-code').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => showToast('کپی شد.')).catch(() => {});
  });

  // Register subpath-isolated PWA Service Worker (production only)
  if (import.meta.env.PROD && 'serviceWorker' in navigator) {
    const baseUrl = import.meta.env.BASE_URL || './';
    window.addEventListener('load', () => {
      navigator.serviceWorker
        .register(`${baseUrl}sw.js`, { scope: baseUrl })
        .catch(() => {});
    });
  }
});
