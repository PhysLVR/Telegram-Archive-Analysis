/**
 * Message-grounded analysis (no invented data).
 * - Participation
 * - Reply graph (who replies to whom)
 * - Keyword frequency (normalized Persian)
 * - Lightweight personality signals from linguistic features
 */

function getAllMessagesRaw() {
  const chat = window.TAA_DB.getChat();
  if (!chat || !window.TAA_DB) return [];
  // Pull via search with high limit
  const { rows } = window.TAA_DB.searchMessages({
    query: '',
    type: 'all',
    sender: '',
    sort: 'asc',
    limit: 2147483647,
    offset: 0,
  });
  return rows || [];
}

/**
 * Build id → message map and compute reply edges sender → targetSender
 */
function buildReplyGraph(messages) {
  const byId = new Map();
  for (const m of messages) {
    if (m.id != null) byId.set(String(m.id), m);
  }

  /** @type {Map<string, Map<string, number>>} fromSender -> toSender -> count */
  const edges = new Map();
  /** who received most replies */
  const received = new Map();
  /** who sent most replies */
  const sent = new Map();

  for (const m of messages) {
    if (!m.reply_to_id) continue;
    const target = byId.get(String(m.reply_to_id));
    if (!target || !target.sender || !m.sender) continue;
    if (target.sender === 'System' || m.sender === 'System') continue;

    if (!edges.has(m.sender)) edges.set(m.sender, new Map());
    const row = edges.get(m.sender);
    row.set(target.sender, (row.get(target.sender) || 0) + 1);

    sent.set(m.sender, (sent.get(m.sender) || 0) + 1);
    received.set(target.sender, (received.get(target.sender) || 0) + 1);
  }

  const topReceived = [...received.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  const topSent = [...sent.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);

  // Flatten top pairs
  const pairs = [];
  for (const [from, map] of edges) {
    for (const [to, count] of map) {
      pairs.push({ from, to, count });
    }
  }
  pairs.sort((a, b) => b.count - a.count);

  return { topReceived, topSent, topPairs: pairs.slice(0, 25), totalReplies: pairs.reduce((s, p) => s + p.count, 0) };
}

/**
 * Keyword ranking with Persian normalization + optional custom triggers
 */
function extractKeywords(messages, { topN = 40, customTriggers = [] } = {}) {
  const { tokenize, isStopword, normalizeKey } = window.TAA_Norm;
  const freq = new Map();

  for (const m of messages) {
    if (!m.text || m.type === 'service') continue;
    const tokens = tokenize(m.text);
    const seenInMsg = new Set();
    for (const t of tokens) {
      if (isStopword(t) || t.length < 2) continue;
      // count unique occurrence per message once for "document frequency" feel,
      // but also total frequency:
      freq.set(t, (freq.get(t) || 0) + 1);
      seenInMsg.add(t);
    }
  }

  const ranked = [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, topN)
    .map(([word, count]) => ({ word, count }));

  // Custom trigger hits (normalized contains)
  const triggers = [];
  const norms = customTriggers
    .map((t) => ({ raw: t, key: normalizeKey(t) }))
    .filter((t) => t.key.length >= 2);

  if (norms.length) {
    for (const { raw, key } of norms) {
      let hits = 0;
      const bySender = new Map();
      for (const m of messages) {
        if (!m.text) continue;
        const nt = normalizeKey(m.text);
        if (nt.includes(key)) {
          hits++;
          if (m.sender) bySender.set(m.sender, (bySender.get(m.sender) || 0) + 1);
        }
      }
      if (hits > 0) {
        triggers.push({
          term: raw,
          count: hits,
          topSenders: [...bySender.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5),
        });
      }
    }
    triggers.sort((a, b) => b.count - a.count);
  }

  return { ranked, triggers };
}

/**
 * Per-person linguistic features derived only from their messages.
 * Labels are descriptive of measured signals — not clinical claims.
 */
function calculateMTLD(tokens, threshold = 0.72) {
  if (!tokens.length) return 0;
  const pass = (sequence) => {
    let factors = 0, types = new Set(), count = 0;
    for (const token of sequence) {
      count++; types.add(token);
      if (count >= 10 && types.size / count <= threshold) {
        factors++; count = 0; types = new Set();
      }
    }
    const partial = count ? (1 - (types.size / count)) / (1 - threshold) : 0;
    return factors + partial;
  };
  const forward = pass(tokens), backward = pass([...tokens].reverse());
  const factors = (forward + backward) / 2;
  return factors ? tokens.length / factors : tokens.length;
}

function profileParticipants(messages, options = {}) {
  const bySender = new Map();
  let minSample = Math.max(5, Number(options.minSample) || 20);
  if (!options.minSample) { try { minSample = Math.max(5, Number(JSON.parse(localStorage.getItem('taa_preferences_v2') || '{}').minSample) || 20); } catch (_) {} }

  for (const m of messages) {
    if (!m.sender || m.sender === 'System' || m.sender === 'Unknown') continue;
    if (!bySender.has(m.sender)) {
      bySender.set(m.sender, {
        name: m.sender,
        messages: [],
        textMessages: 0,
        mediaMessages: 0,
        replyMessages: 0,
        forwardMessages: 0,
        linkMessages: 0,
        totalChars: 0,
        questionMarks: 0,
        exclamations: 0,
        hourHist: new Array(24).fill(0),
        timedMessages: 0,
      });
    }
    const p = bySender.get(m.sender);
    p.messages.push(m);

    const isMedia = ['photo', 'video', 'audio', 'voice', 'file', 'sticker', 'media'].includes(m.type);
    if (isMedia) p.mediaMessages++;
    if (m.text && m.type !== 'service') {
      p.textMessages++;
      p.totalChars += m.text.length;
      p.questionMarks += (m.text.match(/[?؟]/g) || []).length;
      p.exclamations += (m.text.match(/[!！]/g) || []).length;
    }
    if (m.reply_to_id) p.replyMessages++;
    if (m.forwarded_from) p.forwardMessages++;
    if ((m.links && m.links.length) || (m.links_json && m.links_json !== '[]')) p.linkMessages++;

    if (m.timestamp) {
      const h = new Date(m.timestamp).getHours();
      if (h >= 0 && h < 24) { p.hourHist[h]++; p.timedMessages++; }
    }
  }

  const profiles = [];
  for (const p of bySender.values()) {
    const n = p.messages.length;
    if (n === 0) continue;

    const avgLen = p.textMessages ? p.totalChars / p.textMessages : 0;
    const questionRate = p.textMessages ? p.questionMarks / p.textMessages : 0;
    const exclaimRate = p.textMessages ? p.exclamations / p.textMessages : 0;
    const mediaRate = n ? p.mediaMessages / n : 0;
    const replyRate = n ? p.replyMessages / n : 0;
    const linkRate = n ? p.linkMessages / n : 0;
    const forwardRate = n ? p.forwardMessages / n : 0;

    // Peak activity window
    let peakHour = p.timedMessages ? 0 : null;
    let peakVal = -1;
    for (let h = 0; h < 24; h++) {
      if (p.hourHist[h] > peakVal) {
        peakVal = p.hourHist[h];
        peakHour = h;
      }
    }
    const nightActivity = p.hourHist.slice(0, 5).reduce((a, b) => a + b, 0) + p.hourHist[23];
    const morningActivity = p.hourHist.slice(6, 11).reduce((a, b) => a + b, 0);
    const nightRatio = p.timedMessages ? nightActivity / p.timedMessages : 0;

    // Token diversity on sample of texts
    const { tokenize } = window.TAA_Norm;
    const allTokens = [];
    for (const m of p.messages) {
      if (!m.text) continue;
      allTokens.push(...tokenize(m.text));
    }
    const tokenTotal = allTokens.length;
    const diversity = calculateMTLD(allTokens);

    const signals = [];
    // Only attach labels when thresholds are clearly met (evidence-based)
    if (n >= minSample && avgLen >= 120) signals.push({ id: 'verbose', label: 'پیام‌های بلند', detail: `میانگین ${Math.round(avgLen)} کاراکتر` });
    if (n >= minSample && avgLen > 0 && avgLen <= 40 && p.textMessages >= minSample) signals.push({ id: 'concise', label: 'پیام‌های کوتاه', detail: `میانگین ${Math.round(avgLen)} کاراکتر` });
    if (p.textMessages >= minSample && questionRate >= 0.25) signals.push({ id: 'question_pattern', label: 'استفاده پرتکرار از پرسش', detail: `${Math.round(questionRate * 100)}٪ پیام‌ها شامل سوال` });
    if (p.textMessages >= minSample && exclaimRate >= 0.3) signals.push({ id: 'expressive', label: 'بیان تأکیدی', detail: `نسبت علامت تعجب ${exclaimRate.toFixed(2)}` });
    if (n >= minSample && mediaRate >= 0.4) signals.push({ id: 'media_heavy', label: 'رسانه‌محور', detail: `${Math.round(mediaRate * 100)}٪ پیام‌ها رسانه` });
    if (n >= minSample && replyRate >= 0.35) signals.push({ id: 'reply_heavy', label: 'الگوی ریپلای‌محور', detail: `${Math.round(replyRate * 100)}٪ ریپلای` });
    if (n >= minSample && linkRate >= 0.15) signals.push({ id: 'linker', label: 'اشتراک لینک', detail: `${Math.round(linkRate * 100)}٪ با لینک` });
    if (p.timedMessages >= minSample && nightRatio >= 0.35) signals.push({ id: 'night', label: 'فعال در ساعات شب', detail: `اوج حدود ساعت ${peakHour}` });
    if (p.timedMessages >= minSample && morningActivity / p.timedMessages >= 0.35) signals.push({ id: 'morning', label: 'فعال در صبح', detail: `اوج حدود ساعت ${peakHour}` });
    if (tokenTotal >= 100 && diversity >= 50) signals.push({ id: 'diverse', label: 'تنوع واژگانی بالاتر', detail: `MTLD حدود ${diversity.toFixed(1)}` });
    if (tokenTotal >= 100 && diversity > 0 && diversity <= 20) signals.push({ id: 'repetitive', label: 'واژگان تکراری‌تر', detail: `MTLD حدود ${diversity.toFixed(1)}` });

    profiles.push({
      name: p.name,
      messageCount: n,
      textMessages: p.textMessages,
      mediaMessages: p.mediaMessages,
      replyMessages: p.replyMessages,
      avgLen: Math.round(avgLen),
      questionRate,
      mediaRate,
      replyRate,
      peakHour,
      diversity,
      mtld: diversity,
      timedMessages: p.timedMessages,
      tokenCount: tokenTotal,
      signals,
      share: 0, // filled later
    });
  }

  const totalMsgs = profiles.reduce((s, x) => s + x.messageCount, 0) || 1;
  for (const pr of profiles) {
    pr.share = pr.messageCount / totalMsgs;
  }
  profiles.sort((a, b) => b.messageCount - a.messageCount);

  return profiles;
}

function pairwiseStats(messages) {
  const humans = {};
  for (const m of messages) {
    if (m.type === 'service' || !m.sender || m.sender === 'System') continue;
    if (!humans[m.sender]) humans[m.sender] = { name: m.sender, n: 0, chars: 0, media: 0, replies: 0, voices: 0 };
    const h = humans[m.sender];
    h.n++;
    if (m.text) h.chars += m.text.length;
    if (['photo','video','audio','voice','file','sticker','media'].includes(m.type)) h.media++;
    if (m.type === 'voice') h.voices++;
    if (m.reply_to_id) h.replies++;
  }
  const list = Object.values(humans).sort((a, b) => b.n - a.n);
  const total = list.reduce((s, x) => s + x.n, 0) || 1;
  return list.map((x) => ({
    ...x,
    share: x.n / total,
    avgChars: x.n ? Math.round(x.chars / Math.max(1, x.n - x.media)) : 0,
  }));
}

function emojiStats(messages) {
  const re = /\p{Extended_Pictographic}/gu;
  const freq = new Map();
  let msgsWith = 0;
  for (const m of messages) {
    if (!m.text) continue;
    const found = m.text.match(re);
    if (!found || !found.length) continue;
    msgsWith++;
    for (const e of found) freq.set(e, (freq.get(e) || 0) + 1);
  }
  const top = [...freq.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)
    .map(([emoji, count]) => ({ emoji, count }));
  return { msgsWith, top };
}


function quantile(values, q) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a,b)=>a-b);
  const pos = (sorted.length - 1) * q, base = Math.floor(pos), rest = pos - base;
  return sorted[base + 1] !== undefined ? sorted[base] + rest * (sorted[base + 1] - sorted[base]) : sorted[base];
}
function gini(values) {
  const a=values.filter(v=>v>=0).sort((x,y)=>x-y), n=a.length, sum=a.reduce((s,v)=>s+v,0);
  if(!n||!sum)return 0;
  let weighted=0; a.forEach((v,i)=>weighted+=(i+1)*v);
  return (2*weighted)/(n*sum)-(n+1)/n;
}
function entropy(counts) {
  const total=counts.reduce((s,v)=>s+v,0); if(!total)return 0;
  return -counts.reduce((s,v)=>v? s+(v/total)*Math.log2(v/total):s,0);
}
function computeAdvancedStats(messages, options = {}) {
  const excludeService = options.excludeService !== false;
  const human=messages.filter(m=>m.sender && (!excludeService || (m.sender !== 'System' && m.type !== 'service')));
  const senderCounts=new Map(), lengths=[], gaps=[], hours=new Array(24).fill(0), days=new Map();
  let prev=null, timed=0, validText=0, chars=0;
  for(const m of human){senderCounts.set(m.sender,(senderCounts.get(m.sender)||0)+1);if(m.text){const len=[...m.text].length;lengths.push(len);chars+=len;validText++;}if(m.timestamp){const t=new Date(m.timestamp).getTime();if(Number.isFinite(t)){timed++;hours[new Date(t).getHours()]++;const day=new Date(t).toISOString().slice(0,10);days.set(day,(days.get(day)||0)+1);if(prev!==null&&t>=prev)gaps.push((t-prev)/60000);prev=t;}}}
  const mean=lengths.length?lengths.reduce((a,b)=>a+b,0)/lengths.length:0;
  const variance=lengths.length?lengths.reduce((s,v)=>s+(v-mean)**2,0)/lengths.length:0;
  const gapMean=gaps.length?gaps.reduce((a,b)=>a+b,0)/gaps.length:0;
  const gapVar=gaps.length?gaps.reduce((s,v)=>s+(v-gapMean)**2,0)/gaps.length:0;
  const gapStd=Math.sqrt(gapVar), burstiness=gapStd+gapMean? (gapStd-gapMean)/(gapStd+gapMean):0;
  const vals=[...senderCounts.values()];
  const byHourEntropy=entropy(hours), maxHour=Math.max(...hours), peakHour=hours.indexOf(maxHour);
  const total=human.length||1;
  const topShare=vals.length?Math.max(...vals)/total:0;
  const dayValues=[...days.values()];
  const reciprocalPairs=(()=>{const ids=new Map();const byId=new Map(messages.map(m=>[String(m.id),m]));for(const m of messages){if(!m.reply_to_id)continue;const target=byId.get(String(m.reply_to_id));if(!target?.sender||!m.sender||target.sender===m.sender)continue;const k=[m.sender,target.sender].sort().join('\u0000');ids.set(k,(ids.get(k)||new Set()).add(`${m.sender}>${target.sender}`));}let pairs=0,recip=0;for(const set of ids.values()){pairs++;if(set.size>1)recip++;}return {pairs,reciprocal:recip,rate:pairs?recip/pairs:0};})();
  return {sample:{messages:human.length,textMessages:validText,timestamped:timed,days:days.size},participation:{gini:gini(vals),topContributorShare:topShare,entropy:entropy(vals),contributors:senderCounts.size},messageLength:{mean,median:quantile(lengths,.5),p90:quantile(lengths,.9),std:Math.sqrt(variance),cv:mean?Math.sqrt(variance)/mean:0},temporal:{meanGapMinutes:gapMean,medianGapMinutes:quantile(gaps,.5),burstiness,peakHour,hourEntropy:byHourEntropy,activeDays:days.size,meanMessagesPerActiveDay:days.size?human.length/days.size:0},network:{replyReciprocity:reciprocalPairs.rate,observedPairs:reciprocalPairs.pairs,reciprocalPairs:reciprocalPairs.reciprocal},messageMix:{textRate:human.length?validText/human.length:0,meanCharsPerText:validText?chars/validText:0}};
}

function runFullAnalysis(customTriggers = []) {
  const messages = getAllMessagesRaw();
  if (!messages.length) {
    return { empty: true };
  }

  const replyGraph = buildReplyGraph(messages);
  const keywords = extractKeywords(messages, { customTriggers, topN: 50 });
  const profiles = profileParticipants(messages);
  const pair = pairwiseStats(messages);
  const emoji = emojiStats(messages);

  // Simple balance for 2-person chats
  let balance = null;
  if (pair.length === 2) {
    const [a, b] = pair;
    balance = {
      a: a.name,
      b: b.name,
      ratio: (a.n / (b.n || 1)).toFixed(2),
      moreActive: a.n >= b.n ? a.name : b.name,
      replyAsymmetry: {
        aReplies: a.replies,
        bReplies: b.replies,
      },
    };
  }

  return {
    empty: false,
    messageCount: messages.length,
    replyGraph,
    keywords,
    profiles,
    pair,
    emoji,
    balance,
    advanced: computeAdvancedStats(messages),
  };
}

if (typeof window !== 'undefined') {
  window.TAA_Analysis = {
    runFullAnalysis,
    buildReplyGraph,
    extractKeywords,
    profileParticipants,
    calculateMTLD,
    pairwiseStats,
    emojiStats,
    computeAdvancedStats,
  };
}
