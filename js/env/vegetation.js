// Vegetation: the Sierra mixed-conifer forest (ponderosa / sugar pine, incense cedar, white fir, a few
// black oaks on the valley floor) as instanced trees streamed in a camera-centred chunk grid.
//
// - Placement: deterministic per chunk (seeded). Inside the lidar patch trees come from the classified
//   tree mask; elsewhere (and for the ancient landscapes of stages < 6) every plausible spot gets a
//   candidate and the vertex shader evaluates the same procedural forest masks the terrain shader paints.
// - Height: every vertex samples terrainHeight() so trees ride the geologic morphs on the GPU.
// - LOD: four tiered-cone meshes (144 .. 6 triangles) chosen per tree by distance, thinned and shrunk
//   to nothing at the stream radius, where the terrain's painted forest takes over.
// - Lighting: terrain-matched sun + sky/ground ambient, a short terrain shadow march per vertex, canopy
//   self-shadow, back-lit needle glow, snow dusting above the snowline, fog, photo projection.
//
// Reads geo: forest, stage, lake, sea, ice, snow, section.  env: everything in ENV_UNIFORMS + uPhotoMix.
import { TERRAIN_GLSL } from '../engine/terrain.js';

const CHUNK = 256;                         // metres
const EMPTY = 0x7fffffff;
const Q = {
  //        cell (m)  LOD switch distances       radius  thin from..to     gen/frame  shadow steps
  low:  { cell: 9.2,  d0: 150, d1: 550,  d2: 1200, R: 2300, t0: 500, t1: 1500, gen: 2, sh: 0 },
  med:  { cell: 8.0,  d0: 200, d1: 750,  d2: 1600, R: 3000, t0: 700, t1: 2000, gen: 3, sh: 8 },
  high: { cell: 7.1,  d0: 260, d1: 1000, d2: 2000, R: 3800, t0: 900, t1: 2400, gen: 3, sh: 9 },
};

// ---------------------------------------------------------------- small deterministic helpers
let _s = 1;
const seed = (a, b) => { _s = (Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ 0x9e3779b9) | 0; rnd(); rnd(); };
function rnd() { _s = (_s + 0x6D2B79F5) | 0; let t = Math.imul(_s ^ (_s >>> 15), 1 | _s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }
const sstep = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
function ihash(i, j) { let h = (Math.imul(i | 0, 0x1f1f1f1f) ^ Math.imul(j | 0, 0x5bd1e995)) | 0; h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h = Math.imul(h ^ (h >>> 12), 0x297a2d39); return ((h ^ (h >>> 15)) >>> 0) / 4294967296; }
function vnoise(x, y) {                     // value noise 0..1 (stand-scale variation; CPU only)
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
  const a = ihash(i, j), b = ihash(i + 1, j), c = ihash(i, j + 1), d = ihash(i + 1, j + 1);
  return (a + (b - a) * u) * (1 - v) + (c + (d - c) * u) * v;
}

// ---------------------------------------------------------------- tree meshes
// A conifer is a stack of drooping, zig-zag edged cone skirts. Vertices are stored in a parametric
// space the vertex shader shapes per species:  position = (radial x, t, radial z), t = 0 crown base .. 1 tip
// (or 0..1 along the trunk);  aQ = (kind 0 crown / 1 trunk, ao 0 inner .. 1 branch tip, tier random, 0).
function buildTree(THREE, tiers, sides, zig, trunkSides, sd) {
  seed(sd, 77);
  const pos = [], q = [], idx = [];
  for (let i = 0; i < tiers; i++) {
    const last = i === tiers - 1;
    const tb = i === 0 ? 0 : (i + (rnd() - .5) * .35) / tiers * .95;
    const ta = last ? 1 : Math.min(1, tb + (1.9 + rnd() * .5) / tiers);
    const rot = rnd() * Math.PI * 2, tr = rnd(), a0 = pos.length / 3, tw = zig ? .82 + .3 * rnd() : 1;
    pos.push(0, ta, 0); q.push(0, .12, tr, 0);
    for (let j = 0; j < sides; j++) {
      const ang = rot + j / sides * Math.PI * 2, tip = !zig || j % 2 === 0;
      const rho = (zig ? (tip ? .74 + .5 * rnd() : .4 + .22 * rnd()) : .82 + .2 * rnd()) * tw;
      const tt = Math.max(tb - (tip ? (.3 + .7 * rnd()) / tiers : 0), 0);
      pos.push(Math.cos(ang) * rho, tt, Math.sin(ang) * rho); q.push(0, tip ? 1 : .55, tr, 0);
    }
    for (let j = 0; j < sides; j++) idx.push(a0, a0 + 1 + (j + 1) % sides, a0 + 1 + j);
  }
  if (trunkSides) {
    const b0 = pos.length / 3;
    for (let k = 0; k < 2; k++) for (let j = 0; j < trunkSides; j++) {
      const ang = j / trunkSides * Math.PI * 2;
      pos.push(Math.cos(ang), k, Math.sin(ang)); q.push(1, .5, 0, 0);
    }
    for (let j = 0; j < trunkSides; j++) {
      const a = b0 + j, b = b0 + (j + 1) % trunkSides, c = a + trunkSides, d = b + trunkSides;
      idx.push(a, c, b, b, c, d);
    }
  }
  // normals from a reference shape (fir-like proportions)
  const ref = new Float32Array(pos.length);
  for (let v = 0; v < pos.length / 3; v++) {
    const t = pos[v * 3 + 1], trunk = q[v * 4] > .5;
    const r = trunk ? .012 : .13 * Math.pow(Math.max(1 - t, 0), .85) * (.8 + .2 * sstep(0, .15, t));
    ref[v * 3] = pos[v * 3] * r; ref[v * 3 + 1] = trunk ? t * .6 : .25 + .75 * t; ref[v * 3 + 2] = pos[v * 3 + 2] * r;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(ref, 3));
  g.setIndex(idx); g.computeVertexNormals();
  const nrm = g.getAttribute('normal');
  // make sure "front" is the outside: flip the winding if the normals point inward
  let out = 0;
  for (let v = 0; v < nrm.count; v++) out += nrm.getX(v) * pos[v * 3] + nrm.getZ(v) * pos[v * 3 + 2];
  if (out < 0) { for (let k = 0; k < idx.length; k += 3) { const t = idx[k + 1]; idx[k + 1] = idx[k + 2]; idx[k + 2] = t; } g.setIndex(idx); g.computeVertexNormals(); }
  const base = {
    position: new THREE.Float32BufferAttribute(pos, 3),
    normal: g.getAttribute('normal'),
    aQ: new THREE.Float32BufferAttribute(q, 4),
    index: new THREE.Uint16BufferAttribute(idx, 1),
    tris: idx.length / 3,
  };
  return base;
}

// ---------------------------------------------------------------- shaders
const VERT = (glsl) => /* glsl */`
${glsl.NOISE}
${glsl.ENV_UNIFORMS}
${TERRAIN_GLSL}
attribute vec4 aQ;                 // kind, ao, tier random, -
attribute vec2 aXY;                // per tree: local x (east), y (north)
attribute vec4 aC;                 // per tree: height, crown radius, rank, random   (bytes)
attribute vec4 aD;                 // per tree: species + 4 * placement flag, growth delay, tint, random
uniform vec4 uLod;                 // this LOD's distance band (min, max), stream radius, -
uniform vec3 uThin;                // thinning starts, ends, fraction kept at the far end
uniform vec4 uGeoV;                // forest, lake level, sea level, ice
uniform float uSection, uSnow, uWet;   // uWet: 0 while a lake stands, eases to 1 after it drains
varying vec3 vW, vN, vAlb;
varying vec4 vA;                   // height fraction, ao, terrain shadow, far factor
varying vec3 vB;                   // snow, trunk, crown radial 0..1

#if SH_STEPS > 0
// Terrain shadow, a short version of the terrain shader's march. Today's surface is marched in the
// 30 m regional texture alone (one fetch per step; the start height is taken in the same texture so
// the two resolutions cannot disagree into a false self-shadow); other stages use terrainHeight().
float shadowV(vec2 p, float above){
  vec3 s = uSunDir; vec2 d2 = vec2(s.x, -s.z); float l2 = length(d2);
  if (s.y <= 0.0) return 0.0;
  d2 /= max(l2, 1e-4); float rise = s.y / max(l2, 1e-4) / max(uExag, 1e-3);
  bool now = uStage >= 5.999;
  float h0 = (now ? texture2D(uLoH, rectUV(p, uRegion)).r : terrainHeight(p)) + above;
  float res = 1.0, t = 16.0;
  for (int i = 0; i < SH_STEPS; i++){
    vec2 q = p + d2 * t;
    float ht = now ? texture2D(uLoH, rectUV(q, uRegion)).r : terrainHeight(q);
    res = min(res, (h0 + t * rise - ht) / (t * 0.05 + 6.));
    if (res < -0.2) break;
    t *= SH_MUL;
  }
  return smoothstep(0., 1., res);
}
#endif

void main(){
  gl_Position = vec4(2., 2., 2., 1.);                       // culled unless the tree survives every test
  vec2 p = aXY;
  if (p.x < uSection) return;
  float H = aC.x * 63.75, W = aC.y * 15.9375, rank = aC.z, r1 = aC.w;
  float code = floor(aD.x * 255. + .5), sp = mod(code, 4.), flag = floor(code * .25 + .01);
  float delay = aD.y, tint = aD.z, r2 = aD.w;

  float h = terrainHeight(p);
  vec3 base = vec3(p.x, h * uExag, -p.y);
  float d = distance(cameraPosition, base + vec3(0., H * .5, 0.));
  float dl = d * (.88 + .24 * r1);                          // per-tree LOD dither
  if (dl < uLod.x || dl >= uLod.y) return;

  // distance thinning (kept trees get wider) and the final fade into the painted forest
  float thin = mix(1., uThin.z, smoothstep(uThin.x, uThin.y, d));
  float keep = thin * (1. - smoothstep(uLod.z * .78, uLod.z, d));
  float vis = clamp((keep * 1.08 - rank) / .08, 0., 1.);
  if (vis <= 0.) return;

  // is this spot forest at the current geologic stage? (same masks the terrain shader paints)
  float g = uStage, f500 = 0., pres;
  float heavy = smoothstep(.7, 1., uSnow) * smoothstep(5.5, 6., uStage);   // same snowline as the terrain shader
  float sline = mix(3500., 1900., clamp(uSnow, 0., 1.)) - 450. * heavy;
  bool snowy = uSnow > .001 && h > sline - 240.;
  if (g < 5.999 || snowy) f500 = fbm2(p / 500.);
  float sn = snowy ? smoothstep(sline - 100., sline + 450., h + 260. * (f500 - .5)) : 0.;
  float today = flag < .5 ? 0. : 1.;
  if (flag > 1.5) today = (1. - smoothstep(2700., 3100., h)) * smoothstep(.35, .6, fbm2(p / 700.) + .15);
  if (g < 5.999) {
    float e = 30.;
    float hx = terrainHeight(p + vec2(e, 0.)) - terrainHeight(p - vec2(e, 0.));
    float hy = terrainHeight(p + vec2(0., e)) - terrainHeight(p - vec2(0., e));
    float ny = 2. * e / length(vec3(hx, 2. * e, hy));
    float steep = smoothstep(.3, .6, 1. - ny);
    float anc = (1. - steep) * smoothstep(.3, .58, f500) * (1. - smoothstep(2700., 3200., h));
    pres = g < 5. ? anc : mix(anc, today, smoothstep(0., 1., g - 5.));
  } else pres = today;
  vis *= smoothstep(r2 * .7, r2 * .7 + .3, pres);
  // a heavy winter coat buries the small trees on the snowy domes and ridges: only a scattering of crowns stays
  if (heavy * sn > .001) { float rk = fract(r1 * 7.31 + r2 * 3.17); vis *= smoothstep(rk * .9, rk * .9 + .1, 1. - .72 * heavy * sn); }

  // growth (per-tree delay), drowned by lake / sea, overrun by ice from the top down
  vis *= smoothstep(delay * .65, delay * .65 + .35, uGeoV.x);
  if (h < uGeoV.z + 1.) return;
  if (h < uGeoV.y + .6) vis *= smoothstep(r1 * .6, r1 * .6 + .4, uWet);      // the old lake bed is colonised tree by tree
  if (uGeoV.w > .001) { float line = mix(3600., 600., uGeoV.w) + (r2 - .5) * 500.; vis *= 1. - smoothstep(line - 160., line, h); }
  // never let a tree poke through the lens
  float yc = clamp(cameraPosition.y, base.y, base.y + H);
  vis *= smoothstep(5., 20., distance(cameraPosition, vec3(base.x, yc, base.z)));
  if (vis < .012) return;

  // species shape: crown base, taper exponent, base narrowing, where it reaches full width
  vec4 P = sp < .5 ? vec4(.42, .50, .40, .50)                // ponderosa / sugar pine: bare bole, rounded open crown
         : sp < 1.5 ? vec4(.14, .70, .75, .20)               // incense cedar: dense column
         : sp < 2.5 ? vec4(.20, .95, .80, .12)               // white fir: narrow spire
         : vec4(.30, .40, .35, .35);                         // black oak: broad dome
  vec3 cA = sp < .5 ? vec3(.076, .116, .050) : sp < 1.5 ? vec3(.068, .122, .046) : sp < 2.5 ? vec3(.050, .100, .060) : vec3(.150, .126, .052);

  float ang = r1 * 6.2832 + r2 * 40.;
  float ca = cos(ang), sa = sin(ang);
  vec2 rx = vec2(position.x * ca - position.z * sa, position.x * sa + position.z * ca);
  vec3 nn = vec3(normal.x * ca - normal.z * sa, normal.y, normal.x * sa + normal.z * ca);
  float t = position.y, trunk = aQ.x, y, rad;
  if (trunk < .5) {
    float prof = pow(max(1. - t, 0.), P.y) * mix(P.z, 1., smoothstep(0., P.w, t));
    y = mix(P.x, 1., t); rad = W * inversesqrt(thin) * prof;
    if (sp > 2.5) nn = normalize(nn + vec3(0., .5, 0.));
  } else {
    y = t * mix(P.x, 1., .55); rad = (H * .011 + .12) * (1. - .65 * t) * (sp > 2.5 ? 1.6 : 1.);
  }
  float sH = vis, sW = pow(vis, .75);
  vec3 loc = vec3(rx.x * rad * sW, y * H * sH, rx.y * rad * sW);

  // wind: whole-tree bend (sum of sines, gusts travelling across the forest) + branch flutter
  float ph = r1 * 6.2832 + dot(p, vec2(.011, .016));
  float ts = uSimTime;
  float gust = sin(ts * .62 + ph) + .5 * sin(ts * 1.71 + ph * 1.7) + .25 * sin(ts * 4.3 + ph * 2.3);
  float gust2 = sin(ts * .83 + ph * 1.3 + 1.7) + .5 * sin(ts * 2.3 + ph * .7);
  float bend = y * y * H * sH * .011;
  loc.xz += vec2(.8, .6) * bend * gust + vec2(-.6, .8) * bend * .4 * gust2;
  if (trunk < .5) loc.y += aQ.y * rad * .06 * sin(ts * 2.7 + aQ.z * 40. + ph * 3. + position.x * 5.);

  vec3 w = base + loc;
  vW = w; vN = nn;
  float far = smoothstep(uLod.z * .3, uLod.z * .85, d);
  float shd = 1.;
  #if SH_STEPS > 0
  shd = shadowV(p, loc.y + 3.);
  #endif
  vA = vec4(y * vis, aQ.y, shd, far);
  vec3 alb = cA * (.78 + .5 * tint);
  alb = mix(alb, vec3(.066, .100, .050) * (.85 + .3 * tint), far * .85);     // converge on the terrain's forest paint
  if (trunk > .5) alb = mix(vec3(.085, .052, .032), vec3(.05, .042, .035), tint) * (sp > 2.5 ? .6 : 1.);
  vAlb = alb;
  vB = vec3(sn, trunk, length(position.xz));
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`;

const FRAG = (glsl) => /* glsl */`
${glsl.NOISE}
${glsl.ENV_UNIFORMS}
${glsl.TWI}
${glsl.FOG}
${glsl.PHOTO}
varying vec3 vW, vN, vAlb;
varying vec4 vA;
varying vec3 vB;
void main(){
  vec3 n = normalize(vN);
  float ff = gl_FrontFacing ? 1. : 0.;
  if (ff < .5) n = -n;
  vec3 V = normalize(vW - cameraPosition);
  float ao = vA.y, hf = vA.x, far = vA.w, trunk = vB.y;
  vec3 alb = vAlb;
  #if LOD < 2
  float nz = vnoise3(vW * vec3(1.9, 3.1, 1.9)), nz2 = vnoise3(vW * vec3(6.5, 9., 6.5));   // needle clumps
  float clump = nz * .65 + nz2 * .35;
  alb *= .62 + .76 * clump;
  ao *= .55 + .45 * smoothstep(.25, .65, clump);
  #endif
  alb *= mix(.62, 1., ff);                                                    // undersides of the skirts
  // far trees take the terrain's lighting so the hand-over at the stream edge is invisible
  n = normalize(mix(n, vec3(0., 1., 0.), far * far * .8));

  float sunUp = clamp(uSunDir.y * 2.2, 0., 1.);
  float ndl = dot(n, uSunDir);
  float wrap = clamp((ndl + .4) / 1.4, 0., 1.);
  // soft self-shadow: crown interior is dark, and at a low sun the neighbours shade all but the tops
  float canopy = mix(.22 + .78 * smoothstep(.2, .85, hf), 1., sunUp) * mix(.42, 1., ao);
  vec3 sun = uSunColor * vA.z;
  vec3 lit = sun * wrap * canopy;
  // light through the needles when looking toward the sun (warm at golden hour: uSunColor is warm)
  float back = pow(max(dot(V, uSunDir), 0.), 3.);
  float rim = pow(1. - abs(dot(n, V)), 2.);
  vec3 trans = sun * vec3(1.2, 1.05, .45) * back * (.25 + .75 * ao) * (.35 + .9 * rim) * (1. - trunk) * (1. - far * .7);
  vec3 amb = (uSkyAmb * (.6 + .4 * n.y) + uGroundAmb * (.5 - .5 * n.y) + twiLobe(n) * .6) * mix(mix(.6, 1., ao) * mix(.75, 1., hf), 1., far);
  vec3 col = alb * (lit + amb + trans);
  // snow dusting on the upper sides of the boughs
  float sn = vB.x * smoothstep(.2, .7, n.y) * smoothstep(.3, 1., ao) * (1. - trunk) * .42 * (1. - far * .6);
  vec3 snowC = vec3(.70, .74, .82) * (sun * max(ndl, 0.) * mix(.5, 1., sunUp) + uSkyAmb * (.55 + .45 * n.y) + twiLobe(n));
  col = mix(col, snowC, sn);

  col = applyFog(col, vW);
  vec4 ph = photoSample(vW, 1.);
  col = mix(col, ph.rgb, ph.a);
  gl_FragColor = vec4(col, 1.);
}`;

// ---------------------------------------------------------------- module
export async function create(ctx) {
  const { THREE, terrain, geo, env, camera } = ctx;
  const q = Q[ctx.quality.name] || Q.high;
  const meta = terrain.meta, PR = meta.patch, RG = meta.regional;
  const N = Math.floor(CHUNK / q.cell), CAP = N * N, CELL = CHUNK / N;
  const GN = 2 * Math.ceil(q.R / CHUNK) + 3, NS = GN * GN;

  // ---- lidar tree mask -> compact grid (once; keeps chunk generation allocation-free)
  const MW = 2048, MH = Math.round(MW * (PR.y1 - PR.y0) / (PR.x1 - PR.x0));
  const treeG = new Uint8Array(MW * MH);         // 0..254 canopy, 255 = no lidar classification here
  {
    const sx = (PR.x1 - PR.x0) / MW, sy = (PR.y1 - PR.y0) / MH;
    for (let j = 0; j < MH; j++) {
      const y = PR.y0 + (j + .5) * sy;
      for (let i = 0; i < MW; i++) {
        const m = terrain.maskAt(PR.x0 + (i + .5) * sx, y);
        treeG[j * MW + i] = m.valid > .5 ? Math.min(254, Math.round(m.tree * 254)) : 255;
      }
      if ((j & 255) === 255) await null;
    }
  }
  const mkx = MW / (PR.x1 - PR.x0), mky = MH / (PR.y1 - PR.y0);

  // ---- LOD meshes + materials
  const lodGeo = [buildTree(THREE, 11, 12, true, 6, 11), buildTree(THREE, 6, 8, true, 4, 23), buildTree(THREE, 3, 5, false, 0, 37), buildTree(THREE, 2, 3, false, 0, 53)];
  const NL = lodGeo.length;
  const own = {
    uGeoV: { value: new THREE.Vector4(1, -10000, -10000, 0) },
    uSection: { value: -1e9 }, uSnow: { value: 0 }, uWet: { value: 1 },
    uThin: { value: new THREE.Vector3(q.t0, q.t1, .5) },
  };
  const bands = [[-1, q.d0], [q.d0, q.d1], [q.d1, q.d2], [q.d2, 1e9]];
  const mats = bands.map((b, l) => new THREE.ShaderMaterial({
    uniforms: { ...env, ...ctx.photo.uniforms, ...terrain.uniforms, ...own, uLod: { value: new THREE.Vector4(b[0], b[1], q.R, 0) } },
    defines: { LOD: l, SH_STEPS: ctx.quality.shadows ? (l >= 2 ? 6 : q.sh) : 0, SH_MUL: l >= 2 ? '2.6' : '2.0' },
    side: l >= 2 ? THREE.FrontSide : THREE.DoubleSide,
    vertexShader: VERT(ctx.glsl), fragmentShader: FRAG(ctx.glsl),
  }));

  // ---- chunk slots (toroidal: chunk (ci, cj) always lives in slot (ci mod GN, cj mod GN))
  const sci = new Int32Array(NS).fill(EMPTY), scj = new Int32Array(NS).fill(EMPTY);
  const snT = new Int32Array(NS), snA = new Int32Array(NS);
  const scz = new Float32Array(NS), srad = new Float32Array(NS);
  const xyArr = [], cArr = [], dArr = [], xyAt = [], cAt = [], dAt = [], geos = lodGeo.map(() => []), meshes = lodGeo.map(() => []);
  const group = new THREE.Group(); group.name = 'vegetation'; group.matrixAutoUpdate = false;
  for (let s = 0; s < NS; s++) {
    const xy = new Float32Array(CAP * 2), c = new Uint8Array(CAP * 4), d = new Uint8Array(CAP * 4);
    const a0 = new THREE.InstancedBufferAttribute(xy, 2), a1 = new THREE.InstancedBufferAttribute(c, 4, true), a2 = new THREE.InstancedBufferAttribute(d, 4, true);
    a0.setUsage(THREE.DynamicDrawUsage); a1.setUsage(THREE.DynamicDrawUsage); a2.setUsage(THREE.DynamicDrawUsage);
    xyArr.push(xy); cArr.push(c); dArr.push(d); xyAt.push(a0); cAt.push(a1); dAt.push(a2);
    for (let l = 0; l < NL; l++) {
      const g = new THREE.InstancedBufferGeometry(), b = lodGeo[l];
      g.setAttribute('position', b.position); g.setAttribute('normal', b.normal); g.setAttribute('aQ', b.aQ); g.setIndex(b.index);
      g.setAttribute('aXY', a0); g.setAttribute('aC', a1); g.setAttribute('aD', a2);
      g.instanceCount = 0;
      const m = new THREE.Mesh(g, mats[l]);
      m.frustumCulled = false; m.matrixAutoUpdate = false; m.matrixWorldAutoUpdate = false; m.visible = false; m.renderOrder = -0.5;   // before the terrain: saves its shading under the canopy
      geos[l].push(g); meshes[l].push(m); group.add(m);
    }
  }
  // scratch for the "ancient-only" trees of the chunk being generated
  const tXY = new Float32Array(CAP * 2), tC = new Uint8Array(CAP * 4), tD = new Uint8Array(CAP * 4);
  // fixed pseudo-random visiting order of the cells, so instance order = thinning rank
  const order = new Uint16Array(CAP);
  { for (let i = 0; i < CAP; i++) order[i] = i; seed(1234, 5678); for (let i = CAP - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)), t = order[i]; order[i] = order[j]; order[j] = t; } }
  // chunk offsets within the stream radius, nearest first
  const offs = [];
  { const rc = Math.ceil(q.R / CHUNK) + 1; for (let j = -rc; j <= rc; j++) for (let i = -rc; i <= rc; i++) if (Math.hypot(i, j) * CHUNK <= q.R + CHUNK) offs.push([Math.hypot(i, j), i, j]); offs.sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]); }
  const offI = new Int16Array(offs.length), offJ = new Int16Array(offs.length);
  offs.forEach((o, k) => { offI[k] = o[1]; offJ[k] = o[2]; });
  const RC = Math.ceil(q.R / CHUNK) + 1;
  const slotOf = (ci, cj) => (((cj % GN) + GN) % GN) * GN + (((ci % GN) + GN) % GN);
  const hT = terrain.heightToday;
  const PE = ctx.photo.cal.eye, PH = ctx.photo.cal.headingDeg * Math.PI / 180, PF = [Math.sin(PH), Math.cos(PH)];

  // ---- generate one chunk into a slot
  function writeTree(XY, C, D, k, x, y, H, W, r1, sp, flag, delay, tint, r2) {
    XY[k * 2] = x; XY[k * 2 + 1] = y;
    C[k * 4] = Math.min(255, Math.round(H * 4)); C[k * 4 + 1] = Math.min(255, Math.round(W * 16)); C[k * 4 + 2] = 0; C[k * 4 + 3] = (r1 * 256) | 0;
    D[k * 4] = sp + 4 * flag; D[k * 4 + 1] = Math.min(255, (delay * 256) | 0); D[k * 4 + 2] = (tint * 256) | 0; D[k * 4 + 3] = (r2 * 256) | 0;
  }
  function generate(s, ci, cj) {
    sci[s] = ci; scj[s] = cj;
    const x0 = ci * CHUNK, y0 = cj * CHUNK;
    const XY = xyArr[s], C = cArr[s], D = dArr[s];
    let nT = 0, nA = 0, zmin = 1e9, zmax = -1e9;
    if (x0 + CHUNK > RG.x0 + 60 && y0 + CHUNK > RG.y0 + 60 && x0 < RG.x1 - 60 && y0 < RG.y1 - 60) {
      seed(ci, cj);
      for (let o = 0; o < CAP; o++) {
        const cell = order[o], cx = cell % N, cy = (cell / N) | 0;
        let x = x0 + (cx + rnd()) * CELL, y = y0 + (cy + rnd()) * CELL;
        const ra = rnd(), rb = rnd(), rc = rnd(), rd = rnd(), re = rnd(), rf = rnd();
        if (x < RG.x0 + 60 || y < RG.y0 + 60 || x > RG.x1 - 60 || y > RG.y1 - 60) continue;
        let h = hT(x, y);
        let flag = 2, flat = 1;
        if (x > PR.x0 && y > PR.y0 && x < PR.x1 && y < PR.y1) {
          const m = treeG[Math.min(MH - 1, ((y - PR.y0) * mky) | 0) * MW + Math.min(MW - 1, ((x - PR.x0) * mkx) | 0)];
          if (m !== 255) flag = ra < sstep(.1, .5, m / 254) ? 1 : 0;
          if (flag === 1) {
            // the lidar surface keeps some canopy bumps: stand the tree on the lowest of three nearby spots
            for (let k = 0; k < 2; k++) {
              const ang = (rb + k * .5) * 6.2832, x2 = x + Math.cos(ang) * 3.2, y2 = y + Math.sin(ang) * 3.2, h2 = hT(x2, y2);
              if (h2 < h) { h = h2; x = x2; y = y2; }
            }
          }
        }
        if (flag !== 1) {
          const e = flag === 2 ? 30 : 12;
          const hx = hT(x + e, y) - hT(x - e, y), hy = hT(x, y + e) - hT(x, y - e);
          const steep = sstep(.35, .7, 1 - 2 * e / Math.sqrt(hx * hx + hy * hy + 4 * e * e));
          flat = 1 - steep;
          if (flag === 2) { if (ra < steep || h > 3100 || ra > 1 - sstep(2700, 3100, h) + .02) continue; }
          else if (rb > .62) continue;                    // ancient-only candidates: sparser
        }
        // stand character varies over ~150 m; species mix shifts with elevation
        const stand = vnoise(x / 170 + 31.7, y / 170 - 12.3), mixn = vnoise(x / 420 - 7.1, y / 420 + 44.2);
        const elev = sstep(1500, 2400, h), low = h < 1245 && flat > .8;
        let sp, H, W;
        const pp = rc + (mixn - .5) * .5;
        if (low && rd < .06) sp = 3;
        else if (pp < .40 - .12 * elev) sp = 0;
        else if (pp < .68 - .34 * elev) sp = 1;
        else sp = 2;
        const big = .78 + .34 * stand + (re > .96 ? .22 : 0);
        const alp = 1 - .55 * sstep(2300, 3000, h);       // shorter toward the tree line
        if (sp === 0) { H = (30 + 17 * re) * big * alp; W = H * (.105 + .035 * rf); }
        else if (sp === 1) { H = (21 + 13 * re) * big * alp; W = H * (.105 + .03 * rf); }
        else if (sp === 2) { H = (25 + 18 * re) * big * alp; W = H * (.095 + .03 * rf); }
        else { H = (12 + 8 * re) * big; W = H * (.30 + .10 * rf); }
        // keep the Tunnel View sight-lines open: in front of the photo camera, tree tops stay below the
        // line of the photo's own foreground canopy (the eye sits in forest on a steep slope)
        const pdx = x - PE[0], pdy = y - PE[1], pd = Math.hypot(pdx, pdy);
        if (pd < 520 && (pd < 14 || pdx * PF[0] + pdy * PF[1] > pd * .45)) {
          const cap = (PE[2] - .135 * pd - 3 - h) + 60 * sstep(330, 520, pd);
          if (cap < H) { if (cap < 7) continue; W *= Math.max(cap / H, .55); H = cap; }
        }
        W = Math.max(W, 1.6);
        const delay = Math.min(.999, .55 * vnoise(x / 260 + 5.5, y / 260 + 9.1) + .45 * rb);
        if (flag === 0) writeTree(tXY, tC, tD, nA++, x, y, H, W, rd, sp, flag, delay, rf, re);
        else { writeTree(XY, C, D, nT++, x, y, H, W, rd, sp, flag, delay, rf, re); if (h < zmin) zmin = h; if (h > zmax) zmax = h; }
      }
      for (let k = 0; k < nT; k++) C[k * 4 + 2] = (k * 255 / nT) | 0;                 // rank = order within the group
      for (let k = 0; k < nA; k++) tC[k * 4 + 2] = (k * 255 / nA) | 0;
      XY.set(tXY.subarray(0, nA * 2), nT * 2); C.set(tC.subarray(0, nA * 4), nT * 4); D.set(tD.subarray(0, nA * 4), nT * 4);
    }
    snT[s] = nT; snA[s] = nA;
    const hc = hT(x0 + CHUNK / 2, y0 + CHUNK / 2);
    if (zmin > zmax) { zmin = hc; zmax = hc; }
    scz[s] = (zmin + zmax) / 2 + 20; srad[s] = Math.hypot(CHUNK * .71, (zmax - zmin) / 2 + 45);
    const n = nT + nA;
    if (n) {
      const a0 = xyAt[s], a1 = cAt[s], a2 = dAt[s];
      a0.clearUpdateRanges(); a0.addUpdateRange(0, n * 2); a0.needsUpdate = true;
      a1.clearUpdateRanges(); a1.addUpdateRange(0, n * 4); a1.needsUpdate = true;
      a2.clearUpdateRanges(); a2.addUpdateRange(0, n * 4); a2.needsUpdate = true;
    }
    stats.generated++;
  }

  // ---- per-render streaming + culling (runs from the scene's matrix update, i.e. after the camera moved)
  const stats = { generated: 0, chunks: 0, trees: 0, tris: 0 };
  const frustum = new THREE.Frustum(), pv = new THREE.Matrix4(), inv = new THREE.Matrix4(), sph = new THREE.Sphere();
  let dirty = true, first = true, lci = 0, lcj = 0, catchup = false, eager = false;
  // after a jump the chunks within NEAR (x R) are made at once and the rest about CATCH_MS of work per frame, nearest
  // first, so a jump costs no long frame: 500 chunks at once held Today's arrival for 105 ms (2026-12-05).
  // `eager` (set by main.js for advance(), view() and record mode) makes them all at once, as before
  const NEAR = .3, CATCH_MS = 4;
  const hide = (s) => { for (let l = 0; l < NL; l++) meshes[l][s].visible = false; };

  function stream() {
    if (!dirty) return; dirty = false;
    stats.chunks = 0; stats.trees = 0; stats.tris = 0;
    if (!group.visible) return;
    camera.updateMatrixWorld();
    const ex = Math.max(env.uExag.value, 1e-3);
    const cxw = camera.position.x, cyw = camera.position.y, czw = camera.position.z;
    const cx = cxw, cy = -czw, cci = Math.floor(cx / CHUNK), ccj = Math.floor(cy / CHUNK);
    const stageNow = geo.stage, todayOnly = stageNow >= 5.999;
    const R = q.R;
    // too far above the ground for any tree to be inside the stream radius? then nothing to do
    const alt = cyw / ex - terrain.heightAt(cx, cy);
    if (alt > R + 600) { for (let s = 0; s < NS; s++) hide(s); return; }

    // generate missing chunks, nearest first: everything at once on the first frame (under the loading screen); after
    // a jump (a cut, or the camera back in range after a fade, a high pass or a forest-less stage) the near ones at
    // once and the rest over the next frames (see NEAR); otherwise a few per frame
    const jump = first || Math.abs(cci - lci) > 1 || Math.abs(ccj - lcj) > 1;
    if (jump && !first) catchup = true;
    const t0 = catchup ? performance.now() : 0, near2 = R * R * NEAR * NEAR;
    let budget = first ? 1e9 : q.gen, burst = false, left = false;
    first = false; lci = cci; lcj = ccj;
    for (let k = 0; k < offI.length; k++) {
      if (budget <= 0 && !catchup) break;
      const ci = cci + offI[k], cj = ccj + offJ[k], s = slotOf(ci, cj);
      if (sci[s] === ci && scj[s] === cj) continue;
      const mx = (ci + .5) * CHUNK, my = (cj + .5) * CHUNK;
      const dz = terrain.heightAt(mx, my) * ex - cyw, dx = mx - cx, dy = my - cy;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 > (R + CHUNK * 1.5) * (R + CHUNK * 1.5)) continue;
      if (budget <= 0 && d2 >= near2 && !eager && performance.now() - t0 > CATCH_MS) { left = true; continue; }
      if (d2 < R * R * .36 && budget < 12 && !burst) { budget = 12; burst = true; }   // a hole where trees are visible: catch up
      generate(s, ci, cj); budget--;
    }
    if (!left) catchup = false;

    inv.copy(camera.matrixWorld).invert(); pv.multiplyMatrices(camera.projectionMatrix, inv);
    frustum.setFromProjectionMatrix(pv);
    for (let s = 0; s < NS; s++) {
      const ci = sci[s], cj = scj[s];
      if (ci === EMPTY || Math.abs(ci - cci) > RC || Math.abs(cj - ccj) > RC) { hide(s); continue; }
      const n = todayOnly ? snT[s] : snT[s] + snA[s];
      if (!n) { hide(s); continue; }
      const mx = (ci + .5) * CHUNK, my = (cj + .5) * CHUNK;
      let z = scz[s], rad = srad[s];
      if (!todayOnly) { z += terrain.heightAt(mx, my) - hT(mx, my); rad += 90; }
      const wx = mx, wy = z * ex, wz = -my;
      const dist = Math.hypot(wx - cxw, wy - cyw, wz - czw);
      rad *= Math.max(ex, 1);
      const dmin = Math.max(dist - rad, 0), dmax = dist + rad;
      if (dmin > R) { hide(s); continue; }
      sph.center.set(wx, wy, wz); sph.radius = rad;
      if (!frustum.intersectsSphere(sph)) { hide(s); continue; }
      // instance order is the thinning rank, so far chunks simply draw fewer instances
      const keep = Math.min(1, (1 - .5 * sstep(q.t0, q.t1, dmin)) * (1 - sstep(R * .78, R, dmin)) * 1.08);
      const cnt = todayOnly ? Math.min(n, Math.ceil(n * keep) + 1) : Math.min(n, snT[s] + Math.ceil(snA[s] * keep) + 1);
      const lo = dmin * .88, hi = dmax * 1.12;
      for (let l = 0; l < NL; l++) {
        const m = meshes[l][s], on = lo < bands[l][1] && hi >= bands[l][0];
        m.visible = on;
        if (on) {
          geos[l][s].instanceCount = cnt;
          const e = m.matrixWorld.elements; e[12] = wx; e[13] = wy; e[14] = wz;      // only used for front-to-back sorting
          stats.tris += cnt * lodGeo[l].tris;
        }
      }
      stats.chunks++; stats.trees += cnt;
    }
  }
  // hook: three calls this once per render() after the engine has placed the camera
  group.updateMatrixWorld = stream;
  ctx.scene.add(group);

  let lakeHeld = -10000;
  function sync(dt) {
    if (geo.lake > -9000) { lakeHeld = geo.lake; own.uWet.value = 0; }
    else if (own.uWet.value < 1) { own.uWet.value = Math.min(1, own.uWet.value + dt / 2.5); if (own.uWet.value >= 1) lakeHeld = -10000; }
    own.uGeoV.value.set(geo.forest, lakeHeld, geo.sea, geo.ice);
    own.uSection.value = geo.section; own.uSnow.value = geo.snow;
    group.visible = geo.forest > .002 && geo.stage > .5;
  }
  sync(0);

  return {
    group, stats, quality: q,
    update(dt, T) { sync(dt); dirty = true; },
    // main.js calls this on frames it does not draw (a full fade, an office slide's cover), so the forest keeps
    // streaming around the camera there and is in place when the picture comes back
    prefetch() { stream(); },
    set eager(v) { eager = v; }, get eager() { return eager; },
    // testing aid: the highest tree top (local metres, on the current ground) within r of (x, y); -Infinity if none.
    // tools/transition_scan.js checks the camera against it. A chunk not streamed in yet is generated into its slot
    // first, as the next render would (test runs draw only now and then, so streaming lags the camera there).
    // (fx, fy, cosMin): count only trees within that cone of the unit view direction (fx, fy), and any within 8 m
    topNear(x, y, r = 30, fx = 0, fy = 0, cosMin = -1) {
      let top = -Infinity;
      if (!group.visible) return top;
      const all = geo.stage < 5.999;
      for (let cj = Math.floor((y - r) / CHUNK); cj <= Math.floor((y + r) / CHUNK); cj++) {
        for (let ci = Math.floor((x - r) / CHUNK); ci <= Math.floor((x + r) / CHUNK); ci++) {
          const s = slotOf(ci, cj); if (sci[s] !== ci || scj[s] !== cj) generate(s, ci, cj);
          const XY = xyArr[s], C = cArr[s], n = all ? snT[s] + snA[s] : snT[s];
          for (let k = 0; k < n; k++) {
            const tx = XY[k * 2], ty = XY[k * 2 + 1], dx = tx - x, dy = ty - y, d2 = dx * dx + dy * dy;
            if (d2 > r * r || (cosMin > -1 && d2 > 64 && dx * fx + dy * fy < cosMin * Math.sqrt(d2))) continue;
            const z = terrain.heightAt(tx, ty) + C[k * 4] / 4; if (z > top) top = z;
          }
        }
      }
      return top;
    },
    dispose() {
      ctx.scene.remove(group);
      for (let l = 0; l < NL; l++) { for (const g of geos[l]) g.dispose(); mats[l].dispose(); }
    },
  };
}
