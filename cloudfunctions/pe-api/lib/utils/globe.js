/**
 * utils/globe.js —— 首页词汇星云球渲染器（正十二面体取点）
 *
 * 设计要点（design.md 4.10 / 5.42）：
 *   - 20 顶点做「球面取点」，透视投影，深度决定透明度与字号
 *   - 单词按初始视角的二维最远点选点，避免叠字
 *   - **不画几何外框**（v1.9.40 去掉十二面体棱线与放射线），改为星座连线：
 *     一条贯穿所有词的主链 + 若干短弦分叉，端点跟着单词一起浮动
 *   - 每个词独立相位做明显上下浮动（双频叠加，避免机械感）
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

/**
 * 二维最远点采样，保证初始视角下单词分散
 * @param {number} insetRight 右侧被悬浮入口占掉的宽度（px）：球心左移，词不会压到入口上
 */
function pickSpread(n, width, height, yaw, pitch, insetRight) {
  const R = Math.min(width, height) * RADIUS_RATIO;
  const cx = (width - (insetRight || 0)) / 2;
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
 * 星座连线（v1.9.40）
 *
 * 旧版是「中心放射 + 十二面体棱」，读起来像球体外框；新版只要「词与词之间的连线」：
 *   ① 主链：最近邻走一遍所有词，再用 2-opt 把绕远的长段拉直 —— 得到一条贯穿全部词的折线；
 *   ② 分叉：在词与词之间补若干条短弦（不闭合首尾，否则又变成一圈边框），
 *      形成星座常见的三角与环路。
 *
 * 拓扑在 3D 顶点空间一次算好，随球体一起旋转，因此转动时连线不会跳变。
 * @param {number[]} ids 选中的顶点下标
 */
function dist3(a, b) {
  const dx = a[0] - b[0];
  const dy = a[1] - b[1];
  const dz = a[2] - b[2];
  return Math.sqrt(dx * dx + dy * dy + dz * dz);
}

function buildLinks(ids) {
  const n = ids.length;
  if (n < 2) return { links: [], path: ids.slice() };
  const V = GEO.vertices;

  // ① 最近邻建链：从最靠左的词起步，链路方向更自然
  let start = 0;
  ids.forEach((v, i) => {
    if (V[v][0] < V[ids[start]][0]) start = i;
  });
  const path = [ids[start]];
  const rest = ids.filter((v, i) => i !== start);
  while (rest.length) {
    const cur = path[path.length - 1];
    let bi = 0;
    let bd = Infinity;
    rest.forEach((v, i) => {
      const d = dist3(V[cur], V[v]);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    path.push(rest.splice(bi, 1)[0]);
  }

  // ② 2-opt 拉直：开放路径，只反转中间段，首尾词保持不动
  for (let pass = 0; pass < 4; pass += 1) {
    let improved = false;
    for (let i = 0; i < path.length - 2; i += 1) {
      for (let j = i + 2; j < path.length; j += 1) {
        const a = V[path[i]];
        const b = V[path[i + 1]];
        const c = V[path[j]];
        const d = j + 1 < path.length ? V[path[j + 1]] : null;
        const before = dist3(a, b) + (d ? dist3(c, d) : 0);
        const after = dist3(a, c) + (d ? dist3(b, d) : 0);
        if (after + 1e-6 < before) {
          const seg = path.slice(i + 1, j + 1).reverse();
          path.splice.apply(path, [i + 1, seg.length].concat(seg));
          improved = true;
        }
      }
    }
    if (!improved) break;
  }

  const links = [];
  const seen = {};
  const key = (a, b) => (a < b ? a + '_' + b : b + '_' + a);
  const add = (a, b, branch) => {
    if (a === b) return false;
    const k = key(a, b);
    if (seen[k]) return false;
    seen[k] = 1;
    links.push({ a, b, branch: !!branch });
    return true;
  };

  for (let i = 0; i < path.length - 1; i += 1) add(path[i], path[i + 1], false);

  // ③ 分叉：短弦优先；不连首尾（否则整条链闭合成环，又像外框）
  const cand = [];
  for (let i = 0; i < path.length; i += 1) {
    for (let j = i + 2; j < path.length; j += 1) {
      if (i === 0 && j === path.length - 1) continue;
      const d = dist3(V[path[i]], V[path[j]]);
      if (d > 2.05) continue; // 只取「近邻环」上的短弦（1.24 棱长 / 2.0 次近），不横穿球心
      cand.push({ i, j, d });
    }
  }
  cand.sort((m, o) => m.d - o.d);
  const maxBranch = Math.max(1, Math.min(3, Math.round(path.length / 3)));
  let added = 0;
  cand.forEach((c) => {
    if (added >= maxBranch) return;
    if (add(path[c.i], path[c.j], true)) added += 1;
  });

  return { links, path };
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
  let links = [];
  let nodes = [];

  // 右侧悬浮入口占掉的宽度：画布仍是全宽，只把球心往左挪，避免词被入口压住
  const insetRight = opts.insetRight || 0;
  const cx = (width - insetRight) / 2;
  const cy = height / 2;
  const R = Math.min(width, height) * RADIUS_RATIO;

  function mount(list) {
    const arr = list || [];
    if (!arr.length) {
      words = [];
      links = [];
      return;
    }
    const slots = pickSpread(arr.length, width, height, (yaw * Math.PI) / 180, (pitch * Math.PI) / 180, insetRight);
    words = arr.slice(0, slots.length).map((w, i) => ({
      id: w.id,
      text: w.word,
      primary: !!w.primary || i < 2,
      vi: slots[i],
      phase: i * 1.9,
      // v1.9.40：浮动幅度与节奏都调大一档（周期约 3～5 秒，幅度 7～12.6px）
      speed: 1.3 + (i % 4) * 0.25,
      amp: 7 + (i % 3) * 2.8
    }));
    links = buildLinks(slots).links;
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

    // 单词位置：先算浮动后的坐标，连线端点跟着一起呼吸
    const list = words
      .map((w) => {
        const p = pts[w.vi];
        // 双频叠加：主频定节奏，慢频做轻微的「呼吸」，比单一正弦自然
        const drift = Math.sin(t * w.speed + w.phase) * w.amp
          + Math.sin(t * w.speed * 0.47 + w.phase * 1.7) * w.amp * 0.24;
        return Object.assign({}, w, {
          px: p.x,
          py: p.y + drift,
          depth: p.z,
          scale: p.s
        });
      })
      .sort((m, n) => m.depth - n.depth);

    nodes = list;
    const pos = {};
    list.forEach((it) => {
      pos[it.vi] = it;
    });

    // 星座连线：一条贯穿所有词的主链 + 若干分叉；越近越实，远了自动淡出
    links.forEach((e) => {
      const a = pos[e.a];
      const b = pos[e.b];
      if (!a || !b) return;
      const near = (1.75 - (a.depth + b.depth) / 2) / 3.4;
      const alpha = 0.07 + Math.max(0, Math.min(1, near)) * 0.18;
      ctx.beginPath();
      ctx.moveTo(a.px, a.py);
      ctx.lineTo(b.px, b.py);
      ctx.strokeStyle = 'rgba(201,100,66,' + alpha.toFixed(3) + ')';
      ctx.lineWidth = e.branch ? 1 : 1.3;
      ctx.stroke();
    });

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
    getLinks: () => links,
    getNodes: () => nodes,
    getHits: () => hits,
    setRotation: (y, p) => { yaw = y; pitch = p; }
  };
}

module.exports = { createGlobe, buildGeometry: () => GEO, buildLinks, project, pickSpread };
