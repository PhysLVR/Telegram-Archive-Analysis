/* Chunked analysis worker: CPU-heavy calculations never block the UI thread. */
self.window = self;
importScripts('normalize.js', 'analysis.js');
let allMessages = [];
let currentMode = 'full';
let customTriggers = [];
let minSample = 20;
let excludeService = true;
let wasmCorePromise = null;

async function loadWasmCore() {
  if (!wasmCorePromise) wasmCorePromise = (async () => {
    const response = await fetch('../wasm/stats_core.wasm');
    if (!response.ok) throw new Error('WASM statistics kernel unavailable');
    const bytes = await response.arrayBuffer();
    const result = await WebAssembly.instantiate(bytes, {});
    return result.instance.exports;
  })();
  return wasmCorePromise;
}

function wasmArray(exports, values) {
  const bytes = values.length * 8;
  const top = exports.taa_heap_top();
  const required = top + bytes;
  const current = exports.memory.buffer.byteLength;
  if (required > current) exports.memory.grow(Math.ceil((required-current)/65536));
  const ptr = exports.taa_alloc(bytes);
  new Float64Array(exports.memory.buffer, ptr, values.length).set(values);
  return ptr;
}

function applyWasmMetrics(messages, advanced) {
  const counts = new Map(), lengths = [];
  const exclude = excludeService;
  for (const m of messages) {
    if (m.sender && (!exclude || (m.sender !== 'System' && m.type !== 'service'))) counts.set(m.sender, (counts.get(m.sender)||0)+1);
    if (m.text) lengths.push([...m.text].length);
  }
  return loadWasmCore().then(wasm => {
    wasm.taa_reset(); const p1=wasmArray(wasm,[...counts.values()]); const gini=wasm.taa_gini(p1,counts.size);
    wasm.taa_reset(); const p2=wasmArray(wasm,lengths); const median=wasm.taa_quantile(p2,lengths.length,.5);
    wasm.taa_reset(); const p3=wasmArray(wasm,lengths); const p90=wasm.taa_quantile(p3,lengths.length,.9);
    advanced.participation.gini=gini; advanced.messageLength.median=median; advanced.messageLength.p90=p90;
    advanced.wasm={kernel:'stats_core.wasm',metrics:['gini','median','p90'],available:true};
    return advanced;
  }).catch(() => { advanced.wasm={kernel:'stats_core.wasm',available:false,fallback:'JavaScript'}; return advanced; });
}

self.onmessage = async (event) => {
  const msg = event.data || {};
  try {
    if (msg.type === 'start') {
      allMessages = [];
      currentMode = msg.mode || 'full';
      customTriggers = msg.customTriggers || [];
      minSample = msg.minSample || 20;
      excludeService = msg.excludeService !== false;
      self.postMessage({ type: 'ready' });
      return;
    }
    if (msg.type === 'chunk') {
      allMessages.push(...(msg.messages || []));
      self.postMessage({ type: 'chunk-ack', count: allMessages.length });
      return;
    }
    if (msg.type !== 'finish') return;
    const messages = allMessages;
    self.postMessage({ type: 'progress', stage: 1, label: 'ساخت مدل تعاملات و Replyها…' });
    if (currentMode === 'statsOnly') {
      let advanced = self.TAA_Analysis.computeAdvancedStats(messages, { excludeService });
      advanced = await applyWasmMetrics(messages, advanced);
      self.postMessage({ type: 'complete', data: { advanced, messageCount: messages.length } });
      allMessages = [];
      return;
    }
    const replyGraph = self.TAA_Analysis.buildReplyGraph(messages);
    self.postMessage({ type: 'progress', stage: 2, label: 'استخراج الگوهای محتوایی و واژگانی…' });
    const keywords = self.TAA_Analysis.extractKeywords(messages, { customTriggers, topN: 50 });
    self.postMessage({ type: 'progress', stage: 3, label: 'محاسبه ویژگی‌های مشارکت‌کنندگان…' });
    const profiles = self.TAA_Analysis.profileParticipants(messages, { minSample });
    const pair = self.TAA_Analysis.pairwiseStats(messages);
    const emoji = self.TAA_Analysis.emojiStats(messages);
    self.postMessage({ type: 'progress', stage: 4, label: 'محاسبه شاخص‌های آماری و شبکه‌ای…' });
    let advanced = self.TAA_Analysis.computeAdvancedStats(messages, { excludeService });
    advanced = await applyWasmMetrics(messages, advanced);
    let balance = null;
    if (pair.length === 2) {
      const [a,b] = pair;
      balance = { a:a.name, b:b.name, ratio:(a.n/(b.n||1)).toFixed(2), moreActive:a.n>=b.n?a.name:b.name, replyAsymmetry:{aReplies:a.replies,bReplies:b.replies} };
    }
    self.postMessage({ type: 'complete', data: { empty: !messages.length, messageCount: messages.length, replyGraph, keywords, profiles, pair, emoji, balance, advanced } });
    allMessages = [];
  } catch (error) {
    allMessages = [];
    self.postMessage({ type: 'error', error: error?.message || String(error) });
  }
};
