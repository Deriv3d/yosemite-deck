// Sky module: analytic atmosphere (Rayleigh + Mie style), sun / moon / stars / Milky Way, a ray-marched
// cumulus slab + cirrus sheet, and layered valley mist. Owns the env lighting (ownsLighting: true).
//
// reads  geo: timeOfDay, mist, cutaway, lake, sea      env: uSimTime, uTime, uExag, uPhotoMix
// writes env: uSunDir, uSunColor, uSkyAmb, uGroundAmb, uFogColor
import * as THREE from 'three';
import { sunAngles } from '../engine/skybase.js';
import { TERRAIN_GLSL } from '../engine/terrain.js';

const D2R = Math.PI / 180;
const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;
const fract = (x) => x - Math.floor(x);

// ------------------------------------------------------------------ cloud layer constants (metres, un-exaggerated)
const CLOUD_BASE = 5600, CLOUD_TOP = 6900, CIRRUS_H = 10500;
const WIND = [26, 9];                       // m/s (east, south) of sim time

// ------------------------------------------------------------------ civil twilight (the Tunnel View photo's moment)
// With the sun a few degrees below the horizon there is no direct light: the land is lit by the whole sky (lilac:
// blue zenith + the pink anti-twilight arch) and by the glowing cloud deck and horizon on the sun's side (a broad,
// shadowless peach-pink lobe). Levels are "exposed for twilight" (as a photographer would), so the land stays
// readable instead of going to night-grey. Weight tw: 1 for the sun 1-4 deg down, 0 above +4 deg and below -9.5 deg.
// The sky also changes: cumulus thin out, a stratiform deck lit from below takes over, the zenith turns deep blue,
// and the valley fills with radiation fog. Fields are read every frame (tweak live via ctx.mods.sky.twilight).
const TW = {
  sky: [0.42, 0.52, 0.98],   // added to the sky ambient (hemispherical: every module reads uSkyAmb)
  gnd: [0.09, 0.09, 0.15],   // added to the ground bounce (snow, valley floor)
  lobe: [0.64, 0.27, 0.33],  // the directional glow lobe (uTwiCol; terrain, trees, water, mist)
  away: [0.21, 0.26, 0.47],  // sky light taken back from steep faces, most from those turned away (uTwiAway)
  lobeEl: 30,                // its elevation (deg): the lit cloud deck overhead, not the horizon
  lobeSouth: 0.6,            // its azimuth, from the sun's toward due south (0..1): where the lit deck is
  zen: [0.00, 0.16, 0.40],   // deep-blue twilight zenith added to the dome, strongest away from the glow
  deck: 1,                   // stratiform deck: extra coverage of the high sheet layer (0..1)
  cumulus: 0.75,             // fraction of the cumulus cover removed
  fog: 0.6,                  // valley mist density boost (dawn / dusk radiation fog)
  fogSpread: 1,              // ... and a little more of the valley floor covered by banks (0..1)
  mistTint: [1.45, 0.90, 0.81], // ... lit pink-white by the deck
  anchor: 0,                 // ... its banks lie where the photo has them (BANKS below) instead of drifting noise (0..1).
                             // 0 since 2026-12-05: the 3D Tunnel View now holds on screen (intro, Reading the Landscape),
                             // and on their own the anchored banks read as hard pink discs over the forest
  haze: [0.17, 0.18, 0.30],  // twilight haze in-scatter (uTwiHaze; glsl.js FOG): far walls lift and soften
  hazeK: 2e-4,               // ... its extinction per metre (a 700 m layer, from 2 km out)
  glow: [0.05, 0.30, 0.18],  // added to the horizon glow toward the sun: cream-yellow rather than orange
  clear: [1.1, 1.6, 1.45],   // the sky well to the side of the glow (the photo's top-left corner) clears to light blue
  mass: [-8, 12, 15, 5],     // the lit deck's big coral mass, fixed to the sun: azimuth from the sun, elevation,
                             // and their half-widths (deg); it does not drift with the wind
  massGain: 0.35,             // ... and how much brighter its core is
};
// Valley-fog banks for the twilight look, where the Tunnel View photo shows them (local x, y; radii east-west,
// north-south; m). Cast from the photo's bank outlines onto the valley floor with its solved camera, then moved
// toward the camera until the rendered banks sit on the photo's: a bank's lit top reaches past its footprint at
// these grazing angles, a few hundred metres for the far ones (photo-match round 2).
const BANKS = [
  [-30, -32, 170, 125],      // lower right, nearest the camera (the biggest)
  [-510, 70, 95, 46],        // lower centre
  [150, 380, 200, 80],       // the El Capitan side
  [1350, 790, 300, 115],     // the thin band at El Capitan's foot
  [900, 110, 200, 34],       // small, below Bridalveil
];

// ------------------------------------------------------------------ tileable noise (integer hash; deterministic)
function ih(i, j, k, s) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647) ^ Math.imul(s, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const wrap = (i, P) => ((i % P) + P) % P;
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10);

// 2D gradient noise, period P (in lattice cells); x, y in lattice units
function perlin2(x, y, P, s) {
  const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j, u = fade(fx), v = fade(fy);
  const g = (ii, jj, dx, dy) => { const a = ih(wrap(ii, P), wrap(jj, P), 0, s) * 6.2831853; return Math.cos(a) * dx + Math.sin(a) * dy; };
  const a = g(i, j, fx, fy), b = g(i + 1, j, fx - 1, fy), c = g(i, j + 1, fx, fy - 1), d = g(i + 1, j + 1, fx - 1, fy - 1);
  return (a + (b - a) * u + (c + (d - c) * u - (a + (b - a) * u)) * v) * 1.41;
}
function worley2(x, y, P, s) {
  const i = Math.floor(x), j = Math.floor(y); let m = 9;
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const ci = wrap(i + di, P), cj = wrap(j + dj, P);
    const px = i + di + ih(ci, cj, 1, s), py = j + dj + ih(ci, cj, 2, s);
    const d = (px - x) * (px - x) + (py - y) * (py - y); if (d < m) m = d;
  }
  return Math.min(Math.sqrt(m), 1);
}
function normalize01(a) {
  let lo = 1e9, hi = -1e9; for (let i = 0; i < a.length; i++) { if (a[i] < lo) lo = a[i]; if (a[i] > hi) hi = a[i]; }
  const k = 1 / Math.max(hi - lo, 1e-6); for (let i = 0; i < a.length; i++) a[i] = (a[i] - lo) * k; return a;
}

// weather map: R cumulus cells, G large soft coverage, B ridged streaks (cirrus), A soft fbm (mist)
function makeWeather(N) {
  const R = new Float32Array(N * N), G = new Float32Array(N * N), B = new Float32Array(N * N), A = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const u = x / N, v = y / N, k = y * N + x;
    let pf = 0, am = .5, P = 6;
    for (let o = 0; o < 4; o++) { pf += am * perlin2(u * P, v * P, P, 11 + o); am *= .5; P *= 2; }
    const w = 1 - worley2(u * 9, v * 9, 9, 5) * .9, w2 = 1 - worley2(u * 21, v * 21, 21, 6);
    R[k] = .55 * (pf * .5 + .5) + .33 * w + .12 * w2;
    let g = 0; am = .5; P = 3; for (let o = 0; o < 3; o++) { g += am * perlin2(u * P, v * P, P, 31 + o); am *= .5; P *= 2; }
    G[k] = g;
    let b = 0; am = .5; P = 4; for (let o = 0; o < 5; o++) { b += am * (1 - Math.abs(perlin2(u * P, v * P, P, 51 + o))); am *= .5; P *= 2; }
    B[k] = b;
    let a = 0; am = .5; P = 5; for (let o = 0; o < 4; o++) { a += am * perlin2(u * P, v * P, P, 71 + o); am *= .5; P *= 2; }
    A[k] = a;
  }
  normalize01(R); normalize01(G); normalize01(B); normalize01(A);
  const d = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) { d[i * 4] = R[i] * 255; d[i * 4 + 1] = G[i] * 255; d[i * 4 + 2] = B[i] * 255; d[i * 4 + 3] = A[i] * 255; }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
  return t;
}

// 3D detail noise (tileable): R billowy perlin-worley, G finer worley
function makeNoise3(N) {
  const pts = (P, s) => { const a = new Float32Array(P * P * P * 3); let n = 0; for (let k = 0; k < P; k++) for (let j = 0; j < P; j++) for (let i = 0; i < P; i++) { a[n++] = ih(i, j, k, s); a[n++] = ih(i, j, k, s + 1); a[n++] = ih(i, j, k, s + 2); } return a; };
  const wor = (x, y, z, P, T) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let m = 9;
    for (let dk = -1; dk <= 1; dk++) { const ck = wrap(k + dk, P); for (let dj = -1; dj <= 1; dj++) { const cj = wrap(j + dj, P); for (let di = -1; di <= 1; di++) {
      const c = ((ck * P + cj) * P + wrap(i + di, P)) * 3;
      const ax = i + di + T[c] - x, ay = j + dj + T[c + 1] - y, az = k + dk + T[c + 2] - z, d = ax * ax + ay * ay + az * az; if (d < m) m = d;
    } } }
    return Math.min(Math.sqrt(m), 1);
  };
  const G3 = [[1, 1, 0], [-1, 1, 0], [1, -1, 0], [-1, -1, 0], [1, 0, 1], [-1, 0, 1], [1, 0, -1], [-1, 0, -1], [0, 1, 1], [0, -1, 1], [0, 1, -1], [0, -1, -1]];
  const per = (x, y, z, P, s) => {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), fx = x - i, fy = y - j, fz = z - k, u = fade(fx), v = fade(fy), w = fade(fz);
    const g = (a, b, c, dx, dy, dz) => { const q = G3[(ih(wrap(a, P), wrap(b, P), wrap(c, P), s) * 12) | 0]; return q[0] * dx + q[1] * dy + q[2] * dz; };
    const l = (a, b, t) => a + (b - a) * t;
    return l(l(l(g(i, j, k, fx, fy, fz), g(i + 1, j, k, fx - 1, fy, fz), u), l(g(i, j + 1, k, fx, fy - 1, fz), g(i + 1, j + 1, k, fx - 1, fy - 1, fz), u), v),
      l(l(g(i, j, k + 1, fx, fy, fz - 1), g(i + 1, j, k + 1, fx - 1, fy, fz - 1), u), l(g(i, j + 1, k + 1, fx, fy - 1, fz - 1), g(i + 1, j + 1, k + 1, fx - 1, fy - 1, fz - 1), u), v), w);
  };
  const T4 = pts(4, 101), T8 = pts(8, 111), T16 = pts(16, 121);
  const R = new Float32Array(N * N * N), G = new Float32Array(N * N * N);
  let n = 0;
  for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++, n++) {
    const u = x / N, v = y / N, w = z / N;
    const p = per(u * 4, v * 4, w * 4, 4, 201) * .6 + per(u * 8, v * 8, w * 8, 8, 202) * .3 + per(u * 16, v * 16, w * 16, 16, 203) * .15;
    const w4 = 1 - wor(u * 4, v * 4, w * 4, 4, T4), w8 = 1 - wor(u * 8, v * 8, w * 8, 8, T8), w16 = 1 - wor(u * 16, v * 16, w * 16, 16, T16);
    R[n] = (p * .5 + .5) * .5 + (w4 * .65 + w8 * .35) * .5;
    G[n] = w8 * .6 + w16 * .4;
  }
  normalize01(R); normalize01(G);
  const d = new Uint8Array(N * N * N * 2);
  for (let i = 0; i < N * N * N; i++) { d[i * 2] = R[i] * 255; d[i * 2 + 1] = G[i] * 255; }
  const t = new THREE.Data3DTexture(d, N, N, N);
  t.format = THREE.RGFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true; t.unpackAlignment = 1; t.needsUpdate = true;
  return t;
}

// ------------------------------------------------------------------ shaders
const DOME_VERT = /* glsl */`
varying vec3 vDir;
void main(){
  vDir = position;
  vec4 p = projectionMatrix * vec4(mat3(viewMatrix) * position * 250000., 1.);
  gl_Position = p;
}`;

const SKY_FRAG = (ENV_UNIFORMS, NOISE) => /* glsl */`
${NOISE}
${ENV_UNIFORMS}
uniform vec3 uSkySun, uMoonDir, uSkyLift, uNightZen, uSunDisk, uGlow, uBelt, uMoonCol, uTwiZen, uTwiGlow, uTwiClear;
uniform float uSkyE, uNight, uDusk, uTwi;
uniform mat3 uStarRot;
varying vec3 vDir;

const vec3 TR = vec3(.0464, .108, .265);     // Rayleigh zenith optical depth
const vec3 TO = vec3(.012, .034, .002);      // ozone (Chappuis): keeps the twilight zenith blue
const float TM = .016;                       // Mie

vec3 atmosphere(vec3 v, vec3 s, float thin){
  float vy = max(v.y, 0.), mu = dot(v, s);
  float mv = thin / (vy + .09 * exp(-7. * vy));
  float sc = max(s.y, 0.);
  float ms = 1. / (sc + .05 * exp(-10. * sc)) + 230. * max(-s.y, 0.);
  float low = exp(-vy * 4.5);
  vec3 sunT = exp(-((TR + TM) * ms * mix(.10, .42, low) + TO * ms * .5));
  vec3 ext = TR + TM;
  vec3 od = 1. - exp(-ext * mv);
  float pr = .375 * (1. + mu * mu);
  float g = .78, pm = .25 * (1. - g * g) / pow(max(1. + g * g - 2. * g * mu, 1e-3), 1.5);
  vec3 L = sunT * od * (TR * pr + TM * pm) / ext;
  L += exp(-(TR + TO) * ms * .12) * od * vec3(.030, .046, .075);       // multiple-scattering fill
  return L * exp(-max(-s.y, 0.) * 13.);
}

vec3 starField(vec3 d){
  vec3 col = vec3(0.);
  for (int l = 0; l < 2; l++){
    float sc = l == 0 ? 95. : 230.;
    vec3 q = d * sc, id = floor(q), f = q - id - .5;
    float r = hash13(id + float(l) * 31.7);
    float thr = l == 0 ? .90 : .80;
    if (r > thr){
      vec3 o = (vec3(hash13(id + 7.1), hash13(id + 13.7), hash13(id + 3.3)) - .5) * .5;
      float dd = length(f - o), b = (r - thr) / (1. - thr);
      float tw = .8 + .2 * sin(uTime * (2. + 5. * hash13(id + 1.9)) + r * 50.);
      float rad = l == 0 ? .11 : .20;
      vec3 tint = mix(vec3(1., .82, .62), vec3(.68, .82, 1.), hash13(id + 5.5));
      col += tint * smoothstep(rad, 0., dd) * b * b * tw * (l == 0 ? 2.6 : .9);
    }
  }
  // Milky Way: a soft band with dark lanes
  vec3 n = normalize(vec3(.42, .50, -.76));
  float b = dot(d, n);
  float band = exp(-b * b * 26.);
  if (band > .01){
    float m = vnoise3(d * 5.) * .6 + vnoise3(d * 11. + 3.) * .4;
    float lane = smoothstep(.35, .62, vnoise3(d * 7.5 + 11.)) * exp(-b * b * 160.);
    float glowc = .55 + .45 * dot(d, normalize(cross(n, vec3(0., 1., 0.))));
    col += vec3(.52, .58, .82) * band * (.25 + m) * (1. - .75 * lane) * .055 * (.5 + glowc);
    col += vec3(.9, .9, 1.) * band * step(.985, hash13(floor(d * 420.))) * .22 * m;
  }
  return col;
}

void main(){
  vec3 v = normalize(vDir);
  float vy = max(v.y, 0.);
  vec3 s = uSkySun;
  float alt = cameraPosition.y / max(uExag, 1e-3);
  float thin = mix(1., exp(-max(alt, 0.) / 9000.), .75);

  vec3 col = atmosphere(v, s, thin) * uSkyE;
  col += uSkyLift * mix(2.4, 1.0, sqrt(vy)) * mix(1., thin, .6);
  col += uNightZen * (1. + 1.6 * exp(-vy * 5.));

  // twilight: Belt of Venus over the Earth's shadow, opposite the sun
  vec2 vh = normalize(v.xz + 1e-5), sh = normalize(s.xz + 1e-5);
  float toSun = clamp(dot(vh, sh), -1., 1.);
  float anti = .5 - .5 * toSun; anti *= anti;
  float edge = max(-s.y, 0.) * 1.1 + .015;
  float bq = (vy - edge - .075) / .07; float belt = exp(-bq * bq);
  col += uBelt * anti * belt;
  // civil twilight: ozone keeps the zenith deep blue while the horizon glows; weakest toward the glow
  float tz = .5 + .5 * toSun;
  col += uTwiZen * smoothstep(.0, .3, vy) * (1. - .5 * tz * tz);
  // ... and well to the side of the glow it stays clear and light blue (the photo's top-left corner)
  float sideS = vh.y * sh.x - vh.x * sh.y;
  col *= mix(vec3(1.), uTwiClear, uTwi * smoothstep(.08, .30, vy) * smoothstep(.30, .65, abs(sideS)));

  // haze layer at the horizon: exactly the terrain fog's in-scatter, so far terrain melts into the sky
  float sd = max(dot(v, uSunDir), 0.);
  vec3 fogIns = uFogColor + uSunColor * (.06 * pow(sd, 6.) + .25 * pow(sd, 48.));
  float w = exp(-vy * mix(11., 22., 1. - thin));
  col = mix(col, fogIns, w);
  col *= 1. - uDusk * anti * .35 * smoothstep(edge + .05, edge - .01, vy) * vec3(1., .9, .7);
  // sunset / afterglow arch toward the sun
  float ts = .5 + .5 * toSun; float gl = ts * ts * ts;
  col += (uGlow + uTwiGlow) * (gl * exp(-vy * 7.) + (.35 - .25 * uTwi) * gl * gl * gl * gl * exp(-vy * 2.5)) * exp(min(v.y, 0.) * 14.);
  if (v.y < 0.){
    // below the horizon (the void around the terrain block): haze sinking into a deep, cool gradient
    float dn = -v.y;
    vec3 deep = uFogColor * .11 + uSkyAmb * .30;
    col = mix(col * mix(1., .72, smoothstep(0., .06, dn)), deep, smoothstep(.0, .26, dn));
  }

  float above = smoothstep(-.035, -.005, v.y);
  // stars + Milky Way
  if (uNight > .003){
    vec3 d = uStarRot * v;
    col += starField(d) * uNight * smoothstep(-.02, .12, v.y) * (1. - .7 * w);
  }
  // moon: lit sphere with maria, phase from the real sun direction
  {
    vec3 m = uMoonDir; float R = .0125;
    float cm = dot(v, m);
    if (cm > .995){
      vec3 rt = normalize(cross(vec3(0., 1., 0.), m)), up = cross(m, rt);
      vec2 q = vec2(dot(v, rt), dot(v, up)) / R; float r2 = dot(q, q);
      if (r2 < 1.){
        float z = sqrt(1. - r2);
        vec3 n = q.x * rt + q.y * up - z * m;
        float lit = smoothstep(-.05, .25, dot(n, s));
        vec3 sp = vec3(q, z);
        float mar = vnoise3(sp * 2.3 + 4.) * .6 + vnoise3(sp * 5.5 + 9.) * .4;
        float alb = mix(.55, 1., smoothstep(.38, .62, mar)) * (.92 + .16 * vnoise3(sp * 18.));
        float edgeA = smoothstep(1., .93, r2);
        vec3 mc = uMoonCol * alb * (lit * (.55 + .45 * z) + .012);
        col = mix(col, col * .25 + mc, edgeA * above * min(1., dot(uMoonCol, vec3(.6))));
      }
      col += uMoonCol * .05 * pow(max(cm, 0.), 3000.) * above * uNight;
    }
  }
  // sun disk with limb darkening + tight aureole
  {
    float cs = dot(v, s); const float R = .0085;
    if (cs > .99){
      float ang = acos(min(cs, 1.));
      float r = ang / R;
      float disk = smoothstep(1., .9, r);
      float limb = 1. - .62 * (1. - sqrt(max(1. - r * r, 0.)));
      col += uSunDisk * (disk * limb + .012 * exp(-ang * 55.) + .05 * exp(-ang * 260.)) * above;
    }
  }
  gl_FragColor = vec4(col, 1.);
}`;

const CLOUD_FRAG = (ENV_UNIFORMS, FOG) => /* glsl */`
precision highp sampler3D;
${ENV_UNIFORMS}
${FOG}
uniform sampler2D uWeather; uniform sampler3D uNoise3;
uniform float uPhotoMix, uBase, uTop, uCirrusH, uCover, uCirrusAmt, uDiorama, uSteps, uEvo, uSunLow, uDeck, uMassGain;
uniform vec4 uMass;
uniform vec3 uCloudSun, uCirrusSun, uAmbTop, uAmbBot, uLightDir;
uniform vec2 uWind; uniform vec4 uRegionRect;
varying vec3 vDir;

float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float regionMask(vec2 xz){
  if (uDiorama < .001) return 1.;
  vec2 p = vec2(xz.x, -xz.y);
  vec2 a = smoothstep(uRegionRect.xy - 2000., uRegionRect.xy + 9000., p) * (1. - smoothstep(uRegionRect.zw - 9000., uRegionRect.zw + 2000., p));
  return mix(1., a.x * a.y, uDiorama);
}
float cover(vec2 xz, float big){
  float c = textureLod(uWeather, (xz + uWind) * (1. / 56000.), 0.).r;
  float thr = mix(.86, .34, uCover) - (big - .5) * .75;
  return clamp((c - thr) * 4.6, 0., 1.) * regionMask(xz);
}
float shape(vec3 q, float big){
  float h = (q.y - uBase) / (uTop - uBase);
  if (h < 0. || h > 1.) return 0.;
  float c = cover(q.xz, big);
  float htop = mix(.28, 1., c);
  return c * smoothstep(0., .09, h) * (1. - smoothstep(htop * .45, htop, h));
}

vec4 cumulus(vec3 ro, vec3 rd, float t0, float t1, float jit, float fw, out float tm){
  tm = t0;
  float farK = smoothstep(30000., 70000., t0);
  float len = min(t1 - t0, 22000.);
  float dt = len / uSteps, t = t0 + dt * jit;
  vec3 mid = ro + rd * (t0 + len * .5);
  float big = textureLod(uWeather, (mid.zx + uWind.yx * .6) * (1. / 243000.) + .37, 0.).g;
  float lod = clamp(log2(max(t0, 1.) * .0007 / 60.), 0., 4.);
  float T = 1., wsum = 0., tacc = 0.; vec3 L = vec3(0.);
  vec3 ls = uLightDir * 420.; ls.y /= max(uExag, 1e-3);
  vec4 far = vec4(0.);
  if (farK > 0.){
    // distant clouds: one filtered sample of the coverage map on the slab's mid plane
    float tmid = .5 * (t0 + t1);
    vec3 pm = ro + rd * tmid;
    float lw = clamp(log2(tmid * .0007 / 219.) + 1.5, 0., 5.);
    float c0 = textureLod(uWeather, (pm.xz + uWind) * (1. / 56000.), lw).r;
    c0 += (textureLod(uWeather, (pm.xz + uWind * 1.15) * (1. / 13000.), lw + 2.).a - .5) * .16;
    float thr = mix(.86, .34, uCover) - (big - .5) * .75;
    float c = clamp((c0 - thr) * 3.2 + .04, 0., 1.) * regionMask(pm.xz);
    float c1 = textureLod(uWeather, (pm.xz + uLightDir.xz * 900. + uWind) * (1. / 56000.), lw).r;
    float lit = clamp(.62 + (c0 - c1) * 9., .2, 1.);
    float up = step(uTop * uExag, ro.y);
    vec3 lum = uCloudSun * (lit * mix(.55, .85, max(up, uSunLow)) + 1.6 * fw * (1. - c * .6)) + mix(uAmbBot, uAmbTop, .45 + .4 * up);
    float a = smoothstep(.0, .5, c) * .94;
    far = vec4(lum * a, a);
    if (farK >= 1.){ tm = tmid; return far; }
  }
  for (int i = 0; i < 12; i++){
    if (float(i) >= uSteps) break;
    vec3 p = ro + rd * t;
    vec3 q = vec3(p.x, p.y / uExag, p.z);
    float d = shape(q, big);
    if (d > .002){
      vec2 n = textureLod(uNoise3, q * (1. / 3900.) + vec3(uWind.x * .00033, -uEvo, uWind.y * .00033), lod).rg;
      float n2 = textureLod(uNoise3, q * (1. / 1250.) + vec3(uWind.x * .0011, -uEvo * 2.3, uWind.y * .0011), lod).g;
      float er = (1. - n.r) * .70 + (1. - n2) * .24;
      d = clamp((d * 1.3 - er) / (1. - min(er, .9)), 0., 1.);
      if (d > .002){
        float h = (q.y - uBase) / (uTop - uBase);
        float dl = shape(q + ls, big);
        float sunT = exp(-dl * 2.2 - d * .8) * (.50 + .75 * n.r * n2);
        sunT *= mix(mix(.42, 1., smoothstep(0., .55, h)), 1., uSunLow);          // darker bases under a high sun
        vec3 lum = uCloudSun * (sunT * (.62 + .8 * fw) + 1.3 * fw * exp(-dl * 5. - d * 3.));
        lum += mix(uAmbBot, uAmbTop, smoothstep(.0, .9, h)) * (1. - .35 * d) * (.72 + .4 * n.r);
        float a = 1. - exp(-d * dt * .0042);
        L += T * a * lum; tacc += T * a * t; wsum += T * a; T *= 1. - a;
        if (T < .03) break;
      }
    }
    t += dt;
  }
  if (wsum > 1e-4) tm = tacc / wsum;
  return mix(vec4(L, 1. - T), far, farK);
}

void main(){
  if (uPhotoMix > .995) discard;
  vec3 ro = cameraPosition, rd = normalize(vDir);
  float ex = max(uExag, 1e-3);
  float b = uBase * ex, tp = uTop * ex, hc = uCirrusH * ex;
  float mu = dot(rd, uLightDir);
  float fw = pow(max(mu, 0.), 7.);
  float ry = abs(rd.y) < 1e-4 ? 1e-4 : rd.y;

  // cumulus slab
  vec4 cu = vec4(0.); float tcu = 0.;
  float ta = (b - ro.y) / ry, tb = (tp - ro.y) / ry;
  float t0 = max(min(ta, tb), 0.), t1 = max(ta, tb);
  if (t1 > 0. && t0 < 390000.){
    float tm;
    cu = cumulus(ro, rd, t0, t1, ign(gl_FragCoord.xy), fw, tm);
    tcu = tm;
    if (cu.a > .001){
      vec3 c = cu.rgb / cu.a;
      c = applyFog(c, ro + rd * tm);
      float far = 1. - exp(-tm / 150000.);
      c = mix(c, uFogColor, far * mix(.8, .35, uDiorama));
      cu.a *= (1. - smoothstep(110000., 250000., tm)) * (1. - uDiorama);   // block diagrams: clean void, no cloud glitter
      cu.rgb = c * cu.a;
    }
  }
  // cirrus sheet
  float tc = (hc - ro.y) / ry;
  float okc = step(0., tc);
  float tcs = clamp(tc, 0., 400000.);
  vec3 pc = ro + rd * tcs;
  vec2 x = pc.xz + uWind * 1.7;
  vec2 r = mat2(.8, -.6, .6, .8) * x;
  float s1 = texture2D(uWeather, r / vec2(170000., 46000.)).b;
  float s2 = texture2D(uWeather, r / vec2(67000., 21000.) + .3).b;
  float pm = texture2D(uWeather, x / 330000. + vec2(.11, .47)).g;
  float pa = texture2D(uWeather, x.yx / 120000. + vec2(.6, .2)).a;
  float dci = smoothstep(.40, .98, s1 * .62 + s2 * .38 + (pm - .5) * 1.1 + (pa - .5) * .35);
  // broad altostratus-like sheets; at twilight (uDeck) they spread into a deck lit from below
  float sheet = smoothstep(.40 + .09 * uDeck, .78 - .17 * uDeck, pm * .62 + pa * .38 + (s2 - .5) * (.30 + .35 * uDeck));
  // twilight: the lit deck gathers into one big mass fixed beside the sun's azimuth (the photo's coral clouds, right
  // of centre at dawn), and the sky well to the side of the glow clears. The wind only moves texture inside it.
  vec2 vh2 = normalize(rd.xz + 1e-5), lh2 = normalize(uLightDir.xz + 1e-5);
  float side2 = vh2.y * lh2.x - vh2.x * lh2.y;
  float dAz = atan(side2, dot(vh2, lh2)), elv = asin(clamp(rd.y, -1., 1.));
  float massW = uDeck * exp(-pow((dAz - uMass.x) / uMass.z, 2.) - pow((elv - uMass.y) / uMass.w, 2.));
  float clearW = uDeck * smoothstep(.30, .65, abs(side2)) * smoothstep(.05, .2, elv);
  sheet = max(sheet * (1. - .85 * clearW), massW * smoothstep(.22, .62, s1 * .5 + s2 * .35 + pa * .3));   // streaky, not a smooth blob
  float dsum = max(dci * (1. - .85 * clearW), sheet * .85);
  float aci = dsum * mix(uCirrusAmt, 1., uDeck * .6) * okc * regionMask(pc.xz) * (1. - smoothstep(90000., 300000., tcs)) * (1. - uDiorama);
  aci *= mix(1., .8, smoothstep(.0, .5, abs(rd.y)));                       // thicker toward the horizon
  float thick = max(sheet * smoothstep(.35, .9, s2 * .5 + pa * .5), massW * .85);
  aci = min(aci * (1. + .4 * uDeck * thick), .97);
  // thick parts are dark from below by day, but glow brightest when the low sun lights the deck's underside;
  // the twilight deck is dimmer overall and mostly direct (reddened) light, so it stays saturated, not pale
  vec3 cci = uCirrusSun * (.56 + .25 * dci + .8 * fw) * mix(1., .6, thick * (1. - uDeck)) * (1. - .45 * uDeck + .3 * uDeck * thick) + uAmbTop * mix(.5, .42, thick) * (1. - .75 * uDeck);
  cci = mix(applyFog(cci, pc), cci, max(.6 * uDeck, .9 * massW));         // a lit deck shines through the haze
  cci = mix(cci, uFogColor, (1. - exp(-tcs / 220000.)) * .7 * (1. - .5 * uDeck));
  // the mass: deep coral, not brighter (a bright mass came out of the grade a pale peach; photo core (248,181,160))
  cci *= (1. + uMassGain * massW) * mix(vec3(1.), vec3(1.1, .56, .42), massW);
  vec4 ci = vec4(cci * aci, aci);

  vec4 o = (tc < tcu || cu.a < .001) ? ci + cu * (1. - ci.a) : cu + ci * (1. - cu.a);
  o *= 1. - uPhotoMix;
  if (o.a < .002) discard;
  gl_FragColor = o;
  gl_FragDepth = ro.y > b ? 0. : gl_FragCoord.z;
}`;

const MIST_VERT = /* glsl */`
uniform float uExag; uniform vec3 uBoxMin, uBoxMax;
varying vec3 vW;
void main(){
  vec3 l = mix(uBoxMin, uBoxMax, position + .5);          // local: x east, y north, z up
  vW = vec3(l.x, l.z * uExag, -l.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.);
}`;

// Valley mist: a short ray-march through a low slab over the lidar patch. Density hugs the current
// ground (terrainHeight), so occlusion by the valley floor is handled in the march itself.
const MIST_FRAG = (NOISE, ENV_UNIFORMS, FOG) => /* glsl */`
${NOISE}
${ENV_UNIFORMS}
${TERRAIN_GLSL}
${FOG}
uniform sampler2D uWeather, uFloor;
uniform float uPhotoMix, uMist, uWaterZ, uShadows, uSteps, uFogK, uFogSpread; uniform vec3 uMistTint;
uniform vec2 uDrift; uniform vec3 uBoxMin, uBoxMax; uniform mat4 uProj;
uniform vec4 uBankA[5]; uniform float uAnchor;
varying vec3 vW;

float tnh(float x){ return 1. - 2. / (exp(2. * x) + 1.); }
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
float mistShadow(vec2 p, float z){
  vec3 s = uSunDir; vec2 d2 = vec2(s.x, -s.z); float l2 = max(length(d2), 1e-4);
  if (s.y <= 0.) return 0.;
  d2 /= l2; float rise = s.y / l2 / max(uExag, 1e-3);
  float res = 1., t = 40.;
  for (int i = 0; i < 11; i++){
    vec2 q = p + d2 * t;
    float ht = texture2D(uLoH, rectUV(q, uRegion)).r;
    res = min(res, (z + t * rise - ht) / (t * .06 + 10.));
    t *= 1.75;
  }
  return smoothstep(0., 1., res);
}

void main(){
  vec3 ro = cameraPosition, rdw = normalize(vW - ro);
  float ex = max(uExag, 1e-3);
  vec3 o = vec3(ro.x, -ro.z, ro.y / ex), d = vec3(rdw.x, -rdw.z, rdw.y / ex);
  vec3 dd = vec3(abs(d.x) < 1e-5 ? 1e-5 : d.x, abs(d.y) < 1e-5 ? 1e-5 : d.y, abs(d.z) < 1e-5 ? 1e-5 : d.z);
  vec3 ta = (uBoxMin - o) / dd, tb = (uBoxMax - o) / dd;
  vec3 tn = min(ta, tb), tf = max(ta, tb);
  float t0 = max(max(tn.x, tn.y), max(tn.z, 0.)), t1 = min(tf.x, min(tf.y, tf.z));
  if (t1 <= t0) discard;
  t1 = min(t1, t0 + 11000.);
  // Only the stretch of the ray within ~130 m of the valley floor can hold mist. A dozen cheap floor lookups find
  // it, and the march steps are spent there: fine steps through the banks (no step pattern in the far ones, where
  // a step used to be ~460 m), and rays that never come near the floor stop here.
  {
    const int NB = 12;
    float db = (t1 - t0) / float(NB), ta = 1e9, tb = -1e9;
    for (int i = 0; i <= NB; i++) {
      float tt = t0 + db * float(i); vec3 pp = o + d * tt;
      float hb = pp.z - max(texture2D(uFloor, rectUV(pp.xy, uPatch)).r, uWaterZ);
      if (hb < 130.) { ta = min(ta, tt - db); tb = max(tb, tt + db); }
      if (hb < 0.) break;
    }
    if (tb < ta) discard;
    t0 = max(t0, ta); t1 = min(t1, tb);
  }
  // Fully anchored banks: the march only needs the stretch of the ray over their footprints (an ellipse each, so
  // the bounds are exact). Steps of 10-25 m instead of 50-170 m: no diagonal hatch from the per-pixel jitter.
  float t0s = t0;
  if (uAnchor > .999) {
    float ea = 1e9, eb = -1e9;
    for (int j = 0; j < 5; j++) {
      vec2 A = (o.xy - uBankA[j].xy) / uBankA[j].zw, B = d.xy / uBankA[j].zw;
      float bb = dot(B, B), ab = dot(A, B), dsc = ab * ab - bb * (dot(A, A) - 1.4);
      if (dsc > 0. && bb > 1e-12) { float sq = sqrt(dsc); ea = min(ea, (-ab - sq) / bb); eb = max(eb, (-ab + sq) / bb); }
    }
    t0 = max(t0, ea); t1 = min(t1, eb);
    if (t1 <= t0) discard;
  }
  // Each step integrates the exponential height profile analytically between its two end heights
  // (and clips at the ground), so thin layers stay smooth at grazing angles with few steps.
  float dt = (t1 - t0) / uSteps, jit = ign(gl_FragCoord.xy);
  float thr = mix(1.02, .58, uMist);
  float od = 0., wsum = 0., tacc = 0., thit = -1.; vec3 pacc = vec3(0.); float top = 0., facc = 0.;
  const float HS = 22.;              // anchored banks: their flat-topped profile's height scale (m)
  float t = t0 + dt * jit;            // a full step of jitter: the step pattern becomes fine noise instead of horizontal bands
  vec3 p0 = o + d * t;
  // Heights are measured above a smoothed valley floor, so lidar roughness cannot make the march flicker.
  // Occlusion by the real terrain comes from the depth test (gl_FragDepth, below).
  float fhP = p0.z - max(texture2D(uFloor, rectUV(p0.xy, uPatch)).r, uWaterZ);
  float haP = max(fhP, 0.);
  for (int i = 0; i < 24; i++){
    if (float(i) >= uSteps) break;
    t += dt;
    vec3 p = o + d * t;
    float fl = max(texture2D(uFloor, rectUV(p.xy, uPatch)).r, uWaterZ);
    float fhb = p.z - fl, f = 1.;
    float hb = fhb; bool hit = hb < 0.;
    if (hit){ f = haP / max(haP - hb, 1e-3); fhb = mix(fhP, fhb, f); }
    float len = dt * f;
    float lo = max(min(fhP, fhb), 0.), hi2 = max(max(fhP, fhb), 0.);
    if (lo < 120.){
      // the step's density sits about one scale height above its low end: sample there, not at its middle
      float ue = len / dt, dh = fhb - fhP;
      float uq = ue * (dh < 0. ? 1. - clamp(20. / max(-dh, 1e-3), 0., .5) : clamp(20. / max(dh, 1e-3), 0., .5));
      float tq = t - dt + dt * uq;
      vec3 q = o + d * tq;
      float flq = max(texture2D(uFloor, rectUV(q.xy, uPatch)).r, uWaterZ);
      // a 20 m scale-height layer here; the bank pattern and its real thickness are applied once, after the march
      float prof = hi2 - lo < .5 ? exp(-lo / 20.) : 20. * (exp(-lo / 20.) - exp(-hi2 / 20.)) / (hi2 - lo);
      // Anchored banks put the density only inside their footprints (cut off at |q| ~ 1.1) and give it a flat top:
      // a sech^2 profile, taller in a bank's core, whose integral is a tanh. An exponential's long tail left a pink
      // veil over everything seen across a near bank.
      if (uAnchor > .001) {
        float bq = 0.; for (int j = 0; j < 5; j++) { vec2 qb = (q.xy - uBankA[j].xy) / uBankA[j].zw; bq = max(bq, exp(-dot(qb, qb))); }
        bq = smoothstep(.3, .7, bq);
        float s = HS * (.55 + .6 * bq), tl = tnh(lo / s), th = tnh(hi2 / s);
        float pa = hi2 - lo < .5 ? 1. - tl * tl : s * (th - tl) / (hi2 - lo);
        prof = mix(prof, pa * bq, uAnchor);
      }
      vec2 uvp = rectUV(q.xy, uPatch);
      float edge = smoothstep(0., .05, uvp.x) * smoothstep(1., .95, uvp.x) * smoothstep(0., .07, uvp.y) * smoothstep(1., .93, uvp.y);
      float k = prof * edge * (1. - smoothstep(1270., 1330., flq)) * smoothstep(mix(120., 60., uAnchor), mix(1400., 700., uAnchor), tq) * smoothstep(1410., 1340., q.z) * len;
      float w = k * exp(-od * .0075 * uFogK);                // weighted by the light still getting through
      pacc += w * q; tacc += w * tq; top += w * clamp(.5 * (lo + hi2) / 45., 0., 1.); wsum += w; facc += w * flq;
      od += k;
      if (od * .0075 * uFogK > 6.) break;
    }
    if (hit){ thit = t - dt + len; break; }
    haP = hb; fhP = fhb;
  }
  if (wsum < 1e-4) discard;
  vec3 pm = pacc / wsum; top /= wsum;
  // The bank pattern is looked up once per pixel. Sampling it per step let the coarse march band (and the
  // per-pixel jitter turn the bands into horizontal stripes) at grazing angles. Where the ray reaches the
  // floor, the lookup sits a fixed way up the ray from that point (where a ground layer's density is), so it
  // does not move with the jitter either; elsewhere it uses the density centroid.
  // (anchored banks: always the centroid, which stays continuous where the march ends at a footprint's edge)
  vec3 pb = (thit > 0. && uAnchor < .999) ? o + d * max(thit - 12. / max(-d.z, .02 * length(d)), t0) : pm;
  vec2 pr = mat2(.92, .39, -.39, .92) * pb.xy;             // banks stretch along the valley axis
  float lod1 = clamp(log2(dt / 20.), 0., 6.);
  float n1 = textureLod(uWeather, pr / vec2(7400., 3300.) + uDrift, lod1).a;
  float n2 = textureLod(uWeather, pr / vec2(2300., 1300.) - uDrift * 1.7 + pb.z * .0011, lod1 + 1.5).r;
  float n3 = textureLod(uWeather, pr / vec2(900., 600.) + uDrift * 2.3, lod1).a;      // wisps along the edges
  float bank = smoothstep(thr - .03 * uFogSpread, thr + .26, n1 * .55 + n2 * .30 + n3 * .15);
  float H = mix(10., 30., n1);                               // thin enough that bare-earth trees (25-45 m) poke through
  // twilight radiation fog: banks fixed where the photo has them (so the handoff always matches; their footprints
  // and flat tops are in the march above). Here the noise only varies their density a little.
  if (uAnchor > .001) {
    float n4 = textureLod(uWeather, pb.xy / 150. + uDrift * 3.1, lod1).g;
    float banc = clamp(.8 + (n3 - .5) * .9 + (n2 - .5) * .5, 0., 1.3) * mix(.78, 1.08, n4);
    bank = mix(bank, banc, uAnchor);
    H = mix(H, 50., uAnchor);
  }
  // (anchored: thinner per metre of path at grazing angles, so the far banks keep soft edges)
  float T = exp(-od * bank * (H / mix(20., HS, uAnchor)) * .0075 * uFogK * mix(1., .3 * clamp(-d.z / .09, .35, 1.), uAnchor));
  float alpha = (1. - T) * (1. - uPhotoMix) * .96;
  if (alpha < .004) discard;
  vec3 wm = vec3(pm.x, pm.z * ex, -pm.y);
  float sh = uShadows > .5 ? mistShadow(pm.xy, pm.z + 6.) : .5;
  float fw = pow(max(dot(rdw, uSunDir), 0.), 4.);
  float twf = pow(max(dot(rdw, uTwiDir), 0.), 4.);                      // twilight: glows toward the bright sky
  vec3 col = (uSunColor * sh * (.30 + .55 * fw) + uSkyAmb * 1.1 + uFogColor * 1.0 + uTwiCol * (.45 + .6 * twf)) * mix(mix(.86, .80, uAnchor), mix(1.12, 1.25, uAnchor), top) * uMistTint;
  col = applyFog(col, wm);
  gl_FragColor = vec4(col, alpha);
  // depth for the test against the real ground. Where the ray reaches the floor it is taken a fixed way in front
  // of that point, which the per-pixel jitter hardly moves (a jittered depth let ground and trees win on alternate
  // pixels: a checkerboard along the bank edges); elsewhere one step nearer than the mean position.
  float tz = thit > 0. ? thit - max(dt, 30.) : tacc / wsum - dt;
  // Anchored banks: where the ray comes down to 40 m over the floor under the bank, but no farther than 300 m
  // before the mist's centroid. The banks lie over the canopy (25-45 m trees) and only the tallest crowns in front
  // poke through. Both ends are continuous across the pixels, so no seams and no checkerboard.
  if (uAnchor > .001) {
    float tc = tacc / wsum, fz = facc / wsum;
    float tH = d.z < -1e-3 ? (o.z - fz - 40.) / -d.z : tc;
    tz = mix(tz, clamp(tH, tc - 300., tc), uAnchor);
  }
  vec3 pz = o + d * max(tz, t0s);
  vec4 cp = uProj * viewMatrix * vec4(pz.x, pz.z * ex, -pz.y, 1.);
  gl_FragDepth = clamp(cp.z / cp.w * .5 + .5, 0., 1.);
}`;

// ------------------------------------------------------------------ module
export async function create(ctx) {
  const { scene, env, geo, camera, quality } = ctx;
  const { NOISE, ENV_UNIFORMS, FOG } = ctx.glsl;
  ctx.sky.mesh.visible = false;

  const weather = makeWeather(256);
  const noise3 = makeNoise3(quality.name === 'low' ? 32 : 64);
  const domeGeo = new THREE.IcosahedronGeometry(1, 4);

  // ---- sky dome
  const skyU = {
    ...env,
    uSkySun: { value: new THREE.Vector3(0, 1, 0) }, uMoonDir: { value: new THREE.Vector3(0, -1, 0) },
    uSkyLift: { value: new THREE.Color(0, 0, 0) }, uNightZen: { value: new THREE.Color(0, 0, 0) },
    uSunDisk: { value: new THREE.Color(0, 0, 0) }, uGlow: { value: new THREE.Color(0, 0, 0) }, uBelt: { value: new THREE.Color(0, 0, 0) },
    uMoonCol: { value: new THREE.Color(0, 0, 0) }, uTwiZen: { value: new THREE.Color(0, 0, 0) },
    uTwiGlow: { value: new THREE.Color(0, 0, 0) }, uTwiClear: { value: new THREE.Color(1, 1, 1) },
    uSkyE: { value: 2.3 }, uTwi: { value: 0 }, uNight: { value: 0 }, uDusk: { value: 0 }, uStarRot: { value: new THREE.Matrix3() },
  };
  const skyMesh = new THREE.Mesh(domeGeo, new THREE.ShaderMaterial({
    uniforms: skyU, vertexShader: DOME_VERT, fragmentShader: SKY_FRAG(ENV_UNIFORMS, NOISE),
    side: THREE.BackSide, depthWrite: false, depthTest: false,
  }));
  skyMesh.renderOrder = -2; skyMesh.frustumCulled = false; scene.add(skyMesh);

  // ---- clouds
  const R = ctx.terrain.uniforms.uRegion.value;
  const cloudU = {
    ...env,
    uWeather: { value: weather }, uNoise3: { value: noise3 },
    uBase: { value: CLOUD_BASE }, uTop: { value: CLOUD_TOP }, uCirrusH: { value: CIRRUS_H },
    uCover: { value: .5 }, uCirrusAmt: { value: .92 }, uDiorama: { value: 0 },
    uSteps: { value: quality.name === 'low' ? 6 : quality.name === 'med' ? 8 : 10 }, uEvo: { value: 0 }, uSunLow: { value: 0 }, uDeck: { value: 0 },
    uMass: { value: new THREE.Vector4() }, uMassGain: { value: 0 },
    uCloudSun: { value: new THREE.Color() }, uCirrusSun: { value: new THREE.Color() },
    uAmbTop: { value: new THREE.Color() }, uAmbBot: { value: new THREE.Color() },
    uLightDir: { value: new THREE.Vector3(0, 1, 0) }, uWind: { value: new THREE.Vector2() },
    uRegionRect: { value: new THREE.Vector4(R.x, R.y, R.z, R.w) },
  };
  const cloudMesh = new THREE.Mesh(domeGeo, new THREE.ShaderMaterial({
    uniforms: cloudU, vertexShader: DOME_VERT, fragmentShader: CLOUD_FRAG(ENV_UNIFORMS, FOG),
    side: THREE.BackSide, depthWrite: false, depthTest: true, transparent: true,
    blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  }));
  cloudMesh.renderOrder = -0.5; cloudMesh.frustumCulled = false; scene.add(cloudMesh);

  // ---- valley mist: ray-marched slab over the lidar patch
  const P = ctx.terrain.uniforms.uPatch.value;
  const mistGeo = new THREE.BoxGeometry(1, 1, 1);
  // smoothed valley-floor height (cell minimum of today's ground, then blurred): the mist's ground reference
  const FW = 96, FH = 55, floorA = new Float32Array(FW * FH), floorB = new Float32Array(FW * FH);
  for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
    let m = 1e9;
    for (let b = 0; b < 4; b++) for (let a = 0; a < 4; a++) m = Math.min(m, ctx.terrain.heightToday(P.x + (i + (a + .5) / 4) / FW * (P.z - P.x), P.y + (j + (b + .5) / 4) / FH * (P.w - P.y)));
    floorA[j * FW + i] = m;
  }
  for (let pass = 0; pass < 3; pass++) {
    for (let j = 0; j < FH; j++) for (let i = 0; i < FW; i++) {
      let sum = 0, n = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < FW && y < FH) { sum += floorA[y * FW + x]; n++; } }
      floorB[j * FW + i] = sum / n;
    }
    floorA.set(floorB);
  }
  const floorTex = new THREE.DataTexture(floorA, FW, FH, THREE.RedFormat, THREE.FloatType);
  floorTex.minFilter = floorTex.magFilter = THREE.LinearFilter; floorTex.needsUpdate = true;
  const boxMin = new THREE.Vector3(P.x, P.y, 1150), boxMax = new THREE.Vector3(P.z, P.w, 1420);
  const mistU = {
    ...env, ...ctx.terrain.uniforms,
    uWeather: { value: weather }, uFloor: { value: floorTex }, uMist: { value: 0 }, uWaterZ: { value: -10000 },
    uShadows: { value: quality.shadows ? 1 : 0 }, uDrift: { value: new THREE.Vector2() }, uFogK: { value: 1 }, uFogSpread: { value: 0 }, uMistTint: { value: new THREE.Color(1, 1, 1) },
    uBankA: { value: BANKS.map(b => new THREE.Vector4(b[0], b[1], b[2], b[3])) }, uAnchor: { value: 0 },
    uSteps: { value: quality.name === 'low' ? 14 : quality.name === 'med' ? 20 : 24 },
    uBoxMin: { value: boxMin }, uBoxMax: { value: boxMax }, uProj: { value: camera.projectionMatrix },
  };
  const mistMesh = new THREE.Mesh(mistGeo, new THREE.ShaderMaterial({
    uniforms: mistU, vertexShader: MIST_VERT, fragmentShader: MIST_FRAG(NOISE, ENV_UNIFORMS, FOG),
    side: THREE.BackSide, depthWrite: false, depthTest: true, transparent: true,
  }));
  mistMesh.renderOrder = 6; mistMesh.frustumCulled = false; mistMesh.visible = false; scene.add(mistMesh);

  // ---- lighting state. Colours live in one array so timelapses can low-pass them together.
  // slots: 0 sun, 1 skyAmb, 2 groundAmb, 3 fog, 4 cloudSun, 5 cirrusSun, 6 glow, 7 belt, 8 sunDisk, 9 (night, dusk, moonI),
  //        10 twilight sky-ambient boost, 11 twilight glow lobe (uTwiCol), 12 twilight ground boost, 13 twilight zenith,
  //        14 twilight away-side darkening (uTwiAway), 15 (deck weight, twilight weight): low-passed like the
  //        colours, so in a fast timelapse the deck and fog never show up before the light has turned.
  // Slots 1-3 stay the "physical" sky levels the dome and clouds are built from; 10 and 12 only light the land.
  const NS = 16, tgt = new Float64Array(NS * 3), cur = new Float64Array(NS * 3);
  const set = (i, r, g, b) => { tgt[i * 3] = r; tgt[i * 3 + 1] = g; tgt[i * 3 + 2] = b; };
  const put = (c, i, k = 1) => c.setRGB(cur[i * 3] * k, cur[i * 3 + 1] * k, cur[i * 3 + 2] * k);
  let spin = 0, prevTod = geo.timeOfDay, first = true, key = 0;
  const sunV = new THREE.Vector3(), moonV = new THREE.Vector3(), tmpV = new THREE.Vector3();
  const m4 = new THREE.Matrix4(), pole = new THREE.Vector3(0, Math.sin(37.7 * D2R), -Math.cos(37.7 * D2R));
  const dirOf = (el, az, out) => { const e = el * D2R, a = az * D2R; return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), -Math.cos(a) * Math.cos(e)).normalize(); };
  // the moon rides roughly opposite the sun (a little short of full)
  const moonAngles = (tod) => {
    const d = fract(tod + 0.46);
    if (d >= 0.2 && d <= 0.8) { const s = (d - 0.2) / 0.6; return { el: 46 * Math.sin(Math.PI * s), az: 98 + 164 * s }; }
    const s = fract(d - 0.8) / 0.4; return { el: -30 * Math.sin(Math.PI * s), az: 262 + 196 * s };
  };
  // during fast timelapses the night is squeezed in time (same sun path, anchored at sunset 0.80)
  const warpTod = (tod, c) => {
    const u = fract(tod - 0.8), n = 0.4 * (1 - c);
    return u < n ? 0.8 + u / n * 0.4 : 0.2 + (u - n) / (1 - n) * 0.6;
  };

  function update(dt, T) {
    // ---- how fast is the sun spinning? (days / s, smoothed)
    const dTod = geo.timeOfDay - prevTod; prevTod = geo.timeOfDay;
    if (dt > 0) {
      let rate = Math.abs(dTod) / dt; if (rate > 8) rate = 0;        // a jump (slide change), not a timelapse
      spin += (rate - spin) * (1 - Math.exp(-dt * 5));
    }
    const k = sm(0.03, 1.6, spin);
    const tod = warpTod(geo.timeOfDay, 0.55 * k);
    const { el, az } = sunAngles(tod);
    const mA = moonAngles(tod);
    dirOf(el, az, sunV); dirOf(mA.el, mA.az, moonV);

    // ---- instantaneous palette (levels follow skybase.applyTimeOfDay)
    const vis = sm(-0.6, 4.5, el), warm = sm(26, 2, el), day = sm(-10, 8, el), dusk = sm(5, -5, el), deep = sm(8, -1, el);
    const nl = 1 + 0.5 * k;                                   // timelapse nights are lifted to a blue dusk
    // the moon only becomes the key once civil twilight is over (before that the glowing sky outshines it)
    const moonUp = sm(-2, 5, mA.el) * sm(-5, -9.5, el);
    const tw = sm(4, -1, el) * sm(-9.5, -4, el);
    const moonL = moonUp * (1 - .6 * k);
    // key light: sun, or the moon at night. The direction only swaps while the key colour is ~black.
    const want = vis <= 1e-3 && moonL > 1e-3 ? 1 : 0;
    if (want !== key) { if (first || cur[0] + cur[1] + cur[2] < 0.03) key = want; }
    if (want !== key) set(0, 0, 0, 0);
    else if (key) set(0, .34 * moonL, .43 * moonL, .62 * moonL);
    else set(0, mix(2.2, 2.6, warm) * vis, mix(2.1, 1.45, warm) * mix(1, .86, deep) * vis, mix(1.95, .62, warm) * mix(1, .7, deep) * vis);
    set(1, mix(.052 * nl, mix(mix(.14, .20, warm), .15, dusk), day), mix(.074 * nl, mix(mix(.19, .18, warm), .13, dusk), day), mix(.132 * nl, mix(mix(.29, .26, warm), .25, dusk), day));
    set(2, mix(.012 * nl, mix(.06, .07, warm), day), mix(.016 * nl, mix(.055, .05, warm), day), mix(.028 * nl, mix(.05, .035, warm), day));
    set(3, mix(.044 * nl, mix(mix(.50, .78, warm), .42, dusk), day), mix(.062 * nl, mix(mix(.58, .56, warm), .29, dusk), day), mix(.112 * nl, mix(mix(.72, .46, warm), .40, dusk), day));
    {
      const w = sm(24, 1, el), pk = sm(2, -4, el), v = sm(-6, -0.5, el), mn = moonUp * 3.2;
      set(4, mix(mix(2.6, 2.15, w), 1.6, pk) * v + .10 * mn, mix(mix(2.5, 1.0, w), .46, pk) * v + .125 * mn, mix(mix(2.38, .52, w), .34, pk) * v + .18 * mn);
      const w2 = sm(20, 2, el), pk2 = sm(3, -5, el), v2 = sm(-9.5, -3, el);
      set(5, mix(mix(2.0, 2.3, w2), 1.9, pk2) * v2 + .07 * mn, mix(mix(1.98, .78, w2), .40, pk2) * v2 + .09 * mn, mix(mix(1.96, .46, w2), .36, pk2) * v2 + .13 * mn);
    }
    { const g = sm(9, 0, el) * sm(-13, -3, el); set(6, 1.15 * g, mix(.50, .30, dusk) * g, mix(.16, .10, dusk) * g); }
    { const b = sm(5, -1, el) * sm(-9, -3, el); set(7, .42 * b, .20 * b, .26 * b); }
    { const lo = sm(14, -1, el), I = mix(60, 24, lo) * sm(-2.5, -0.5, el); set(8, I, mix(.95, .40, lo) * I, mix(.86, .10, lo) * I); }
    set(9, sm(-2, -9, el) * (1 - .6 * k), dusk * sm(-12, -4, el), mix(.95, .30, sm(-8, 2, el)) * sm(-3, 3, mA.el));
    set(10, TW.sky[0] * tw, TW.sky[1] * tw, TW.sky[2] * tw);
    set(11, TW.lobe[0] * tw, TW.lobe[1] * tw, TW.lobe[2] * tw);
    set(12, TW.gnd[0] * tw, TW.gnd[1] * tw, TW.gnd[2] * tw);
    set(13, TW.zen[0] * tw, TW.zen[1] * tw, TW.zen[2] * tw);
    set(14, TW.away[0] * tw, TW.away[1] * tw, TW.away[2] * tw);
    // twilight weather: cumulus thin out and the high sheet becomes a lit deck (full for the sun between 0 and
    // -6 deg, gone by +6 and -12 deg)
    set(15, sm(6, 0, el) * sm(-12, -6, el), tw, 0);

    // ---- low-pass while spinning (speed-adaptive): day/night becomes a soft pulse instead of a strobe
    const tau = 0.28 * sm(0.01, 0.12, spin) + 0.10 * k, a = first || tau < 1e-4 || dt <= 0 ? (dt > 0 || first || k < 1e-3 ? 1 : 0) : 1 - Math.exp(-dt / tau);
    const aSun = first || tau < 1e-4 || dt <= 0 ? a : 1 - Math.exp(-dt / (tau * 0.6));
    for (let i = 0; i < NS * 3; i++) cur[i] += (tgt[i] - cur[i]) * (i < 3 || (i >= 24 && i < 27) ? aSun : a);
    first = false;

    // ---- env
    const elL = Math.max(el, 1.2);
    if (key) dirOf(Math.max(mA.el, 5), mA.az, env.uSunDir.value);
    else dirOf(elL, az, env.uSunDir.value);
    put(env.uSunColor.value, 0); put(env.uFogColor.value, 3);
    env.uSkyAmb.value.setRGB(cur[3] + cur[30], cur[4] + cur[31], cur[5] + cur[32]);
    env.uGroundAmb.value.setRGB(cur[6] + cur[36], cur[7] + cur[37], cur[8] + cur[38]);
    if (env.uTwiCol) {
      const azN = fract(az / 360) * 360;                      // the night branch of sunAngles runs past 360
      put(env.uTwiCol.value, 11); if (env.uTwiAway) put(env.uTwiAway.value, 14); if (env.uTwilight) env.uTwilight.value = cur[46];
      dirOf(TW.lobeEl, azN + (180 - azN) * TW.lobeSouth, env.uTwiDir.value);
    }

    // ---- sky dome
    const lum = (o) => .3 * o[3] + .5 * o[4] + .2 * o[5];
    const gain = Math.min(1, lum(cur) / Math.max(lum(tgt), 1e-4));
    skyU.uSkyE.value = 2.3 * gain;
    skyU.uSkyLift.value.setRGB(Math.max(cur[3] - tgt[3] * gain, 0), Math.max(cur[4] - tgt[4] * gain, 0), Math.max(cur[5] - tgt[5] * gain, 0));
    skyU.uNightZen.value.setRGB(.010 * nl, .019 * nl, .052 * nl);
    skyU.uSkySun.value.copy(sunV); skyU.uMoonDir.value.copy(moonV);
    put(skyU.uGlow.value, 6); put(skyU.uBelt.value, 7); put(skyU.uSunDisk.value, 8);
    skyU.uNight.value = cur[27]; skyU.uDusk.value = cur[28];
    skyU.uMoonCol.value.setRGB(1.0 * cur[29], .96 * cur[29], .88 * cur[29]);
    put(skyU.uTwiZen.value, 13); skyU.uTwi.value = cur[46];
    skyU.uTwiGlow.value.setRGB(TW.glow[0] * cur[46], TW.glow[1] * cur[46], TW.glow[2] * cur[46]);
    skyU.uTwiClear.value.setRGB(TW.clear[0], TW.clear[1], TW.clear[2]);
    if (env.uTwiHaze) env.uTwiHaze.value.set(TW.haze[0], TW.haze[1], TW.haze[2], TW.hazeK * cur[46]);
    m4.makeRotationAxis(pole, -tod * 2 * Math.PI); skyU.uStarRot.value.setFromMatrix4(m4);

    // ---- clouds
    const st = env.uSimTime.value;
    cloudU.uWind.value.set(st * WIND[0], st * WIND[1]);
    cloudU.uEvo.value = st * 0.004;
    put(cloudU.uCloudSun.value, 4); put(cloudU.uCirrusSun.value, 5);
    cloudU.uAmbTop.value.setRGB(cur[3] * 1.55 + cur[9] * .22, cur[4] * 1.55 + cur[10] * .22, cur[5] * 1.55 + cur[11] * .22);
    cloudU.uAmbBot.value.setRGB(cur[9] * .42 + cur[3] * .55 + cur[6], cur[10] * .42 + cur[4] * .55 + cur[7], cur[11] * .42 + cur[5] * .55 + cur[8]);
    if (el > -9.5 || moonUp < 1e-3) cloudU.uLightDir.value.copy(sunV); else cloudU.uLightDir.value.copy(moonV);
    cloudU.uSunLow.value = sm(28, 4, el);
    cloudU.uDiorama.value = geo.cutaway;
    // seen from far above, the deck thins out so the geology stays readable
    const hiCam = sm(7500, 15000, camera.position.y / Math.max(env.uExag.value, 1e-3));
    cloudU.uCover.value = mix(0.5, 0.33, hiCam) * (1 - TW.cumulus * cur[45]);
    cloudU.uCirrusAmt.value = mix(0.92, 0.16, hiCam);
    cloudU.uDeck.value = TW.deck * cur[45] * (1 - hiCam);
    cloudU.uMass.value.set(TW.mass[0] * D2R, TW.mass[1] * D2R, TW.mass[2] * D2R, TW.mass[3] * D2R); cloudU.uMassGain.value = TW.massGain;
    cloudMesh.renderOrder = camera.position.y > CLOUD_BASE * env.uExag.value ? 40 : -0.5;
    cloudMesh.visible = env.uPhotoMix.value < 0.995;

    // ---- mist
    const mist = geo.mist * (1 - env.uPhotoMix.value);
    mistMesh.visible = mist > 0.004;
    if (mistMesh.visible) {
      mistU.uMist.value = geo.mist;
      mistU.uWaterZ.value = Math.max(geo.lake, geo.sea);
      mistU.uDrift.value.set(st * 0.00042, st * 0.00013);
      const tl = cur[46];
      mistU.uFogK.value = 1 + TW.fog * tl; mistU.uFogSpread.value = TW.fogSpread * tl; mistU.uAnchor.value = TW.anchor * tl;
      mistU.uMistTint.value.setRGB(mix(1, TW.mistTint[0], tl), mix(1, TW.mistTint[1], tl), mix(1, TW.mistTint[2], tl));
    }
  }
  update(0, 0);

  return {
    ownsLighting: true, update, twilight: TW,
    reset() { spin = 0; first = true; prevTod = geo.timeOfDay; },
    meshes: { sky: skyMesh, clouds: cloudMesh, mist: mistMesh }, uniforms: { sky: skyU, clouds: cloudU, mist: mistU },
    dispose() {
      for (const m of [skyMesh, cloudMesh, mistMesh]) { scene.remove(m); m.material.dispose(); }
      domeGeo.dispose(); mistGeo.dispose(); floorTex.dispose(); weather.dispose(); noise3.dispose();
      ctx.sky.mesh.visible = true;
    },
  };
}
