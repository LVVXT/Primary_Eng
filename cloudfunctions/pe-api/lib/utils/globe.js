/**
 * utils/globe.js —— 首页词汇星云球渲染器（正十二面体）
 *
 * 设计要点（design.md 4.10）：
 *   - 20 顶点 / 30 棱，透视投影，深度决定透明度与字号
 *   - 单词按初始视角的二维最远点选点，避免叠字
 *   - 每个词独立相位做小幅正弦浮动
 *   - 拖动改 yaw/pitch，松手后角速度衰减回自动自转
 *
 * 尺寸约定：调用方必须给出确定的 width/height（px）。画布不再依赖 CSS 百分比高度，
 * 避免自定义组件宿主高度为 auto 时解析成 0、画布静默变成 0×0。
 */

const PHI = (1 + Math.sqrt(5)) / 2;
const FOCAL = 4.4;
const RADIUS_RATIO = 0.24; // 顶点模长 1.732 × 最大透视 1.65 → 最大外扩 0.45×短边

function buildGeometry() {
  const p = PHI;
  const q = 1 / PHI;
  const vertices = [
    [1, 1, 1], [1, 1, -1], [1, -1, 1], [1, -1, -1],
    [-1, 1, 1], [-1, 1, -1], [-1, -1, 1], [-1, -1, -1],
    [0, q, p], [0, q, -p], [0, -q, p], [0, -q, -p],
    [q, p, 0], [q, -p, 0], [-q, p, 0], [-q, -p, 0],
    [p, 0, q], [p, 0, -q], [-p, 0, q], [-p, 0, -q]
  ];
  const edgeLen = 2 / PHI;
  const edges = [];
  for (let i = 0; i < vertices.length; i += 1) {
    for (let j = i + 1; j < vertices.length; j += 1) {
      const a = vertices[i];
      const b = vertices[j];
      const d = Math.sqrt(
        (a[0] - b[0]) * (a[0] - b[0]) +
        (a[1] - b[1]) * (a[1] - b[1]) +
        (a[2] - b[2]) * (a[2] - b[2])
      );
      if (Math.abs(d - edgeLen) < 1e-6) edges.push([i, j]);
    }
  }
  return { vertices, edges };
}

const GEO = buildGeometry();

function project(v, yaw, pitch, cx, cy, R) {
  const cyaw = Math.cos(yaw);
  const syaw = Math.sin(yaw);
  const x1 = v[0] * cyaw + v[2] * syaw;
  const z1 = -v[0] * syaw + v[2] * cyaw;
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  const y2 = v[1] * cp - z1 * sp;
  const z2 = v[1] * sp + z1 * cp;
  const persp = FOCAL / (FOCAL + z2);
  return { x: cx + x1 * R * persp, y: cy + y2 * R * persp, z: z2, s: persp };
}

/** 二维最远点采样，保证初始视角下单词分散 */
function pickSpread(n, width, height, yaw, pitch) {
  const R = Math.min(width, height) * RADIUS_RATIO;
  const cx = width / 2;
  const cy = height / 2;
  const pts = GEO.vertices.map((v, i) => ({ i, p: project(v, yaw, pitch, cx, cy, R) }));
  const chosen = [];
  let first = 0;
  let best = -1;
  pts.forEach((it) => {
    const d = Math.abs(it.p.x) + Math.abs(it.p.y);
    if (d > best) {
      best = d;
      first = it.i;
    }
  });
  chosen.push(first);
  while (chosen.length < n && chosen.length < pts.length) {
    let pick = -1;
    let bestScore = -1;
    pts.forEach((it) => {
      if (chosen.indexOf(it.i) >= 0) return;
      let min = Infinity;
      chosen.forEach((c) => {
        const o = pts.find((x) => x.i === c).p;
        const d = Math.sqrt((it.p.x - o.x) * (it.p.x - o.x) + (it.p.y - o.y) * (it.p.y - o.y));
        if (d < min) min = d;
      });
      if (min > bestScore) {
        bestScore = min;
        pick = it.i;
      }
    });
    if (pick < 0) break;
    chosen.push(pick);
  }
  return chosen;
}

/**
 * 创建渲染器
 * @param {{canvas:object,width:number,height:number,dpr:number,onSelect?:Function}} opts
 */
function createGlobe(opts) {
  const canvas = opts.canvas;
  const ctx = canvas.getContext('2d');
  const dpr = opts.dpr || 2;
  const width = opts.width;
  const height = opts.height;

  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
  try {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  } catch (e) {
    try {
      ctx.scale(dpr, dpr);
    } catch (e2) {
      /* 极端情况下保持 1:1，仍可绘制 */
    }
  }

  let yaw = -12;
  let pitch = -10;
  let velocity = 0.25;
  let running = false;
  let raf = null;
  let timer = null;
  let lastTs = 0;
  let dragging = false;
  let moved = 0;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let startTime = 0;
  let words = [];
  let hits = [];

  const cx = width / 2;
  const cy = height / 2;
  const R = Math.min(width, height) * RADIUS_RATIO;

  function mount(list) {
    const arr = list || [];
    if (!arr.length) {
      words = [];
      return;
    }
    const slots = pickSpread(arr.length, width, height, (yaw * Math.PI) / 180, (pitch * Math.PI) / 180);
    words = arr.slice(0, slots.length).map((w, i) => ({
      id: w.id,
      text: w.word,
      primary: !!w.primary || i < 2,
      vi: slots[i],
      phase: i * 1.9,
      speed: 0.55 + (i % 4) * 0.12,
      amp: 2.5 + (i % 3) * 1.4
    }));
  }

  function render(ts) {
    if (!width || !height) return;
    const dt = lastTs ? Math.min(48, ts - lastTs) : 16.7;
    lastTs = ts;
    const k = dt / 16.7;
    const t = ts / 1000;

    if (!dragging) {
      velocity *= Math.pow(0.92, k);
      if (Math.abs(velocity) < 0.25) velocity = 0.25;
      yaw += velocity * k;
    }

    const ya = (yaw * Math.PI) / 180;
    const pa = (pitch * Math.PI) / 180;
    const pts = GEO.vertices.map((v) => project(v, ya, pa, cx, cy, R));

    ctx.clearRect(0, 0, width, height);

    // 放射线（星状感）
    pts.forEach((p) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      ctx.lineTo(p.x, p.y);
      ctx.strokeStyle = 'rgba(201,100,66,' + Math.max(0.015, 0.06 - p.z * 0.02).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    // 棱
    GEO.edges.forEach((e) => {
      const a = pts[e[0]];
      const b = pts[e[1]];
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.strokeStyle = 'rgba(201,100,66,' + Math.max(0.05, 0.2 - ((a.z + b.z) / 2) * 0.07).toFixed(3) + ')';
      ctx.lineWidth = 1;
      ctx.stroke();
    });

    // 顶点
    pts.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 1.6 * p.s, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(201,100,66,' + Math.max(0.12, 0.42 - p.z * 0.12).toFixed(3) + ')';
      ctx.fill();
    });

    // 单词
    const list = words
      .map((w) => {
        const p = pts[w.vi];
        return Object.assign({}, w, {
          px: p.x,
          py: p.y + Math.sin(t * w.speed + w.phase) * w.amp,
          depth: p.z,
          scale: p.s
        });
      })
      .sort((m, n) => m.depth - n.depth);

    hits = [];
    // 词越多字号越小，保证 10 个词在球面上不叠字
    const density = words.length >= 9 ? 0.036 : words.length >= 7 ? 0.041 : 0.046;
    list.forEach((it) => {
      const near = (1.75 - it.depth) / 3.4;
      const alpha = 0.3 + Math.max(0, Math.min(1, near)) * 0.7;
      const size = Math.max(11, Math.min(16, Math.round(Math.min(width, height) * density * (0.88 + it.scale * 0.14))));
      ctx.font = (it.primary ? '700 ' : '600 ') + size + 'px -apple-system, "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = size >= 14 ? 4 : 3;
      ctx.strokeStyle = 'rgba(250,249,245,0.92)';
      if (ctx.strokeText) ctx.strokeText(it.text, it.px, it.py);
      ctx.fillStyle = it.primary
        ? 'rgba(201,100,66,' + Math.min(1, alpha + 0.05).toFixed(3) + ')'
        : 'rgba(92,87,78,' + alpha.toFixed(3) + ')';
      ctx.fillText(it.text, it.px, it.py);
      // 记录文字的包围盒：长单词的每个字都要能点中，只记中心点会漏掉两端
      let tw = 0;
      try {
        tw = ctx.measureText ? ctx.measureText(it.text).width : 0;
      } catch (e) {
        tw = 0;
      }
      if (!tw) tw = it.text.length * size * 0.62;
      hits.push({ id: it.id, x: it.px, y: it.py, w: tw, h: size, r: Math.max(tw / 2, size) });
    });
  }

  function start() {
    if (running) return;
    running = true;
    lastTs = 0;
    if (canvas.requestAnimationFrame) {
      const step = (ts) => {
        if (!running) return;
        raf = canvas.requestAnimationFrame(step);
        render(ts);
      };
      raf = canvas.requestAnimationFrame(step);
    } else {
      timer = setInterval(() => {
        if (running) render(Date.now());
      }, 33);
    }
  }

  function stop() {
    running = false;
    if (raf && canvas.cancelAnimationFrame) {
      try {
        canvas.cancelAnimationFrame(raf);
      } catch (e) {
        /* 忽略 */
      }
    }
    if (timer) {
      clearInterval(timer);
      timer = null;
    }
    raf = null;
  }

  function onTouchStart(e) {
    const t = (e.touches && e.touches[0]) || {};
    dragging = true;
    moved = 0;
    startX = t.x;
    startY = t.y;
    lastX = t.x;
    lastY = t.y;
    startTime = Date.now();
    velocity = 0;
  }

  function onTouchMove(e) {
    if (!dragging) return;
    const t = (e.touches && e.touches[0]) || {};
    const dx = t.x - lastX;
    const dy = t.y - lastY;
    lastX = t.x;
    lastY = t.y;
    moved += Math.abs(dx) + Math.abs(dy);
    yaw += dx * 0.42;
    pitch = Math.max(-40, Math.min(40, pitch - dy * 0.3));
    velocity = dx * 0.42;
  }

  function onTouchEnd() {
    // 只看位移判定拖动：按住了稍久但没移动，仍然算点击
    const wasDrag = moved > 12;
    dragging = false;
    if (wasDrag || !hits.length) return;

    const dist = (p) => Math.sqrt((p.x - startX) * (p.x - startX) + (p.y - startY) * (p.y - startY));
    const PAD = 8;

    // 第一轮：点落在文字包围盒内就算命中（同一个词的任意位置都生效）
    let best = null;
    let bestD = Infinity;
    hits.forEach((p) => {
      const dx = Math.abs(startX - p.x) - p.w / 2 - PAD;
      const dy = Math.abs(startY - p.y) - p.h / 2 - PAD;
      if (dx <= 0 && dy <= 0) {
        const d = dist(p);
        if (d < bestD) {
          bestD = d;
          best = p;
        }
      }
    });

    // 第二轮：没落在任何词框内，退回「最近词中心」，阈值随词长放宽
    if (!best) {
      hits.forEach((p) => {
        const d = dist(p);
        if (d <= (p.r || 30) + PAD && d < bestD) {
          bestD = d;
          best = p;
        }
      });
    }

    if (best && opts.onSelect) opts.onSelect(best.id);
  }

  mount(opts.words || []);

  return {
    mount,
    start,
    stop,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    render,
    size: { width, height },
    getWords: () => words,
    getHits: () => hits,
    setRotation: (y, p) => { yaw = y; pitch = p; }
  };
}

module.exports = { createGlobe, buildGeometry: () => GEO, project, pickSpread };
