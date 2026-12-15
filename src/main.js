import Chart from 'chart.js/auto';
import JSZip from 'jszip';
import { FloatingGraph } from './graph.js';

const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });

const state = {
  data: null,
  view: 'import',
  me: '',
  msgPage: 0,
  msgPageSize: 40,
  msgViewMode: 'bubble',
  mediaMap: new Map(),
  charts: {},
  graph: null,
};

let ackResolver = null;
function waitWorkerAck() {
  return new Promise(res => { ackResolver = res; });
}

function registerMediaFile(file, pathHint) {
  const name = (pathHint || file.webkitRelativePath || file.name || '').replace(/\\/g, '/');
  if (!/\.(jpe?g|png|gif|webp|mp4|webm)$/i.test(name)) return;
  if (/^(?:.*\/)?images\/(?:back|media_|section_)/i.test(name)) return;
  try {
    const url = URL.createObjectURL(file);
    state.mediaMap.set(name, url);
    const base = name.split('/').pop();
    if (base) state.mediaMap.set(base, url);
  } catch (_) {}
}

function resolveMedia(path) {
  if (!path) return null;
  const p = path.replace(/\\/g, '/');
  return state.mediaMap.get(p) || state.mediaMap.get(p.split('/').pop()) || null;
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function fmtNum(n) { return new Intl.NumberFormat('fa-IR').format(Math.round(n || 0)); }
function fmtDec(n, d = 2) { return Number(n || 0).toFixed(d); }
function fmtDate(ts) {
  if (!ts) return '—';
  try { return new Intl.DateTimeFormat('fa-IR', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(ts)); }
  catch (_) { return new Date(ts).toISOString().slice(0, 16).replace('T', ' '); }
}
function fmtDurationSec(sec) {
  if (!sec || sec < 60) return `${Math.round(sec || 0)} ثانیه`;
  if (sec < 3600) return `${Math.round(sec / 60)} دقیقه`;
  return `${(sec / 3600).toFixed(1)} ساعت`;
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

function showToast(msg) {
  const host = document.getElementById('toast-host');
  const el = document.createElement('div');
  el.className = 'toast-item';
  el.textContent = msg;
  host.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function toggleTheme() {
  const html = document.documentElement;
  const next = html.dataset.theme === 'dark' ? 'light' : 'dark';
  html.dataset.theme = next;
  try { localStorage.setItem('taa_theme', next); } catch (_) {}
  if (state.data) renderDashboard();
}

function triggerDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function switchView(viewName) {
  state.view = viewName;
  document.querySelectorAll('.view-section').forEach(s => s.classList.remove('active'));
  document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === viewName));
  document.getElementById(`view-${viewName}`)?.classList.add('active');
  document.getElementById('sidebar').classList.remove('open-mobile');

  if (!state.data && viewName !== 'import') {
    showToast('ابتدا یک فایل/پوشه آرشیو یا دیتای نمونه را بارگذاری کنید.');
    switchView('import');
    return;
  }
  if (viewName === 'dashboard') renderDashboard();
  if (viewName === 'messages') requestMessagesPage();
  if (viewName === 'participants') renderParticipants();
  if (viewName === 'analytics') renderAnalytics();
  if (viewName === 'graph') renderSocialGraph();
  if (viewName === 'export') updateExportPreview();
}

worker.onmessage = async (e) => {
  const msg = e.data || {};
  if (msg.type === 'stream_ready' || msg.type === 'batch_ack') {
    if (ackResolver) { const r = ackResolver; ackResolver = null; r(msg.parsedCount || 0); }
  } else if (msg.type === 'complete') {
    state.data = msg.result;
    document.getElementById('import-progress').classList.add('hidden');
    onDataReady();
    showToast(`پردازش ${fmtNum(state.data.totalMessages)} پیام در ${state.data.wasmStats.totalElapsedMs}ms انجام شد!`);
    switchView('dashboard');
  } else if (msg.type === 'query_result') {
    renderMessagesPage(msg.rows, msg.totalMatched, msg.page);
  } else if (msg.type === 'triggers_result') {
    renderTriggersResult(msg.results);
  } else if (msg.type === 'export_preview_ready') {
    document.getElementById('export-size-est').textContent = `تعداد پیام خروجی: ${fmtNum(msg.totalOut)}`;
    document.getElementById('export-preview-code').textContent = msg.previewJson;
  } else if (msg.type === 'export_blob_ready') {
    triggerDownload(new Blob([msg.buffer], { type: 'application/json' }), msg.filename);
    showToast(`فایل ${msg.filename} دانلود شد.`);
  } else if (msg.type === 'export_zip_entries_ready') {
    const zip = new JSZip();
    for (const ent of msg.entries) zip.file(ent.name, ent.text);
    const blob = await zip.generateAsync({ type: 'blob' });
    triggerDownload(blob, 'telegram-per-person-json.zip');
    showToast('آرشیو ZIP خروجی‌های سبک دانلود شد.');
  } else if (msg.type === 'error') {
    document.getElementById('import-progress').classList.add('hidden');
    showToast('خطا: ' + msg.error);
  }
};

function onDataReady() {
  const d = state.data;
  document.getElementById('top-context-bar').classList.remove('hidden');
  document.getElementById('sidebar-chat-title').textContent = d.chat.title;
  document.getElementById('mobile-chat-title').textContent = d.chat.title;
  document.getElementById('ctx-chat-name').textContent = d.chat.title;
  const typeLabels = { group: 'گروه', private: 'چت خصوصی', channel: 'کانال' };
  document.getElementById('ctx-chat-type').textContent = typeLabels[d.chat.type] || 'چت';
  document.getElementById('ctx-date-range').textContent = `${fmtDate(d.chat.firstTs)} تا ${fmtDate(d.chat.lastTs)}`;
  document.getElementById('perf-readout').textContent = `${d.wasmStats.totalElapsedMs}ms (${fmtNum(d.wasmStats.totalThroughput)} msg/s)`;

  const selMe = document.getElementById('select-me');
  const msgSender = document.getElementById('msg-sender');
  const expPerson = document.getElementById('export-person-select');
  selMe.innerHTML = '<option value="">انتخاب نشده</option>';
  msgSender.innerHTML = '<option value="">همه فرستنده‌ها</option>';
  expPerson.innerHTML = `
    <option value="__ALL_HUMANS__">همه انسان‌ها (${d.humans.length} نفر — به تفکیک شخص)</option>
    <option value="__ALL_INCLUDING_BOTS__">همه فرستنده‌ها شامل ربات‌ها</option>
  `;
  d.humans.forEach(h => {
    selMe.innerHTML += `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)}</option>`;
    msgSender.innerHTML += `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)} (${h.count})</option>`;
    expPerson.innerHTML += `<option value="${escapeHtml(h.name)}">👤 ${escapeHtml(h.name)} (${h.count} پیام)</option>`;
  });
  d.bots.forEach(b => {
    msgSender.innerHTML += `<option value="${escapeHtml(b.name)}">🤖 ${escapeHtml(b.name)} (${b.count})</option>`;
    expPerson.innerHTML += `<option value="${escapeHtml(b.name)}">🤖 ${escapeHtml(b.name)} (${b.count} پیام)</option>`;
  });
}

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

async function streamIngestFiles(wrappedFiles) {
  if (!wrappedFiles.length) return;
  setProgress(2, 'در حال دسته‌بندی فایل‌ها...', `${fmtNum(wrappedFiles.length)} فایل پیدا شد`);

  const msgTargets = [], zipFiles = [];
  for (const item of wrappedFiles) {
    const f = item.file || item;
    const p = (item.path || f.webkitRelativePath || f.name || '').replace(/\\/g, '/');
    const base = p.split('/').pop().toLowerCase();
    if (/^(?:.*\/)?(?:css|js|images)\//i.test(p)) continue;
    if (base.endsWith('.zip')) zipFiles.push(f);
    else if (/^messages\d*\.html?$/i.test(base) || base === 'result.json') msgTargets.push({ name: base, file: f, isJson: base.endsWith('.json') });
    else if (wrappedFiles.length <= 5 && /\.(html?|json)$/i.test(base)) msgTargets.push({ name: base, file: f, isJson: base.endsWith('.json') });
    else registerMediaFile(f, p);
  }

  if (!msgTargets.length && !zipFiles.length) {
    document.getElementById('import-progress').classList.add('hidden');
    showToast('هیچ فایل messages*.html یا result.json پیدا نشد.');
    return;
  }

  const t0 = performance.now();
  worker.postMessage({ type: 'init_stream' });
  await waitWorkerAck();
  const BATCH_SIZE = 15;
  let processed = 0;

  if (msgTargets.length) {
    sortMessageFiles(msgTargets);
    for (let i = 0; i < msgTargets.length; i += BATCH_SIZE) {
      const slice = msgTargets.slice(i, i + BATCH_SIZE);
      const loaded = await Promise.all(slice.map(async s => ({ name: s.name, isJson: s.isJson, content: await s.file.text() })));
      worker.postMessage({ type: 'parse_batch', files: loaded });
      const parsedMsgs = await waitWorkerAck();
      processed += slice.length;
      const elapsed = Math.max(0.05, (performance.now() - t0) / 1000);
      setProgress(5 + (processed / msgTargets.length) * 78, `در حال پردازش فایل ${fmtNum(processed)} از ${fmtNum(msgTargets.length)}...`, `${fmtNum(parsedMsgs)} پیام استخراج شد`, `${fmtNum(parsedMsgs / elapsed)} msg/s`);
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
      else if (/\.(jpe?g|png|gif|webp)$/i.test(en)) registerMediaFile(await entry.async('blob'), entry.name);
    }
    sortMessageFiles(zipTargets);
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
  // Generate a dense 45-person, 900-message Persian group export so the floating graph is busy & vivid!
  const names = ['علی رضایی','سارا محمدی','امیرحسین','نگار کریمی','مهدی','پویا','دینا','تارا','رامین','سحر','کیان','رها','نیما','یلدا','آرش','مهسا','بهرام','پریسا','سهراب','هانیه','رضا','مینا','کاوه','نازنین','فرهاد','شیدا','سینا','الناز','حامد','غزل'];
  const bots = ['GroupHelp_bot','StickerBot','TGStatBot'];
  const inlineBots = ['@gif','@youtube','@pic','@wiki'];
  const texts = [
    'سلام بچه‌ها! پروژه چطور پیش میره؟',
    'نسخه جدید خیلی روان شده و اصلاً لگ نداره 🚀',
    'گراف تعاملات شناور روی Canvas عالی کار میکنه!',
    'خروجی سبک JSON رو برای تحلیل متن لازم داشتم.',
    'این بخش رو ببینید خیلی جالبه 😎',
    'موافقم، بریم برای تست نهایی روی فایل‌های بزرگ.',
    'دقیقاً همینه! سرعت پردازش فوق‌العاده بالاست.'
  ];
  let html = `<!DOCTYPE html><html><head><title>جامعه برنامه‌نویسان و طراحان</title></head><body><div class="page_header"><div class="text bold">جامعه برنامه‌نویسان و طراحان</div></div><div class="history">`;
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
    html += `<div class="message default" id="message${i}"><div class="body"><div class="pull_right date details" title="${dt}">09:00</div><div class="from_name">${sender}${via}</div>${repHtml}<div class="text">${texts[i % texts.length]}</div></div></div>`;
  }
  html += `</div></body></html>`;
  worker.postMessage({ type: 'init_stream' });
  await waitWorkerAck();
  worker.postMessage({ type: 'parse_batch', files: [{ name: 'messages.html', isJson: false, content: html }] });
  await waitWorkerAck();
  worker.postMessage({ type: 'finish_stream' });
}

function destroyChart(id) {
  if (state.charts[id]) { state.charts[id].destroy(); delete state.charts[id]; }
}

function renderDashboard() {
  const d = state.data;
  if (!d) return;
  const ws = d.wasmStats;
  document.getElementById('kpi-total-msgs').textContent = fmtNum(d.totalMessages);
  const spanDays = d.chat.firstTs && d.chat.lastTs ? Math.max(1, Math.ceil((d.chat.lastTs - d.chat.firstTs) / 86400000)) : 1;
  document.getElementById('kpi-daily-avg').textContent = `میانگین ${fmtNum(d.totalMessages / spanDays)} پیام/روز`;
  document.getElementById('kpi-humans').textContent = fmtNum(d.humans.length);
  document.getElementById('kpi-bots').textContent = fmtNum(d.bots.length);
  document.getElementById('kpi-inline-uses').textContent = `${fmtNum(d.totalInlineUses)} پیام با اینلاین‌بات`;
  document.getElementById('kpi-replies').textContent = fmtNum(d.totalReplies);
  document.getElementById('kpi-reply-rate').textContent = `${d.totalMessages ? Math.round((d.totalReplies / d.totalMessages) * 100) : 0}٪ کل پیام‌ها`;
  document.getElementById('kpi-gini').textContent = fmtDec(ws.gini, 3);
  document.getElementById('kpi-gini-hint').textContent = ws.gini > 0.55 ? 'تمرکز بالا در چند نفر' : 'توزیع متعادل‌تر';

  const isDark = document.documentElement.dataset.theme === 'dark';
  const gridColor = isDark ? 'rgba(148,163,184,0.1)' : 'rgba(15,23,42,0.08)';
  const tickColor = isDark ? '#94a3b8' : '#475569';

  destroyChart('timeline');
  state.charts.timeline = new Chart(document.getElementById('chart-timeline'), {
    type: 'line',
    data: {
      labels: d.timeline.map(x => x[0]),
      datasets: [{ label: 'تعداد پیام', data: d.timeline.map(x => x[1]), borderColor: '#0ea5e9', backgroundColor: 'rgba(14,165,233,0.16)', fill: true, tension: 0.35, pointRadius: d.timeline.length > 40 ? 0 : 3 }]
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false } }, scales: { x: { grid: { color: gridColor }, ticks: { color: tickColor, maxTicksLimit: 8 } }, y: { grid: { color: gridColor }, ticks: { color: tickColor }, beginAtZero: true } } }
  });

  destroyChart('types');
  const typeNames = { text:'متن', photo:'عکس', video:'ویدیو', voice:'ویس', audio:'صوت', sticker:'استیکر', file:'فایل', service:'سیستمی' };
  const tEntries = Object.entries(d.typeCounts).sort((a,b)=>b[1]-a[1]);
  state.charts.types = new Chart(document.getElementById('chart-types'), {
    type: 'doughnut',
    data: { labels: tEntries.map(([k]) => typeNames[k] || k), datasets: [{ data: tEntries.map(([,v]) => v), backgroundColor: ['#0ea5e9','#10b981','#6366f1','#f59e0b','#ec4899','#8b5cf6','#14b8a6','#64748b'], borderWidth: 0 }] },
    options: { responsive: true, maintainAspectRatio: false, cutout: '62%', plugins: { legend: { position: 'bottom', labels: { color: tickColor } } } }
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
      const alpha = val === 0 ? 0.06 : 0.18 + (val / maxH) * 0.82;
      hmHtml += `<div class="heat-cell" style="background:rgba(14,165,233,${alpha.toFixed(2)})" title="${days[wi]} ساعت ${h}:00 — ${val} پیام"></div>`;
    });
    hmHtml += '</div>';
  });
  hmHtml += '</div>';
  document.getElementById('heatmap-container').innerHTML = hmHtml;

  const maxC = d.humans[0]?.count || 1;
  document.getElementById('dash-top-humans').innerHTML = d.humans.slice(0, 6).map(h => `
    <div class="stack-sm cursor-pointer" data-open-person="${escapeHtml(h.name)}">
      <div class="status-row text-xs"><strong>${escapeHtml(h.name)}</strong><span class="mono text-sky">${fmtNum(h.count)}</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${Math.round((h.count/maxC)*100)}%"></div></div>
    </div>
  `).join('');
}

function getMessageFilterParams() {
  return {
    q: document.getElementById('msg-search').value,
    sender: document.getElementById('msg-sender').value,
    msgType: document.getElementById('msg-type').value,
    botMode: document.getElementById('msg-bot-filter').value,
    sort: document.getElementById('msg-sort').value,
    page: state.msgPage, pageSize: state.msgPageSize
  };
}

function requestMessagesPage(resetPage = false) {
  if (!state.data) return;
  if (resetPage) state.msgPage = 0;
  worker.postMessage({ type: 'query_messages', ...getMessageFilterParams() });
}

function highlightText(text, rawQuery) {
  const safe = escapeHtml(text);
  const q = rawQuery.trim();
  if (!q || q.length < 2) return safe;
  try {
    const re = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
    return safe.replace(re, '<mark class="hl">$1</mark>');
  } catch (_) { return safe; }
}

function renderMessagesPage(slice, totalMatched, page) {
  document.getElementById('msg-count-label').textContent = `${fmtNum(totalMatched)} پیام`;
  const rawQ = document.getElementById('msg-search').value;
  const host = document.getElementById('messages-list');
  if (!slice.length) {
    host.innerHTML = '<div class="surface-card text-sec">پیامی با این فیلترها پیدا نشد.</div>';
    document.getElementById('messages-pagination').innerHTML = '';
    return;
  }

  if (state.msgViewMode === 'table') {
    host.innerHTML = `<div class="surface-card scroll-x"><table class="msg-table"><thead><tr><th>فرستنده</th><th>نوع / ربات</th><th>متن</th><th>زمان</th></tr></thead><tbody>${slice.map(m => `<tr><td><strong>${escapeHtml(m.sender)}</strong> ${m.isBot ? '<span class="badge badge-bot">ربات</span>' : ''}</td><td>${escapeHtml(m.type)} ${m.viaBot ? `<span class="badge badge-inline">via ${escapeHtml(m.viaBot)}</span>` : ''}</td><td>${m.text ? highlightText(m.text, rawQ) : '—'}</td><td class="text-mut">${fmtDate(m.ts)}</td></tr>`).join('')}</tbody></table></div>`;
  } else {
    host.innerHTML = slice.map(m => {
      if (m.type === 'service') return `<div class="text-xs text-mut" style="text-align:center">${escapeHtml(m.text || 'رویداد سیستم')}</div>`;
      const isMe = state.me && m.sender === state.me;
      const mediaUrl = m.media ? resolveMedia(m.media) : null;
      return `<div class="msg-row ${isMe ? 'me' : 'other'}"><div class="${isMe ? 'bubble-out' : 'bubble-in'} stack-sm">
        <div class="status-row text-xs"><div class="row-gap"><strong class="${isMe ? 'text-sky' : 'text-emerald'}">${escapeHtml(m.sender)}</strong>${m.isBot ? '<span class="badge badge-bot">ربات</span>' : ''}${m.viaBot ? `<span class="badge badge-inline">via ${escapeHtml(m.viaBot)}</span>` : ''}</div><span class="text-mut">${fmtDate(m.ts)}</span></div>
        ${m.replyTo ? `<div class="text-xs text-sky">پاسخ به #${escapeHtml(m.replyTo)}</div>` : ''}
        ${m.fwd ? `<div class="text-xs text-indigo">فوروارد از: ${escapeHtml(m.fwd)}</div>` : ''}
        ${mediaUrl ? `<img src="${mediaUrl}" alt="media" class="media-thumb cursor-pointer" style="max-height:220px;border-radius:8px" data-src="${mediaUrl}" data-label="${escapeHtml(m.sender)}" />` : ''}
        ${m.text ? `<div style="white-space:pre-wrap">${highlightText(m.text, rawQ)}</div>` : ''}
      </div></div>`;
    }).join('');
  }

  const totalPages = Math.ceil(totalMatched / state.msgPageSize);
  let pagHtml = '';
  if (totalPages > 1) {
    pagHtml += `<button class="btn-sec compact" ${page === 0 ? 'disabled' : ''} data-page="${page - 1}">قبلی</button>`;
    pagHtml += `<span class="text-xs text-sec">صفحه ${fmtNum(page + 1)} از ${fmtNum(totalPages)}</span>`;
    pagHtml += `<button class="btn-sec compact" ${page + 1 >= totalPages ? 'disabled' : ''} data-page="${page + 1}">بعدی</button>`;
  }
  document.getElementById('messages-pagination').innerHTML = pagHtml;
}

function renderParticipants() {
  const d = state.data;
  if (!d) return;
  document.getElementById('ptab-humans-cnt').textContent = d.humans.length;
  document.getElementById('ptab-bots-cnt').textContent = d.bots.length + d.inlineBotUsage.length;
  const q = normalizeClientKey(document.getElementById('part-search').value);
  const sortBy = document.getElementById('part-sort').value;
  const list = d.humans.filter(h => !q || normalizeClientKey(h.name).includes(q));
  list.sort((a, b) => (b[sortBy] || 0) - (a[sortBy] || 0));

  document.getElementById('ptab-humans-panel').innerHTML = list.map(h => `
    <div class="surface-card stack-sm">
      <div class="status-row"><div><h4>${escapeHtml(h.name)}</h4><div class="text-xs text-mut">${fmtNum(h.count)} پیام • میانگین ${fmtNum(h.avgLen)} کاراکتر</div></div><span class="badge badge-human">انسان</span></div>
      <div class="elevated-card grid-3 text-xs" style="text-align:center;padding:0.5rem">
        <div><div class="text-mut">ریپلای</div><strong class="text-sky">${Math.round(h.replyRate * 100)}٪</strong></div>
        <div><div class="text-mut">رسانه</div><strong class="text-indigo">${Math.round(h.mediaRate * 100)}٪</strong></div>
        <div><div class="text-mut">MTLD</div><strong class="text-emerald">${h.mtld || '—'}</strong></div>
      </div>
      ${h.inlineUsed.length ? `<div class="row-gap wrap">${h.inlineUsed.map(ib => `<span class="badge badge-inline">${escapeHtml(ib.bot)} (${ib.c})</span>`).join('')}</div>` : ''}
      <div class="row-gap">
        <button class="btn-sec compact flex-1" data-open-person="${escapeHtml(h.name)}">پروفایل کامل</button>
        <button class="btn-primary compact" data-dl-person="${escapeHtml(h.name)}">JSON</button>
      </div>
    </div>
  `).join('');

  document.getElementById('ptab-bots-panel').innerHTML = `
    <div class="grid-2">
      <div class="surface-card stack-sm"><h3 class="text-amber">حساب‌های ربات مستقل</h3>${d.bots.map(b => `<div class="elevated-card status-row text-xs"><strong>${escapeHtml(b.name)}</strong><span class="mono text-amber">${fmtNum(b.count)} پیام</span></div>`).join('') || '<p class="text-xs text-mut">یافت نشد</p>'}</div>
      <div class="surface-card stack-sm"><h3 class="text-indigo">اینلاین‌بات‌های استفاده‌شده (via @bot)</h3>${d.inlineBotUsage.map(ib => `<div class="elevated-card status-row text-xs"><strong class="mono">${escapeHtml(ib.bot)}</strong><span class="mono">${fmtNum(ib.count)} بار</span></div>`).join('') || '<p class="text-xs text-mut">یافت نشد</p>'}</div>
    </div>`;

  const cmpOpts = d.humans.map(h => `<option value="${escapeHtml(h.name)}">${escapeHtml(h.name)}</option>`).join('');
  document.getElementById('ptab-compare-panel').innerHTML = d.humans.length >= 2 ? `<div class="row-gap wrap"><select id="cmp-a" class="input-ctrl compact">${cmpOpts}</select><span class="text-xs text-mut">در برابر</span><select id="cmp-b" class="input-ctrl compact">${cmpOpts}</select><button id="btn-run-cmp" class="btn-primary compact">مقایسه</button></div><div id="cmp-output"></div>` : '<p class="text-xs text-mut">حداقل ۲ نفر لازم است.</p>';
  if (d.humans.length >= 2) {
    document.getElementById('cmp-b').selectedIndex = 1;
    document.getElementById('btn-run-cmp').addEventListener('click', runComparison);
    runComparison();
  }
}

function runComparison() {
  const a = state.data.humans.find(h => h.name === document.getElementById('cmp-a')?.value);
  const b = state.data.humans.find(h => h.name === document.getElementById('cmp-b')?.value);
  if (!a || !b) return;
  const ab = state.data.edges.find(e => e.source === a.name && e.target === b.name)?.weight || 0;
  const ba = state.data.edges.find(e => e.source === b.name && e.target === a.name)?.weight || 0;
  document.getElementById('cmp-output').innerHTML = `<div class="grid-3 mt-1 text-xs">
    <div class="elevated-card stack-sm"><strong class="text-emerald">${escapeHtml(a.name)}</strong><div>پیام: <strong>${fmtNum(a.count)}</strong></div><div>میانگین: <strong>${a.avgLen}</strong></div><div>MTLD: <strong>${a.mtld || '—'}</strong></div></div>
    <div class="elevated-card stack-sm" style="text-align:center"><div class="text-mut">ریپلای مستقیم</div><div>${escapeHtml(a.name)} ← ${escapeHtml(b.name)}: <strong class="text-sky">${ab}</strong></div><div>${escapeHtml(b.name)} ← ${escapeHtml(a.name)}: <strong class="text-indigo">${ba}</strong></div></div>
    <div class="elevated-card stack-sm"><strong class="text-sky">${escapeHtml(b.name)}</strong><div>پیام: <strong>${fmtNum(b.count)}</strong></div><div>میانگین: <strong>${b.avgLen}</strong></div><div>MTLD: <strong>${b.mtld || '—'}</strong></div></div>
  </div>`;
}

function openPersonModal(name) {
  const p = state.data.humans.find(h => h.name === name) || state.data.bots.find(b => b.name === name);
  if (!p) return;
  document.getElementById('pm-name').textContent = p.name;
  document.getElementById('pm-badges').innerHTML = `<span class="badge ${p.isBot ? 'badge-bot' : 'badge-human'}">${p.isBot ? 'ربات' : 'انسان'}</span><span class="badge badge-accent">${fmtNum(p.count)} پیام</span>`;
  const maxH = Math.max(1, ...p.hourHist);
  const bars = p.hourHist.map((v, h) => `<div class="hour-col" title="ساعت ${h}: ${v}"><div class="bar" style="height:${Math.max(4, Math.round((v/maxH)*48))}px"></div><span>${h % 4 === 0 ? h : ''}</span></div>`).join('');
  document.getElementById('pm-body').innerHTML = `
    <div class="grid-4 text-xs" style="text-align:center">
      <div class="elevated-card"><div class="text-mut">میانگین طول</div><strong>${p.avgLen}</strong></div>
      <div class="elevated-card"><div class="text-mut">ریپلای</div><strong class="text-sky">${p.replyCount}</strong></div>
      <div class="elevated-card"><div class="text-mut">رسانه</div><strong class="text-indigo">${p.mediaCount}</strong></div>
      <div class="elevated-card"><div class="text-mut">MTLD</div><strong class="text-emerald">${p.mtld || '—'}</strong></div>
    </div>
    <div class="elevated-card"><div class="text-xs text-sec">توزیع ساعتی</div><div class="hour-bars">${bars}</div></div>
    <div class="elevated-card stack-sm"><div class="text-xs text-sec">کلمات پرتکرار</div><div class="row-gap wrap">${p.topWords.map(w => `<span class="badge badge-accent">${escapeHtml(w.w)} (${w.c})</span>`).join('')}</div></div>
    <div class="row-gap" style="justify-content:flex-end">
      <button class="btn-sec compact" id="pm-view-msgs">مشاهده پیام‌ها</button>
      <button class="btn-primary compact" id="pm-dl-json">دانلود JSON سبک</button>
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

function renderAnalytics() {
  const d = state.data;
  if (!d) return;
  const w = d.wasmStats;
  document.getElementById('wasm-telemetry').innerHTML = `<span class="badge badge-human">stats_core.wasm فعال</span><span class="badge badge-accent">${w.totalElapsedMs}ms</span><span class="badge badge-inline">${fmtNum(w.throughput)} msg/s</span>`;
  const cards = [
    { k: 'شاخص جینی (Gini)', v: fmtDec(w.gini, 3) }, { k: 'آنتروپی شانون', v: fmtDec(w.entropy, 2) + ' bits' },
    { k: 'Burstiness', v: fmtDec(w.burstiness, 3) }, { k: 'میانه فاصله پیام', v: fmtDurationSec(w.gapP50) },
    { k: 'میانه طول (P50)', v: fmtNum(w.lenMedian) }, { k: 'صدک ۷۵ طول', v: fmtNum(w.lenP75) },
    { k: 'صدک ۹۰ طول', v: fmtNum(w.lenP90) }, { k: 'صدک ۹۹ طول', v: fmtNum(w.lenP99) },
  ];
  document.getElementById('adv-stats-grid').innerHTML = cards.map(c => `<div class="surface-card"><div class="text-xs text-mut">${c.k}</div><div class="kpi-val text-sky mono" style="font-size:1.15rem">${c.v}</div></div>`).join('');
  document.getElementById('keywords-cloud').innerHTML = d.keywords.slice(0, 40).map(k => `<span class="elevated-card compact cursor-pointer" style="padding:0.3rem 0.6rem" data-kw="${escapeHtml(k.word)}">${escapeHtml(k.word)} <strong class="text-sky">${fmtNum(k.count)}</strong></span>`).join('');
  document.getElementById('emoji-grid').innerHTML = d.emojis.map(e => `<span class="elevated-card compact">${e.emoji} <span class="mono text-sec">${fmtNum(e.count)}</span></span>`).join('');
}

function renderTriggersResult(results) {
  document.getElementById('triggers-result').innerHTML = results.map(r => `<div class="elevated-card status-row text-xs"><strong class="text-sky">${escapeHtml(r.term)}: ${fmtNum(r.count)}</strong><span class="text-mut">${r.topSenders.map(([s,c]) => `${escapeHtml(s)} (${c})`).join('، ') || '—'}</span></div>`).join('');
}

function renderSocialGraph() {
  const d = state.data;
  if (!d) return;
  if (!state.graph) {
    state.graph = new FloatingGraph(
      document.getElementById('graph-canvas'),
      document.getElementById('graph-hud'),
      inspectGraphNode
    );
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
    <div class="text-xs text-mut">${edges.length} اتصال ریپلای</div>
    <div class="stack-sm" style="max-height:300px;overflow-y:auto">
      ${edges.slice(0, 18).map(e => `<div class="elevated-card status-row text-xs"><span>${e.source === name ? 'پاسخ به' : 'دریافت از'} <strong>${escapeHtml(e.source === name ? e.target : e.source)}</strong></span><strong class="mono text-sky">${e.weight}</strong></div>`).join('')}
    </div>
    <button class="btn-primary w-full compact" id="btn-graph-msgs">مشاهده پیام‌های ${escapeHtml(name)}</button>`;
  document.getElementById('btn-graph-msgs')?.addEventListener('click', () => {
    document.getElementById('msg-sender').value = name;
    state.msgPage = 0; switchView('messages');
  });
}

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
function downloadSinglePersonJson(name) { worker.postMessage({ type: 'build_export', target: name, exService: true, textOnly: false, schema: 'ultralight', minify: true, mode: 'single_json' }); }

document.addEventListener('DOMContentLoaded', () => {
  try {
    const savedTheme = localStorage.getItem('taa_theme');
    if (savedTheme === 'light' || savedTheme === 'dark') document.documentElement.dataset.theme = savedTheme;
  } catch (_) {}

  document.querySelectorAll('.nav-btn').forEach(btn => btn.addEventListener('click', () => switchView(btn.dataset.view)));
  document.getElementById('btn-mobile-menu').addEventListener('click', () => document.getElementById('sidebar').classList.toggle('open-mobile'));
  document.getElementById('btn-theme').addEventListener('click', toggleTheme);
  document.getElementById('btn-theme-mobile').addEventListener('click', toggleTheme);
  document.getElementById('btn-clear-all').addEventListener('click', () => {
    state.data = null; state.mediaMap.clear();
    worker.postMessage({ type: 'clear_all' });
    document.getElementById('top-context-bar').classList.add('hidden');
    document.getElementById('sidebar-chat-title').textContent = 'آرشیو بارگذاری نشده';
    switchView('import'); showToast('داده‌ها پاک شدند.');
  });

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
      setProgress(1, 'در حال اسکن پوشه و زیرپوشه‌ها...', 'در حال خواندن ساختار فایل‌ها...');
      const collected = [];
      for (const ent of entries) await walkEntry(ent, collected);
      await streamIngestFiles(collected);
    } else {
      await streamIngestFiles(Array.from(e.dataTransfer?.files || []));
    }
  });
  fi.addEventListener('change', () => streamIngestFiles(Array.from(fi.files || [])));
  fo.addEventListener('change', () => streamIngestFiles(Array.from(fo.files || [])));

  document.getElementById('select-me').addEventListener('change', e => { state.me = e.target.value; if (state.view === 'messages') requestMessagesPage(); });
  document.getElementById('btn-quick-export-json').addEventListener('click', () => switchView('export'));
  document.getElementById('btn-goto-participants').addEventListener('click', () => switchView('participants'));

  let searchTimer = null;
  document.getElementById('msg-search').addEventListener('input', () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => requestMessagesPage(true), 220); });
  ['msg-sender','msg-type','msg-bot-filter','msg-sort'].forEach(id => document.getElementById(id).addEventListener('change', () => requestMessagesPage(true)));
  document.getElementById('btn-toggle-view-mode').addEventListener('click', () => { state.msgViewMode = state.msgViewMode === 'bubble' ? 'table' : 'bubble'; requestMessagesPage(); });
  document.getElementById('messages-pagination').addEventListener('click', e => {
    const btn = e.target.closest('button[data-page]');
    if (!btn || btn.disabled) return;
    state.msgPage = Number(btn.dataset.page); requestMessagesPage();
  });
  document.getElementById('btn-export-filtered').addEventListener('click', () => worker.postMessage({ type: 'export_filtered', ...getMessageFilterParams() }));

  document.querySelectorAll('.ptab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.ptab-btn').forEach(b => { b.className = 'btn-sec compact ptab-btn'; });
      btn.className = 'btn-primary compact ptab-btn';
      const t = btn.dataset.ptab;
      document.getElementById('ptab-humans-panel').classList.toggle('hidden', t !== 'humans');
      document.getElementById('ptab-bots-panel').classList.toggle('hidden', t !== 'bots');
      document.getElementById('ptab-compare-panel').classList.toggle('hidden', t !== 'compare');
    });
  });
  document.getElementById('part-search').addEventListener('input', renderParticipants);
  document.getElementById('part-sort').addEventListener('change', renderParticipants);

  document.body.addEventListener('click', e => {
    const openP = e.target.closest('[data-open-person]');
    if (openP) openPersonModal(openP.dataset.openPerson);
    const dlP = e.target.closest('[data-dl-person]');
    if (dlP) downloadSinglePersonJson(dlP.dataset.dlPerson);
    const kw = e.target.closest('[data-kw]');
    if (kw) { document.getElementById('msg-search').value = kw.dataset.kw; state.msgPage = 0; switchView('messages'); }
    const thumb = e.target.closest('img.media-thumb');
    if (thumb) {
      document.getElementById('lb-img').src = thumb.dataset.src;
      document.getElementById('lb-caption').textContent = thumb.dataset.label || '';
      document.getElementById('lightbox').classList.remove('hidden');
    }
  });

  document.getElementById('pm-close').addEventListener('click', () => document.getElementById('person-modal').classList.add('hidden'));
  document.getElementById('person-modal').addEventListener('click', e => { if (e.target.id === 'person-modal') e.currentTarget.classList.add('hidden'); });
  document.getElementById('lb-close').addEventListener('click', () => document.getElementById('lightbox').classList.add('hidden'));

  document.getElementById('btn-run-triggers').addEventListener('click', () => {
    if (!state.data) return;
    const terms = document.getElementById('trigger-input').value.split(/[,،]/).map(s => s.trim()).filter(Boolean);
    if (terms.length) worker.postMessage({ type: 'search_triggers', terms });
  });

  document.getElementById('graph-max-nodes').addEventListener('input', renderSocialGraph);
  document.getElementById('graph-min-weight').addEventListener('input', renderSocialGraph);
  document.getElementById('graph-exclude-bots').addEventListener('change', renderSocialGraph);
  document.getElementById('graph-floating').addEventListener('change', e => state.graph?.setFloating(e.target.checked));
  document.getElementById('graph-search-node').addEventListener('input', e => state.graph?.setSearch(e.target.value));
  document.getElementById('btn-graph-reheat').addEventListener('click', () => state.graph?.reheat());
  document.getElementById('btn-graph-reset').addEventListener('click', () => state.graph?.resetView());

  ['export-person-select','export-exclude-service','export-text-only','export-minify'].forEach(id => document.getElementById(id).addEventListener('change', updateExportPreview));
  document.querySelectorAll('input[name="export-schema"]').forEach(r => r.addEventListener('change', updateExportPreview));
  document.getElementById('btn-download-grouped-json').addEventListener('click', () => worker.postMessage({ type: 'build_export', ...getExportOpts(), mode: 'single_json' }));
  document.getElementById('btn-download-per-person-zip').addEventListener('click', () => worker.postMessage({ type: 'build_export', ...getExportOpts(), mode: 'zip_entries' }));
  document.getElementById('btn-copy-json-preview').addEventListener('click', () => {
    const txt = document.getElementById('export-preview-code').textContent;
    if (navigator.clipboard) navigator.clipboard.writeText(txt).then(() => showToast('کپی شد.')).catch(() => {});
  });
});
