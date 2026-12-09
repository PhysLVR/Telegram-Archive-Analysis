/**
 * Telegram Archive Analyzer — Main Application
 */

const state = {
  ready: false,
  importing: false,
  currentView: 'dashboard',
  page: 0,
  pageSize: 40,
  searchQuery: '',
  filterType: 'all',
  filterSender: '',
  filterSort: 'desc',
  stats: null,
  // Sender that the current viewer identifies as ("من") — used for outgoing bubble alignment.
  mySender: null,
  // Graph options
  graphExcludeBots: true,
  graphZoom: 1,
};
let graphView = { tx: 0, ty: 0, scale: 1 };

/** relative path (photos/x.jpg) -> object URL from folder/zip import */
const mediaFileMap = new Map();

function _mediaKeys(name) {
  const keys = new Set();
  const n = String(name || '').replace(/\\/g, '/');
  if (!n) return keys;
  keys.add(n);
  const base = n.split('/').pop();
  if (base) keys.add(base);
  const lower = n.toLowerCase();
  for (const folder of ['photos/', 'video_files/', 'stickers/', 'voice_messages/', 'round_video_messages/', 'files/']) {
    const idx = lower.indexOf(folder);
    if (idx >= 0) {
      keys.add(n.slice(idx));                 // photos/x.jpg
      keys.add(n.slice(idx + folder.length)); // x.jpg
    }
  }
  const segs = n.split('/');
  if (segs.length >= 2) keys.add(segs.slice(-2).join('/')); // folder/photos/x.jpg
  return keys;
}

function registerMediaFile(file) {
  const name = (file.fullPath || file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
  if (!name) return;
  const lower = name.toLowerCase();
  const isMediaExt = /\.(jpe?g|png|gif|webp|mp4|webm|mp3|ogg|wav|tgs)$/i.test(lower);
  const isMediaFolder = /\/(photos|video_files|stickers|voice_messages|round_video_messages|files)\//i.test(lower);
  if (!isMediaExt && !isMediaFolder) return;
  try {
    const url = URL.createObjectURL(file);
    for (const k of _mediaKeys(name)) mediaFileMap.set(k, url);
  } catch (_) {}
}

function resolveMediaUrl(path) {
  if (!path) return null;
  const norm = String(path).replace(/\\/g, '/');
  if (mediaFileMap.has(norm)) return mediaFileMap.get(norm);
  const base = norm.split('/').pop();
  if (base && mediaFileMap.has(base)) return mediaFileMap.get(base);
  const lower = norm.toLowerCase();
  for (const folder of ['photos/', 'video_files/', 'stickers/', 'voice_messages/', 'round_video_messages/', 'files/']) {
    const idx = lower.indexOf(folder);
    if (idx >= 0) {
      const cand1 = norm.slice(idx);
      const cand2 = norm.slice(idx + folder.length);
      if (mediaFileMap.has(cand1)) return mediaFileMap.get(cand1);
      if (cand2 && mediaFileMap.has(cand2)) return mediaFileMap.get(cand2);
    }
  }
  const segs = norm.split('/');
  if (segs.length >= 2 && mediaFileMap.has(segs.slice(-2).join('/'))) return mediaFileMap.get(segs.slice(-2).join('/'));
  return null;
}


/* -------------------- Boot -------------------- */

document.addEventListener('DOMContentLoaded', async () => {
  setStatus('loading', 'Initializing…');
  try {
    await window.TAA_DB.openDatabase();
    state.ready = true;
    setStatus('ready', 'Ready');

    // If we already have data, show dashboard
    const chat = window.TAA_DB.getChat();
    if (chat) {
      state.stats = window.TAA_DB.getStats();
      showView('dashboard');
      renderDashboard();
      updateHeader(chat);
    } else {
      showView('import');
    }
  } catch (err) {
    console.error(err);
    setStatus('error', 'Failed to init DB');
    showToast('Could not initialize database: ' + err.message, 'error');
  }

  // Expose lightbox API globally (used by data attributes in message cards)
  window.TAA = window.TAA || {};
  window.TAA.openLightbox = openLightbox;
  window.TAA.closeLightbox = closeLightbox;

  // Delegated click on images -> open lightbox
  document.addEventListener('click', (e) => {
    const img = e.target.closest('img.media-clickable');
    if (img) {
      e.preventDefault();
      openLightbox(img.dataset.src, img.dataset.label);
    }
  });

  // Close lightbox on Escape / backdrop click
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeLightbox(); });
  document.getElementById('ta-lightbox')?.addEventListener('click', (e) => {
    if (e.target.id === 'ta-lightbox') closeLightbox();
  });

  // Graph: wheel zoom (on container) + drag pan
  const gHost = document.getElementById('social-graph');
  let isPanning = false, lastX = 0, lastY = 0;
  gHost?.addEventListener('wheel', (e) => {
    if (!gHost.querySelector('svg')) return;
    e.preventDefault();
    const scale = graphView.scale;
    const newScale = Math.min(3, Math.max(0.35, scale * (1 - e.deltaY * 0.0012)));
    const rect = gHost.getBoundingClientRect();
    const mx = e.clientX - rect.left, my = e.clientY - rect.top;
    graphView.tx = mx - (mx - graphView.tx) * (newScale / scale);
    graphView.ty = my - (my - graphView.ty) * (newScale / scale);
    graphView.scale = newScale;
    renderSocialGraph();
  }, { passive: false });
  gHost?.addEventListener('mousedown', (e) => {
    if (e.button !== 0) return;
    if (!gHost.querySelector('svg')) return;
    if (e.target.closest('.graph-node, .graph-edge, button, input')) return;
    isPanning = true; lastX = e.clientX; lastY = e.clientY;
  });
  window.addEventListener('mousemove', (e) => {
    if (!isPanning) return;
    graphView.tx += e.clientX - lastX;
    graphView.ty += e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    renderSocialGraph();
  });
  window.addEventListener('mouseup', () => { isPanning = false; });

  bindEvents();
  loadSettings();
});

/* -------------------- Navigation -------------------- */

function showView(name) {
  state.currentView = name;
  document.querySelectorAll('.view').forEach(v => v.classList.remove('active'));
  document.querySelectorAll('.nav-item').forEach(n => n.classList.remove('active'));

  const view = document.getElementById(`view-${name}`);
  const nav = document.querySelector(`.nav-item[data-view="${name}"]`);
  if (view) view.classList.add('active');
  if (nav) nav.classList.add('active');

  // Refresh content when switching
  if (name === 'dashboard' && state.stats) renderDashboard();
  if (name === 'messages') loadMessages();
  if (name === 'participants') renderParticipants();
  if (name === 'analytics' && state.stats) renderAnalytics();
  if (name === 'graph') renderSocialGraph();
  if (name === 'settings') loadSettings();
  if (name === 'insights') {
    /* results only after user runs analysis */
  }
}

function updateHeader(chat) {
  const titleEl = document.getElementById('header-title');
  if (!chat) {
    titleEl.textContent = 'Telegram Archive Analyzer';
    return;
  }
  const typeLabel = {
    channel: 'Channel',
    group: 'Group',
    private: 'Private',
    supergroup: 'Supergroup',
    unknown: 'Chat',
  }[chat.type] || 'Chat';
  titleEl.innerHTML = `${escapeHtml(chat.title)} <span class="text-muted" style="font-size:0.85rem;font-weight:500">· ${typeLabel}</span>`;
}

/* -------------------- Import (Drag & Drop + ZIP + Folder) -------------------- */

function bindEvents() {
  // Nav
  document.querySelectorAll('.nav-item').forEach(btn => {
    btn.addEventListener('click', () => showView(btn.dataset.view));
  });

  // Upload zone
  const zone = document.getElementById('upload-zone');
  const fileInput = document.getElementById('file-input');

  zone.addEventListener('click', () => fileInput.click());
  zone.addEventListener('dragover', (e) => {
    e.preventDefault();
    zone.classList.add('dragover');
  });
  zone.addEventListener('dragleave', () => zone.classList.remove('dragover'));
  zone.addEventListener('drop', async (e) => {
    e.preventDefault();
    zone.classList.remove('dragover');
    await handleIncomingFiles(e.dataTransfer.items || e.dataTransfer.files);
  });

  fileInput.addEventListener('change', async () => {
    if (fileInput.files?.length) {
      await handleIncomingFiles(fileInput.files);
      fileInput.value = '';
    }
  });

  // Search + filters
  const searchInput = document.getElementById('search-input');
  let searchTimer;
  searchInput?.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => {
      state.searchQuery = searchInput.value;
      state.page = 0;
      loadMessages();
    }, 280);
  });

  document.getElementById('btn-export-messages')?.addEventListener('click', exportFilteredMessages);
  document.getElementById('btn-folder')?.addEventListener('click', () => pickExportFolder());

  // Custom filter dropdowns
  initFilterDropdowns();
  document.addEventListener('click', (e) => {
    if (!e.target.closest('.cselect')) {
      document.querySelectorAll('.cselect.open').forEach((el) => el.classList.remove('open'));
    }
  });

  // Clear data
  document.getElementById('btn-run-insights')?.addEventListener('click', () => runInsights());
  bindAdvancedSettings();
  document.getElementById('graph-threshold')?.addEventListener('input', renderSocialGraph);
  document.getElementById('graph-reset')?.addEventListener('click', () => { graphView = { tx: 0, ty: 0, scale: 1 }; renderSocialGraph(); });
  document.getElementById('btn-recompute-stats')?.addEventListener('click', renderAdvancedStatistics);


  document.getElementById('btn-clear')?.addEventListener('click', async () => {
    if (!confirm('Delete all imported data from this browser?')) return;
    await window.TAA_DB.clearPersisted();
    state.stats = null;
    updateHeader(null);
    showView('import');
    showToast('Data cleared', 'success');
  });
}

/**
 * Accept FileList, DataTransferItemList, or array of File/Entry
 * Supports:
 *  - Single or multiple .html files
 *  - .zip of a Telegram export
 *  - Folder drop (webkitGetAsEntry)
 */

/**
 * Prefer File System Access API (showDirectoryPicker) — no opaque webkit path issues.
 * Fallback: hidden input[webkitdirectory].
 */
async function pickExportFolder() {
  if (typeof window.showDirectoryPicker === 'function') {
    try {
      const dirHandle = await window.showDirectoryPicker({ mode: 'read' });
      const files = [];
      await collectFromDirHandle(dirHandle, files);
      if (!files.length) {
        showToast('No HTML files found in that folder', 'error');
        return;
      }
      await handleIncomingFiles(files);
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.warn('showDirectoryPicker failed, fallback', err);
    }
  }
  document.getElementById('folder-input')?.click();
}

async function collectFromDirHandle(dirHandle, out, pathPrefix = '') {
  for await (const entry of dirHandle.values()) {
    const rel = pathPrefix + entry.name;
    if (entry.kind === 'file') {
      const lower = entry.name.toLowerCase();
      if (lower.endsWith('.html') || lower.endsWith('.htm') || lower.endsWith('.zip')) {
        const file = await entry.getFile();
        Object.defineProperty(file, 'fullPath', { value: rel });
        out.push(file);
      }
    } else if (entry.kind === 'directory') {
      // shallow recurse into common telegram export layout
      if (/^messages/i.test(entry.name) || entry.name === 'files' || pathPrefix === '') {
        try {
          await collectFromDirHandle(entry, out, rel + '/');
        } catch (_) { /* ignore nested permission */ }
      }
    }
  }
}

async function handleIncomingFiles(input) {
  if (state.importing) return;
  state.importing = true;
  showProgress(0, 'Reading files…');

  try {
    const htmlFiles = []; // { name, content }

    // Normalize to array of File / Entry
    const items = [];
    if (input instanceof DataTransferItemList) {
      for (let i = 0; i < input.length; i++) items.push(input[i]);
    } else {
      for (let i = 0; i < input.length; i++) items.push(input[i]);
    }

    // Collect all relevant files
    const collected = []; // File objects

    for (const item of items) {
      if (item.webkitGetAsEntry) {
        const entry = item.webkitGetAsEntry();
        if (entry) {
          await walkEntry(entry, collected);
          continue;
        }
      }
      // Fallback to File
      const file = item.getAsFile ? item.getAsFile() : item;
      if (file) collected.push(file);
    }

    // Index media binaries for in-browser preview (folder / zip)
    mediaFileMap.forEach((url) => { try { URL.revokeObjectURL(url); } catch(_){} });
    mediaFileMap.clear();
    for (const file of collected) {
      registerMediaFile(file);
    }

    // Process collected files
    for (const file of collected) {
      const name = file.name || file.fullPath || '';
      const lower = name.toLowerCase();

      if (lower.endsWith('.zip')) {
        showProgress(5, `Extracting ${name}…`);
        const zipFiles = await extractZip(file);
        htmlFiles.push(...zipFiles);
      } else if (lower.endsWith('.html') || lower.endsWith('.htm')) {
        // Prefer messages*.html
        if (lower.includes('messages') || lower.includes('chat') || collected.length < 5) {
          const content = await readFileAsText(file);
          htmlFiles.push({ name: name.split('/').pop(), content });
        }
      }
    }

    if (htmlFiles.length === 0) {
      throw new Error('No Telegram HTML export files found. Please drop messages.html or a ZIP of the export folder.');
    }

    showProgress(30, `Parsing ${htmlFiles.length} HTML file(s)…`);

    // Parse
    const result = window.TelegramParser.parseMultipleFiles(htmlFiles);

    if (!result.messages.length) {
      throw new Error('No messages could be extracted. Make sure this is a Telegram Desktop HTML export.');
    }

    showProgress(70, `Indexing ${result.messages.length.toLocaleString()} messages…`);

    // Store (retry once if old schema)
    try {
      window.TAA_DB.importData(result);
    } catch (e) {
      if (String(e.message || e).includes('no column') || String(e.message || e).includes('text_norm')) {
        await window.TAA_DB.clearPersisted();
        await window.TAA_DB.openDatabase();
        window.TAA_DB.importData(result);
      } else {
        throw e;
      }
    }

    showProgress(100, 'Done!');
    state.stats = window.TAA_DB.getStats();
    state.page = 0;
    state.filterType = 'all';
    state.filterSender = '';
    /* sender dropdown rebuilt on next loadMessages */
    updateHeader(result.chat);

    setTimeout(() => {
      hideProgress();
      showView('dashboard');
      renderDashboard();
      showToast(`Imported ${result.messages.length.toLocaleString()} messages from “${result.chat.title}”`, 'success');
    }, 400);

  } catch (err) {
    console.error(err);
    hideProgress();
    showToast(err.message || 'Import failed', 'error');
  } finally {
    state.importing = false;
  }
}

async function walkEntry(entry, out, path = '') {
  if (entry.isFile) {
    const file = await new Promise((res, rej) => entry.file(res, rej));
    // Attach relative path for better naming
    Object.defineProperty(file, 'fullPath', { value: path + entry.name });
    out.push(file);
  } else if (entry.isDirectory) {
    const reader = entry.createReader();
    const entries = await readAllEntries(reader);
    for (const e of entries) {
      await walkEntry(e, out, path + entry.name + '/');
    }
  }
}

function readAllEntries(reader) {
  return new Promise((resolve, reject) => {
    const all = [];
    function read() {
      reader.readEntries((batch) => {
        if (!batch.length) return resolve(all);
        all.push(...batch);
        read();
      }, reject);
    }
    read();
  });
}

async function extractZip(file) {
  if (typeof JSZip === 'undefined') {
    throw new Error('JSZip library not loaded');
  }
  const zip = await JSZip.loadAsync(file);
  const htmlFiles = [];

  const entries = Object.keys(zip.files).filter(n => {
    const lower = n.toLowerCase();
    return (lower.endsWith('.html') || lower.endsWith('.htm')) &&
           (lower.includes('messages') || lower.includes('chat') || !lower.includes('/'));
  });

  // Prefer files that look like Telegram message pages
  entries.sort((a, b) => {
    const score = (n) => {
      const l = n.toLowerCase();
      if (/messages\d*\.html$/.test(l)) return 0;
      if (l.includes('messages')) return 1;
      return 2;
    };
    return score(a) - score(b) || a.localeCompare(b);
  });

  for (const name of entries) {
    const content = await zip.files[name].async('string');
    htmlFiles.push({ name: name.split('/').pop(), content });
  }

  // Previewable media inside zip
  for (const name of Object.keys(zip.files)) {
    const lower = name.toLowerCase();
    if (!/\.(jpe?g|png|gif|webp)$/i.test(lower)) continue;
    if (zip.files[name].dir) continue;
    try {
      const blob = await zip.files[name].async('blob');
      const file = new File([blob], name.split('/').pop(), { type: blob.type || 'image/jpeg' });
      Object.defineProperty(file, 'fullPath', { value: name });
      registerMediaFile(file);
    } catch (_) {}
  }
  return htmlFiles;
}

function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsText(file, 'UTF-8');
  });
}

/* -------------------- Progress UI -------------------- */

function showProgress(pct, text) {
  const panel = document.getElementById('progress-panel');
  const fill = document.getElementById('progress-fill');
  const label = document.getElementById('progress-label');
  const pctEl = document.getElementById('progress-pct');
  panel.classList.add('visible');
  fill.style.width = `${pct}%`;
  label.textContent = text;
  pctEl.textContent = `${Math.round(pct)}%`;
}

function hideProgress() {
  document.getElementById('progress-panel').classList.remove('visible');
}

/* -------------------- Dashboard -------------------- */

function renderDashboard() {
  const stats = state.stats || window.TAA_DB.getStats();
  if (!stats) return;
  state.stats = stats;

  const { chat, totalMessages, participants, mediaCount, linksCount, repliesCount, forwardsCount, serviceCount, topSenders, types } = stats;

  // Type-specific insight
  const insight = getTypeInsight(chat.type, stats);

  document.getElementById('stat-messages').textContent = formatNumber(totalMessages);
  document.getElementById('stat-participants').textContent = formatNumber(participants);
  document.getElementById('stat-media').textContent = formatNumber(mediaCount);
  document.getElementById('stat-period').textContent = formatPeriod(chat.first_message_at, chat.last_message_at);

  document.getElementById('stat-replies').textContent = formatNumber(repliesCount);
  document.getElementById('stat-forwards').textContent = formatNumber(forwardsCount);
  document.getElementById('stat-links').textContent = formatNumber(linksCount);
  document.getElementById('stat-service').textContent = formatNumber(serviceCount);

  document.getElementById('insight-box').innerHTML = insight;

  // Mini charts
  window.TAA_Charts.renderHourlyChart('chart-hourly-mini', stats.byHour);
  window.TAA_Charts.renderTopSendersChart('chart-top-senders', topSenders);
  window.TAA_Charts.renderTypePie('chart-types', types);
}

function getTypeInsight(type, stats) {
  const { chat, totalMessages, participants, topSenders, mediaCount, serviceCount } = stats;
  const top = topSenders[0];

  if (type === 'channel') {
    return `
      <div class="card" style="border-color: rgba(42,171,238,0.3); background: linear-gradient(135deg, rgba(42,171,238,0.08), transparent)">
        <div class="card-title">Channel Insights</div>
        <p style="margin-top:0.5rem;color:var(--text-secondary);line-height:1.6">
          This looks like a <strong>channel</strong>. Most content is published by
          <strong>${escapeHtml(top?.name || 'one source')}</strong>
          (${top ? Math.round(top.count / totalMessages * 100) : 0}% of messages).
          ${mediaCount > totalMessages * 0.3 ? 'High media ratio — typical for media-focused channels.' : ''}
          ${serviceCount > 0 ? `There are ${serviceCount} service messages (joins, pins, etc.).` : ''}
        </p>
      </div>`;
  }

  if (type === 'private') {
    const other = topSenders.find(s => s.name !== top?.name) || topSenders[1];
    return `
      <div class="card" style="border-color: rgba(167,139,250,0.3); background: linear-gradient(135deg, rgba(167,139,250,0.08), transparent)">
        <div class="card-title">Private Chat Insights</div>
        <p style="margin-top:0.5rem;color:var(--text-secondary);line-height:1.6">
          This appears to be a <strong>private conversation</strong> between
          ${topSenders.slice(0, 2).map(s => `<strong>${escapeHtml(s.name)}</strong>`).join(' and ')}.
          ${top ? `<br>Most active: <strong>${escapeHtml(top.name)}</strong> with ${formatNumber(top.count)} messages
          (${Math.round(top.count / totalMessages * 100)}%).` : ''}
        </p>
      </div>`;
  }

  // Group / default
  return `
    <div class="card" style="border-color: rgba(74,222,128,0.25); background: linear-gradient(135deg, rgba(74,222,128,0.06), transparent)">
      <div class="card-title">Group Insights</div>
      <p style="margin-top:0.5rem;color:var(--text-secondary);line-height:1.6">
        Detected as a <strong>group</strong> with <strong>${participants}</strong> participants.
        Top contributor: <strong>${escapeHtml(top?.name || '—')}</strong>
        (${top ? Math.round(top.count / totalMessages * 100) : 0}% of messages).
        ${serviceCount > 5 ? `There are ${serviceCount} service messages (joins/leaves/pins).` : ''}
      </p>
    </div>`;
}

/* -------------------- Messages -------------------- */

function loadMessages() {
  populateSenderFilter();
  populateMySenderFilter();

  const { rows, total } = window.TAA_DB.searchMessages({
    query: state.searchQuery,
    type: state.filterType,
    sender: state.filterSender,
    sort: state.filterSort,
    limit: state.pageSize,
    offset: state.page * state.pageSize,
  });

  const list = document.getElementById('messages-list');
  const info = document.getElementById('messages-info');

  info.textContent = total
    ? `${formatNumber(total)} results · showing ${state.page * state.pageSize + 1}–${Math.min((state.page + 1) * state.pageSize, total)}`
    : 'No messages';

  if (!rows.length) {
    list.innerHTML = `<div class="empty-state"><h3>No messages found</h3><p>Try another filter or search term.</p></div>`;
    renderPagination(0);
    return;
  }

  let previousDate = '', previousSender = '';
  const prefs = readSettings();
  list.innerHTML = rows.map(m => {
    const dateKey = m.timestamp ? new Date(m.timestamp).toLocaleDateString('fa-IR') : 'تاریخ نامشخص';
    const separator = dateKey !== previousDate ? `<div class="message-date-separator"><span>${escapeHtml(dateKey)}</span></div>` : '';
    const compact = !!prefs.groupMessages && previousSender === (m.sender || 'Unknown') && dateKey === previousDate;
    previousDate = dateKey; previousSender = m.sender || 'Unknown';
    return separator + renderMessageCard(m, compact);
  }).join('');
  renderPagination(total);
}

const FILTER_TYPE_OPTIONS = [
  { value: 'all', label: 'All types' },
  { value: 'text', label: 'Text only' },
  { value: 'media', label: 'All media' },
  { value: 'photo', label: 'Photos' },
  { value: 'video', label: 'Videos' },
  { value: 'audio', label: 'Audio' },
  { value: 'voice', label: 'Voice' },
  { value: 'file', label: 'Files' },
  { value: 'links', label: 'With links' },
  { value: 'forwards', label: 'Forwards' },
  { value: 'service', label: 'Service' },
];

const FILTER_SORT_OPTIONS = [
  { value: 'desc', label: 'Newest first' },
  { value: 'asc', label: 'Oldest first' },
];

function chevronSvg() {
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/></svg>';
}

function initFilterDropdowns() {
  mountCSelect('cselect-type', FILTER_TYPE_OPTIONS, state.filterType, (val) => {
    state.filterType = val;
    state.page = 0;
    loadMessages();
  });
  mountCSelect('cselect-sort', FILTER_SORT_OPTIONS, state.filterSort, (val) => {
    state.filterSort = val;
    state.page = 0;
    loadMessages();
  });
  populateSenderFilter();
}

function mountCSelect(id, options, currentValue, onChange) {
  const root = document.getElementById(id);
  if (!root) return;
  root._options = options;
  root._onChange = onChange;
  const current = options.find((o) => o.value === currentValue) || options[0];
  root.innerHTML = `
    <button type="button" class="cselect-btn" aria-haspopup="listbox">
      <span class="cselect-label">${escapeHtml(current.label)}</span>
      ${chevronSvg()}
    </button>
    <div class="cselect-menu" role="listbox"></div>
  `;
  const menu = root.querySelector('.cselect-menu');
  menu.innerHTML = options.map((o) => {
    const active = o.value === currentValue ? ' active' : '';
    const count = o.count != null ? ` <span class="count">(${o.count})</span>` : '';
    return `<button type="button" class="cselect-item${active}" data-value="${escapeHtml(String(o.value))}">${escapeHtml(o.label)}${count}</button>`;
  }).join('');

  root.querySelector('.cselect-btn').onclick = (e) => {
    e.stopPropagation();
    const wasOpen = root.classList.contains('open');
    document.querySelectorAll('.cselect.open').forEach((el) => el.classList.remove('open'));
    if (!wasOpen) root.classList.add('open');
  };

  menu.querySelectorAll('.cselect-item').forEach((item) => {
    item.onclick = (e) => {
      e.stopPropagation();
      const val = item.getAttribute('data-value');
      root.classList.remove('open');
      onChange(val);
      // refresh label
      const opt = options.find((o) => String(o.value) === val);
      root.querySelector('.cselect-label').textContent = opt ? opt.label : val;
      menu.querySelectorAll('.cselect-item').forEach((i) => {
        i.classList.toggle('active', i.getAttribute('data-value') === val);
      });
    };
  });
}

function populateSenderFilter() {
  const senders = window.TAA_DB.getSenderList?.() || [];
  if (state.filterSender && !senders.some((s) => s.name === state.filterSender)) {
    state.filterSender = '';
  }
  const options = [{ value: '', label: 'All senders' }].concat(
    senders.map((s) => ({ value: s.name, label: s.name, count: s.message_count }))
  );
  mountCSelect('cselect-sender', options, state.filterSender, (val) => {
    state.filterSender = val;
    state.page = 0;
    loadMessages();
  });
}

function populateMySenderFilter() {
  const senders = window.TAA_DB.getSenderList?.() || [];
  const options = [{ value: '', label: 'هیچ‌کدام (همه پیام ورودی)' }].concat(
    senders.map((s) => ({ value: s.name, label: (s.isBot ? '🤖 ' : '') + s.name, count: s.message_count }))
  );
  mountCSelect('cselect-my-sender', options, state.mySender || '', (val) => {
    state.mySender = val || null;
    loadMessages();
  });
}

function mediaIconSvg(type) {
  const icons = {
    photo: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
    video: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="4" width="15" height="16" rx="2"/><path d="M17 8l5-3v14l-5-3"/></svg>',
    audio: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>',
    voice: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3z"/><path d="M19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8"/></svg>',
    file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/></svg>',
    sticker: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="10"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>',
    media: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>',
  };
  return icons[type] || icons.media;
}

/**
 * Render a single media attachment (photo/video/audio/voice/file/sticker).
 * Returns HTML ready to insert into a message bubble.
 */
function renderMediaAttachment(a) {
  const label = a.file_name || a.type || 'فایل پیوست';
  const url = resolveMediaUrl(a.file_path) || resolveMediaUrl(a.file_name);
  const isImage = a.type === 'photo' || a.type === 'sticker' || /\.(jpe?g|png|gif|webp)$/i.test(label);
  const isVideo = a.type === 'video' || /\.(mp4|webm)$/i.test(label);
  const isAudio = a.type === 'audio' || a.type === 'voice' || /\.(mp3|ogg|wav)$/i.test(label);

  let preview = '';
  if (url && isImage) {
    preview = `<div class="message-media-preview"><img src="${url}" alt="${escapeHtml(label)}" loading="lazy" class="media-clickable" data-src="${escapeHtml(url)}" data-label="${escapeHtml(label)}" /></div>`;
  } else if (url && isVideo) {
    preview = `<div class="message-media-preview"><video src="${url}" muted playsinline class="media-clickable" data-src="${escapeHtml(url)}" data-label="${escapeHtml(label)}"></video></div>`;
  } else if (url && isAudio) {
    preview = `<div class="message-media-preview"><audio src="${url}" controls class="media-clickable" data-src="${escapeHtml(url)}" data-label="${escapeHtml(label)}"></audio></div>`;
  } else if (a.type === 'photo' || a.type === 'video' || a.type === 'sticker' || a.type === 'voice' || a.type === 'audio' || a.type === 'file') {
    preview = `<div class="message-media-preview media-missing">${escapeHtml(label)}</div>`;
  }

  const download = url
    ? `<a href="${url}" download="${escapeHtml(label)}" class="message-media-download" title="دانلود">↓</a>`
    : '';
  return `${preview}<div class="message-media"><div class="message-media-inner">${mediaIconSvg(a.type || 'media')}<span>${escapeHtml(label)}</span></div>${download}<span class="message-type-badge">${escapeHtml(a.type || 'media')}</span></div>`;
}

/**
 * Open media in a full-screen lightbox.
 */
function openLightbox(src, label) {
  const box = document.getElementById('ta-lightbox');
  const img = document.getElementById('ta-lightbox-img');
  const cap = document.getElementById('ta-lightbox-caption');
  if (!box || !img) return;
  img.src = src || '';
  img.alt = label || '';
  if (cap) cap.textContent = label || '';
  box.classList.add('open');
  box.setAttribute('aria-hidden', 'false');
  document.body.style.overflow = 'hidden';
}

function closeLightbox() {
  const box = document.getElementById('ta-lightbox');
  if (!box) return;
  box.classList.remove('open');
  box.setAttribute('aria-hidden', 'true');
  const img = document.getElementById('ta-lightbox-img');
  if (img) img.src = '';
  document.body.style.overflow = '';
}

function renderMessageCard(m, compact = false) {
  const isMe = Boolean(state.mySender && m.sender === state.mySender);
  const isBot = Boolean(m.isBot);
  const senderLabel = isMe ? 'من' : (m.sender || 'ناشناس');
  const time = m.timestamp ? new Date(m.timestamp).toLocaleString('fa-IR') : '—';
  const attachments = m.attachments || [];
  const links = m.links || [];

  const initial = String(senderLabel || '؟').trim().charAt(0).toUpperCase();
  let h = 0;
  const sName = String(senderLabel || '');
  for (let i = 0; i < sName.length; i++) h = (h * 31 + sName.charCodeAt(i)) % 360;
  const avatarStyle = `background:hsl(${h},70%,55%)`;

  let body = '';
  if (m.text) {
    let text = escapeHtml(m.text);
    if (state.searchQuery) {
      const q = String(state.searchQuery).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      text = text.replace(new RegExp(`(${q})`, 'gi'), '<mark>$1</mark>');
    }
    body += `<div class="message-text" dir="auto">${text}</div>`;
  }

  if (attachments.length) {
    body += attachments.map((a) => renderMediaAttachment(a)).join('');
  } else if (!m.text && m.type && m.type !== 'text' && m.type !== 'service') {
    body += `<div class="message-media">${mediaIconSvg(m.type)}<span class="message-media-name">${escapeHtml(m.type)}</span></div>`;
  }

  if (!body && m.type === 'service') {
    body = `<div class="message-text text-muted"><em>${escapeHtml(m.text || 'Service message')}</em></div>`;
  }
  if (!body) {
    body = `<div class="message-text text-muted"><em>پیام خالی</em></div>`;
  }

  if (links.length) {
    body += `<div class="message-links">${links.slice(0, 5).map(l =>
      `<div><a href="${escapeHtml(l.url)}" target="_blank" rel="noopener">${escapeHtml(l.domain || l.url)}</a></div>`
    ).join('')}</div>`;
  }

  const reply = m.reply_to_id ? `<div class="message-reply"><span class="message-type-badge reply-badge">پاسخ</span> به پیام #${escapeHtml(m.reply_to_id)}</div>` : '';
  const fwd = m.forwarded_from ? `<div class="message-forward"><span class="message-type-badge reply-badge">فوروارد</span> ${escapeHtml(m.forwarded_from)}</div>` : '';

  const botBadge = isBot ? `<span class="message-type-badge is-bot">🤖 ربات</span>` : '';
  const typeBadge = `<span class="message-type-badge">${escapeHtml(m.type || 'text')}</span>`;

  return `
    <div class="message-item chat-message ${compact ? 'message-compact' : ''} ${isMe ? 'message-outgoing' : 'message-incoming'} ${isBot ? 'message-bot' : ''}" data-sender="${escapeHtml(m.sender || 'Unknown')}">
      <div class="message-avatar" style="${avatarStyle}">${initial}</div>
      <div class="message-bubble">
        <div class="message-header">
          ${compact ? '' : `<span class="message-sender">${escapeHtml(senderLabel)}</span>`}
          <span class="message-time">${time}</span>
          ${botBadge}${typeBadge}
        </div>
        ${reply}${fwd}
        ${body}
      </div>
    </div>`;
}

function exportFilteredMessages() {
  const { rows, total } = window.TAA_DB.searchMessages({
    query: state.searchQuery,
    type: state.filterType,
    sender: state.filterSender,
    sort: state.filterSort,
    limit: 100000,
    offset: 0,
  });
  const blob = new Blob([JSON.stringify({ total, filters: {
    query: state.searchQuery, type: state.filterType, sender: state.filterSender, sort: state.filterSort,
  }, messages: rows }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `telegram-messages-${Date.now()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  showToast(`Exported ${total} messages`, 'success');
}

function renderPagination(total) {
  const pages = Math.ceil(total / state.pageSize);
  const el = document.getElementById('pagination');
  if (pages <= 1) {
    el.innerHTML = '';
    return;
  }

  let html = '';
  const cur = state.page;
  html += `<button class="page-btn" ${cur === 0 ? 'disabled' : ''} data-page="${cur - 1}">‹</button>`;

  const start = Math.max(0, cur - 2);
  const end = Math.min(pages - 1, cur + 2);
  for (let i = start; i <= end; i++) {
    html += `<button class="page-btn ${i === cur ? 'active' : ''}" data-page="${i}">${i + 1}</button>`;
  }
  html += `<button class="page-btn" ${cur >= pages - 1 ? 'disabled' : ''} data-page="${cur + 1}">›</button>`;

  el.innerHTML = html;
  el.querySelectorAll('.page-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.disabled) return;
      state.page = parseInt(btn.dataset.page, 10);
      loadMessages();
      document.getElementById('view-messages').scrollTop = 0;
    });
  });
}

/* -------------------- Participants -------------------- */

function renderParticipants() {
  const list = window.TAA_DB.getParticipants(100) || [];
  const grid = document.getElementById('participants-grid');
  if (!list.length) {
    grid.innerHTML = `<div class="empty-state"><h3>No participants</h3></div>`;
    return;
  }

  grid.innerHTML = list.map(p => {
    const initial = (p.name || '?').charAt(0).toUpperCase();
    const first = p.first_seen ? new Date(p.first_seen).toLocaleDateString() : '—';
    const last = p.last_seen ? new Date(p.last_seen).toLocaleDateString() : '—';
    return `
      <div class="participant-card participant-clickable" role="button" tabindex="0" data-participant="${escapeHtml(p.name)}">
        <div class="participant-avatar">${escapeHtml(initial)}</div>
        <div class="participant-info">
          <div class="participant-name" title="${escapeHtml(p.name)}">${escapeHtml(p.name)}</div>
          <div class="participant-stats">
            ${formatNumber(p.message_count)} messages · ${first} → ${last}
          </div>
        </div>
      </div>`;
  }).join('');
  grid.querySelectorAll('[data-participant]').forEach(el => el.addEventListener('click', () => openConversationSearch(el.dataset.participant)));
}

/* -------------------- Analytics -------------------- */

function renderAnalytics() {
  const stats = state.stats || window.TAA_DB.getStats();
  if (!stats) return;

  window.TAA_Charts.renderHourlyChart('chart-hourly', stats.byHour);
  window.TAA_Charts.renderDowChart('chart-dow', stats.byDow);
  window.TAA_Charts.renderDailyChart('chart-daily', stats.daily);
  window.TAA_Charts.renderTypePie('chart-types-full', stats.types);
  window.TAA_Charts.renderTopSendersChart('chart-senders-full', stats.topSenders);
  renderAdvancedStatistics();
}

/* -------------------- Helpers -------------------- */


function runInsights() {
  const status = document.getElementById('insights-status');
  const empty = document.getElementById('insights-empty');
  const results = document.getElementById('insights-results');
  const chat = window.TAA_DB.getChat();
  if (!chat) { empty?.classList.remove('hidden'); results?.classList.add('hidden'); return; }
  const raw = document.getElementById('trigger-input')?.value || '';
  const triggers = raw.split(/[\n,،]+/).map(s => s.trim()).filter(Boolean);
  const total = Number(chat.message_count) || 0;
  if (!total) { empty?.classList.remove('hidden'); results?.classList.add('hidden'); return; }
  const minSample = readSettings().minSample || 20;
  const finish = (data) => { empty?.classList.add('hidden'); results?.classList.remove('hidden'); renderInsights(data); status.textContent = `${formatNumber(data.messageCount)} پیام تحلیل شد · Worker + ${data.advanced?.wasm?.available ? 'WASM' : 'JavaScript fallback'}`; };
  if (typeof Worker !== 'undefined') {
    const worker = new Worker('js/analysis.worker.js');
    let failed = false;
    worker.onmessage = (event) => {
      const msg = event.data || {};
      if (msg.type === 'progress') status.textContent = `مرحله ${msg.stage} از ۴ · ${msg.label}`;
      if (msg.type === 'complete') { worker.terminate(); finish(msg.data); }
      if (msg.type === 'error') { failed = true; worker.terminate(); status.textContent = 'Worker ناموفق بود؛ اجرای مسیر جایگزین…'; fallback(); }
    };
    worker.onerror = () => { if(failed)return; failed=true; worker.terminate(); status.textContent = 'اجرای Worker ممکن نشد؛ مسیر جایگزین…'; fallback(); };
    worker.postMessage({ type:'start', mode:'full', customTriggers:triggers, minSample, excludeService:readSettings().excludeService });
    (async()=>{const batchSize=5000;for(let offset=0;offset<total;offset+=batchSize){if(failed)return;const batch=window.TAA_DB.getAnalysisBatch(offset,batchSize);worker.postMessage({type:'chunk',messages:batch});status.textContent=`دریافت داده برای تحلیل · ${formatNumber(Math.min(offset+batch.length,total))} / ${formatNumber(total)}`;await new Promise(resolve=>setTimeout(resolve,0));if(!batch.length)break;}if(!failed)worker.postMessage({type:'finish'});})();
  } else fallback();
  function fallback() {
    setTimeout(() => { try { finish(window.TAA_Analysis.runFullAnalysis(triggers)); } catch (err) { console.error(err); status.textContent = 'خطا در تحلیل'; showToast(err.message || 'Analysis failed', 'error'); } }, 30);
  }
}

function renderInsights(data) {
  const { replyGraph, keywords, profiles, pair, emoji, balance } = data;

  const results = document.getElementById('insights-results');
  let pairHost = document.getElementById('insight-pair-host');
  if (!pairHost && results) {
    pairHost = document.createElement('div');
    pairHost.id = 'insight-pair-host';
    results.insertBefore(pairHost, results.firstChild);
  }
  if (pairHost) {
    let pairHtml = '';
    if (pair && pair.length) {
      pairHtml += `<div class="card mb-2"><div class="card-header"><span class="card-title">مشارکت افراد</span></div>
        <div class="table-wrap"><table><thead><tr><th>شخص</th><th>پیام</th><th>سهم</th><th>رسانه</th><th>ویس</th><th>ریپلای</th></tr></thead><tbody>
        ${pair.map((p) => `<tr>
          <td>${escapeHtml(p.name)}</td><td>${p.n}</td><td>${Math.round(p.share * 100)}٪</td>
          <td>${p.media}</td><td>${p.voices}</td><td>${p.replies}</td>
        </tr>`).join('')}
        </tbody></table></div></div>`;
    }
    if (balance) {
      pairHtml += `<div class="card mb-2"><div class="card-title">تعادل پیوی</div>
        <p style="margin-top:0.5rem;color:var(--text-secondary);line-height:1.7;direction:rtl;text-align:right">
          بین <strong>${escapeHtml(balance.a)}</strong> و <strong>${escapeHtml(balance.b)}</strong> —
          فعال‌تر: <strong>${escapeHtml(balance.moreActive)}</strong> (نسبت ${balance.ratio}).
          ریپلای: ${escapeHtml(balance.a)}=${balance.replyAsymmetry.aReplies}،
          ${escapeHtml(balance.b)}=${balance.replyAsymmetry.bReplies}.
        </p></div>`;
    }
    pairHost.innerHTML = pairHtml;
  }

  const recv = document.getElementById('insight-replies-received');
  if (!replyGraph.topReceived.length) {
    recv.innerHTML = '<p class="text-muted" style="padding:0.75rem;direction:rtl;text-align:right">ریپلایی پیدا نشد.</p>';
  } else {
    recv.innerHTML = `<table><thead><tr><th>شخص</th><th>ریپلای دریافتی</th></tr></thead><tbody>${
      replyGraph.topReceived.map(([name, c]) => `<tr><td>${escapeHtml(name)}</td><td>${c}</td></tr>`).join('')
    }</tbody></table>`;
  }

  const pairsEl = document.getElementById('insight-reply-pairs');
  if (!replyGraph.topPairs.length) {
    pairsEl.innerHTML = '<p class="text-muted" style="padding:0.75rem;direction:rtl;text-align:right">جفت ریپلای نیست.</p>';
  } else {
    pairsEl.innerHTML = `<table><thead><tr><th>از</th><th>به</th><th>تعداد</th></tr></thead><tbody>${
      replyGraph.topPairs.slice(0, 15).map((p) => `<tr><td>${escapeHtml(p.from)}</td><td>${escapeHtml(p.to)}</td><td>${p.count}</td></tr>`).join('')
    }</tbody></table>`;
  }

  const kw = document.getElementById('insight-keywords');
  kw.innerHTML = keywords.ranked.slice(0, 40).map((k) =>
    `<span class="message-type-badge" style="padding:0.35rem 0.65rem;font-size:0.82rem">${escapeHtml(k.word)} · ${k.count}</span>`
  ).join('') || '<span class="text-muted">کلمه‌ای نیست</span>';

  const tr = document.getElementById('insight-triggers');
  if (!keywords.triggers.length) {
    tr.innerHTML = '<p class="text-muted" style="direction:rtl;text-align:right">تریگری نخورده است.</p>';
  } else {
    tr.innerHTML = `<table><thead><tr><th>عبارت</th><th>تعداد</th><th>ارسال‌کننده‌ها</th></tr></thead><tbody>${
      keywords.triggers.map((t) => `<tr><td>${escapeHtml(t.term)}</td><td>${t.count}</td><td>${
        t.topSenders.map(([n, c]) => `${escapeHtml(n)} (${c})`).join('، ')
      }</td></tr>`).join('')
    }</tbody></table>`;
  }

  let emojiBox = document.getElementById('insight-emoji');
  if (!emojiBox && tr) {
    emojiBox = document.createElement('div');
    emojiBox.id = 'insight-emoji';
    emojiBox.className = 'card mb-2';
    tr.parentElement.insertAdjacentElement('afterend', emojiBox);
  }
  if (emojiBox) {
    emojiBox.innerHTML = `<div class="card-header"><span class="card-title">ایموجی‌های پرتکرار</span></div>
      <div style="display:flex;flex-wrap:wrap;gap:0.4rem;padding-top:0.35rem">${
        (emoji && emoji.top && emoji.top.length)
          ? emoji.top.map((e) => `<span class="message-type-badge" style="padding:0.35rem 0.6rem">${e.emoji} · ${e.count}</span>`).join('')
          : '<span class="text-muted">موردی نیست</span>'
      }</div>`;
  }

  const pr = document.getElementById('insight-profiles');
  pr.innerHTML = profiles.slice(0, 30).map((p) => {
    const signals = p.signals.length
      ? p.signals.map((s) => `<span class="message-type-badge" title="${escapeHtml(s.detail)}" style="margin:0.15rem">${escapeHtml(s.label)}</span>`).join(' ')
      : '<span class="text-muted">سیگنال کافی نبود</span>';
    return `<div class="participant-card" style="align-items:flex-start;flex-direction:column;gap:0.5rem;margin-bottom:0.65rem">
      <div style="display:flex;justify-content:space-between;width:100%;gap:1rem;flex-wrap:wrap">
        <strong>${escapeHtml(p.name)}</strong>
        <span class="text-muted" style="font-size:0.85rem">${formatNumber(p.messageCount)} پیام · ${Math.round(p.share * 100)}٪ · میانگین ${p.avgLen} کاراکتر · ${p.tokenCount || 0} واژه</span>
      </div>
      <div>${signals}</div>
    </div>`;
  }).join('');
}



function renderAdvancedStatistics(){
  const host=document.getElementById('advanced-statistics');const chat=window.TAA_DB.getChat();if(!host||!window.TAA_Analysis||!chat)return;
  host.innerHTML='<div class="card">محاسبه شاخص‌های توزیعی…</div>';
  const render=(a)=>{const cards=[['Message length median',Math.round(a.messageLength.median).toLocaleString()+' chars','میانه طول پیام متنی'],['P90 message length',Math.round(a.messageLength.p90).toLocaleString()+' chars','۹۰٪ پیام‌ها کوتاه‌تر از این مقدارند'],['Participation inequality',(a.participation.gini*100).toFixed(1)+'%','ضریب جینی؛ صفر یعنی توزیع برابر'],['Top contributor share',(a.participation.topContributorShare*100).toFixed(1)+'%','سهم بزرگ‌ترین مشارکت‌کننده'],['Median inter-message gap',a.temporal.medianGapMinutes.toFixed(1)+' min','فاصله میانه بین پیام‌های زمان‌دار'],['Burstiness',a.temporal.burstiness.toFixed(2),'از −۱ منظم تا نزدیک ۱ خوشه‌ای'],['Reply reciprocity',(a.network.replyReciprocity*100).toFixed(1)+'%','سهم جفت‌های دارای پاسخ دوطرفه'],['Active days',a.sample.days.toLocaleString(),'روزهای دارای پیام زمان‌دار'],['Hourly activity entropy',a.temporal.hourEntropy.toFixed(2)+' bits','تنوع توزیع فعالیت در ۲۴ ساعت'],['Message length CV',a.messageLength.cv.toFixed(2),'ضریب تغییرات طول پیام']];host.innerHTML=cards.map((c,i)=>`<div class="stat-card ${['','purple','green','orange'][i%4]}"><div class="stat-label">${c[0]}</div><div class="stat-value" style="font-size:1.45rem">${c[1]}</div><div class="stat-sub">${c[2]}</div></div>`).join('')+`<div class="card stats-method-note"><strong>Data coverage</strong><p>${a.wasm?.available ? 'WASM kernel active' : 'JavaScript fallback'} · ${a.sample.messages.toLocaleString()} پیام انسانی · ${a.sample.textMessages.toLocaleString()} پیام متنی · ${a.sample.timestamped.toLocaleString()} پیام دارای زمان · ${a.sample.days.toLocaleString()} روز فعال</p><p class="text-muted">این شاخص‌ها توصیفی‌اند؛ Burstiness از فاصله زمانی متوالی پیام‌ها محاسبه شده و به ترتیب زمانی آرشیو وابسته است. برای تفسیر هر شاخص، پوشش و کیفیت داده باید بررسی شود.</p></div>`;};
  if(typeof Worker!=='undefined'){const worker=new Worker('js/analysis.worker.js');let failed=false;worker.onmessage=e=>{if(e.data?.type==='complete'){worker.terminate();render(e.data.data.advanced);}else if(e.data?.type==='error'){failed=true;worker.terminate();render(window.TAA_Analysis.computeAdvancedStats([]));}};worker.onerror=()=>{if(failed)return;failed=true;worker.terminate();host.innerHTML='<div class="card">محاسبه در Worker ناموفق بود. تحلیل کامل را از بخش Insights اجرا کنید.</div>';};worker.postMessage({type:'start',mode:'statsOnly',excludeService:readSettings().excludeService});(async()=>{const total=Number(chat.message_count)||0,batchSize=5000;for(let offset=0;offset<total;offset+=batchSize){if(failed)return;const batch=window.TAA_DB.getAnalysisBatch(offset,batchSize);worker.postMessage({type:'chunk',messages:batch});await new Promise(resolve=>setTimeout(resolve,0));if(!batch.length)break;}if(!failed)worker.postMessage({type:'finish'});})();}else{const batches=[];for(let o=0;o<(Number(chat.message_count)||0);o+=5000)batches.push(...window.TAA_DB.getAnalysisBatch(o,5000));render(window.TAA_Analysis.computeAdvancedStats(batches,{excludeService:readSettings().excludeService}));}
}

/* -------------------- Social graph & advanced local settings -------------------- */
function getAnalysisMessages() {
  const { rows } = window.TAA_DB.searchMessages({ query: '', type: 'all', sender: '', sort: 'asc', limit: 2147483647, offset: 0 });
  return rows || [];
}

function renderSocialGraph() {
  const host = document.getElementById('social-graph');
  if (!host || !window.TAA_DB.getChat()) return;
  const excludeBots = document.getElementById('graph-exclude-bots')?.checked !== false;
  const threshold = Number(document.getElementById('graph-threshold')?.value || 1);
  const edges = window.TAA_DB.getReplyEdges(!excludeBots).filter(e => e.weight >= threshold);
  const botSet = new Set(window.TAA_DB.getSenderList().filter((p) => p.isBot).map((p) => p.name));
  const degreeMap = new Map();
  edges.forEach((e) => {
    degreeMap.set(e.source, (degreeMap.get(e.source) || 0) + e.weight);
    degreeMap.set(e.target, (degreeMap.get(e.target) || 0) + e.weight);
  });
  const nodes = [...degreeMap.entries()]
    .map(([name, degree]) => ({ name, degree, isBot: botSet.has(name) }))
    .sort((a, b) => b.degree - a.degree)
    .slice(0, 70);
  const nodeMap = new Map(nodes.map((n) => [n.name, n]));
  const visibleEdges = edges.filter((e) => nodeMap.has(e.source) && nodeMap.has(e.target));

  if (!nodes.length) {
    host.innerHTML = `<div class="graph-empty"><h3>شبکه قابل ترسیمی پیدا نشد</h3><p class="text-muted">این گفتگو پاسخ (Reply) قابل اتصال کافی ندارد، یا در حالت پیش‌فرض تمام تعاملات با ربات هستند.</p></div>`;
    for (const id of ['graph-nodes', 'graph-edges', 'graph-replies', 'graph-density']) {
      const el = document.getElementById(id); if (el) el.textContent = '—';
    }
    document.getElementById('graph-legend').innerHTML = `<p class="text-muted">گره‌ای برای نمایش وجود ندارد.</p>`;
    return;
  }

  const W = Math.max(700, host.clientWidth || 900), H = Math.max(540, host.clientHeight || 540);
  const cx = W / 2, cy = H / 2;
  nodes.forEach((n, i) => {
    const a = (i / Math.max(1, nodes.length)) * Math.PI * 2;
    const r = 70 + (i % 6) * 42 + Math.random() * 26;
    n.x = cx + Math.cos(a) * r;
    n.y = cy + Math.sin(a) * r;
    n.vx = 0; n.vy = 0; n.fixed = false;
  });
  // Force-directed relaxation: repel all nodes, attract linked pairs, gravity to center.
  const repel = 1500;
  for (let step = 0; step < 140; step++) {
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i], b = nodes[j], dx = b.x - a.x, dy = b.y - a.y, d2 = dx * dx + dy * dy + 1;
        const f = repel / d2;
        if (!a.fixed) { a.x -= dx * f; a.y -= dy * f; }
        if (!b.fixed) { b.x += dx * f; b.y += dy * f; }
      }
    }
    for (const e of visibleEdges) {
      const a = nodeMap.get(e.source), b = nodeMap.get(e.target);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1;
      const targetDist = 80 + Math.sqrt(e.weight) * 20;
      const f = ((d - targetDist) / d) * 0.016 * Math.min(4, e.weight);
      if (!a.fixed) { a.x += dx * f; a.y += dy * f; }
      if (!b.fixed) { b.x -= dx * f; b.y -= dy * f; }
    }
    nodes.forEach((n) => {
      if (n.fixed) return;
      n.x += (cx - n.x) * 0.005;
      n.y += (cy - n.y) * 0.005;
      n.vx *= 0.9; n.vy *= 0.9;
      n.x = Math.max(42, Math.min(W - 42, n.x));
      n.y = Math.max(42, Math.min(H - 42, n.y));
    });
  }
  const maxW = Math.max(1, ...visibleEdges.map((e) => e.weight));

  const edgeSvg = visibleEdges.map((e) => {
    const a = nodeMap.get(e.source), b = nodeMap.get(e.target);
    if (!a || !b) return '';
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = -dy / len, ny = dx / len;
    const strength = Math.min(1.6, 0.35 + e.weight / maxW);
    const cxp = mx + nx * len * 0.22 * strength;
    const cyp = my + ny * len * 0.22 * strength;
    const strong = e.weight / maxW > 0.45;
    return `<path class="graph-edge ${strong ? 'strong' : ''}" data-source="${escapeHtml(e.source)}" data-target="${escapeHtml(e.target)}" d="M ${a.x} ${a.y} Q ${cxp} ${cyp} ${b.x} ${b.y}" stroke-width="${1 + 3 * e.weight / maxW}" opacity="${0.35 + 0.55 * e.weight / maxW}" marker-end="url(#graph-arrow)" />`;
  }).join('');

  const nodeSvg = nodes.map((n) => {
    const r = 8 + Math.min(14, Math.sqrt(n.degree) * 1.15);
    const label = n.name.length > 16 ? n.name.slice(0, 15) + '…' : n.name;
    return `<g class="graph-node ${n.isBot ? 'bot' : 'human'}" data-name="${escapeHtml(n.name)}" tabindex="0" role="button" aria-label="${escapeHtml(n.name)} ${n.isBot ? '(ربات)' : ''}">
      <circle cx="${n.x}" cy="${n.y}" r="${r}"/>
      <text x="${n.x}" y="${n.y + r + 15}" text-anchor="middle" font-size=".62rem" fill="${n.isBot ? 'var(--purple)' : 'var(--accent)'}">${escapeHtml(label)}</text>
    </g>`;
  }).join('');

  const tr = `translate(${graphView.tx},${graphView.ty}) scale(${graphView.scale})`;
  host.innerHTML =
    `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Social interaction graph" style="transform:${tr};transform-origin:0 0">
      <defs>
        <marker id="graph-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 8 5 L 0 10 z" fill="var(--accent)" />
        </marker>
      </defs>
      ${edgeSvg}
      ${nodeSvg}
    </svg>`;
  const total = visibleEdges.reduce((s, e) => s + e.weight, 0);
  document.getElementById('graph-nodes').textContent = n.toLocaleString();
  document.getElementById('graph-edges').textContent = visibleEdges.length.toLocaleString();
  document.getElementById('graph-replies').textContent = total.toLocaleString();
  document.getElementById('graph-density').textContent = (density * 100).toFixed(1) + '%';

  document.getElementById('graph-legend').innerHTML =
    `<div class="legend-row"><span class="legend-dot human"></span> شخص (إنسان)</div>
     <div class="legend-row"><span class="legend-dot bot"></span> ربات</div>
     <p class="text-muted">ضخامت خط متناسب با تعداد پاسخ (Reply) و رنگ ربات بنفش است.</p>
     <p class="text-muted">${n} گره (حداکثر ۷۰ پرتراکنش‌ترین) نمایش داده شده است.</p>`;

  host.querySelectorAll('.graph-node').forEach((el) => {
    el.addEventListener('click', () => {
      const name = el.dataset.name;
      showGraphNode(name, visibleEdges);
      host.querySelectorAll('.graph-node').forEach((nd) => nd.classList.toggle('selected', nd === el));
      host.querySelectorAll('.graph-edge').forEach((l) => l.classList.toggle('muted', l.dataset.source !== name && l.dataset.target !== name));
    });
  });
  host.querySelectorAll('.graph-edge').forEach((el) => {
    el.addEventListener('click', () => {
      const e = visibleEdges.find((x) => x.source === el.dataset.source && x.target === el.dataset.target);
      if (!e) return;
      document.getElementById('graph-inspector').innerHTML =
        `<div class="card-title">اتصال</div>
         <div class="kv"><span>فرستنده</span><strong>${escapeHtml(e.source)}</strong></div>
         <div class="kv"><span>گیرنده پاسخ</span><strong>${escapeHtml(e.target)}</strong></div>
         <div class="kv"><span>تعداد پاسخ‌ها</span><strong>${e.weight}</strong></div>
         <button class="btn btn-secondary" id="graph-search-person">جست‌وجوی پیام‌های ${escapeHtml(e.source)}</button>`;
      document.getElementById('graph-search-person')?.addEventListener('click', () => openConversationSearch(e.source));
    });
  });
}
function showGraphNode(name,edges){const related=edges.filter(e=>e.source===name||e.target===name).sort((a,b)=>b.weight-a.weight);document.getElementById('graph-inspector').innerHTML=`<div class="card-title">Participant node</div><h2>${escapeHtml(name)}</h2><p class="text-muted">${related.length} اتصال جهت‌دار</p><div class="graph-related">${related.slice(0,12).map(e=>`<div class="setting-row"><span>${e.source===name?'به':'از'} ${escapeHtml(e.source===name?e.target:e.source)}</span><strong>${e.weight}</strong></div>`).join('')||'<p class="text-muted">اتصال دیگری وجود ندارد.</p>'}</div><button class="btn btn-primary" id="graph-search-person">مشاهده پیام‌ها</button>`;document.getElementById('graph-search-person')?.addEventListener('click',()=>openConversationSearch(name));}
function openConversationSearch(name){state.searchQuery='';state.filterSender=name;state.page=0;showView('messages');const input=document.getElementById('search-input');if(input)input.value='';}

const SETTINGS_KEY='taa_preferences_v2';
function readSettings(){try{return {...{theme:'dark',accent:'#55a9e8',density:'comfortable',font:15,groupMessages:true,showTime:true,pageSize:40,minSample:20,excludeService:true},...JSON.parse(localStorage.getItem(SETTINGS_KEY)||'{}')};}catch(_){return {theme:'dark',accent:'#55a9e8',density:'comfortable',font:15,groupMessages:true,showTime:true,pageSize:40,minSample:20,excludeService:true};}}
function applySettings(v){document.documentElement.dataset.theme=v.theme;document.documentElement.style.setProperty('--accent',v.accent);document.documentElement.style.setProperty('--font-size-base',v.font+'px');document.documentElement.dataset.density=v.density;document.body.classList.toggle('hide-message-time',!v.showTime);}
function loadSettings(){const v=readSettings();applySettings(v);for(const [id,key] of Object.entries({'setting-theme':'theme','setting-accent':'accent','setting-density':'density','setting-font':'font','setting-group-messages':'groupMessages','setting-show-time':'showTime','setting-page-size':'pageSize','setting-min-sample':'minSample','setting-exclude-service':'excludeService'})){const el=document.getElementById(id);if(!el)continue;if(el.type==='checkbox')el.checked=!!v[key];else el.value=v[key];}const fv=document.getElementById('setting-font-value');if(fv)fv.textContent=v.font+'px';}
function bindAdvancedSettings(){const ids=['setting-theme','setting-accent','setting-density','setting-font','setting-group-messages','setting-show-time','setting-page-size','setting-min-sample','setting-exclude-service'];ids.forEach(id=>document.getElementById(id)?.addEventListener('input',saveSettings));document.getElementById('setting-font')?.addEventListener('input',()=>{document.getElementById('setting-font-value').textContent=document.getElementById('setting-font').value+'px';});document.getElementById('setting-reset')?.addEventListener('click',()=>{localStorage.removeItem(SETTINGS_KEY);loadSettings();showToast('تنظیمات پیش‌فرض بازیابی شد.','success');});document.getElementById('setting-export-db')?.addEventListener('click',()=>{const rows=getAnalysisMessages();const blob=new Blob([JSON.stringify({exportedAt:new Date().toISOString(),chat:window.TAA_DB.getChat(),messages:rows},null,2)],{type:'application/json'});const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download='taa-local-backup.json';a.click();URL.revokeObjectURL(a.href);});}
function saveSettings(){const get=id=>document.getElementById(id);const v={theme:get('setting-theme').value,accent:get('setting-accent').value,density:get('setting-density').value,font:Number(get('setting-font').value),groupMessages:get('setting-group-messages').checked,showTime:get('setting-show-time').checked,pageSize:Number(get('setting-page-size').value),minSample:Number(get('setting-min-sample').value),excludeService:get('setting-exclude-service').checked};localStorage.setItem(SETTINGS_KEY,JSON.stringify(v));applySettings(v);state.pageSize=v.pageSize;if(state.currentView==='messages')loadMessages();}

function setStatus(kind, text) {
  const dot = document.getElementById('status-dot');
  const label = document.getElementById('status-label');
  dot.className = 'status-dot ' + (kind === 'ready' ? 'ready' : kind === 'loading' ? 'loading' : '');
  label.textContent = text;
}

function formatNumber(n) {
  if (n == null) return '0';
  return Number(n).toLocaleString();
}

function formatPeriod(first, last) {
  if (!first && !last) return '—';
  const f = first ? new Date(first).toLocaleDateString() : '?';
  const l = last ? new Date(last).toLocaleDateString() : '?';
  return `${f} → ${l}`;
}

function escapeHtml(str) {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function showToast(msg, type = 'info') {
  let toast = document.getElementById('toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'toast';
    toast.style.cssText = `
      position: fixed; bottom: 24px; right: 24px; z-index: 9999;
      padding: 0.85rem 1.25rem; border-radius: 12px; font-weight: 500;
      box-shadow: 0 8px 30px rgba(0,0,0,0.4); max-width: 380px;
      transition: opacity 0.3s, transform 0.3s; opacity: 0; transform: translateY(10px);
    `;
    document.body.appendChild(toast);
  }
  const colors = {
    success: 'background:#166534;color:#bbf7d0',
    error: 'background:#7f1d1d;color:#fecaca',
    info: 'background:#1e3a5f;color:#bae6fd',
  };
  toast.style.cssText += ';' + (colors[type] || colors.info);
  toast.textContent = msg;
  requestAnimationFrame(() => {
    toast.style.opacity = '1';
    toast.style.transform = 'translateY(0)';
  });
  clearTimeout(toast._timer);
  toast._timer = setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(10px)';
  }, 4200);
}
