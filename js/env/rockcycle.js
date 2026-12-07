// rockcycle.js: animated rock-cycle infographic (GEOL 101, Yosemite Valley).
// Self-contained ES module: no imports, no network, no own rAF or wall clock.
// All motion is a pure function of the accumulated dt handed to update().
//
//   const rc = createRockCycle(container);
//   rc.start();            // reset to the beginning of the draw-in
//   rc.update(dt);         // once per frame, dt in seconds
//   rc.setVisible(bool);   // show / hide the root element
//   rc.dispose();

const W = 1920, H = 1080;
const CX = 960, CY = 600, RX = 450, RY = 335;  // ring the five nodes sit on
const R = 62;                                   // node icon radius
const DRAW_IN = 7.0;                            // seconds until the hold loop begins
const LEG = 2.5;                                // comet seconds per leg
const TAU = Math.PI * 2;

const BG = '#050607';
const TEXT = [239, 233, 223];                   // #efe9df
const SERIF = '"Fraunces", Georgia, serif';
const SANS = '"Inter Tight", "Helvetica Neue", Arial, sans-serif';
const MONO = '"JetBrains Mono", Consolas, monospace';

// ---------------------------------------------------------------- helpers
const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const lerp = (a, b, t) => a + (b - a) * t;
const prog = (t, start, dur) => clamp01((t - start) / dur);
const smooth = (x) => x * x * (3 - 2 * x);
const easeOut = (x) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeOutBack = (x) => 1 + 2.1 * Math.pow(x - 1, 3) + 1.1 * Math.pow(x - 1, 2); // soft overshoot
const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function rng(seed) { // mulberry32, so textures are identical on every run
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let x = Math.imul(s ^ (s >>> 15), 1 | s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

// ---------------------------------------------------------------- content
const ringPoint = (deg) => ({
  x: CX + RX * Math.cos((deg * Math.PI) / 180),
  y: CY + RY * Math.sin((deg * Math.PI) / 180),
});

// tx/ty: text anchor. `at`: when the node pops during the draw-in.
const NODES = [
  { id: 'magma', title: 'Magma', color: [255, 122, 48], at: 0.4, ...ringPoint(-90),
    align: 'center', lines: ['Cooled slowly under the ancient volcanoes'] },
  { id: 'igneous', title: 'Igneous rock', color: [214, 205, 192], at: 1.7, ...ringPoint(-18),
    align: 'left', lines: ['El Capitan Granite', '(intrusive, coarse crystals)'] },
  { id: 'sediment', title: 'Sediment', color: [216, 185, 132], at: 3.0, ...ringPoint(54),
    align: 'left', lines: [] },
  { id: 'sedimentary', title: 'Sedimentary rock', color: [201, 147, 58], at: 4.3, ...ringPoint(126),
    align: 'right', lines: ['Valley-floor sand and silt', '→ would become sandstone/siltstone'] },
  { id: 'metamorphic', title: 'Metamorphic rock', color: [158, 122, 150], at: 5.6, ...ringPoint(198),
    align: 'right', lines: ['Mount Dana (old volcanic rock,', 'changed by heat & pressure)'] },
];

// bulge > 0 bows away from the ring centre, < 0 bows toward it.
// label: {x, y, align} for fixed labels, or {along, off} for a label that follows the arrow.
const ARROWS = [
  // main loop, in travel order
  { from: 0, to: 1, bulge: 45, at: 1.0, main: true, text: 'cooling & crystallization', label: { x: 1222, y: 318, align: 'left' } },
  { from: 1, to: 2, bulge: 45, at: 2.3, main: true, text: 'weathering & erosion', label: { x: 1374, y: 712, align: 'left' } },
  { from: 2, to: 3, bulge: 45, at: 3.6, main: true, text: 'deposition, compaction & cementation', label: { x: 960, y: 966, align: 'center' } },
  { from: 3, to: 4, bulge: 45, at: 4.9, main: true, text: 'heat & pressure', label: { x: 546, y: 712, align: 'right' } },
  { from: 4, to: 0, bulge: 45, at: 6.2, main: true, text: 'melting', label: { x: 698, y: 318, align: 'right' } },
  // secondary paths
  { from: 3, to: 2, bulge: -66, at: 4.7, main: false, text: 'weathering & erosion', label: { x: 960, y: 868, align: 'center' } },
  { from: 1, to: 4, bulge: -28, at: 6.0, main: false, text: 'heat & pressure', label: { x: 960, y: 508, align: 'center' } },
  { from: 4, to: 2, bulge: -22, at: 6.2, main: false, text: 'weathering & erosion', label: { along: 0.37, off: 14 } },
];
const ARROW_DUR = 0.8;

// Quadratic curve between two node centres, sampled with cumulative lengths.
function buildCurve(a, b, bulge) {
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  let nx = -dy / len, ny = dx / len;
  if (nx * (mx - CX) + ny * (my - CY) < 0) { nx = -nx; ny = -ny; } // make the normal point outward
  const cx = mx + nx * bulge * 2, cy = my + ny * bulge * 2;
  const N = 72, pts = [], cum = [0];
  for (let i = 0; i <= N; i++) {
    const t = i / N, u = 1 - t;
    pts.push({ x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y });
    if (i) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
  }
  return { pts, cum, length: cum[N] };
}

// Point (and travel angle) at distance d along a sampled curve.
function pointAt(curve, d) {
  const { pts, cum } = curve;
  d = Math.max(0, Math.min(curve.length, d));
  let i = 1;
  while (i < cum.length - 1 && cum[i] < d) i++;
  const f = (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1);
  const p = pts[i - 1], q = pts[i];
  return { x: lerp(p.x, q.x, f), y: lerp(p.y, q.y, f), ang: Math.atan2(q.y - p.y, q.x - p.x), i };
}

for (const a of ARROWS) {
  a.curve = buildCurve(NODES[a.from], NODES[a.to], a.bulge);
  a.d0 = R + 16;                    // visible stroke starts and ends clear of the icons
  a.d1 = a.curve.length - (R + 18);
}
const MAIN = ARROWS.filter((a) => a.main);

for (const n of NODES) { // text anchors beside (or above) each icon
  const block = n.lines.length ? 0 : 14;
  if (n.align === 'center') { n.tx = n.x; n.ty = n.y - R - 74; }
  else { n.tx = n.x + (n.align === 'left' ? R + 26 : -(R + 26)); n.ty = n.y - 14 + block; }
}

// ---------------------------------------------------------------- icon textures
// Static rock textures are painted once into offscreen canvases (2x supersampled).
const ICON_PX = (R * 2 + 4) * 2;

function makeIcon(paint) {
  const c = document.createElement('canvas');
  c.width = c.height = ICON_PX;
  const g = c.getContext('2d');
  g.scale(2, 2);
  g.translate(R + 2, R + 2);
  g.beginPath(); g.arc(0, 0, R, 0, TAU); g.clip();
  paint(g);
  const shade = g.createRadialGradient(-R * 0.3, -R * 0.35, R * 0.2, 0, 0, R * 1.05); // gentle roundness
  shade.addColorStop(0, 'rgba(255,255,255,0.10)');
  shade.addColorStop(0.6, 'rgba(0,0,0,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.45)');
  g.fillStyle = shade; g.fillRect(-R, -R, R * 2, R * 2);
  return c;
}

function blob(g, r, x, y, rad, sides, squash) { // small irregular polygon
  const rot = r() * TAU;
  g.beginPath();
  for (let i = 0; i < sides; i++) {
    const a = rot + (i / sides) * TAU, rr = rad * (0.65 + r() * 0.5);
    const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr * squash;
    if (i) g.lineTo(px, py); else g.moveTo(px, py);
  }
  g.closePath(); g.fill();
}

function paintGranite(g) { // salt-and-pepper speckle
  const r = rng(11);
  g.fillStyle = '#cfc7ba'; g.fillRect(-R, -R, R * 2, R * 2);
  const tones = ['#efe8dc', '#f6f1e8', '#b9b0a3', '#d9c6b4', '#a59d92'];
  for (let i = 0; i < 150; i++) {
    g.fillStyle = tones[(r() * tones.length) | 0];
    blob(g, r, (r() * 2 - 1) * R, (r() * 2 - 1) * R, 3 + r() * 5.5, 5 + ((r() * 3) | 0), 1);
  }
  for (let i = 0; i < 95; i++) {
    g.fillStyle = r() < 0.75 ? '#26231f' : '#4a433b';
    blob(g, r, (r() * 2 - 1) * R, (r() * 2 - 1) * R, 1.3 + r() * 2.9, 5, 0.6 + r() * 0.4);
  }
}

function paintGrains(g) { // loose sand grains, piled toward the bottom
  const r = rng(23);
  g.fillStyle = '#17120c'; g.fillRect(-R, -R, R * 2, R * 2);
  const tones = ['#d8b984', '#e6cc9c', '#c4a06a', '#b08a55', '#efdcb6', '#9c7a4c'];
  for (let i = 0; i < 210; i++) {
    const y = lerp(-R * 0.55, R, Math.pow(r(), 0.62));
    const spread = 0.45 + 0.55 * clamp01((y + R * 0.55) / (R * 0.9)); // pile narrows at the top
    const x = (r() * 2 - 1) * R * spread;
    g.fillStyle = tones[(r() * tones.length) | 0];
    g.beginPath();
    g.ellipse(x, y, 2 + r() * 3.4, 1.6 + r() * 2.4, r() * Math.PI, 0, TAU);
    g.fill();
  }
}

function paintStrata(g) { // flat ochre sedimentary layers
  const r = rng(37);
  const tones = ['#c9933a', '#a8742a', '#e0b866', '#8a5a22', '#d4a14a', '#b98434', '#6f4a1e', '#e8c987'];
  let y = -R, k = 0;
  while (y < R) {
    const h = 6 + r() * 13;
    g.fillStyle = tones[k++ % tones.length];
    g.beginPath(); g.moveTo(-R, y);
    for (let x = -R; x <= R; x += 8) g.lineTo(x, y + (r() - 0.5) * 1.6);
    g.lineTo(R, y + h + 2); g.lineTo(-R, y + h + 2); g.closePath(); g.fill();
    g.fillStyle = 'rgba(40,24,8,0.35)';
    for (let i = 0; i < 9; i++) g.fillRect((r() * 2 - 1) * R, y + r() * h, 1.4, 1.4);
    y += h;
  }
}

function paintFoliation(g) { // wavy, tilted metamorphic bands
  const r = rng(51);
  const tones = ['#7d6a8f', '#a0553e', '#4f4460', '#c08a6e', '#665676', '#8c4a3a', '#b9a2bd', '#3a3148'];
  g.rotate(-0.32);
  let y = -R * 1.5, k = 0;
  const ph = r() * TAU;
  const wave = (x, yy) => yy + Math.sin(x * 0.085 + ph + yy * 0.02) * 7 + Math.sin(x * 0.19 + yy * 0.05) * 2.5;
  while (y < R * 1.5) {
    const h = 4 + r() * 9;
    g.fillStyle = tones[k++ % tones.length];
    g.beginPath();
    for (let x = -R * 1.5; x <= R * 1.5; x += 4) g.lineTo(x, wave(x, y));
    for (let x = R * 1.5; x >= -R * 1.5; x -= 4) g.lineTo(x, wave(x, y + h + 1));
    g.closePath(); g.fill();
    y += h;
  }
}

// ---------------------------------------------------------------- module
export function createRockCycle(container) {
  const el = document.createElement('div');
  el.style.cssText = `position:absolute;inset:0;overflow:hidden;background:#000;`;
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;';
  el.appendChild(canvas);
  container.appendChild(el);
  const ctx = canvas.getContext('2d');

  const icons = {
    igneous: makeIcon(paintGranite), sediment: makeIcon(paintGrains),
    sedimentary: makeIcon(paintStrata), metamorphic: makeIcon(paintFoliation),
  };

  // Dust motes: fixed seeds, position is a pure function of time and wraps off-screen.
  const mr = rng(77);
  const motes = Array.from({ length: 46 }, () => ({
    x: mr() * (W + 80), y: mr() * (H + 80), vx: 4 + mr() * 9, vy: 3 + mr() * 7,
    r: 0.8 + mr() * 1.6, a: 0.05 + mr() * 0.13, ph: mr() * TAU, f: 0.25 + mr() * 0.5,
  }));

  // Ask the page's already-declared fonts to load for canvas use (no network of our own).
  try {
    if (document.fonts && document.fonts.load) {
      for (const f of [`500 40px ${SERIF}`, `500 24px ${SANS}`, `400 23px ${SANS}`, `500 19px ${MONO}`]) {
        document.fonts.load(f).catch(() => {});
      }
    }
  } catch (e) { /* fonts fall back */ }

  let t = 0, visible = true, dpr = 0, disposed = false;

  function fit() {
    const d = Math.min(2, Math.max(1, window.devicePixelRatio || 1));
    if (d === dpr) return;
    dpr = d;
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
  }

  function glow(x, y, rad, color, alpha) { // additive radial glow
    if (alpha <= 0.003) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, rgba(color, alpha));
    g.addColorStop(0.45, rgba(color, alpha * 0.32));
    g.addColorStop(1, rgba(color, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  function spacing(px) { if ('letterSpacing' in ctx) ctx.letterSpacing = px; }

  // Comet position at hold-time th (seconds since the draw-in finished).
  function cometAt(th) {
    const total = LEG * MAIN.length;
    const m = ((th % total) + total) % total;
    const leg = Math.floor(m / LEG) % MAIN.length;
    const u = m / LEG - leg;
    const eased = lerp(u, smooth(u), 0.45); // slows a little through each node
    const p = pointAt(MAIN[leg].curve, eased * MAIN[leg].curve.length);
    return { x: p.x, y: p.y, leg, u };
  }

  function drawMagma(n, s, light) {
    const pulse = 0.5 + 0.5 * Math.sin(t * TAU / 3.2);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    glow(n.x, n.y, R * (2.5 + 0.25 * pulse) * s, [255, 90, 31], (0.34 + 0.14 * pulse + 0.3 * light) * s);
    ctx.restore();
    ctx.save();
    ctx.translate(n.x, n.y); ctx.scale(s, s);
    ctx.beginPath();
    for (let i = 0; i <= 72; i++) { // slowly wobbling outline
      const a = (i / 72) * TAU;
      const rr = R * (0.93 + 0.035 * Math.sin(3 * a + t * 0.9) + 0.028 * Math.sin(5 * a - t * 0.7 + 1.3) + 0.012 * pulse);
      if (i) ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr); else ctx.moveTo(rr, 0);
    }
    ctx.closePath();
    const ox = Math.cos(t * 0.4) * 7, oy = Math.sin(t * 0.33) * 6 - 5;
    const g = ctx.createRadialGradient(ox, oy, 2, 0, 0, R);
    g.addColorStop(0, '#fff0c2');
    g.addColorStop(0.22, '#ffc766');
    g.addColorStop(0.5, '#ff8a2e');
    g.addColorStop(0.8, '#ff5a1f');
    g.addColorStop(1, '#9a2408');
    ctx.fillStyle = g; ctx.fill();
    ctx.clip();
    ctx.globalCompositeOperation = 'lighter';
    for (let k = 0; k < 3; k++) { // bright convection patches circling inside
      const a = t * (0.35 + k * 0.11) + k * 2.1, d = R * (0.3 + 0.14 * k);
      glow(Math.cos(a) * d, Math.sin(a * 1.2) * d, R * 0.55, [255, 179, 71], 0.3 + 0.12 * pulse);
    }
    ctx.restore();
  }

  function drawNode(n) {
    const p = prog(t, n.at, 0.7);
    if (p <= 0) return;
    const s = Math.max(0, easeOutBack(p));
    // light: pop flash during the draw-in, then the passing comet
    let light = (1 - p) * 0.9;
    if (n.id === 'magma') light = Math.max(light, 1 - prog(t, DRAW_IN - 0.15, 1.4)); // loop closes
    if (t >= DRAW_IN) {
      const c = cometAt(t - DRAW_IN);
      const d = Math.hypot(c.x - n.x, c.y - n.y);
      light = Math.max(light, Math.exp(-(d * d) / (150 * 150)));
    }
    n.light = light;
    const breathe = 0.5 + 0.5 * Math.sin(t * TAU / 6 + n.x * 0.004);

    if (n.id === 'magma') drawMagma(n, s, light);
    else {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      glow(n.x, n.y, R * 2.3 * s, n.color, (0.1 + 0.04 * breathe + 0.34 * light) * Math.min(1, p * 2));
      ctx.restore();
      const size = (R * 2 + 4) * s * (1 + 0.035 * light);
      ctx.globalAlpha = Math.min(1, p * 2.5);
      ctx.drawImage(icons[n.id], n.x - size / 2, n.y - size / 2, size, size);
      ctx.globalAlpha = 1;
      ctx.beginPath(); ctx.arc(n.x, n.y, R * s * (1 + 0.035 * light), 0, TAU);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = rgba(n.color, 0.5 + 0.5 * light);
      ctx.stroke();
    }

    // title and Yosemite example, fading and sliding in just after the pop
    const tp = easeOut(prog(t, n.at + 0.18, 0.7));
    if (tp <= 0) return;
    const slide = (1 - tp) * 12;
    const dx = n.align === 'left' ? -slide : n.align === 'right' ? slide : 0;
    const dy = n.align === 'center' ? slide : 0;
    ctx.textAlign = n.align; ctx.textBaseline = 'alphabetic';
    spacing('0px');
    ctx.font = `500 40px ${SERIF}`;
    ctx.fillStyle = rgba(TEXT, tp * (0.9 + 0.1 * light));
    ctx.fillText(n.title, n.tx + dx, n.ty + dy);
    ctx.font = `400 23px ${SANS}`;
    spacing('0.2px');
    ctx.fillStyle = rgba(TEXT, tp * (0.62 + 0.18 * light));
    n.lines.forEach((line, i) => ctx.fillText(line, n.tx + dx, n.ty + dy + 36 + i * 30));
  }

  function drawArrow(a) {
    const p = easeInOut(prog(t, a.at, ARROW_DUR));
    if (p > 0) {
      const from = NODES[a.from], to = NODES[a.to], c = a.curve;
      // lit while the comet is travelling this leg
      let light = 1 - prog(t, a.at + ARROW_DUR, 0.9);
      if (a.main && t >= DRAW_IN) {
        const cm = cometAt(t - DRAW_IN);
        if (MAIN[cm.leg] === a) light = Math.max(light, Math.pow(Math.sin(Math.PI * cm.u), 0.7));
      }
      const end = lerp(a.d0, a.d1, p);
      const tip = pointAt(c, end);
      ctx.beginPath();
      const s0 = pointAt(c, a.d0);
      ctx.moveTo(s0.x, s0.y);
      for (let i = s0.i; i < tip.i; i++) ctx.lineTo(c.pts[i].x, c.pts[i].y);
      ctx.lineTo(tip.x, tip.y);
      const base = a.main ? 0.62 : 0.36;
      const grad = ctx.createLinearGradient(from.x, from.y, to.x, to.y);
      const alpha = base + (1 - base) * 0.85 * light;
      grad.addColorStop(0, rgba(from.color, alpha));
      grad.addColorStop(1, rgba(to.color, alpha));
      ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.strokeStyle = grad;
      ctx.save(); // soft glow pass under the thin stroke
      ctx.globalCompositeOperation = 'lighter';
      ctx.globalAlpha = (a.main ? 0.13 : 0.07) + 0.2 * light;
      ctx.lineWidth = 7; ctx.stroke();
      ctx.restore();
      ctx.lineWidth = a.main ? 2 : 1.5;
      ctx.stroke();
      // arrowhead rides the tip of the stroke
      const hs = (a.main ? 13 : 11) * Math.min(1, p * 5);
      ctx.beginPath();
      ctx.moveTo(tip.x - Math.cos(tip.ang - 0.44) * hs, tip.y - Math.sin(tip.ang - 0.44) * hs);
      ctx.lineTo(tip.x, tip.y);
      ctx.lineTo(tip.x - Math.cos(tip.ang + 0.44) * hs, tip.y - Math.sin(tip.ang + 0.44) * hs);
      ctx.strokeStyle = rgba(to.color, alpha);
      ctx.stroke();
      a.light = light;
    }

    // process label
    const lp = easeOut(prog(t, a.at + 0.3, 0.7));
    if (lp <= 0) return;
    const l = a.label, light = a.light || 0;
    ctx.font = a.main ? `500 24px ${SANS}` : `400 22px ${SANS}`;
    spacing('0.4px');
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = rgba(TEXT, lp * ((a.main ? 0.8 : 0.56) + 0.2 * light));
    if (l.along !== undefined) { // label set along the arrow
      const q = pointAt(a.curve, a.curve.length * l.along);
      ctx.save();
      ctx.translate(q.x, q.y); ctx.rotate(q.ang);
      ctx.textAlign = 'center';
      ctx.fillText(a.text, (1 - lp) * -12, -l.off);
      ctx.restore();
    } else {
      ctx.textAlign = l.align;
      ctx.fillText(a.text, l.x, l.y + (1 - lp) * 10);
    }
  }

  function drawComet() {
    if (t < DRAW_IN) return;
    const th = t - DRAW_IN;
    const fadeIn = clamp01(th / 0.6);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const TRAIL = 26;
    for (let k = TRAIL; k >= 1; k--) { // tail: earlier positions on the same path
      const tk = th - k * 0.02;
      if (tk < 0) continue;
      const q = cometAt(tk), f = 1 - k / TRAIL;
      ctx.fillStyle = `rgba(255,190,120,${0.3 * f * f * fadeIn})`;
      ctx.beginPath(); ctx.arc(q.x, q.y, 1 + 3.2 * f, 0, TAU); ctx.fill();
    }
    const c = cometAt(th);
    glow(c.x, c.y, 54, [255, 170, 90], 0.42 * fadeIn);
    glow(c.x, c.y, 15, [255, 240, 215], 0.95 * fadeIn);
    ctx.fillStyle = `rgba(255,250,240,${fadeIn})`;
    ctx.beginPath(); ctx.arc(c.x, c.y, 3.2, 0, TAU); ctx.fill();
    ctx.restore();
  }

  function drawAmbient(fade) {
    // breathing glow behind the ring
    const b = 0.5 + 0.5 * Math.sin(t * TAU / 7);
    const g = ctx.createRadialGradient(CX, CY - 20, 0, CX, CY - 20, 760);
    g.addColorStop(0, `rgba(255,150,80,${0.05 + 0.025 * b})`);
    g.addColorStop(0.5, `rgba(150,110,130,${0.022 + 0.012 * b})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // dust motes drifting up and to the right
    for (const m of motes) {
      const x = ((m.x + m.vx * t + Math.sin(t * m.f + m.ph) * 10) % (W + 80)) - 40;
      const y = (((m.y - m.vy * t) % (H + 80)) + (H + 80)) % (H + 80) - 40;
      const tw = 0.6 + 0.4 * Math.sin(t * m.f * 1.7 + m.ph * 2);
      ctx.fillStyle = `rgba(239,225,200,${m.a * tw * fade})`;
      ctx.beginPath(); ctx.arc(x, y, m.r, 0, TAU); ctx.fill();
    }
  }

  function drawHeader() {
    const p = easeOut(prog(t, 0.25, 0.9));
    if (p <= 0) return;
    const dx = (1 - p) * -14;
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    ctx.font = `400 44px ${SERIF}`;
    spacing('0px');
    ctx.fillStyle = rgba(TEXT, 0.95 * p);
    ctx.fillText('The Rock Cycle', 90 + dx, 134);
    ctx.fillStyle = rgba(TEXT, 0.28 * p);
    ctx.fillRect(92 + dx, 152, 64 * p, 1.5);
  }

  function render() {
    if (disposed || !visible) return;
    fit();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = BG; ctx.fillRect(0, 0, W, H);
    const fade = smooth(prog(t, 0, 0.9));
    drawAmbient(fade);
    drawHeader();
    for (const a of ARROWS) if (!a.main) drawArrow(a);
    for (const a of ARROWS) if (a.main) drawArrow(a);
    for (const n of NODES) drawNode(n);
    drawComet();
    if (fade < 1) { // fade up from pure black
      ctx.fillStyle = `rgba(0,0,0,${1 - fade})`;
      ctx.fillRect(0, 0, W, H);
    }
  }

  return {
    el,
    start() {
      t = 0;
      for (const a of ARROWS) a.light = 0;
      render();
    },
    update(dt) {
      if (disposed) return;
      if (dt > 0 && isFinite(dt)) t += dt;
      render();
    },
    setVisible(v) {
      visible = !!v;
      el.style.display = visible ? 'block' : 'none';
      if (visible) render();
    },
    dispose() {
      disposed = true;
      if (el.parentNode) el.parentNode.removeChild(el);
    },
  };
}
