// Ice Age glaciers: a valley-glacier system (Merced trunk + Tenaya, Yosemite Creek, Illilouette and
// Bridalveil tributaries) whose surface is baked once on the CPU from smoothed flow lines, then cut
// against the CURRENT geologic terrain on the GPU (thickness = iceSurface - terrainHeight), so it stays
// right while the valley morphs from V (stage 4) to U (stage 5).
//
// reads: geo.ice, geo.stage (via terrain.uniforms.uStage), geo.section, env.* (uSimTime drives the flow)
// draws: (1) the glacier surface, (2) the ice part of the cross-section cap on the geo.section plane.
import { TERRAIN_GLSL } from '../engine/terrain.js';

// ---------------------------------------------------------------- flow lines (local metres)
// Tributary lines were traced down today's drainage; the trunk is the Merced line from data/river.json.
const HEAD_MERCED = [[17000, 2700], [16700, 2389], [16383, 1888], [15836, 1689], [15091, 1198], [14549, 1151], [13985, 1356]];
const YOSEMITE_CREEK = [[5223, 8708], [5071, 8527], [4951, 8319], [4869, 8094], [4768, 7877], [4667, 7660], [4646, 7422], [4625, 7184],
  [4667, 6948], [4688, 6709], [4789, 6493], [4809, 6255], [4982, 6110], [5136, 5956], [5295, 5822], [5459, 5658], [5596, 5462],
  [5677, 5240], [5795, 5036], [5896, 4819], [5917, 4581], [5896, 4343], [5835, 4112], [5855, 3873], [5876, 3642]];
const BRIDALVEIL = [[4923, -3708], [4733, -3575], [4497, -3617], [4271, -3699], [4040, -3679], [4060, -3448], [4021, -3226],
  [3884, -3030], [3653, -2968], [3516, -2772], [3371, -2599], [3187, -2445], [2991, -2308], [2807, -2154], [2654, -2000],
  [2541, -1804], [2345, -1667], [2181, -1503], [2119, -1272], [2018, -1056], [1900, -851], [1731, -682], [1649, -457], [1512, -261], [1392, -53]];
const ILLILOUETTE = [[11382, -4479], [11201, -4327], [10996, -4209], [10815, -4057], [10697, -3852], [10545, -3671], [10314, -3610],
  [10081, -3568], [9936, -3396], [9854, -3170], [9637, -3069], [9484, -2915], [9463, -2677], [9421, -2441], [9359, -2210],
  [9297, -1979], [9256, -1743], [9194, -1512], [9057, -1316], [8995, -1085], [8953, -848], [8872, -626], [8893, -395], [8994, -179],
  [9095, 38], [9177, 263], [9218, 496]];
// trunk surface anchors: [x, y, surface elevation at full ice]; snout at Bridalveil Meadow (x ~ 1000)
const TRUNK_ANCHORS = [[17000, 2700, 2460], [15500, 1500, 2420], [13850, 1615, 2380], [11705, 751, 2300], [10265, 846, 2220],
  [9212, 1905, 2150], [7235, 2867, 1990], [5105, 2003, 1810], [2947, 964, 1630], [2255, 655, 1555], [1535, 481, 1400],
  [1000, 330, 1175], [650, 300, 1040]];
const SNOUT_X = 650;
const RECT = [-200, -5200, 17400, 9300];       // bake + mesh rectangle (x0, y0, x1, y1)
const STEP = 120;                              // flow-line sample spacing (m)

const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

function resample(pts, step) {
  const out = [pts[0].slice()]; let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], L = Math.hypot(b[0] - a[0], b[1] - a[1]); let t = step - carry;
    while (t <= L) { out.push([a[0] + (b[0] - a[0]) * t / L, a[1] + (b[1] - a[1]) * t / L]); t += step; }
    carry = L - (t - step);
  }
  return out;
}
function smoothLine(pts, passes) {
  let p = pts;
  for (let k = 0; k < passes; k++) {
    const q = p.map(v => v.slice());
    for (let i = 1; i < p.length - 1; i++) { q[i][0] = (p[i - 1][0] + 2 * p[i][0] + p[i + 1][0]) / 4; q[i][1] = (p[i - 1][1] + 2 * p[i][1] + p[i + 1][1]) / 4; }
    p = q;
  }
  return p;
}
function smoothArr(a, passes) {
  let p = Float32Array.from(a);
  for (let k = 0; k < passes; k++) { const q = p.slice(); for (let i = 1; i < p.length - 1; i++) q[i] = (p[i - 1] + 2 * p[i] + p[i + 1]) / 4; p = q; }
  return p;
}

// build one flow line: positions, tangents, arc length, thalweg bed at stage 4 (V) and 5 (U)
function buildLine(terrain, raw, W, smoothPasses) {
  const pts = resample(smoothLine(resample(raw, STEP), smoothPasses), STEP);
  const n = pts.length, s = new Float32Array(n), tx = new Float32Array(n), ty = new Float32Array(n);
  let bedU = new Float32Array(n), bedV = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    tx[i] = (b[0] - a[0]) / l; ty[i] = (b[1] - a[1]) / l;
    if (i) s[i] = s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    let u = 1e9, v = 1e9;                       // the smoothed line wanders off the thalweg: take the lowest bed nearby
    for (let k = -3; k <= 3; k++) {
      const x = pts[i][0] - ty[i] * k * 110, y = pts[i][1] + tx[i] * k * 110;
      u = Math.min(u, terrain.heightAt(x, y, 5)); v = Math.min(v, terrain.heightAt(x, y, 4));
    }
    bedU[i] = u; bedV[i] = v;
  }
  bedU = smoothArr(bedU, 2); bedV = smoothArr(bedV, 2);
  return { pts, n, s, tx, ty, bedU, bedV, W, L: s[n - 1] };
}
const nearestIdx = (g, x, y) => { let b = 0, bd = 1e30; for (let i = 0; i < g.n; i++) { const d = (g.pts[i][0] - x) ** 2 + (g.pts[i][1] - y) ** 2; if (d < bd) { bd = d; b = i; } } return b; };

function bake(ctx, river) {
  const terrain = ctx.terrain;
  // ---- trunk (Merced): Little Yosemite -> Happy Isles -> valley -> snout
  const mer = river.merced.filter(p => p[0] >= SNOUT_X && p[0] <= 13850).map(p => [p[0], p[1]]);
  const cut = mer.findIndex(p => p[0] < SNOUT_X + 60); if (cut > 0) mer.length = cut;
  const trunk = buildLine(terrain, HEAD_MERCED.concat(mer), null, 14);
  const N = trunk.n; trunk.W = new Float32Array(N); trunk.SU = new Float32Array(N); trunk.SV = new Float32Array(N); trunk.a = new Float32Array(N); trunk.sG = trunk.s; trunk.tmax = new Float32Array(N).fill(3000);
  { // anchor interpolation along arc length
    const idx = TRUNK_ANCHORS.map(a => nearestIdx(trunk, a[0], a[1])); idx[0] = 0; idx[idx.length - 1] = N - 1;
    let anchor = new Float32Array(N);
    for (let k = 0; k < idx.length - 1; k++) for (let i = idx[k]; i <= idx[k + 1]; i++) {
      const t = (i - idx[k]) / Math.max(idx[k + 1] - idx[k], 1); anchor[i] = TRUNK_ANCHORS[k][2] + (TRUNK_ANCHORS[k + 1][2] - TRUNK_ANCHORS[k][2]) * t;
    }
    anchor = smoothArr(anchor, 6);
    for (let i = 0; i < N; i++) {
      const s = trunk.s[i], L = trunk.L;
      const thk = 140 * sm(2500, 6000, L - s);                 // minimum cover over the bed, none near the snout
      const head = sm(-300, 1600, s);                          // thin out at the up-valley edge of the model
      trunk.SU[i] = trunk.bedU[i] + (Math.max(anchor[i], trunk.bedU[i] + thk) - trunk.bedU[i]) * head;
      trunk.SV[i] = trunk.bedV[i] + (Math.max(anchor[i], trunk.bedV[i] + thk) - trunk.bedV[i]) * head;
      trunk.W[i] = 1500 + 250 * sm(9000, 5000, trunk.pts[i][0]);
      trunk.a[i] = Math.pow(s / L, 1.5);                       // the valley reach gets most of the advance
    }
    trunk.anchor = anchor;
    trunk.SU = smoothArr(trunk.SU, 3); trunk.SV = smoothArr(trunk.SV, 3);
  }
  // ---- tributaries: surface = a minimum cover over their own (hanging) bed, concordant with the trunk at the mouth
  const mkTrib = (raw, W, thick, slope, passes = 6, tmax = 3000) => {
    const g = buildLine(terrain, raw, null, passes), n = g.n, end = g.pts[n - 1];
    const j = nearestIdx(trunk, end[0], end[1]), Sj = trunk.anchor[j], sJ = trunk.s[j], aJ = trunk.a[j];
    g.W = new Float32Array(n).fill(W); g.SU = new Float32Array(n); g.SV = new Float32Array(n); g.a = new Float32Array(n); g.sG = new Float32Array(n); g.tmax = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const up = g.L - g.s[i], head = sm(-200, 1300, g.s[i]), lvl = Sj + slope * up;
      g.SU[i] = g.bedU[i] + (Math.max(g.bedU[i] + thick, lvl) - g.bedU[i]) * head;
      g.SV[i] = g.bedV[i] + (Math.max(g.bedV[i] + thick, lvl) - g.bedV[i]) * head;
      g.sG[i] = sJ - up;                          // flow coordinate continues into the trunk's
      g.a[i] = aJ * Math.pow(g.s[i] / g.L, 0.8);  // the tributary is full when the trunk front passes its mouth
      g.tmax[i] = tmax + (3000 - tmax) * sm(700, 100, up);   // hanging ice drapes its bed; free to thicken at the mouth
    }
    g.SU = smoothArr(g.SU, 3); g.SV = smoothArr(g.SV, 3); g.jS = sJ; g.jIdx = j;
    return g;
  };
  const tenaya = mkTrib(river.tenaya.map(p => [p[0], p[1]]), 1350, 150, 0.024, 10);
  const ycreek = mkTrib(YOSEMITE_CREEK, 750, 115, 0.02, 6, 240);
  const illi = mkTrib(ILLILOUETTE, 950, 120, 0.02, 6, 420);
  const bveil = mkTrib(BRIDALVEIL, 700, 100, 0.02, 6, 220);
  const lines = [trunk, tenaya, ycreek, illi, bveil];

  // ---- crevasse intensity per sample: where the bed (or the ice surface) steepens
  for (const g of lines) {
    g.crev = new Float32Array(g.n);
    for (let i = 0; i < g.n; i++) {
      const a = Math.max(i - 2, 0), b = Math.min(i + 2, g.n - 1), ds = Math.max(g.s[b] - g.s[a], 1);
      const bs = (g.bedU[a] - g.bedU[b]) / ds, ss = (g.SU[a] - g.SU[b]) / ds;
      g.crev[i] = Math.max(sm(.10, .30, bs), sm(.085, .2, ss));
    }
    g.crev = smoothArr(g.crev, 2);
  }

  // ---- flatten to one point list
  let M = 0; for (const g of lines) M += g.n;
  const PX = new Float32Array(M), PY = new Float32Array(M), TX = new Float32Array(M), TY = new Float32Array(M);
  const aSU = new Float32Array(M), aSV = new Float32Array(M), aBed = new Float32Array(M), aA = new Float32Array(M), aS = new Float32Array(M), aW = new Float32Array(M), aC = new Float32Array(M), aT = new Float32Array(M);
  let m = 0;
  for (const g of lines) for (let i = 0; i < g.n; i++, m++) {
    PX[m] = g.pts[i][0]; PY[m] = g.pts[i][1]; TX[m] = g.tx[i]; TY[m] = g.ty[i];
    aSU[m] = g.SU[i]; aSV[m] = g.SV[i]; aBed[m] = Math.min(g.bedU[i], g.bedV[i]); aA[m] = g.a[i]; aS[m] = g.sG[i]; aW[m] = g.W[i]; aC[m] = g.crev[i]; aT[m] = g.tmax[i];
  }

  // ---- grid bake: soft-nearest blend of the samples' attributes (continuous across bends and junctions)
  const CELL = 50, gw = Math.round((RECT[2] - RECT[0]) / CELL) + 1, gh = Math.round((RECT[3] - RECT[1]) / CELL) + 1;
  const A = new Float32Array(gw * gh * 4), B = new Float32Array(gw * gh * 4), C = new Float32Array(gw * gh);
  const LAM = 170, dk = new Float32Array(M);
  for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
    const x = RECT[0] + (RECT[2] - RECT[0]) * i / (gw - 1), y = RECT[1] + (RECT[3] - RECT[1]) * j / (gh - 1), o = (j * gw + i) * 4;
    let dmin = 1e30;
    for (let k = 0; k < M; k++) { const dx = x - PX[k], dy = y - PY[k], d = dx * dx + dy * dy; dk[k] = d; if (d < dmin) dmin = d; }
    dmin = Math.sqrt(dmin);
    if (dmin > 4200) { A[o] = A[o + 1] = A[o + 2] = -600; A[o + 3] = 2; B[o] = 0; B[o + 1] = dmin; B[o + 2] = 9; B[o + 3] = 0; C[o >> 2] = 200; continue; }
    const lim = (dmin + LAM * 7) ** 2;
    let w = 0, su = 0, sv = 0, bed = 0, aa = 0, ss = 0, dd = 0, ww = 0, cc = 0, tm = 0;
    for (let k = 0; k < M; k++) {
      if (dk[k] > lim) continue;
      const e = Math.exp(-(Math.sqrt(dk[k]) - dmin) / LAM), dx = x - PX[k], dy = y - PY[k];
      w += e; su += e * aSU[k]; sv += e * aSV[k]; bed += e * aBed[k]; aa += e * aA[k]; ww += e * aW[k]; cc += e * aC[k]; tm += e * aT[k];
      ss += e * (aS[k] + TX[k] * dx + TY[k] * dy); dd += e * (TX[k] * dy - TY[k] * dx);     // d > 0 = left of the flow
    }
    su /= w; sv /= w; bed /= w; aa /= w; ss /= w; dd /= w; ww /= w; cc /= w; C[o >> 2] = tm / w;
    const fall = Math.max(0, dmin - ww) * 0.7;
    A[o] = su - fall; A[o + 1] = sv - fall; A[o + 2] = bed - 60; A[o + 3] = aa;
    // trunk-only lateral fraction (for the medial moraines)
    let bt = 0, btd = 1e30; for (let k = 0; k < N; k++) if (dk[k] < btd) { btd = dk[k]; bt = k; }
    const uT = (TX[bt] * (y - PY[bt]) - TY[bt] * (x - PX[bt])) / aW[bt];
    B[o] = ss; B[o + 1] = dd; B[o + 2] = uT; B[o + 3] = cc;
  }
  return { A, B, C, gw, gh, trunk, tribs: { tenaya, ycreek, illi, bveil } };
}

// ---------------------------------------------------------------- GLSL
const ICE_GLSL = /* glsl */`
uniform sampler2D uIceA, uIceB, uIceC;   // A: surface (U stage), surface (V stage), level-rise floor, advance coord
                                         // B: flow coord s, lateral d, trunk lateral fraction, crevasse intensity
                                         // C: maximum thickness (hanging tributaries drape their bed)
uniform vec4 uIRect;
uniform float uFront, uCarve, uSection, uFlow;
vec2 iceUV(vec2 p){ return (p - uIRect.xy) / (uIRect.zw - uIRect.xy); }
// how far (in advance-coordinate units) a point sits behind the ice front; < 0 = not reached yet
float iceBehind(vec4 A, float uT){ return uFront - (A.a + .05 * min(uT * uT, 1.6)); }
// ice surface elevation (m) over a bed at elevation terr
float iceSurface(vec2 p, float terr){
  vec2 uv = iceUV(p);
  vec4 A = texture2D(uIceA, uv); float uT = texture2D(uIceB, uv).b, tmax = texture2D(uIceC, uv).r;
  float full = mix(A.g, A.r, uCarve);
  float f = clamp(iceBehind(A, uT) / .22, 0., 1.);
  float lvl = mix(A.b, full, pow(f, .6)) - 600. * (1. - smoothstep(0., .06, f));   // rises from the floor behind the front
  return min(lvl, terr + tmax * (.3 + .7 * f));
}
`;

const VERT = (NOISE_, ENV_) => /* glsl */`
${NOISE_}
${ENV_}
${TERRAIN_GLSL}
${ICE_GLSL}
uniform float uCell;
varying vec2 vP; varying float vH; varying vec3 vN; varying vec3 vW;
void main(){
  vec2 p = mix(uIRect.xy, uIRect.zw, uv);
  float e = uCell;
  vec2 px = p + vec2(e, 0.), py = p + vec2(0., e);
  float h = iceSurface(p, terrainHeight(p));
  float hx = iceSurface(px, terrainHeight(px)) - h, hy = iceSurface(py, terrainHeight(py)) - h;
  vN = normalize(vec3(-hx * uExag, e, hy * uExag));
  vP = p; vH = h; vW = vec3(p.x, h * uExag, -p.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;

const shadowFn = (steps) => /* glsl */`
float iceShadow(vec2 p, float h0){
  vec3 s = uSunDir; vec2 d2 = vec2(s.x, -s.z); float l2 = length(d2);
  if (s.y <= 0.0) return 0.0;
  d2 /= max(l2, 1e-4); float rise = s.y / max(l2, 1e-4);
  float res = 1.0, t = 30.0;
  for (int i = 0; i < ${steps}; i++){
    vec2 q = p + d2 * t;
    float hr = h0 + 6. + t * rise / max(uExag, 1e-3);
    res = min(res, (hr - terrainHeight(q)) / (t * 0.05 + 8.));
    if (res < -0.2) break;
    t *= 1.5;
  }
  return smoothstep(0., 1., res);
}`;

const FRAG = (q) => /* glsl */`
${q.NOISE}
${q.ENV_UNIFORMS}
${TERRAIN_GLSL}
${q.FOG}
${ICE_GLSL}
uniform vec3 uMor[5];             // medial moraines: (start s, trunk lateral fraction, strength)
uniform float uShadowOn;
varying vec2 vP; varying float vH; varying vec3 vN; varying vec3 vW;
${shadowFn(q.shadowSteps)}

// thin blue cracks perpendicular to the coordinate c, broken up along the lateral coordinate l
float cracks(float c, float l, float width){
  float fw = fwidth(c);
  float cell = floor(c), f = abs(fract(c) - .5) * 2.;                 // 0 at the crack centre
  float brk = smoothstep(.40, .72, vnoise(vec2(l / 60. + cell * 7.31, cell * .37)));   // lens-shaped segments, en echelon
  width = max(width * (.35 + .9 * brk), fw * 1.3);
  float ln = (1. - smoothstep(width, width + max(fw * 2., .04), f)) * smoothstep(0., .25, brk);
  return mix(ln, .1 * brk, smoothstep(.3, .7, fw));                 // far away: average coverage, no shimmer
}

void main(){
  vec2 p = vP;
  if (p.x < uSection) discard;
  float bed = terrainHeight(p);
  float th = vH - bed;
  if (th < .5) discard;
  vec2 uv = iceUV(p);
  vec4 A = texture2D(uIceA, uv), B = texture2D(uIceB, uv);
  float s = B.r - uFlow, d = B.g, uT = B.b;
  float behind = iceBehind(A, uT);
  float snout = 1. - smoothstep(.0, .09, behind);                      // just behind the advancing/retreating front

  // ---- surface detail ----
  vec3 n = normalize(vN);
  float n1 = vnoise(vec2(d / 16., s / 620.)), n2 = vnoise(vec2(d / 52. + 9., s / 1700.));
  float streak = n1 * .75 + n2 * .25;                                    // flow-parallel foliation
  float rough = fbm2(vec2(d, s) / 38.);
  float margin = 1. - smoothstep(25., 210., th);                       // near the rock walls
  float firn = smoothstep(1480., 1980., vH + 260. * (n2 - .5));        // snow-covered accumulation zone up high

  // ogives: arcs bowed down-glacier (the centre moves faster)
  float og = .5 + .5 * sin((s + 340. * uT * uT) / 46. + 3. * n2);

  // crevasses: transverse where the bed steepens (and at the snout), chevrons along the margins
  float warp = 46. * vnoise(vec2(d / 120., s / 260.));
  float cT = cracks((s + warp) / 44., d, .16);
  float mT = clamp(B.a * 1.25 + snout * .8 + .38 * (1. - firn), 0., 1.) * smoothstep(.25, .6, vnoise(vec2(d / 300., s / 420.)) + B.a * .5 + snout * .4);
  float cM = cracks((s - abs(d) * .9 + warp) / 34., d * .6 + s * .6, .15);
  float mM = margin * smoothstep(3., 20., th) * (.55 + .45 * smoothstep(.3, .6, n2));
  float cr = clamp(cT * mT + cM * mM, 0., 1.);

  // medial moraines: dark stripes on trunk flow lines, starting where a tributary joins
  float mor = 0.;
  for (int i = 0; i < 5; i++){
    vec3 m = uMor[i];
    float wob = (vnoise(vec2(B.r / 900., float(i) * 3.7)) - .5) * .05;
    float du = abs(uT - m.y - wob);
    float core = 1. - smoothstep(.006, .022, du), halo = 1. - smoothstep(.02, .075, du);
    mor = max(mor, (core + halo * .3 * smoothstep(.35, .7, rough)) * m.z * smoothstep(m.x - 200., m.x + 700., B.r));
  }
  mor *= smoothstep(1.02, .9, abs(uT));
  float debris = clamp(mor + margin * (.25 + .5 * smoothstep(.35, .7, rough)) * (1. - firn * .5), 0., 1.);

  // ---- albedo ----
  vec3 snowC = vec3(.60, .64, .71), iceC = vec3(.33, .45, .56), blueC = vec3(.06, .25, .46), dirtC = vec3(.17, .15, .13);
  vec3 alb = mix(iceC * (.66 + .56 * streak), snowC * (.88 + .20 * streak), firn);
  alb *= .95 + .05 * og + .14 * (rough - .5);
  alb = mix(alb, dirtC * (.8 + .5 * rough), debris * .9);
  float steepIce = smoothstep(.10, .34, 1. - n.y);                     // seracs, the snout face: bare blue ice
  alb = mix(alb, vec3(.24, .50, .70), steepIce * .8 * (1. - debris));
  alb = mix(alb, blueC, cr * .92);

  // ---- light ----
  vec2 gb = vec2(vnoise(vec2(d / 9., s / 60.)) - .5, rough - .5);
  n = normalize(n + vec3(gb.x, 0., gb.y) * (.30 + .5 * cr + .25 * steepIce));
  float sh = uShadowOn > .5 ? iceShadow(p, vH) : 1.;
  float ndl = max(dot(n, uSunDir), 0.);
  vec3 col = alb * (uSunColor * ndl * sh + uSkyAmb * (.6 + .4 * n.y) + uGroundAmb * (.5 - .5 * n.y));
  vec3 V = normalize(vW - cameraPosition);
  float spec = pow(max(dot(reflect(V, n), uSunDir), 0.), 48.) * (1. - firn * .75) * (1. - debris);
  col += uSunColor * spec * .22 * sh;
  // light scattered back out of crevasses and blue ice: a cold glow that survives in shadow
  col += vec3(.05, .30, .55) * (uSkyAmb.b * 1.2 + uSunColor.b * .10) * (cr * .35 + steepIce * .25 * (1. - debris));

  col = applyFog(col, vW);
  gl_FragColor = vec4(col, 1.);
}`;

// ---- cross-section cap (ice only): a vertical quad on the section plane
const CAP_VERT = /* glsl */`
uniform float uExag, uSection;
uniform vec4 uCapYZ;              // y0, z0, y1, z1
varying vec2 vYZ; varying vec3 vW;
void main(){
  vec2 yz = mix(uCapYZ.xy, uCapYZ.zw, uv);
  vYZ = yz; vW = vec3(uSection + .6, yz.y * uExag, -yz.x);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;
const CAP_FRAG = (q) => /* glsl */`
${q.NOISE}
${q.ENV_UNIFORMS}
${TERRAIN_GLSL}
${q.FOG}
${ICE_GLSL}
varying vec2 vYZ; varying vec3 vW;
void main(){
  vec2 p = vec2(uSection + 1.5, vYZ.x); float z = vYZ.y;
  float bed = terrainHeight(p), surf = iceSurface(p, bed);
  if (z > surf || z < bed || surf - bed < .5) discard;
  float depth = surf - z, hb = z - bed, thick = surf - bed;
  // a smoothed bed for the layering, so boulders and ledges do not comb the bands
  float bs = .2 * (bed + terrainHeight(p + vec2(0., 70.)) + terrainHeight(p - vec2(0., 70.)) + terrainHeight(p + vec2(0., 160.)) + terrainHeight(p - vec2(0., 160.)));
  bs = min(bs, z - 1.);
  float w = clamp((z - bs) / max(surf - bs, 1.), 0., 1.);
  // annual layers: nested bowls that follow the bed at depth and flatten toward the surface
  float q = 13. * pow(1. - w, 1.35) * (.5 + (surf - bs) / 500.) + .5 * vnoise(vec2(p.y / 260., z / 90.));
  float band = .5 + .5 * sin(6.2832 * q);
  float dirt = smoothstep(.93, 1., sin(6.2832 * q / 4. + 1.3) * .5 + .5);
  vec3 col = mix(vec3(.26, .54, .78), vec3(.02, .10, .28), smoothstep(0., 380., depth));
  col *= .78 + .26 * band * (.6 + .8 * vnoise(vec2(floor(q) * 3.1, 1.)));
  col = mix(col, vec3(.10, .16, .22), dirt * .35);
  col *= .9 + .2 * vnoise(vec2(p.y, z) / 22.);
  col = mix(col, vec3(.22, .19, .16), (1. - smoothstep(2., 16., hb)) * .6);                 // dirty basal ice
  float fw = max(fwidth(z), 1.);
  col = mix(col, vec3(.86, .90, .95), 1. - smoothstep(6., 10. + fw * 1.5, depth));          // snow / firn on top
  // the face is lit softly: sky + a share of the sun even when it is behind (light passes through the ice)
  vec3 lit = uSkyAmb * 2.0 + uGroundAmb + uSunColor * (.16 + .34 * max(-uSunDir.x, 0.));
  col *= lit;
  col += vec3(.02, .10, .20) * uSunColor.b * .12 * exp(-depth / 90.);
  col = applyFog(col, vW);
  gl_FragColor = vec4(col, 1.);
}`;


// ---------------------------------------------------------------- module
export async function create(ctx) {
  const { THREE, env, geo, terrain, quality } = ctx;
  const river = await (await fetch('data/river.json')).json();
  const bk = bake(ctx, river);

  const mkTex = (arr) => {
    const t = new THREE.DataTexture(arr, bk.gw, bk.gh, THREE.RGBAFormat, THREE.FloatType);
    t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; t.generateMipmaps = false; t.needsUpdate = true; return t;
  };
  const texA = mkTex(bk.A), texB = mkTex(bk.B);
  const texC = new THREE.DataTexture(bk.C, bk.gw, bk.gh, THREE.RedFormat, THREE.FloatType);
  texC.minFilter = texC.magFilter = THREE.LinearFilter; texC.wrapS = texC.wrapT = THREE.ClampToEdgeWrapping; texC.generateMipmaps = false; texC.needsUpdate = true;
  const low = quality.name === 'low', cell = low ? 64 : quality.name === 'med' ? 44 : 34;
  const nx = Math.round((RECT[2] - RECT[0]) / cell), ny = Math.round((RECT[3] - RECT[1]) / cell);
  const q = { ...ctx.glsl, shadowSteps: low ? 8 : 12 };

  // medial moraines (start s on the trunk, lateral fraction: + = south/left of the westward flow, strength)
  const T = bk.tribs;
  const mor = [
    new THREE.Vector3(T.tenaya.jS, -0.14, 1.0),      // Tenaya | Merced
    new THREE.Vector3(T.illi.jS, 0.50, 0.8),         // Illilouette
    new THREE.Vector3(T.ycreek.jS, -0.60, 0.85),     // Yosemite Creek
    new THREE.Vector3(T.tenaya.jS + 900, 0.20, 0.5), // a second band from the Merced's own upstream forks
    new THREE.Vector3(T.bveil.jS, 0.55, 0.6),        // Bridalveil
  ];
  const shared = {
    uIceA: { value: texA }, uIceB: { value: texB }, uIceC: { value: texC },
    uIRect: { value: new THREE.Vector4(RECT[0], RECT[1], RECT[2], RECT[3]) },
    uFront: { value: 0 }, uCarve: { value: 0 }, uSection: { value: -1e9 }, uFlow: { value: 0 },
  };
  const mat = new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...shared, uCell: { value: cell }, uMor: { value: mor }, uShadowOn: { value: quality.shadows ? 1 : 0 } },
    vertexShader: VERT(q.NOISE, q.ENV_UNIFORMS), fragmentShader: FRAG(q),
  });
  const geom = new THREE.PlaneGeometry(1, 1, nx, ny);       // only uv is used; faces are CCW seen from above after the vertex shader
  const mesh = new THREE.Mesh(geom, mat);
  mat.side = THREE.DoubleSide;
  mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = 2; mesh.visible = false;
  ctx.scene.add(mesh);

  const capMat = new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...shared, uCapYZ: { value: new THREE.Vector4(RECT[1], 700, RECT[3], 3000) } },
    vertexShader: CAP_VERT, fragmentShader: CAP_FRAG(q), side: THREE.DoubleSide,
  });
  const cap = new THREE.Mesh(new THREE.PlaneGeometry(1, 1, 1, 1), capMat);
  cap.frustumCulled = false; cap.matrixAutoUpdate = false; cap.renderOrder = 3; cap.visible = false;
  ctx.scene.add(cap);

  return {
    debug: { bake: bk, mesh, cap, shared },
    update(dt) {
      const ice = geo.ice;
      const on = ice > 0.002;
      mesh.visible = on;
      cap.visible = on && geo.section > -1e8;
      if (!on) return;
      shared.uFront.value = ice * 1.27;
      const c = Math.min(Math.max(geo.stage - 4, 0), 1); shared.uCarve.value = c * c * (3 - 2 * c);
      shared.uSection.value = geo.section;
      shared.uFlow.value = env.uSimTime.value * 4.0;
    },
    dispose() {
      ctx.scene.remove(mesh, cap); geom.dispose(); mat.dispose(); cap.geometry.dispose(); capMat.dispose(); texA.dispose(); texB.dispose(); texC.dispose();
    },
  };
}
