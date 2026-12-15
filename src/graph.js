/**
 * 60fps Floating Force-Directed Canvas Social Graph
 * Supports 180+ nodes & 1,500+ edges smoothly with pan, zoom-to-cursor,
 * node dragging, hover ego-network highlight, and ambient floating physics.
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

    this.cam = { x: 0, y: 0, scale: 1 };
    this.floating = true;
    this.hovered = null;
    this.selected = null;
    this.searchTerm = '';
    this.dragNode = null;
    this.isPanning = false;
    this.lastMouse = { x: 0, y: 0 };
    this.rafId = null;
    this.time = 0;

    this._bindEvents();
  }

  setData(allEdges, { maxNodes = 90, minWeight = 1, excludeBots = true } = {}) {
    const filtered = allEdges.filter(e => e.weight >= minWeight && (!excludeBots || !e.hasBot));
    // Rank nodes by total weighted degree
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

    const oldPos = new Map(this.nodes.map(n => [n.id, { x: n.x, y: n.y, vx: n.vx, vy: n.vy }]));
    const maxDeg = Math.max(1, ...topNames.map(n => deg.get(n) || 1));

    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 540;
    const spread = Math.min(W, H) * 0.42;

    this.nodes = topNames.map((name, i) => {
      const prev = oldPos.get(name);
      const ang = (i / Math.max(1, topNames.length)) * Math.PI * 2;
      const rad = spread * (0.25 + 0.75 * Math.sqrt((i + 1) / Math.max(1, topNames.length)));
      const d = deg.get(name) || 1;
      return {
        id: name,
        deg: d,
        r: 7 + (Math.sqrt(d / maxDeg)) * 17,
        x: prev ? prev.x : Math.cos(ang) * rad,
        y: prev ? prev.y : Math.sin(ang) * rad,
        vx: prev ? prev.vx : 0,
        vy: prev ? prev.vy : 0,
        phase: (i * 1.618) % (Math.PI * 2),
      };
    });

    this.nodeMap = new Map(this.nodes.map(n => [n.id, n]));
    this.edges = [];
    this.adj = new Map();
    for (const n of this.nodes) this.adj.set(n.id, new Set());

    for (const e of filtered) {
      if (!keepSet.has(e.source) || !keepSet.has(e.target)) continue;
      const a = this.nodeMap.get(e.source);
      const b = this.nodeMap.get(e.target);
      if (!a || !b) continue;
      this.edges.push({ a, b, weight: e.weight });
      this.adj.get(a.id).add(b.id);
      this.adj.get(b.id).add(a.id);
    }

    this.maxWeight = Math.max(1, ...this.edges.map(e => e.weight));
    if (this.hudEl) {
      this.hudEl.textContent = `${this.nodes.length} گره • ${this.edges.length} یال تعاملی`;
    }
    this.start();
  }

  reheat() {
    for (const n of this.nodes) {
      n.vx += (Math.random() - 0.5) * 10;
      n.vy += (Math.random() - 0.5) * 10;
    }
  }

  resetView() {
    this.cam = { x: 0, y: 0, scale: 1 };
    this.selected = null;
  }

  setFloating(val) {
    this.floating = !!val;
  }

  setSearch(term) {
    this.searchTerm = (term || '').trim().toLowerCase();
    if (this.searchTerm) {
      const match = this.nodes.find(n => n.id.toLowerCase().includes(this.searchTerm));
      if (match) {
        this.selected = match;
        this.cam.x = -match.x * this.cam.scale;
        this.cam.y = -match.y * this.cam.scale;
        if (this.onSelectNode) this.onSelectNode(match.id);
      }
    }
  }

  screenToWorld(sx, sy) {
    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 540;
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
      if (dx * dx + dy * dy <= (n.r + 4) * (n.r + 4)) return n;
    }
    return null;
  }

  _bindEvents() {
    this.canvas.addEventListener('wheel', e => {
      e.preventDefault();
      const rect = this.canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left - rect.width / 2;
      const my = e.clientY - rect.top - rect.height / 2;
      const factor = 1 - e.deltaY * 0.0011;
      const nextScale = Math.min(4.5, Math.max(0.2, this.cam.scale * factor));
      const ratio = nextScale / this.cam.scale;
      this.cam.x = mx - (mx - this.cam.x) * ratio;
      this.cam.y = my - (my - this.cam.y) * ratio;
      this.cam.scale = nextScale;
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
        this.cam.x += e.clientX - this.lastMouse.x;
        this.cam.y += e.clientY - this.lastMouse.y;
        this.lastMouse = { x: e.clientX, y: e.clientY };
        return;
      }
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      if (sx >= 0 && sy >= 0 && sx <= rect.width && sy <= rect.height) {
        this.hovered = this.pickNode(sx, sy);
        this.canvas.style.cursor = this.hovered ? 'pointer' : 'grab';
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

  stepPhysics() {
    const N = this.nodes.length;
    if (!N) return;
    this.time += 0.018;

    const repulsion = 2400;
    const gravity = 0.018;
    const damping = 0.86;

    // Pairwise repulsion (O(N^2) for N<=180 is ~32k ops = <0.4ms per frame!)
    for (let i = 0; i < N; i++) {
      const a = this.nodes[i];
      // Center gravity + gentle floating drift
      a.vx += -a.x * gravity;
      a.vy += -a.y * gravity;
      if (this.floating) {
        a.vx += Math.sin(this.time + a.phase) * 0.06;
        a.vy += Math.cos(this.time * 0.9 + a.phase) * 0.06;
      }

      for (let j = i + 1; j < N; j++) {
        const b = this.nodes[j];
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dist2 = dx * dx + dy * dy + 25;
        const minDist = a.r + b.r + 14;
        if (dist2 < minDist * minDist * 3.5 || dist2 < 28000) {
          const f = repulsion / dist2;
          const dist = Math.sqrt(dist2);
          const fx = (dx / dist) * f;
          const fy = (dy / dist) * f;
          a.vx += fx; a.vy += fy;
          b.vx -= fx; b.vy -= fy;
        }
      }
    }

    // Spring attraction along edges
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      const dx = e.b.x - e.a.x;
      const dy = e.b.y - e.a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const ideal = 85 + 90 * (1 - e.weight / this.maxWeight);
      const k = 0.012 + (e.weight / this.maxWeight) * 0.035;
      const f = (dist - ideal) * k;
      const fx = (dx / dist) * f;
      const fy = (dy / dist) * f;
      e.a.vx += fx; e.a.vy += fy;
      e.b.vx -= fx; e.b.vy -= fy;
    }

    for (let i = 0; i < N; i++) {
      const n = this.nodes[i];
      if (n === this.dragNode) continue;
      n.vx *= damping;
      n.vy *= damping;
      n.x += Math.max(-14, Math.min(14, n.vx));
      n.y += Math.max(-14, Math.min(14, n.vy));
    }
  }

  draw() {
    const dpr = window.devicePixelRatio || 1;
    const W = this.canvas.clientWidth || 720;
    const H = this.canvas.clientHeight || 540;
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

    const focus = this.hovered || this.selected;
    const focusNeighbors = focus ? this.adj.get(focus.id) : null;

    // Draw Edges
    for (let i = 0; i < this.edges.length; i++) {
      const e = this.edges[i];
      const isHot = focus && (e.a.id === focus.id || e.b.id === focus.id);
      const alpha = focus ? (isHot ? 0.85 : 0.06) : (0.12 + (e.weight / this.maxWeight) * 0.48);
      ctx.beginPath();
      ctx.moveTo(e.a.x, e.a.y);
      ctx.lineTo(e.b.x, e.b.y);
      ctx.strokeStyle = isHot ? `rgba(56, 189, 248, ${alpha})` : `rgba(125, 211, 252, ${alpha})`;
      ctx.lineWidth = (isHot ? 1.4 : 0.7) + (e.weight / this.maxWeight) * 2.8;
      ctx.stroke();
    }

    // Draw Nodes
    const isLight = document.documentElement.dataset.theme === 'light';
    for (let i = 0; i < this.nodes.length; i++) {
      const n = this.nodes[i];
      const isMatch = this.searchTerm && n.id.toLowerCase().includes(this.searchTerm);
      const isFocus = focus && n.id === focus.id;
      const isNeighbor = focusNeighbors && focusNeighbors.has(n.id);
      const dim = focus && !isFocus && !isNeighbor;

      ctx.globalAlpha = dim ? 0.22 : 1;
      ctx.beginPath();
      ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
      ctx.fillStyle = isFocus || isMatch ? '#38bdf8' : (isNeighbor ? '#6366f1' : '#3b82f6');
      ctx.fill();
      ctx.lineWidth = isFocus || isMatch ? 3 : 1.5;
      ctx.strokeStyle = isFocus ? '#fff' : '#0f172a';
      ctx.stroke();

      // Label visibility: top nodes, hovered/selected, neighbors, or zoomed in
      if (!dim && (n.r > 13 || isFocus || isNeighbor || isMatch || this.cam.scale > 1.25)) {
        ctx.font = `600 ${Math.max(9, Math.min(13, 10.5 / Math.sqrt(this.cam.scale)))}px Vazirmatn, Segoe UI, sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillStyle = isLight ? '#0f172a' : '#e2e8f0';
        ctx.fillText(n.id.slice(0, 18), n.x, n.y + n.r + 13);
      }
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  start() {
    if (this.rafId) return;
    const loop = () => {
      if (this.nodes.length) {
        this.stepPhysics();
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
