// tectonics: block-diagram cutaway walls, subduction diorama, magma -> plutons -> batholith,
// volcano plumes, the Sierra frontal fault + tilt arrows, and the bedrock section cap.
//
// Everything painted on a cut face comes from ONE 3D function, geology(q), in local map coords
// (x east, y north, z elevation, metres), so the south / west / east walls and the section cap agree
// at every corner. The diorama is schematic: horizontal distances are compressed (trench at x = -92 km)
// and the slab leaves the bottom of the block at z = -64 km (~100 km on screen at uExag 1.6).
//
// Reads geo: stage, cutaway, tectonics, sediment, magma, pluton, volcano, sea, section, exag (via env.uExag).
// Exposes (for other modules): westEdge (m, current west edge of the block), base (m, wall base elevation).
import { TERRAIN_GLSL } from '../engine/terrain.js';

const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------ shared GLSL
const COMMON = /* glsl */`
uniform float uTect, uCut, uSed, uMagma, uPluton, uVolcano, uSea, uSection, uFault, uMelt, uWest, uEast, uBase;
const float TRX = -92000.;                       // trench axis (local x, m)
float slabTop(float x){                          // top of the Farallon plate (m)
  float s = (x - TRX) / 1000., z;
  if (s < 0.) z = -4.6 - 1.9 * exp(s / 12.);
  else if (s < 60.) z = -6.5 - (.22 * s + .00525 * s * s);
  else z = -38.6 - .85 * (s - 60.);
  return z * 1000.;
}
float slabDz(float x){ float s = (x - TRX) / 1000.; return s < 0. ? -.158 * exp(s / 12.) : -(s < 60. ? .22 + .0105 * s : .85); }
float profW(float x){                            // schematic surface west of the regional terrain
  if (x < TRX) return slabTop(x);
  float t = clamp((x - TRX) / 56000., 0., 1.);
  return mix(-6500., -300., 1. - (1. - t) * (1. - t));
}
float extH(vec2 p){
  float edge = terrainHeight(vec2(uRegion.x, p.y));
  return mix(edge, profW(p.x), smoothstep(0., 22000., uRegion.x - p.x));
}
float surfH(vec2 p){                             // top of the block anywhere (regional terrain + extensions)
  if (p.x > uRegion.z + 1.) return stageF(2, vec2(uRegion.z, p.y));     // hanging wall stays at the pre-uplift level
  if (p.x < uRegion.x - 1.) return extH(p);
  return terrainHeight(p);
}
`;

const GEOLOGY = /* glsl */`
float sdArrow(vec2 p, vec2 a, vec2 b, float w, float head){
  vec2 d = b - a; float L = max(length(d), 1.); d /= L;
  vec2 q = vec2(dot(p - a, d), dot(p - a, vec2(-d.y, d.x)));
  head = min(head, L * .8);
  float shaft = max(abs(q.y) - w, max(-q.x, q.x - (L - head)));
  float hd = max(abs(q.y) - (L - q.x) / head * w * 2.5, (L - head) - q.x);
  return min(shaft, hd);
}
void paintArrow(inout vec3 alb, inout vec3 emi, vec2 P, vec2 a, vec2 b, float w, float amt, float fw, vec3 tint){
  if (amt <= 0.) return;
  float d = sdArrow(P, a, b, w, w * 3.4);
  float aa = fw * 1.1;
  float line = (1. - smoothstep(-aa, aa, d - max(w * .5, fw * 1.6))) * amt;
  float fill = (1. - smoothstep(-aa, aa, d)) * amt;
  // chevrons marching toward the head
  vec2 dir = normalize(b - a); float u = dot(P - a, dir);
  float chev = .5 + .5 * sin((u - abs(dot(P - a, vec2(-dir.y, dir.x))) * .9) / w * 1.6 - uTime * 2.2);
  alb = mix(alb, vec3(.015), line * .9); emi *= 1. - line;
  alb = mix(alb, vec3(.93, .93, .90) * tint, fill); emi += vec3(.30, .30, .27) * tint * fill * (.75 + .5 * chev);
}
vec3 speckle(vec3 base, vec3 q, float cell, float seed, float aa){
  // one round, anti-aliased crystal per cell (square hash cells read as pixel noise on the flat cut faces)
  vec3 g = q / cell, id = floor(g), f = fract(g);
  float s = hash13(id + seed);
  vec3 jp = .4 + .2 * vec3(hash13(id + seed + 17.1), hash13(id + seed + 31.7), hash13(id + seed + 47.3));
  float r = .27 + .13 * hash13(id + seed + 7.7);     // big enough that most cells a cut face slices show a crystal
  float m = 1. - smoothstep(r - aa, r + aa, length(f - jp));
  vec3 c = base;
  if (s > .80) c = vec3(.11, .105, .105);            // biotite / hornblende
  else if (s < .22) c = vec3(.82, .81, .78);         // plagioclase / quartz
  else if (s < .31) c = vec3(.66, .52, .45);         // K-feldspar
  return mix(base, c, m * .8);
}
vec3 graniteCol(vec3 q, float fw, float tint){
  vec3 c = mix(vec3(.52, .515, .50), vec3(.58, .545, .505), tint);
  vec2 g2 = vec2(q.x + q.y * .37, q.z + q.y * .21);
  c *= .80 + .34 * vnoise(g2 / 1700.) + .10 * (vnoise(g2 / 230.) - .5);
  vec2 gr2 = mat2(.8, -.6, .6, .8) * g2;                                                         // rotated: value-noise blobs stop lining up with the face
  float enc = smoothstep(.66, .74, fbm2(gr2 / vec2(900., 560.) + 11.)) * (1. - smoothstep(18., 60., fw));   // darker diorite enclaves (close views only)
  c = mix(c, c * vec3(.55, .56, .60), enc * .8);
  float dk = abs(fract((g2.x * .82 + g2.y * .57 + 600. * vnoise(g2 / 2600.)) / 3900.) - .5);    // pale aplite dikes
  float dkOn = smoothstep(.48, .62, vnoise(g2 / 7000. + 3.));                                    // only some dikes, not a hatching
  c = mix(c, vec3(.74, .72, .68), (1. - smoothstep(.0, .006 + fw / 3900., dk)) * .7 * dkOn * clamp(2. - fw / 60., 0., 1.));
  float lod = log2(max(fw, .2) * 7.), l0 = floor(lod);                   // crystals ~2-8 px at any distance (salt & pepper)
  vec3 qq = q + vec3(0., 0., q.y * .31);
  float c0 = exp2(l0), c1 = c0 * 2.;
  return mix(speckle(c, qq, c0, 0., fw / c0), speckle(c, qq, c1, 5., fw / c1), smoothstep(0., 1., lod - l0));
}
vec3 asthenosphere(vec2 xz, out vec3 e){
  float t = uSimTime * .02;
  vec2 w = xz / 9000.;
  w += .7 * vec2(sin(w.y * 1.3 + t), cos(w.x * 1.1 - t * .8));
  float n = fbm2(w + vec2(t * .5, 0.));
  float dpt = clamp((-xz.y - 26000.) / 40000., 0., 1.);
  vec3 c = mix(vec3(.40, .085, .03), vec3(.95, .36, .07), clamp(dpt * .75 + n * .6 - .15, 0., 1.));
  e = c * (.14 + .34 * dpt) * (.5 + n);
  return c * .55;
}
vec4 blobDef(int i){                              // centre x, half-width, magma stagger, cooling stagger
  if (i == 0) return vec4( 4500., 7600., .28, .12);
  if (i == 1) return vec4(14000., 7000., .00, .00);
  if (i == 2) return vec4(23500., 7800., .50, .50);
  if (i == 3) return vec4(33000., 7000., .14, .22);
  if (i == 4) return vec4(42500., 7600., .38, .36);
  return vec4(52000., 7400., .22, .30);
}
// q = local (x east, y north, z elev) in metres; hs = surface elevation above q; hang = 1 on the fault's hanging wall
void geology(vec3 q, float hs, float hang, float fw, out vec3 alb, out vec3 emi){
  emi = vec3(0.);
  float st = uStage, x = q.x, z = q.z;
  vec4 F = hFields(clamp(q.xy, uRegion.xy + 15., uRegion.zw - 15.));
  float ub = F.b;
  float upl = (1. - hang) * (F.r - ub) * smoothstep(0., 1., clamp(st - 2., 0., 1.));
  float zc = z - upl;                             // elevation in the pre-uplift frame
  float zt = slabTop(x);
  float depth = hs - z;
  vec3 c;
  bool ocean = x < TRX || z < zt;
  if (ocean) {
    float sl = slabDz(x), s = (x - TRX) / 1000.;
    float dp = (zt - z) * inversesqrt(1. + sl * sl);
    float arc = (s < 0. ? s : (s < 60. ? s + .0019 * s * s : 66.84 + 1.312 * (s - 60.))) * 1000. - uSimTime * 250.;
    float sedT = 800. * (1. - smoothstep(-4., 24., s));
    if (dp < sedT) c = vec3(.58, .49, .31) * (.9 + .2 * vnoise(vec2(arc / 900., dp / 120.)));
    else if (dp < 2800.) {                         // pillow basalt
      c = vec3(.065, .075, .10) * (.75 + .6 * vnoise(vec2(arc, dp) / 420.));
    } else if (dp < 7400.) {                       // gabbro with sheeted dikes (they ride the conveyor)
      float dk = smoothstep(.38, .5, abs(fract(arc / 4200.) - .5)) * clamp(1.6 - fw / 900., 0., 1.);
      c = mix(vec3(.17, .21, .19), vec3(.27, .31, .27), dk) * (.9 + .2 * vnoise(vec2(arc, dp) / 700.));
    } else if (dp < 36000.) {                      // rigid lithospheric mantle (peridotite)
      float mk = smoothstep(.44, .5, abs(fract(arc / 8400.) - .5)) * (1. - smoothstep(7400., 30000., dp));
      c = vec3(.17, .235, .095) * (.85 + .3 * vnoise(vec2(arc, dp) / 3600.)) * (1. + .22 * mk);
    } else { vec3 e; c = asthenosphere(vec2(x, z), e); emi = e; }
    float ln = max(260., fw * 1.3);
    c *= 1. - .55 * (1. - smoothstep(0., ln, abs(dp - 7400.))) * step(sedT, dp);         // oceanic Moho
    c *= 1. - .45 * (1. - smoothstep(0., ln, abs(dp - 36000.)));                         // base of the plate
  } else {
    float zM = mix(-9000., -33000., smoothstep(-90000., -36000., x));     // continental Moho
    float zL = zM - 15000.;
    if (z > zM) {
      float fol = vnoise(vec2(x / 5200., z / 620. + 2. * sin(x / 9000.)));
      c = mix(vec3(.50, .385, .27), vec3(.33, .245, .20), smoothstep(-11000., -19000., z)) * (.80 + .36 * fol);
      c *= 1. - .3 * (1. - smoothstep(0., max(200., fw * 1.2), abs(z + 15000. + 1500. * sin(x / 11000.))));
      float acc = 1. - smoothstep(16000., 36000., x - TRX);
      if (acc > 0.) {                               // accretionary wedge: scraped-off sediment, thrust slices
        float th = smoothstep(.3, .5, abs(fract((x - TRX + (z - zt) * 1.4) / 3800.) - .5));
        c = mix(c, vec3(.44, .39, .27) * (.8 + .25 * th), acc);
      }
    } else if (z > zL) c = vec3(.20, .255, .115) * (.85 + .3 * vnoise(vec2(x, z) / 3600.));
    else { vec3 e; c = asthenosphere(vec2(x, z), e); emi = e; }
    float ln = max(260., fw * 1.3);
    c *= 1. - .5 * (1. - smoothstep(0., ln, abs(z - zM)));
    c *= 1. - .4 * (1. - smoothstep(0., ln, abs(z - zL)));

    // ---- water leaving the slab, melt zone, rising diapirs (deep diorama only) ----
    if (uMelt > 0. && z < -8000.) {
      float up = z - zt;
      if (zt < -36000. && up < 9000.) {
        float dash = smoothstep(.55, .9, fract(up / 2600. - uSimTime * .09 + hash12(vec2(floor(x / 900.), 1.)) * 3.));
        float strk = smoothstep(.35, .0, abs(fract(x / 900.) - .5)) * step(.45, hash12(vec2(floor(x / 900.), 7.)));
        float wv = strk * dash * (1. - up / 9000.) * smoothstep(-36000., -44000., zt) * uMelt * clamp(2. - fw / 500., 0., 1.);
        c = mix(c, vec3(.55, .8, 1.), wv * .8); emi += vec3(.25, .5, .8) * wv;
      }
      float mz = exp(-dot((vec2(x, z) - vec2(-6000., -56500.)) / vec2(11000., 4200.), (vec2(x, z) - vec2(-6000., -56500.)) / vec2(11000., 4200.)));
      emi += vec3(1.5, .45, .06) * mz * uMelt * (.35 + .65 * vnoise(vec2(x, z) / 900. + vec2(0., -uSimTime * .2)));
      for (int k = 0; k < 3; k++) {
        float fk = float(k);
        vec2 src = vec2(-12000. + 6000. * fk, -56000.), dst = vec2(k == 2 ? 33000. : 4500. + 9500. * fk, -11000.);
        float t = (z - src.y) / (dst.y - src.y);
        if (t > -.02 && t < 1.04) {
          float xp = mix(src.x, dst.x, pow(clamp(t, 0., 1.), 1.6)) + 800. * sin(z / 3100. + fk * 2.);
          float w = .5 + .5 * sin(6.2832 * (t * 5. - uSimTime * .06 - fk * .37));
          float r = 380. + 1500. * w * w * w + fw * .7;
          float gl = smoothstep(r, r * .25, abs(x - xp)) * smoothstep(-.02, .05, t) * uMelt;
          c = mix(c, vec3(.05, .02, .01), gl * .8);
          emi += mix(vec3(1.1, .18, .02), vec3(2.1, .85, .16), gl * gl) * gl;
        }
        vec2 cr = (vec2(x, z) - dst) / vec2(2600., 1700.);                 // small crustal chamber under each cone
        float ch = smoothstep(1., .55, length(cr) + .25 * (vnoise(vec2(x, z) / 700.) - .5)) * uMelt;
        c = mix(c, vec3(.05, .02, .01), ch * .8);
        emi += vec3(2.0, .75, .14) * ch * (.7 + .3 * sin(uSimTime * .4 + fk * 2.));
      }
    }

    // ---- shallow geology: (meta)sediment package, volcanic cover, basin fill ----
    float zV = ub + 380.;
    float zRef = st < 1. ? hs - max(hs - zV, 0.) * smoothstep(.3, 1., st) : zV;
    float T = 2600. * max(uSed, clamp(st, 0., 1.));
    float dmr = zRef - zc;
    float fold = smoothstep(.15, 1., st);
    if (dmr < 0.) {                                  // volcanic rocks: alternating lava + ash (stratovolcano pile)
      float band = fract(depth / 88. + 1.5 * vnoise(vec2(x, q.y) / 1300.));
      float k = clamp(1.5 - fw / 60., 0., 1.);
      c = mix(vec3(.20, .175, .16), mix(vec3(.105, .09, .085), vec3(.33, .29, .25), step(.55, band)), k);
      c = mix(c, vec3(.30, .14, .09), .5 * k * step(.93, hash12(vec2(floor(depth / 88. + .5), 2.))));
    } else if (dmr < T) {
      float lc = (T - dmr - fold * (360. * sin(x / 2100. + 1.7 * sin(x / 6100.)) + 220. * sin(q.y / 1700. + x / 5000.))) / 240.
               + .7 * vnoise(vec2(x, q.y) / 5200.);
      float li = floor(lc), lf = lc - li, hh = hash12(vec2(li, 3.7));
      vec3 lay = hh < .4 ? vec3(.61, .50, .32) : (hh < .72 ? vec3(.70, .68, .58) : vec3(.26, .26, .275));   // sand, lime mud, shale
      lay *= .88 + .24 * hash12(vec2(li, 9.1));
      lay *= mix(.78, 1., smoothstep(0., .1 + fw / 240., lf));
      lay = mix(lay, vec3(.50, .45, .37), clamp(fw / 260. - .3, 0., .7));
      c = mix(lay, lay * vec3(.33, .36, .43) + vec3(.015, .02, .025), fold * .9);                           // metamorphosed
      c *= 1. - .35 * (1. - smoothstep(0., max(60., fw), dmr));                                              // unconformity line
    }
    if (hang > .5 && depth < 460. * uFault) {        // basin fill on the down-dropped block
      c = vec3(.52, .44, .30) * (.82 + .3 * step(.5, fract(depth / 70.)) * clamp(1.5 - fw / 40., 0., 1.));
    }

    // ---- magma bodies -> plutons -> batholith ----
    float P = max(uPluton, smoothstep(1.6, 2., st));
    float gate = smoothstep(.4, .9, st);
    if ((P > 0. || uMagma > 0.) && gate > 0. && x > -14000. && zc > -17000.) {
      float d1 = 1e9, d2 = 1e9, heat = 0., id = 0., gmax = 0.;
      float hotOn = clamp(uMagma * 3., 0., 1.);
      for (int i = 0; i < 6; i++) {
        vec4 B = blobDef(i); float fi = float(i);
        float g = max(smoothstep(B.z, B.z + .45, uMagma), P) * gate;
        if (g <= 0.) continue;
        float sc = g * (.70 + .46 * P);
        vec2 cen = vec2(B.x + 2200. * sin(q.y / 8000. + fi * 1.7), -5200. - 500. * sin(fi * 2.3) - (1. - g) * 8000.);
        vec2 e = vec2(B.y, 6800. + 600. * cos(fi * 1.3)) * sc;
        float d = (length((vec2(x, zc) - cen) / e) - 1.) * min(e.x, e.y);
        float h = smoothstep(0., .12, g) * (1. - smoothstep(B.w, B.w + .5, P)) * hotOn;
        if (i == 2) h = max(h, .24 * hotOn * g * (.75 + .25 * sin(uTime * 1.4)));      // the youngest body keeps a faint pulse
        gmax = max(gmax, g);
        if (d < d1) { d2 = d1; d1 = d; heat = h; id = fi; } else if (d < d2) d2 = d;
      }
      float nz = fbm2(vec2(x + q.y * .3, zc) / 2200.);
      float zG = ub + 150. + smoothstep(1.9, 2.1, st) * 1e5;                           // roof until erosion strips it
      float d = max(d1 + (nz - .5) * 1100., zc - zG);
      if (d < 0.) {
        vec3 gr = graniteCol(q, fw, fract(id * .37 + .2));
        gr *= 1. - .16 * (1. - smoothstep(0., max(90., fw * 1.2), d2 - d1));            // contacts between plutons
        float core = clamp(-d / 2600., 0., 1.);
        float tmp = heat - (1. - core) * (1. - heat) * .9;
        float glow = smoothstep(0., .6, tmp);
        float sw = fbm2(vec2(x, zc) / 1500. + vec2(sin(uSimTime * .05 + zc / 3000.), -uSimTime * .04));
        c = mix(gr, vec3(.07, .03, .02), glow);
        emi = mix(vec3(.62, .07, .006), vec3(1.6, .50, .07), glow * glow * (.25 + 1.1 * sw * sw)) * glow * (.5 + .7 * sw);
      } else if (d < 1900.) {
        float w = (1. - d / 1900.); w = (1. - (1. - w) * (1. - w) * (1. - w)) * gmax;
        vec3 horn = vec3(.095, .08, .095) * (.80 + .38 * vnoise3(q / max(fw * 5., 80.)) + .25 * (fbm2(vec2(x * .25, zc) / 420.) - .5));   // fine-grained, faint relict bedding
        c = mix(c, horn, w * .92);                                                     // contact-metamorphic halo
        emi = emi * (1. - w) + vec3(1.0, .17, .02) * heat * exp(-d / 380.) * .7;
      }
    }
  }
  alb = c;
}
`;

// ------------------------------------------------------------------ module
export async function create(ctx) {
  const { THREE, scene, env, geo, terrain, quality } = ctx;
  const { NOISE, ENV_UNIFORMS, FOG } = ctx.glsl;
  const HEAD = `${NOISE}\n${ENV_UNIFORMS}\n${TERRAIN_GLSL}\n${COMMON}`;

  const U = {
    uTect: { value: 0 }, uCut: { value: 0 }, uSed: { value: 0 }, uMagma: { value: 0 }, uPluton: { value: 0 },
    uVolcano: { value: 0 }, uSea: { value: -10000 }, uSection: { value: -1e9 }, uFault: { value: 0 }, uMelt: { value: 0 },
    uWest: { value: -22000 }, uEast: { value: 50000 }, uBase: { value: -8000 },
  };
  const shared = { ...env, ...terrain.uniforms, ...U };
  const R = terrain.uniforms.uRegion.value;                 // (x0, y0, x1, y1)
  const [NX, NY] = quality.loGrid;
  const UW = (-130000 - R.x) / (R.z - R.x), UE = 1 + 14000 / (R.z - R.x);    // aUV.x of the far west / far east columns

  const geomFrom = (uv, row, idx) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(uv.length / 2 * 3), 3));
    g.setAttribute('aUV', new THREE.Float32BufferAttribute(uv, 2));
    if (row) g.setAttribute('aRow', new THREE.Float32BufferAttribute(row, 1));
    g.setIndex(idx);
    return g;
  };
  // vertical strip: one (top, bottom) vertex pair per column
  const strip = (cols) => {
    const uv = [], row = [], idx = [];
    cols.forEach((c, i) => { uv.push(c[0], c[1], c[0], c[1]); row.push(0, 1); if (i) { const a = 2 * i - 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } });
    return geomFrom(uv, row, idx);
  };
  const grid = (us, vs) => {
    const uv = [], idx = [], n = us.length;
    for (const v of vs) for (const u of us) uv.push(u, v);
    for (let j = 0; j < vs.length - 1; j++) for (let i = 0; i < n - 1; i++) { const a = j * n + i; idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n); }
    return geomFrom(uv, null, idx);
  };
  const lin = (a, b, n, incl = true) => { const o = []; for (let i = 0; i < (incl ? n + 1 : n); i++) o.push(a + (b - a) * i / n); return o; };
  const vsY = lin(0, 1, NY).map((_, j) => j / NY), usX = lin(0, 1, NX).map((_, i) => i / NX);     // exactly the terrain's edge vertices

  // ---------------- walls ----------------
  const WALL_VS = /* glsl */`
    ${HEAD}
    attribute vec2 aUV; attribute float aRow;
    varying vec3 vQ, vW; varying float vH;
    void main(){
      vec2 p = mix(uRegion.xy, uRegion.zw, aUV);
      p.x = clamp(p.x, uWest, uEast);
      float h = surfH(p);
      float top = uSea > -9000. ? max(h, uSea) : h;
      float z = mix(top, mix(top, min(uBase, top), uCut), aRow);
      vQ = vec3(p, z); vH = h; vW = vec3(p.x, z * uExag, -p.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
    }`;
  const WALL_FS = /* glsl */`
    ${HEAD}
    ${FOG}
    ${GEOLOGY}
    uniform float uKind;
    varying vec3 vQ, vW; varying float vH;
    void overlays(vec3 q, float hs, float fw, inout vec3 alb, inout vec3 emi){
      float ex = uExag; vec2 P = vec2(q.x, q.z * ex); float pw = fw * 1.3;
      if (uTect > .4) {                             // plate-motion arrows
        float a = smoothstep(.45, .9, uTect);
        paintArrow(alb, emi, P, vec2(-125000., -22000. * ex), vec2(-103000., -22000. * ex), 1500., a, pw, vec3(1.));
        paintArrow(alb, emi, P, vec2(-69000., -29500. * ex), vec2(-47500., -43000. * ex), 1500., a, pw, vec3(1.));
        paintArrow(alb, emi, P, vec2(35000., -22500. * ex), vec2(15000., -22500. * ex), 1500., a, pw, vec3(1.));
      }
      if (uFault > 0.) {
        float k = smoothstep(0., 1., clamp(uStage - 2., 0., 1.));
        float hw = stageF(2, vec2(uRegion.z, q.y));
        // pre-uplift level, dashed (how far the block has risen)
        if (q.x < uRegion.z) {
          float zU = hFields(q.xy).b, lw = max(55., fw * 1.2);
          float dsh = step(fract(q.x / 1500.), .55) * (1. - smoothstep(lw, lw + fw, abs(q.z - zU))) * step(lw * 2.5, hs - q.z);
          alb = mix(alb, vec3(.95), dsh * uFault * .8); emi += vec3(.2) * dsh * uFault;
        }
        // graded uplift arrows: longer toward the east = the block tilts west
        if (q.x < uRegion.z - 3000.) for (int i = 0; i < 5; i++) {
          float xa = -14000. + 14000. * float(i);
          if (abs(q.x - xa) > 1600.) continue;
          vec2 pa = vec2(xa, q.y);
          float ha = terrainHeight(pa), up = max(ha - hFields(pa).b, 0.);
          paintArrow(alb, emi, P, vec2(xa, (ha - 2.4 * up - 900.) * ex), vec2(xa, (ha - 260.) * ex), 400., uFault * smoothstep(40., 160., up), pw, vec3(1., .74, .16));
        }
        // fault plane: dips ~66 deg east from the foot of the scarp, with slip half-arrows
        if (q.x > uRegion.z - 6000.) {
          vec2 dn = normalize(vec2(.407, -.914 * ex));                               // down-dip in (x, z*ex)
          vec2 f0 = vec2(uRegion.z, hw * ex);
          vec2 rel = P - f0; float dl = dot(rel, vec2(-dn.y, dn.x));                  // + = hanging-wall side
          float along = dot(rel, dn);
          if (q.x > uRegion.z && along > 0.) {
            float lw = max(130., fw * 1.8);
            float line = 1. - smoothstep(lw, lw + fw * 1.2, abs(dl));
            alb = mix(alb, vec3(.10, .015, .01), line * uFault); emi *= 1. - line * uFault;
            emi += vec3(1.5, .22, .05) * (1. - smoothstep(0., lw * .5, abs(dl))) * uFault * (.35 + .65 * k * (1. - k) * 4.);
          }
          vec2 nrm = vec2(-dn.y, dn.x) * sign(dn.x);
          vec2 c0 = f0 + dn * 5200.;
          float L = 2300. + 1500. * k;
          paintArrow(alb, emi, P, c0 - nrm * 1750. + dn * L, c0 - nrm * 1750. - dn * L, 400., uFault, pw, vec3(1., .74, .16));   // Sierra block: up
          paintArrow(alb, emi, P, c0 + nrm * 1750. - dn * L, c0 + nrm * 1750. + dn * L, 400., uFault, pw, vec3(1., .74, .16));   // basin block: down
        }
      }
    }
    void main(){
      vec3 q = vQ; float hs = vH;
      if (q.x < uSection) discard;
      float fw = max(length(fwidth(q)), .01);
      vec3 N = uKind < .5 ? vec3(0., 0., 1.) : (uKind < 1.5 ? vec3(-1., 0., 0.) : vec3(1., 0., 0.));
      vec3 alb, emi = vec3(0.);
      if (uSea > -9000. && hs < uSea && q.z > hs + .5) {   // the water column in section
        float d = max(uSea - q.z, 0.);
        alb = mix(vec3(.045, .20, .31), vec3(.006, .04, .11), 1. - exp(-d / 1200.));
        alb += vec3(.16, .28, .32) * (1. - smoothstep(0., max(30., fw * 1.5), d));
        emi = alb * .1;
      } else {
        float hang = 0.;
        if (q.x > uRegion.z) hang = step(uRegion.z + (hs - q.z) * .445, q.x);
        geology(q, hs, hang, fw, alb, emi);
        if (uKind < .5) overlays(q, hs, fw, alb, emi);
        alb *= mix(.72, 1., smoothstep(0., 1500., q.z - uBase));                      // grounding shade at the base
      }
      vec3 sunN = mix(uSunColor, vec3(dot(uSunColor, vec3(.3333))), .6);
      vec3 L = sunN * (.22 + .30 * max(dot(N, uSunDir), 0.)) + uSkyAmb * 1.1 + vec3(.05 + .10 * smoothstep(-.12, .12, uSunDir.y));
      vec3 col = alb * L + emi;
      col = mix(col, applyFog(col, vW), .3);
      gl_FragColor = vec4(col, 1.);
    }`;
  const wallMat = (kind) => new THREE.ShaderMaterial({
    uniforms: { ...shared, uKind: { value: kind } }, vertexShader: WALL_VS, fragmentShader: WALL_FS, side: THREE.DoubleSide,
  });
  const add = (mesh, order = 0) => { mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.visible = false; mesh.renderOrder = order; scene.add(mesh); return mesh; };

  const southCols = [
    ...lin(UW, 0, 180, false).map(u => [u, 0]),
    ...usX.map(u => [u, 0]),
    ...lin(1, UE, 8).slice(1).map(u => [u, 0]),
  ];
  const south = add(new THREE.Mesh(strip(southCols), wallMat(0)));
  const west = add(new THREE.Mesh(strip(vsY.map(v => [UW, v])), wallMat(1)));
  const east = add(new THREE.Mesh(strip(vsY.map(v => [1, v])), wallMat(2)));
  const eastF = add(new THREE.Mesh(strip(vsY.map(v => [UE, v])), wallMat(2)));

  // ---------------- top surfaces of the extensions (west ocean floor / forearc, east basin) ----------------
  const TOP_VS = /* glsl */`
    ${HEAD}
    attribute vec2 aUV;
    varying vec3 vQ, vW, vN;
    void main(){
      vec2 p = mix(uRegion.xy, uRegion.zw, aUV);
      p.x = clamp(p.x, uWest, uEast);
      float h = surfH(p), e = 350.;
      float hx = surfH(p + vec2(e, 0.)) - surfH(p - vec2(e, 0.)), hy = surfH(p + vec2(0., e)) - surfH(p - vec2(0., e));
      vN = normalize(vec3(-hx * uExag, 2. * e, hy * uExag));
      vQ = vec3(p, h); vW = vec3(p.x, h * uExag, -p.y);
      gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
    }`;
  const TOP_FS = /* glsl */`
    ${HEAD}
    ${FOG}
    varying vec3 vQ, vW, vN;
    void main(){
      vec2 p = vQ.xy; vec3 n = normalize(vN); vec3 alb;
      if (p.x < uRegion.x) {
        vec3 seaC = vec3(.42, .40, .34) * (.85 + .3 * fbm2(p / 300.));
        vec3 arcC = vec3(.25, .22, .20) * (.8 + .4 * fbm2(p / 150.));
        vec3 oce = mix(vec3(.11, .12, .14), vec3(.40, .37, .30), smoothstep(-5200., -2500., vQ.z)) * (.8 + .4 * fbm2(p / 2200.));
        alb = mix(mix(seaC, arcC, smoothstep(0., 1., clamp(uStage, 0., 1.))), oce, smoothstep(0., 22000., uRegion.x - p.x));
        if (uSea > -9000. && vQ.z < uSea) alb *= mix(vec3(1.), vec3(.25, .5, .6), 1. - exp(-(uSea - vQ.z) / 700.));
      } else {
        alb = mix(vec3(.36, .31, .24), vec3(.44, .40, .31), fbm2(p / 900.)) * (.85 + .3 * fbm2(p / 120.));
      }
      vec3 col = alb * (uSunColor * max(dot(n, uSunDir), 0.) + uSkyAmb * (.55 + .45 * n.y) + uGroundAmb * (.5 - .5 * n.y));
      gl_FragColor = vec4(applyFog(col, vW), 1.);
    }`;
  const topMat = new THREE.ShaderMaterial({ uniforms: { ...shared }, vertexShader: TOP_VS, fragmentShader: TOP_FS, side: THREE.DoubleSide });
  const topW = add(new THREE.Mesh(grid(lin(UW, 0, 72), vsY), topMat));
  const topE = add(new THREE.Mesh(grid(lin(1, UE, 6), vsY), topMat));

  // ---------------- ocean surface over the west extension ----------------
  const seaMat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */`
      ${HEAD}
      attribute vec2 aUV; varying vec3 vW; varying vec2 vP;
      void main(){
        vec2 p = mix(uRegion.xy, uRegion.zw, aUV); p.x = clamp(p.x, uWest, uRegion.x);
        vP = p; vW = vec3(p.x, uSea * uExag, -p.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${HEAD}
      ${FOG}
      varying vec3 vW; varying vec2 vP;
      void main(){
        float bed = extH(vP);
        if (bed > uSea) discard;
        float dep = uSea - bed;
        vec3 V = normalize(vW - cameraPosition);
        vec2 w = vP / 900.;
        float r1 = fbm2(w + vec2(uSimTime * .03, uSimTime * .02)), r2 = fbm2(w * 2.3 - vec2(uSimTime * .04, 0.));
        vec3 n = normalize(vec3((r1 - .5) * .22, 1., (r2 - .5) * .22));
        float fr = .03 + .97 * pow(1. - max(dot(-V, n), 0.), 5.);
        vec3 deep = mix(vec3(.02, .16, .20), vec3(.004, .03, .075), 1. - exp(-dep / 900.)) * (uSkyAmb * 2.2 + uSunColor * .22);
        vec3 col = mix(deep, uFogColor * .85, fr);
        col += uSunColor * pow(max(dot(reflect(V, n), uSunDir), 0.), 180.) * 1.5;
        float a = mix(.55, .93, 1. - exp(-dep / 500.));
        gl_FragColor = vec4(applyFog(col, vW), max(a, fr));
      }`,
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const sea = add(new THREE.Mesh(grid([UW, 0], [0, 1]), seaMat), 2);

  // ---------------- section cap (solid bedrock slice on the x = geo.section plane) ----------------
  const CAP_Z0 = 200, CAP_Z1 = 4400;
  const capGeo = new THREE.BufferGeometry();
  capGeo.setAttribute('position', new THREE.Float32BufferAttribute([R.y, CAP_Z0, 0, R.w, CAP_Z0, 0, R.y, CAP_Z1, 0, R.w, CAP_Z1, 0], 3));
  capGeo.setIndex([0, 1, 2, 2, 1, 3]);
  const capMat = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: /* glsl */`
      ${HEAD}
      varying vec3 vQ, vW;
      void main(){
        vQ = vec3(uSection, position.x, position.y); vW = vec3(uSection, position.y * uExag, -position.x);
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${HEAD}
      ${FOG}
      ${GEOLOGY}
      varying vec3 vQ, vW;
      void main(){
        vec3 q = vQ; vec2 p = q.xy;
        float h = terrainHeight(p);
        float aa = max(fwidth(q.z), .02) * .75;
        float cov = smoothstep(h + aa, h - aa, q.z);
        if (cov < .02) discard;
        float fw = max(length(fwidth(q)), .01);
        vec3 alb, emi;
        geology(vec3(q.x, q.y, q.z), h, 0., fw, alb, emi);
        float dpt = h - q.z;
        // joints: steep sets + sheeting parallel to the surface near the top
        float jf = clamp(1.4 - fw / 9., 0., 1.);
        float jv = 1. - smoothstep(.0, .035 + fw / 140., abs(fract((q.y + 40. * vnoise(vec2(q.y, q.z) / 160.) + q.z * .12) / 140.) - .5));
        float jv2 = 1. - smoothstep(.0, .03 + fw / 310., abs(fract((q.y - q.z * .3 + 90. * vnoise(vec2(q.y, q.z) / 420.)) / 310.) - .5));
        float sh = 1. - smoothstep(.0, .05 + fw / 46., abs(fract((dpt + 9. * vnoise(vec2(q.y, 0.) / 90.)) / 46.) - .5));
        sh *= 1. - smoothstep(60., 260., dpt);
        alb *= 1. - jf * .38 * max(max(jv * step(.35, hash12(vec2(floor(q.y / 140.), 1.))), jv2 * .8), sh * .8);
        alb *= mix(.55, 1., smoothstep(0., max(14., fw * 2.2), dpt));     // weathered rind / crisp top edge
        alb *= vec3(.86, .84, .80) * mix(.82, 1., smoothstep(0., 500., dpt) * (1. - .25 * smoothstep(400., 1600., dpt)));
        if (uStage > 5.01) {                                               // valley fill (lake sediment) above bedrock
          float bed = hToday(p) - hFields(p).a;
          if (q.z > bed) alb = vec3(.50, .43, .30) * (.8 + .3 * step(.5, fract((q.z - bed) / 14.)) * clamp(1.5 - fw / 7., 0., 1.));
        }
        alb *= mix(.42, 1., smoothstep(CAPZ0, CAPZ0 + 900., q.z));         // sinks into shadow at the base
        vec3 sunN = mix(uSunColor, vec3(dot(uSunColor, vec3(.3333))), .6);
        vec3 L = sunN * (.20 + .30 * max(-uSunDir.x, 0.)) + uSkyAmb * 1.1 + vec3(.03 + .10 * smoothstep(-.12, .12, uSunDir.y));
        vec3 col = alb * L + emi;
        gl_FragColor = vec4(applyFog(col, vW), cov);
      }`.replace(/CAPZ0/g, CAP_Z0.toFixed(1)),
    side: THREE.DoubleSide, alphaToCoverage: true,
  });
  const cap = add(new THREE.Mesh(capGeo, capMat));

  // ---------------- volcano plumes ----------------
  const NP = quality.name === 'low' ? 44 : quality.name === 'med' ? 64 : 84;      // puffs per cone
  let seedState = 0x9e3779b9;
  const rnd = () => { seedState ^= seedState << 13; seedState ^= seedState >>> 17; seedState ^= seedState << 5; return ((seedState >>> 0) % 1e6) / 1e6; };
  const pg = new THREE.InstancedBufferGeometry();
  pg.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0], 3));
  pg.setIndex([0, 1, 2, 2, 1, 3]);
  const seeds = new Float32Array(4 * NP * 4);
  for (let v = 0; v < 4; v++) for (let i = 0; i < NP; i++) { const k = (i * 4 + v) * 4; seeds[k] = v; seeds[k + 1] = (i + rnd()) / NP; seeds[k + 2] = rnd(); seeds[k + 3] = rnd(); }
  pg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  pg.instanceCount = 4 * NP;
  const vents = [0, 1, 2, 3].map(() => new THREE.Vector4());
  const plumeMat = new THREE.ShaderMaterial({
    uniforms: { ...env, uVent: { value: vents }, uVolcano: U.uVolcano },
    vertexShader: /* glsl */`
      ${ENV_UNIFORMS}
      uniform vec4 uVent[4]; uniform float uVolcano;
      attribute vec4 aSeed;
      varying vec2 vUv; varying vec4 vS; varying vec3 vW, vR, vU, vF; varying float vAge, vHgt;
      void main(){
        int vi = int(aSeed.x + .5);
        vec4 V = uVent[vi];
        float life = 52.;
        float tt = uSimTime / life + aSeed.y;
        float age = fract(tt), gen = floor(tt);
        float r1 = fract(sin((gen + aSeed.z * 31.7) * 12.9898) * 43758.5453), r2 = fract(sin((gen + aSeed.w * 17.3) * 78.233) * 24634.6345);
        float pulse = .62 + .38 * sin(uSimTime * .09 + aSeed.x * 2.1 + sin(uSimTime * .031 + aSeed.x) * 2.);     // surges
        float Hmax = mix(4200., 9000., r1) * (.55 + .45 * uVolcano) * pulse;
        float rise = Hmax * (1. - exp(-3.6 * age)) / .973;
        float ang = r2 * 6.2832 + aSeed.z * 40.;
        float spread = V.w * .012 + (500. + 2800. * r1) * smoothstep(.22, 1., age);
        vec2 wind = normalize(vec2(1., .32)) * (11000. * age * age + 1500. * age);
        vec3 loc = vec3(V.xy + vec2(cos(ang), sin(ang)) * spread * (.3 + .7 * aSeed.w) + wind, V.z - 120. + rise);
        float size = mix(380., 3100., pow(age, .75)) * (.75 + .5 * aSeed.w);
        vec3 c = vec3(loc.x, loc.z * uExag, -loc.y);
        vR = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
        vU = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vF = cross(vR, vU);
        float rot = aSeed.z * 6.2832 + age * (aSeed.w - .5) * 2.5;
        vec2 o = mat2(cos(rot), -sin(rot), sin(rot), cos(rot)) * position.xy;
        vW = c + (vR * o.x + vU * o.y) * size;
        vUv = position.xy; vS = aSeed; vAge = age; vHgt = rise;
        gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${NOISE}
      ${ENV_UNIFORMS}
      ${FOG}
      uniform float uVolcano;
      varying vec2 vUv; varying vec4 vS; varying vec3 vW, vR, vU, vF; varying float vAge, vHgt;
      void main(){
        float r = length(vUv);
        if (r > 1.) discard;
        float n = fbm2(vUv * 2.2 + vS.zw * 37. + vec2(0., -uSimTime * .012));
        float a = smoothstep(1., .25, r + (n - .5) * 1.1) * smoothstep(1., .62, r);
        a *= smoothstep(0., .03, vAge) * (1. - smoothstep(.45, 1., vAge)) * uVolcano * mix(.95, .4, vAge);
        if (a < .004) discard;
        vec3 nl = normalize(vec3(vUv * (.8 + .6 * n), sqrt(max(1. - r * r, 0.)) + .25));
        vec3 N = normalize(vR * nl.x + vU * nl.y + vF * nl.z);
        vec3 ash = mix(vec3(.075, .068, .064), vec3(.34, .325, .31), smoothstep(0., .8, vAge)) * (.65 + .7 * n);
        float ndl = dot(N, uSunDir);
        vec3 col = ash * (uSunColor * (.18 + .82 * smoothstep(-.35, .9, ndl)) + uSkyAmb * (.7 + .3 * N.y) + uGroundAmb);
        float under = exp(-vHgt / 650.);
        col += vec3(3.2, .8, .12) * under * (.15 + .85 * max(-N.y, 0.)) * (.4 + .6 * n) * uVolcano;        // lit from the lava below
        col += vec3(5., 1.6, .25) * exp(-vAge * 90.) * smoothstep(.7, .0, r);                                // incandescent jet at the vent
        gl_FragColor = vec4(applyFog(col, vW), a);
      }`,
    transparent: true, depthWrite: false,
  });
  const plumes = add(new THREE.Mesh(pg, plumeMat), 6);

  // ---------------- per-frame ----------------
  const api = {
    westEdge: -22000, base: -8000,
    update() {
      const cut = geo.cutaway, tect = geo.tectonics, st = geo.stage;
      const wallsOn = cut > 0.002;
      const te = wallsOn ? sm(0, 1, tect) : 0;
      U.uTect.value = wallsOn ? tect : 0; U.uCut.value = cut; U.uSed.value = geo.sediment; U.uMagma.value = geo.magma; U.uPluton.value = geo.pluton;
      U.uVolcano.value = geo.volcano; U.uSea.value = geo.sea; U.uSection.value = geo.section;
      const fault = wallsOn ? cut * sm(2.0, 2.15, st) * (1 - sm(3.05, 3.5, st)) : 0;
      U.uFault.value = fault;
      U.uMelt.value = te * Math.max(geo.magma, sm(0.15, 0.75, st)) * (1 - sm(1.5, 2, st));
      U.uWest.value = api.westEdge = R.x - 108000 * te;
      U.uEast.value = R.z + 13000 * sm(0, 0.6, fault);
      U.uBase.value = api.base = -8000 - 56000 * te;

      south.visible = west.visible = east.visible = wallsOn;
      topW.visible = wallsOn && te > 0.0005;
      sea.visible = topW.visible && geo.sea > -9000;
      eastF.visible = topE.visible = fault > 0.0005;
      cap.visible = geo.section > -1e8;

      const vol = geo.volcano;
      plumes.visible = vol > 0.01;
      if (plumes.visible) {
        const cs = terrain.uniforms.uVolc.value;
        for (let i = 0; i < 4; i++) vents[i].set(cs[i].x, cs[i].y, terrain.heightAt(cs[i].x, cs[i].y), cs[i].w);
      }
    },
    dispose() {
      for (const m of [south, west, east, eastF, topW, topE, sea, cap, plumes]) { scene.remove(m); m.geometry.dispose(); }
      for (const m of [south, west, east, eastF, topW, sea, cap, plumes]) m.material.dispose();
    },
  };
  return api;
}
