/**
 * Silky-Smooth Force-Directed Canvas Social Graph
 * - Soft-core repulsion (zero explosive jumps)
 * - Alpha cooling + gentle ambient breathing
 * - Smoothly interpolated camera (zoom-to-cursor, pan, focus)
 * - Smooth per-node & per-edge opacity transitions
 * - Dignified obsidian/alabaster PhysLVR palette
 */
export class FloatingGraph {
  constructor(canvas, hudEl, onSelectNode) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.hudEl = hudEl;
    this.onSelectNode = onSelectNode;

    this.nodes = [];
    this.edges = [];
    this.nodeMap = new Map();
    this.adj = new Map();

    // Smooth camera (actual vs target)
    this.cam = { x: 0, y: 0, scale: 1 };
    this.targetCam = { x: 0, y: 0, scale: 1 };

    this.floating = true;
    this.alpha = 1; // Cooling factor (1 -> settles smoothly)
    this.hovered = null;
    this.selected = null;
    this.searchTerm = '';
    this.dragNode = null;
    this.isPanning = false;
    this.lastMouse = { x: 0, y: 0 };
    this.downPos = null;
    this.rafId = null;
    this.lastFrameTs = 0;
    this.time = 0;

    this._bindEvents();
  }

  setData(allEdges, { maxNodes = 90, minWeight = 1, excludeBots = true } = {}) {
    const filtered = allEdges.filter(e => e.weight >= minWeight && (!excludeBots || !e.hasBot));

    const deg = new Map();
    for (const e of filtered) {
      deg.set(e.source, (deg.get(e.source) || 0) + e.weight);
      deg.set(e.target, (deg.get(e.target) || 0) + e.weight);
    }

    const topNames = [...deg.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, maxNodes)
      .map(([n]) => n);
    const keepSet = new Set(topNames);

    const oldPos = new Map(this.nodes.map(n => [n.id, { x: n.x, y: n.y, vx: n.vx * 0.2, vy: n.vy * 0.2, opacity: n.opacity }]));
    const maxDeg = Math.max(1, ...topNames.map(n => deg.get(n) || 1));

    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 520;
    const spread = Math.min(W, H) * 0.36;

    this.nodes = topNames.map((name, i) => {
      const prev = oldPos.get(name);
      const goldenAngle = 2.399963229728653;
      const ang = i * goldenAngle;
      const rad = spread * Math.sqrt((i + 1) / Math.max(1, topNames.length));
      const d = deg.get(name) || 1;
      return {
        id: name,
        deg: d,
        r: 6.5 + Math.sqrt(d / maxDeg) * 15.5,
        x: prev ? prev.x : Math.cos(ang) * rad,
        y: prev ? prev.y : Math.sin(ang) * rad,
        vx: prev ? prev.vx : 0,
        vy: prev ? prev.vy : 0,
        opacity: prev ? prev.opacity : 1,
        phase: (i * 1.618) % (Math.PI * 2),
      };
    });

    this.nodeMap = new Map(this.nodes.map(n => [n.id, n]));
    this.edges = [];
    this.adj = new Map();
    for (const n of this.nodes) this.adj.set(n.id, new Set());

    for (const e of filtered) {
      if (!keepSet.has(e.source) || !keepSet.has(e.target)) continue;
      if (e.source === e.target) continue;
      const a = this.nodeMap.get(e.source);
      const b = this.nodeMap.get(e.target);
      if (!a || !b) continue;
      this.edges.push({ a, b, weight: e.weight, opacity: 0.25 });
      this.adj.get(a.id).add(b.id);
      this.adj.get(b.id).add(a.id);
    }

    this.maxWeight = Math.max(1, ...this.edges.map(e => e.weight));
    this.alpha = 0.85; // Smooth settle
    if (this.hudEl) {
      this.hudEl.textContent = `${this.nodes.length} گره · ${this.edges.length} پیوند`;
    }
    this.start();
  }

  reheat() {
    this.alpha = 0.9;
    for (const n of this.nodes) {
      n.vx += (Math.random() - 0.5) * 2.2;
      n.vy += (Math.random() - 0.5) * 2.2;
    }
  }

  resetView() {
    this.targetCam = { x: 0, y: 0, scale: 1 };
    this.selected = null;
  }

  setFloating(val) {
    this.floating = !!val;
    if (val) this.alpha = Math.max(this.alpha, 0.25);
  }

  setSearch(term) {
    this.searchTerm = (term || '').trim().toLowerCase();
    if (this.searchTerm) {
      const match = this.nodes.find(n => n.id.toLowerCase().includes(this.searchTerm));
      if (match) {
        this.selected = match;
        const scale = Math.max(this.targetCam.scale, 1.35);
        this.targetCam.scale = scale;
        this.targetCam.x = -match.x * scale;
        this.targetCam.y = -match.y * scale;
        if (this.onSelectNode) this.onSelectNode(match.id);
      }
    }
  }

  screenToWorld(sx, sy) {
    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 520;
    return {
      x: (sx - W / 2 - this.cam.x) / this.cam.scale,
      y: (sy - H / 2 - this.cam.y) / this.cam.scale,
    };
  }

  pickNode(sx, sy) {
    const w = this.screenToWorld(sx, sy);
    for (let i = this.nodes.length - 1; i >= 0; i--) {
      const n = this.nodes[i];
      const dx = w.x - n.x, dy = w.y - n.y;
      if (dx * dx + dy * dy <= (n.r + 6) * (n.r + 6)) return n;
    }
    return null;
  }

  _bindEvents() {
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      const factor = Math.exp(-e.deltaY * 0.0012);
      const nextScale = Math.min(4, Math.max(0.28, this.targetCam.scale * factor));
      const ratio = nextScale / this.targetCam.scale;
      this.targetCam.x = mx - (mx - this.targetCam.x) * ratio;
      this.targetCam.y = my - (my - this.targetCam.y) * ratio;
      this.targetCam.scale = nextScale;
    }, { passive: false });

    this.canvas.addEventListener('mousedown', e => {
      const rect = this.canvas.getBoundingClientRect();
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      this.lastMouse = { x: e.clientX, y: e.clientY };
      this.downPos = { x: e.clientX, y: e.clientY };
      const hit = this.pickNode(sx, sy);
      if (hit) {
        this.dragNode = hit;
        this.alpha = Math.max(this.alpha, 0.22);
      } else {
        this.isPanning = true;
      }
    });

    window.addEventListener('mousemove', e => {
      const rect = this.canvas.getBoundingClientRect();
      if (this.dragNode) {
        const dx = (e.clientX - this.lastMouse.x) / this.cam.scale;
        const dy = (e.clientY - this.lastMouse.y) / this.cam.scale;
        this.dragNode.x += dx;
        this.dragNode.y += dy;
        this.dragNode.vx = 0;
        this.dragNode.vy = 0;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        return;
      }
      if (this.isPanning) {
        const dx = e.clientX - this.lastMouse.x;
        const dy = e.clientY - this.lastMouse.y;
        this.targetCam.x += dx;
        this.targetCam.y += dy;
        this.cam.x += dx;
        this.cam.y += dy;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        return;
      }
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
        this.hovered = this.pickNode(sx, sy);
        this.canvas.style.cursor = this.hovered ? 'pointer' : 'grab';
      } else {
        this.hovered = null;
      }
    });

    window.addEventListener('mouseup', e => {
      if (this.dragNode && this.downPos) {
        const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
        if (moved < 5) {
          this.selected = this.dragNode;
          if (this.onSelectNode) this.onSelectNode(this.dragNode.id);
        }
      } else if (this.isPanning && this.downPos) {
        const moved = Math.hypot(e.clientX - this.downPos.x, e.clientY - this.downPos.y);
        if (moved < 4) this.selected = null;
      }
      this.dragNode = null;
      this.isPanning = false;
    });
  }

  stepPhysics(dt) {
    const N = this.nodes.length;
    if (!N) return;

    // Normalize dt to 60fps frames, clamped tightly to avoid jumps after tab switch
    const step = Math.min(1.5, Math.max(0.25, dt * 60));
    this.time += 0.01 * step;

    // Smooth camera easing
    const camEase = 1 - Math.pow(0.84, step);
    this.cam.x += (this.targetCam.x - this.cam.x) * camEase;
    this.cam.y += (this.targetCam.y - this.cam.y) * camEase;
    this.cam.scale += (this.targetCam.scale - this.cam.scale) * camEase;

    // Gentle cooling down to steady state
    this.alpha = Math.max(0.015, this.alpha * Math.pow(0.985, step));

    const repulsion = 1850;
    const gravity = 0.014;
    const damping = Math.pow(0.82, step); // Heavy silk damping (no jitter!)
    const maxStepSpeed = 4.2;

    // Soft-core pairwise repulsion
    for (let i = 0; i < N; i++) {
      const a = this.nodes[i];
      a.vx += (-a.x * gravity) * this.alpha * step;
      a.vy += (-a.y * gravity) * this.alpha * step;

      if (this.floating) {
        // Ultra-subtle ambient breathing
        a.vx += Math.sin(this.time * 0.9 + a.phase) * 0.012 * step;
        a.vy += Math.cos(this.time * 0.75 + a.phase) * 0.012 * step;
      }

      for (let j = i + 1; j < N; j++) {
        const b = this.nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        const distSqRaw = dx * dx + dy * dy;
        const dist2 = distSqRaw + 1600; // Soft core prevents explosive spikes!
        const minDist = a.r + b.r + 22;

        if (distSqRaw < 32000 || distSqRaw < minDist * minDist * 4) {
          const dist = Math.sqrt(dist2);
          let f = (repulsion / dist2) * this.alpha;
          // Gentle extra push if circles overlap
          const realDist = Math.sqrt(distSqRaw) || 1;
          if (realDist < minDist) {
            f += ((minDist - realDist) / minDist) * 0.45;
          }
          const fx = (dx / dist) * f * step;
          const fy = (dy / dist) * f * step;
          a.vx += fx; a.vy += fy;
          b.vx -= fx; b.vy -= fy;
        }
      }
    }

    // Soft spring attraction along edges
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal = 95 + 85 * (1 - e.weight / this.maxWeight);
      const k = (0.008 + (e.weight / this.maxWeight) * 0.018) * this.alpha;
      const f = (dist - ideal) * k * step;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      e.a.vx += fx; e.a.vy += fy;
      e.b.vx -= fx; e.b.vy -= fy;
    }

    // Clamp velocity & integrate smoothly
    for (let i = 0; i < N; i++) {
      const n = this.nodes[i];
      if (n === this.dragNode) continue;
      n.vx *= damping;
      n.vy *= damping;
      const speed = Math.hypot(n.vx, n.vy);
      if (speed > maxStepSpeed) {
        const s = maxStepSpeed / speed;
        n.vx *= s;
        n.vy *= s;
      }
      if (speed > 0.002) {
        n.x += n.vx * step;
        n.y += n.vy * step;
      }
    }
  }

  draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 520;
    if (this.canvas.width !== Math.floor(W * dpr) || this.canvas.height !== Math.floor(H * dpr)) {
      this.canvas.width = Math.floor(W * dpr);
      this.canvas.height = Math.floor(H * dpr);
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);

    ctx.save();
    ctx.translate(W / 2 + this.cam.x, H / 2 + this.cam.y);
    ctx.scale(this.cam.scale, this.cam.scale);

    const isLight = document.documentElement.dataset.theme === 'light';
    const focus = this.hovered || this.selected;
    const focusNeighbors = focus ? this.adj.get(focus.id) : null;

    // Draw Edges with smooth opacity lerp
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      const isHot = focus && (e.a.id === focus.id || e.b.id === focus.id);
      const targetAlpha = focus ? (isHot ? 0.68 : 0.035) : (0.1 + (e.weight / this.maxWeight) * 0.34);
      e.opacity += (targetAlpha - e.opacity) * 0.14;

      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
      ctx.strokeStyle = isHot
        ? (isLight ? `rgba(28, 32, 40, ${e.opacity})` : `rgba(236, 238, 242, ${e.opacity})`)
        : (isLight ? `rgba(80, 86, 98, ${e.opacity})` : `rgba(139, 149, 168, ${e.opacity})`);
      ctx.lineWidth = (isHot ? 1.3 : 0.65) + (e.weight / this.maxWeight) * 2.1;
      ctx.stroke();
    }

    // Draw Nodes with smooth opacity lerp
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const isMatch = this.searchTerm && n.id.toLowerCase().includes(this.searchTerm);
      const isFocus = focus && n.id === focus.id;
      const isNeighbor = focusNeighbors && focusNeighbors.has(n.id);
      const dim = focus && !isFocus && !isNeighbor;

      const targetOp = dim ? 0.16 : 1;
      n.opacity += (targetOp - n.opacity) * 0.14;

      ctx.globalAlpha = n.opacity;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      if (isFocus || isMatch) {
        ctx.fillStyle = isLight ? '#1c2028' : '#eceef2';
      } else if (isNeighbor) {
        ctx.fillStyle = isLight ? '#343a46' : '#9aa3b2';
      } else {
        ctx.fillStyle = isLight ? '#505662' : '#6c7280';
      }
      ctx.fill();

      ctx.lineWidth = isFocus || isMatch ? 2.2 : 1;
      ctx.strokeStyle = isFocus
        ? (isLight ? '#0c0d10' : '#ffffff')
        : (isLight ? '#f7f8fa' : '#0c0d10');
      ctx.stroke();

      if (!dim && (n.r > 12 || isFocus || isNeighbor || isMatch || this.cam.scale > 1.25)) {
        const fontSize = Math.max(9.5, Math.min(12.5, 10.5 / Math.sqrt(this.cam.scale)));
        ctx.font = `500 ${fontSize}px Vazirmatn, "Inter Tight", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = isLight ? '#16181d' : '#eceef2';
        ctx.fillText(n.id.slice(0, 18), n.x, n.y + n.r + 14);
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  start() {
    if (this.rafId) return;
    this.lastFrameTs = performance.now();
    const loop = (now) => {
      const dt = (now - this.lastFrameTs) / 1000;
      this.lastFrameTs = now;
      if (this.nodes.length) {
        this.stepPhysics(dt);
        this.draw();
      }
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  stop() {
    if (this.rafId) { cancelAnimationFrame(this.rafId); this.rafId = null; }
  }
}
