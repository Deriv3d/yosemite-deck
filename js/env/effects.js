// effects: weathering and mass wasting (CSLO 6).
//   1. Exfoliation (geo.exfoliation, geo.stage ~2): a granite dome at Half Dome's position sheds onion-skin
//      sheets; a frost-wedged joint freezes and thaws (with a magnified cross-section "lens").
//   2. Rockfall (geo.rockfall): blocks detach from El Capitan's nose, bounce, shatter, raise dust and build talus.
// One file, self-contained. All motion comes from dt (engine seconds) through seeded PRNGs.
import { TERRAIN_GLSL } from '../engine/terrain.js';

function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const clamp = (x, a, b) => Math.min(Math.max(x, a), b);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

// ------------------------------------------------------------------ dome shape (GLSL + identical JS)
const HD = [11463, 2945];
const DRX = 400, DRY = 350, DH = 360, DAVG = 375, DC = 0.8192, DS = 0.5736, DPOW = 0.62;
function domeHJS(qx, qy) {
  const ex = (qx * DC + qy * DS) / DRX, ey = (-qx * DS + qy * DC) / DRY;
  const m = Math.max(1 - Math.pow(ex * ex + ey * ey, 1.35), 0);
  return DH * Math.pow(m, DPOW) * (1 + .07 * Math.sin(qx * .011 + 1.3) * Math.sin(qy * .013 + .4) + .035 * Math.sin(qx * .031 - qy * .027));
}
function ellJS(rho, th, out) {
  const ex = rho * Math.cos(th) * DRX, ey = rho * Math.sin(th) * DRY;
  out[0] = ex * DC - ey * DS; out[1] = ex * DS + ey * DC; return out;
}
function warpJS(q) {
  const x = q[0], y = q[1];
  q[0] = x + 13 * (Math.sin(y * .023 + 1.7) + .5 * Math.sin(y * .051));
  q[1] = y + 13 * (Math.sin(x * .021 + .6) + .5 * Math.sin(x * .047 + 2.));
  return q;
}

const DOME_GLSL = /* glsl */`
uniform vec2 uDome; uniform float uDomeAmt, uCrackW, uIce;
const float DRX = ${DRX.toFixed(1)}, DRY = ${DRY.toFixed(1)}, DH = ${DH.toFixed(1)};
vec2 domeE(vec2 q){ return vec2(q.x*${DC} + q.y*${DS}, -q.x*${DS} + q.y*${DC}) / vec2(DRX, DRY); }
vec2 ell(float rho, float th){ vec2 e = rho * vec2(cos(th)*DRX, sin(th)*DRY); return vec2(e.x*${DC} - e.y*${DS}, e.x*${DS} + e.y*${DC}); }
vec2 warp(vec2 q){ return q + 13. * vec2(sin(q.y*.023+1.7) + .5*sin(q.y*.051), sin(q.x*.021+.6) + .5*sin(q.x*.047+2.)); }
float domeH(vec2 q){
  vec2 e = domeE(q); float m = max(1. - pow(dot(e, e), 1.35), 0.);
  return DH * pow(m, ${DPOW}) * (1. + .07*sin(q.x*.011+1.3)*sin(q.y*.013+.4) + .035*sin(q.x*.031 - q.y*.027)) * uDomeAmt;
}
vec3 dN(vec2 q){ float e = 3.; float hx = domeH(q+vec2(e,0.)) - domeH(q-vec2(e,0.)), hy = domeH(q+vec2(0.,e)) - domeH(q-vec2(0.,e)); return normalize(vec3(-hx, 2.*e, hy)); }
// frost-wedged joint, painted in rest coordinates q. returns (mask of the open crack, rime halo)
vec2 crackAt(vec2 q){
  vec2 e = -domeE(q); float rho = length(e); float th = atan(e.y, e.x);
  float s = (rho - .58) / .405;
  if (s <= 0. || s >= 1. || abs(th) > .5 || uCrackW <= 0.) return vec2(0.);
  float c = (th + .045*sin(rho*23.) + .018*sin(rho*61.)) * rho * 370.;
  float hw = uCrackW * pow(sin(3.14159*s), .5) * (.75 + .5*vnoise(vec2(rho*40., 1.)));
  float m = 1. - smoothstep(hw - .7, hw + .7, abs(c));
  float halo = (1. - smoothstep(hw, hw + 2.5 + 7.*uIce, abs(c))) * uIce * smoothstep(.35, .7, vnoise(q*.45) + .25*uIce);
  return vec2(m, halo);
}
vec3 frostPaint(vec3 col, vec2 ck, vec3 n){
  vec3 li = uSunColor * (.25 + .5*max(dot(n, uSunDir), 0.)) + uSkyAmb * 1.6;
  vec3 fill = mix(vec3(.012,.016,.02) + uSkyAmb*.07, vec3(.80,.90,1.) * li, uIce);
  col = mix(col, fill, ck.x);
  return mix(col, vec3(.86,.92,1.) * li, ck.y * .5 * (1. - ck.x));
}
`;
const DOME_VERT = /* glsl */`
float baseH(vec2 p){ return uStage >= 2. ? terrainHeight(p) : hFields(p).b; }
vec3 dP(vec2 q){ vec2 p = uDome + q; return vec3(p.x, baseH(p) + domeH(q), -p.y); }
vec3 rotAx(vec3 v, vec3 a, float ang){ float c = cos(ang), s = sin(ang); return v*c + cross(a, v)*s + a*dot(a, v)*(1. - c); }
`;
const ROCK_GLSL = /* glsl */`
vec3 rockLight(vec3 alb, vec3 n, float sh, float ao){
  float ndl = max(dot(n, uSunDir), 0.);
  return alb * (uSunColor * ndl * sh + (uSkyAmb * (.55 + .45*n.y) + uGroundAmb * (.5 - .5*n.y)) * ao);
}
vec3 graniteAlb(vec3 lp, float fresh){
  vec3 g = mix(vec3(.40,.385,.36), vec3(.45,.41,.36), fbm2(lp.xz / 300.));
  g *= .78 + .36 * fbm3(lp / vec3(30., 16., 30.));
  g *= .93 + .14 * vnoise3(lp / 4.);
  return mix(g * vec3(.50,.44,.38), g * vec3(.90,.92,.95), fresh);
}
`;
// terrain sun visibility for free-flying things (vertex stage)
const SUNVIS_GLSL = /* glsl */`
float sunVis(vec2 p, float h){
  vec3 s = uSunDir; vec2 d2 = vec2(s.x, -s.z); float l2 = length(d2);
  if (s.y <= 0.) return 0.;
  d2 /= max(l2, 1e-4); float rise = s.y / max(l2, 1e-4);
  float res = 1., t = 14.;
  for (int i = 0; i < 16; i++){ float ht = terrainHeight(p + d2*t); res = min(res, (h + 4. + t*rise - ht) / (t*.05 + 6.)); t *= 1.55; }
  return smoothstep(0., 1., res);
}`;
const BOULDER_FRAG = (G) => /* glsl */`
${G.NOISE}
${G.ENV_UNIFORMS}
${G.FOG}
${ROCK_GLSL}
varying vec3 vW; varying vec3 vO; varying vec2 vVT;
void main(){
  vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
  if (dot(n, vW - cameraPosition) > 0.) n = -n;
  vec3 alb = mix(vec3(.50,.48,.45), vec3(.36,.34,.31), vnoise3(vO*1.7 + vVT.y*31.)) * (.85 + .3*vVT.y);
  vec3 col = rockLight(alb, n, vVT.x, 1.);
  gl_FragColor = vec4(applyFog(col, vW), 1.);
}`;

export async function create(ctx) {
  const { THREE, scene, env, geo, terrain, glsl: G, quality } = ctx;
  const low = quality.name === 'low';
  const HEAD = `${G.NOISE}\n${G.ENV_UNIFORMS}\n${TERRAIN_GLSL}\n`;
  const disposables = [];
  const keep = (o) => { disposables.push(o); return o; };
  let clock = 0;                                   // effects clock (s): engine dt x a mild timelapse speed-up
  const speed = () => 1 + clamp(geo.timeScale - 1, 0, 11) / 11;

  // boulder geometry: welded-looking displaced icosahedron (flat shaded in the fragment stage)
  function boulderGeo() {
    const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
      const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453, r = 1 + .34 * ((h - Math.floor(h)) - .5);
      p.setXYZ(i, x * r, y * r * .82, z * r);
    }
    return g;
  }
  const BGEO = keep(boulderGeo());

  // ================================================================== dust (shared soft sprites)
  const ND = low ? 600 : 1400, DSTR = 12;
  const dustArr = new Float32Array(ND * DSTR); let dustHead = 0, dustDirty = false;
  for (let i = 0; i < ND; i++) dustArr[i * DSTR + 6] = -1e9;
  const dustGeo = keep(new THREE.InstancedBufferGeometry());
  dustGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  dustGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const dustBuf = new THREE.InstancedInterleavedBuffer(dustArr, DSTR); dustBuf.setUsage(THREE.DynamicDrawUsage);
  dustGeo.setAttribute('aP0', new THREE.InterleavedBufferAttribute(dustBuf, 3, 0));
  dustGeo.setAttribute('aV0', new THREE.InterleavedBufferAttribute(dustBuf, 3, 3));
  dustGeo.setAttribute('aT', new THREE.InterleavedBufferAttribute(dustBuf, 4, 6));
  dustGeo.setAttribute('aC', new THREE.InterleavedBufferAttribute(dustBuf, 2, 10));
  dustGeo.instanceCount = ND;
  const dustMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, uClock: { value: 0 }, uWind: { value: new THREE.Vector3(2.2, -0.8, 0) } },
    vertexShader: HEAD + SUNVIS_GLSL + /* glsl */`
      attribute vec3 aP0, aV0; attribute vec4 aT; attribute vec2 aC;
      uniform float uClock; uniform vec3 uWind;
      varying vec2 vUv; varying vec4 vI; varying vec3 vW;
      void main(){
        float age = uClock - aT.x, life = aT.y;
        if (age < 0. || age > life) { gl_Position = vec4(2., 2., 2., 1.); return; }
        float k = .7, e = (1. - exp(-k*age)) / k;
        vec3 lp = aP0 + aV0*e + uWind * age * smoothstep(0., 4., age);
        lp.z -= .45 * age;                                             // slow settling
        float size = aT.z * (1. + aC.x * sqrt(age));
        lp.z = max(lp.z, terrainHeight(lp.xy) + size * .22);          // pools on the ground instead of sinking in
        float a = aC.y * smoothstep(0., .5, age) * (1. - smoothstep(.4, 1., age/life)) / (1. + .25*aC.x*sqrt(age));
        vec3 c = vec3(lp.x, lp.z * uExag, -lp.y);
        vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        float ro = aT.w * 6.283 + age * .08 * (aT.w - .5); float cr = cos(ro), sr = sin(ro);
        vec2 cn = vec2(position.x*cr - position.y*sr, position.x*sr + position.y*cr);
        vec3 w = c + (R*cn.x + U*cn.y) * size;
        vUv = position.xy; vW = w; vI = vec4(a, aT.w, age, sunVis(lp.xy, lp.z));
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${G.NOISE}
      ${G.ENV_UNIFORMS}
      ${G.FOG}
      uniform float uPhotoMix;
      varying vec2 vUv; varying vec4 vI; varying vec3 vW;
      void main(){
        float r = length(vUv); if (r > 1.) discard;
        float n = vnoise(vUv*2.1 + vI.y*17.) * .6 + vnoise(vUv*4.7 - vI.y*9. + vI.z*.06) * .4;
        float a = smoothstep(1., .05, r + (n - .5) * .8); a *= a * vI.x * (1. - uPhotoMix);
        if (a < .004) discard;
        vec3 R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 N = normalize(R*vUv.x + U*vUv.y + cross(R, U) * sqrt(max(1. - r*r, 0.)) * .9);
        float wrap = .5 + .5 * dot(N, uSunDir);
        vec3 col = vec3(.50,.465,.41) * (.75 + .5*n) * (uSunColor * (.18 + .62*wrap*wrap) * vI.w + uSkyAmb * 1.0 + uGroundAmb * .6);
        gl_FragColor = vec4(applyFog(col, vW), a);
      }`,
    transparent: true, depthWrite: false,
  }));
  const dustMesh = new THREE.Mesh(dustGeo, dustMat); dustMesh.frustumCulled = false; dustMesh.renderOrder = 6; dustMesh.visible = false; scene.add(dustMesh);
  function emit(x, y, z, vx, vy, vz, size, life, grow, alpha, seed) {
    const o = dustHead * DSTR; dustHead = (dustHead + 1) % ND;
    dustArr[o] = x; dustArr[o + 1] = y; dustArr[o + 2] = z; dustArr[o + 3] = vx; dustArr[o + 4] = vy; dustArr[o + 5] = vz;
    dustArr[o + 6] = clock; dustArr[o + 7] = life; dustArr[o + 8] = size; dustArr[o + 9] = seed; dustArr[o + 10] = grow; dustArr[o + 11] = alpha;
    dustDirty = true;
  }
  function clearDust() { for (let i = 0; i < ND; i++) dustArr[i * DSTR + 6] = -1e9; dustDirty = true; }

  // ================================================================== 1. exfoliation
  const domeU = { uDome: { value: new THREE.Vector2(HD[0], HD[1]) }, uDomeAmt: { value: 1 }, uCrackW: { value: 0 }, uIce: { value: 0 }, uXt: { value: 0 } };
  const hd2 = terrain.heightAt(HD[0], HD[1], 2);
  const tmp2 = [0, 0];

  // ---- core dome (the fresh, rounder granite underneath)
  const coreGeo = keep(new THREE.BufferGeometry());
  {
    const NR = 44, NS = 112, pos = [], idx = [];
    for (let j = 0; j <= NR; j++) for (let i = 0; i <= NS; i++) pos.push(Math.pow(j / NR, .8) * 1.07, i / NS * Math.PI * 2, 0);
    for (let j = 0; j < NR; j++) for (let i = 0; i < NS; i++) { const a = j * (NS + 1) + i, b = a + 1, c = a + NS + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    coreGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); coreGeo.setIndex(idx);
  }
  const coreMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...domeU },
    vertexShader: HEAD + DOME_GLSL + DOME_VERT + /* glsl */`
      varying vec3 vW; varying vec2 vQ;
      void main(){
        vec2 q = ell(position.x, position.y);
        vec3 P = dP(q); P.y -= 6. * smoothstep(1., 1.06, position.x);
        P.y *= uExag; vW = P; vQ = q;
        gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${G.NOISE}
      ${G.ENV_UNIFORMS}
      ${G.FOG}
      ${DOME_GLSL}
      ${ROCK_GLSL}
      varying vec3 vW; varying vec2 vQ;
      void main(){
        vec3 n = dN(vQ);
        vec3 lp = vec3(vQ.x, vW.y / max(uExag, 1e-3), vQ.y);
        float h = domeH(vQ);
        vec3 gq = lp / 11.;
        float b0 = fbm3(gq); vec3 gr = vec3(fbm3(gq + vec3(.35,0.,0.)) - b0, fbm3(gq + vec3(0.,.35,0.)) - b0, fbm3(gq + vec3(0.,0.,.35)) - b0) / .35;
        vec3 gw = vec3(gr.x, gr.y, -gr.z); n = normalize(n - (gw - n*dot(gw, n)) * .55);
        vec3 alb = graniteAlb(lp, 1.);
        // faint traces of the next sheets (joints parallel to the surface)
        float jl = abs(fract(h / 38. + 1.1*fbm2(vQ / 90.)) - .5);
        alb *= 1. - .16 * (1. - smoothstep(.0, .04, jl)) * smoothstep(.08, .5, 1. - n.y);
        // dark mineral streaks down the flanks
        vec2 e = domeE(vQ); float th = atan(e.y, e.x);
        alb *= 1. - .2 * smoothstep(.5, .8, fbm2(vec2(th*9., length(e)*1.3))) * smoothstep(.25, .7, 1. - n.y);
        float ao = mix(.55, 1., smoothstep(0., 60., h));
        vec3 col = rockLight(alb, n, 1., ao);
        col = frostPaint(col, crackAt(vQ), n);
        gl_FragColor = vec4(applyFog(col, vW), 1.);
      }`,
  }));
  const core = new THREE.Mesh(coreGeo, coreMat); core.frustumCulled = false; core.visible = false; core.renderOrder = 1; scene.add(core);

  // ---- sheets: instanced curved slabs in three shells
  const slabs = [];   // {rho, th, drho, dth, off, thick, seed, e0, delay, rhoEnd, drift, tau}
  {
    const R = rng(4117), layers = [
      { size: 60, rmax: .99, off: 0, thick: 10, keep: 1, e: [.58, .34] },
      { size: 76, rmax: .86, off: 10, thick: 10, keep: 1, e: [.30, .29] },
      { size: 96, rmax: .72, off: 20, thick: 10, keep: .62, e: [.03, .27] },
    ];
    const camTh = Math.PI;            // the camera looks at the dome's (-x') side in ellipse space
    layers.forEach((L, li) => {
      const nr = Math.max(2, Math.round(L.rmax * DAVG / L.size)), drho = L.rmax / nr;
      const sheetR = new Map();
      for (let j = 0; j < nr; j++) {
        const rho = (j + .5) * drho, ns = Math.max(3, Math.round(2 * Math.PI * rho * DAVG / L.size)), dth = 2 * Math.PI / ns, th0 = R() * 6.28;
        for (let k = 0; k < ns; k++) {
          const th = th0 + (k + .5) * dth, r1 = R(), r2 = R(), r3 = R(), r4 = R(), r5 = R();
          const patch = Math.sin(th * 2 + li * 1.7) * Math.sin(rho * 5 + li) * .5 + .5;
          if (L.keep < 1 && patch * .6 + r1 * .4 > L.keep) continue;
          const key = (j >> 1) * 64 + Math.floor(k / 2); if (!sheetR.has(key)) sheetR.set(key, R());
          const facing = .5 + .5 * Math.cos(th - camTh);
          let e0 = L.e[0] + L.e[1] * clamp(.72 * sheetR.get(key) + .28 * (1 - facing), 0, 1);
          if (li === 0 && r2 < .17 && rho > .3) e0 = 9;                       // remnant sheets that never let go
          const rhoEnd = 1.06 + .26 * r3, tau = Math.sqrt(2 * (rhoEnd - rho) * DAVG / 30);
          slabs.push({ rho, th, drho, dth, off: L.off, thick: L.thick + (li === 2 ? 9 * r4 : 3 * r4), seed: r5, e0, delay: .7 + 1.7 * r3 * r1 + .5 * r2, rhoEnd, drift: (r4 - .5) * .16, tau, tone: li === 0 ? .62 : li === 1 ? .3 : 0, start: 1e9, land: 1e9, landed: true, fx: 0, fy: 0 });
        }
      }
    });
    for (const s of slabs) { ellJS(s.rhoEnd, s.th + s.drift, tmp2); warpJS(tmp2); s.fx = HD[0] + tmp2[0]; s.fy = HD[1] + tmp2[1]; }
  }
  const NSL = slabs.length;
  const slabGeo = keep(new THREE.InstancedBufferGeometry());
  {
    const n = 8, pos = [], idx = [];
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(i / n, j / n, 1);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { const a = j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1; idx.push(a, b, c, b, d, c); }
    const side = (fx) => { const base = pos.length / 3; for (let i = 0; i <= n; i++) { const [u, v] = fx(i / n); pos.push(u, v, 1, u, v, 0); } for (let i = 0; i < n; i++) { const a = base + i * 2; idx.push(a, a + 1, a + 2, a + 2, a + 1, a + 3); } };
    side(t => [t, 0]); side(t => [1, t]); side(t => [1 - t, 1]); side(t => [0, 1 - t]);
    slabGeo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); slabGeo.setIndex(idx);
  }
  const iA = new Float32Array(NSL * 4), iB = new Float32Array(NSL * 4), iC = new Float32Array(NSL * 4), iD = new Float32Array(NSL * 2);
  slabs.forEach((s, i) => {
    iA.set([s.rho, s.th, s.drho, s.dth], i * 4); iB.set([s.off, s.thick, s.seed, 1e9], i * 4); iC.set([s.delay, s.rhoEnd, s.drift, s.tau], i * 4); iD.set([s.tone, 0], i * 2);
  });
  const aB = new THREE.InstancedBufferAttribute(iB, 4); aB.setUsage(THREE.DynamicDrawUsage);
  slabGeo.setAttribute('iA', new THREE.InstancedBufferAttribute(iA, 4)); slabGeo.setAttribute('iB', aB);
  slabGeo.setAttribute('iC', new THREE.InstancedBufferAttribute(iC, 4)); slabGeo.setAttribute('iD', new THREE.InstancedBufferAttribute(iD, 2));
  slabGeo.instanceCount = NSL;
  const slabMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...domeU },
    side: THREE.DoubleSide,
    vertexShader: HEAD + DOME_GLSL + DOME_VERT + /* glsl */`
      attribute vec4 iA, iB, iC; attribute vec2 iD;
      uniform float uXt;
      varying vec3 vW; varying vec2 vQ; varying vec4 vI;
      void main(){
        float u = position.x, v = position.y, w = position.z;
        float t = uXt - iB.w;
        float lift = smoothstep(0., 1.3, t);
        float ts = max(t - iC.x, 0.);
        float f = min(ts / iC.w, 1.); f *= f;
        float shrink = .965 - .08 * lift;
        vec2 q = warp(ell(iA.x + (u - .5)*iA.z*shrink, iA.y + (v - .5)*iA.w*shrink));
        vec2 qc = warp(ell(iA.x, iA.y));
        float thick = iB.y;
        vec3 N0 = dN(qc);
        vec3 Pr = dP(q) + dN(q) * (iB.x + w*thick);
        vec3 P = Pr + N0 * lift * 3.;
        if (ts > 0.) {
          vec3 Cr = dP(qc) + N0 * (iB.x + thick*.5);
          vec3 d = Pr - Cr;
          vec2 qm = warp(ell(mix(iA.x, iC.y, f), iA.y + iC.z*f));
          vec3 Nm = dN(qm);
          float hop = 6. * abs(sin(f*9.42)) * (1. - f);
          vec3 Cm = dP(qm) + Nm * (mix(iB.x + thick*.5, thick*.28, smoothstep(0., .5, f)) + 3.*(1. - f) + hop);
          vec3 er = normalize(vec3(qc.x, 0., -qc.y) + vec3(1e-4, 0., 0.)), et = cross(vec3(0., 1., 0.), er);
          float a0 = acos(clamp(N0.y, -1., 1.)), am = acos(clamp(Nm.y, -1., 1.));
          float turns = floor(fract(iB.z*7.31) * 2.3);
          d = rotAx(d, et, (am - a0) * mix(1., .35 + .9*fract(iB.z*11.3), smoothstep(.75, 1., f)) + 6.2832*turns*f);
          d = rotAx(d, vec3(0., 1., 0.), (fract(iB.z*3.7) - .5) * 2.6 * f);
          P = Cm + d * mix(1., .62, f);
        }
        P.y *= uExag; vW = P; vQ = q; vI = vec4(w, iD.x, f + lift*.001, iB.z);
        gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${G.NOISE}
      ${G.ENV_UNIFORMS}
      ${G.FOG}
      ${DOME_GLSL}
      ${ROCK_GLSL}
      varying vec3 vW; varying vec2 vQ; varying vec4 vI;
      void main(){
        vec3 n = normalize(cross(dFdx(vW), dFdy(vW)));
        if (dot(n, vW - cameraPosition) > 0.) n = -n;
        float sideF = 1. - smoothstep(.96, .999, vI.x);
        vec3 lp = vec3(vQ.x, domeH(vQ), vQ.y);
        float moved = smoothstep(0., .02, vI.z);
        vec3 gq = lp / 9.;
        float b0 = fbm3(gq); vec3 gr = vec3(fbm3(gq + vec3(.35,0.,0.)) - b0, fbm3(gq + vec3(0.,.35,0.)) - b0, fbm3(gq + vec3(0.,0.,.35)) - b0) / .35;
        vec3 gw = vec3(gr.x, gr.y, -gr.z); n = normalize(n - (gw - n*dot(gw, n)) * .5 * (1. - sideF));
        vec3 alb = graniteAlb(lp + vI.w*40., mix(vI.y, .9, sideF * moved));
        alb *= .9 + .2 * vI.w;
        // lichen / weathering stains on the old outer surface
        alb *= 1. - .25 * (1. - vI.y) * (1. - sideF) * smoothstep(.5, .8, fbm2(vQ / 45. + 4.));
        float ao = mix(mix(.5, .85, vI.x), 1., 1. - sideF);
        vec3 col = rockLight(alb, n, 1., ao) * mix(1., mix(.7, 1., vI.x), sideF);
        if (sideF < .5 && moved < .5) col = frostPaint(col, crackAt(vQ), n);
        gl_FragColor = vec4(applyFog(col, vW), 1.);
      }`,
  }));
  const slabMesh = new THREE.Mesh(slabGeo, slabMat); slabMesh.frustumCulled = false; slabMesh.visible = false; slabMesh.renderOrder = 1; scene.add(slabMesh);

  // ---- grit: small rocks that keep trickling down the flanks in the hold (GPU-looped)
  const NG = low ? 50 : 110;
  const gritGeo = keep(new THREE.InstancedBufferGeometry()); gritGeo.setAttribute('position', BGEO.attributes.position); if (BGEO.index) gritGeo.setIndex(BGEO.index);
  {
    const R = rng(991), a = new Float32Array(NG * 4), b = new Float32Array(NG * 4);
    for (let i = 0; i < NG; i++) { a.set([R() * 6.283, .12 + .6 * R(), 7 + 9 * R(), R() * 40], i * 4); b.set([2.4 + 3.6 * R() * R(), R(), 2 + Math.floor(R() * 5), R()], i * 4); }
    gritGeo.setAttribute('gA', new THREE.InstancedBufferAttribute(a, 4)); gritGeo.setAttribute('gB', new THREE.InstancedBufferAttribute(b, 4)); gritGeo.instanceCount = NG;
  }
  const gritMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...domeU, uGrit: { value: 0 } },
    vertexShader: HEAD + DOME_GLSL + DOME_VERT + /* glsl */`
      attribute vec4 gA, gB; uniform float uXt, uGrit;
      varying vec3 vW; varying vec3 vO; varying vec2 vVT;
      void main(){
        float u = fract((uXt + gA.w) / gA.z), mv = clamp(u / .6, 0., 1.), f = mv*mv;
        float sc = gB.x * smoothstep(0., .03, u) * (1. - smoothstep(.86, 1., u)) * uGrit * step(gB.w, uGrit*1.2);
        vec2 q = ell(mix(gA.y, 1.03 + .12*gB.y, f), gA.x + (gB.y - .5)*.25*f);
        vec3 N = dN(q);
        vec3 C = dP(q) + N * (gB.x*.6 + 2.5*abs(sin(mv*3.1416*gB.z)) * (1. - mv));
        vec3 er = normalize(vec3(q.x, 0., -q.y) + vec3(1e-4, 0., 0.)), et = cross(vec3(0., 1., 0.), er);
        vec3 o = position * (1. + .2*sin(dot(position, vec3(3.1,4.7,2.3))*1.7 + gB.y*40.));
        vec3 P = C + rotAx(o, et, f * 6.2832 * gB.z * 1.5) * sc;
        P.y *= uExag; vW = P; vO = o; vVT = vec2(1., gB.y);
        gl_Position = projectionMatrix * viewMatrix * vec4(P, 1.);
      }`,
    fragmentShader: BOULDER_FRAG(G),
  }));
  const grit = new THREE.Mesh(gritGeo, gritMat); grit.frustumCulled = false; grit.visible = false; grit.renderOrder = 1; scene.add(grit);

  // ---- frost-wedging lens: a magnified cross-section of the crack + a leader line to it
  const crackQ = warpless(ellJS(.80, Math.PI, [0, 0]));
  function warpless(q) { return q; }
  const crackP = new THREE.Vector3(HD[0] + crackQ[0], hd2 + domeHJS(crackQ[0], crackQ[1]) + 4, HD[1] + crackQ[1]);   // local x, z(elev), y stored as (x, y=elev, z=north)
  const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256;
  {
    const g = cv.getContext('2d'); g.clearRect(0, 0, 1024, 256);
    g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#fff';
    g.font = '700 74px "Segoe UI", system-ui, sans-serif';
    g.fillText('THAW · water seeps in', 512, 66); g.fillText('FREEZE · ice expands 9%', 512, 194);
  }
  const txtTex = keep(new THREE.CanvasTexture(cv)); txtTex.anisotropy = 4;
  const lensU = { uLens: { value: 0 }, uLensC: { value: crackP }, uLensOff: { value: new THREE.Vector3(470, -20, 135) }, uWiden: { value: 0 }, uIceL: { value: 0 }, uTxt: { value: txtTex }, uAsp: { value: 16 / 9 } };
  const lensGeo = keep(new THREE.BufferGeometry());
  lensGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1.4, -1.5, 0, 1.4, -1.5, 0, 1.4, 1.02, 0, -1.4, 1.02, 0], 3)); lensGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const LENS_POS = /* glsl */`
    uniform vec3 uLensC, uLensOff; uniform float uLens;
    vec3 lensCentre(out vec3 R, out vec3 U, out vec3 anchor){
      R = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]); U = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      anchor = vec3(uLensC.x, uLensC.y * uExag, -uLensC.z);
      return anchor + R*uLensOff.x + U*uLensOff.y;
    }`;
  const lensMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...lensU },
    vertexShader: G.ENV_UNIFORMS + LENS_POS + /* glsl */`
      varying vec2 vP;
      void main(){ vec3 R, U, A; vec3 c = lensCentre(R, U, A); vP = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4(c + (R*position.x + U*position.y) * uLensOff.z, 1.); }`,
    fragmentShader: /* glsl */`
      ${G.NOISE}
      ${G.ENV_UNIFORMS}
      uniform float uLens, uWiden, uIceL; uniform sampler2D uTxt;
      varying vec2 vP;
      float hwAt(float d){ return (.055 + .17*uWiden + .03*uIceL) * clamp(1. - d/1.12, 0., 1.); }
      void main(){
        vec2 p = vP; float r = length(p); float I = uIceL;
        vec3 col = vec3(0.); float a = 0.;
        if (r < 1.) {
          float surfY = .40 + .03*sin(p.x*5.);
          float d = surfY - p.y;
          // granite in section: speckled crystals
          vec2 cell = floor(p*34. + vec2(0., floor(p.x*34.)*.5)); float sp = hash12(cell + 7.);
          vec3 rock = vec3(.60,.58,.55) * (.82 + .3*vnoise(p*7.));
          rock = mix(rock, vec3(.22,.21,.21), step(.90, sp)); rock = mix(rock, vec3(.80,.74,.70), step(sp, .12));
          rock *= .75 + .25*smoothstep(-.9, .4, p.y);
          vec3 sky = mix(vec3(.50,.72,.98), vec3(.035,.06,.17), I);
          sky += vec3(1.) * step(.992, hash12(floor(p*60.))) * I * .8;            // stars at night
          col = d > 0. ? rock : sky;
          // surface line
          col = mix(col, vec3(.2,.19,.18), (1. - smoothstep(.0, .025, abs(d))) * .8);
          float jag = (vnoise(vec2(p.y*9., 3.)) - .5) * .07 + .03*sin(p.y*4.);
          float cx = p.x - jag; float hw = hwAt(d);
          float inC = (1. - smoothstep(hw - .012, hw + .012, abs(cx))) * step(0., d);
          vec3 air = mix(sky*.55, vec3(.05), .4);
          col = mix(col, air, inC);
          // water (thaw) -> ice (freeze); ice grows in from the walls and swells past the water line
          float lvl = .16 - .13*I;
          float fill = inC * smoothstep(lvl - .012, lvl + .012, d);
          vec3 water = vec3(.10,.36,.72) * (.85 + .25*sin(p.x*40. + uTime*2.5 + p.y*17.));
          float fac = abs(fract((p.x*.866 + p.y*.5)*11.) - .5) * abs(fract((p.x*.866 - p.y*.5)*11.) - .5) * abs(fract(p.y*11.) - .5);
          vec3 ice = vec3(.80,.93,1.) * (.80 + 1.6*smoothstep(.0, .02, fac)*.2) + .25*step(.985, hash12(floor(p*90.) + floor(uTime*3.)));
          float frozen = smoothstep(0., .25, I*1.5 - (1. - abs(cx)/max(hw, 1e-3)) * .5);
          col = mix(col, mix(water, ice, frozen), fill);
          // push arrows while frozen
          float dy = p.y - (surfY - .48), ax = abs(p.x - jag) - hwAt(.48) - .05 - .03*I;
          float shaft = step(0., ax) * step(ax, .2) * step(abs(dy), .022);
          float head = step(.2, ax) * step(ax, .3) * step(abs(dy), (.3 - ax) * .8);
          col = mix(col, vec3(1.,.93,.55), max(shaft, head) * smoothstep(.25, .6, I));
          // rim
          col = mix(col, vec3(.96), smoothstep(.925, .945, r));
          a = 1. - smoothstep(.985, 1., r);
        }
        // caption
        vec2 tu = vec2((p.x + 1.38) / 2.76, (p.y + 1.47) / .37);
        if (tu.x > 0. && tu.x < 1. && tu.y > 0. && tu.y < 1.) {
          float t0 = texture2D(uTxt, vec2(tu.x, .5 + tu.y*.5)).a, t1 = texture2D(uTxt, vec2(tu.x, tu.y*.5)).a;
          float tx = mix(t0, t1, smoothstep(.35, .65, I));
          float pill = smoothstep(0., .08, min(tu.y, 1. - tu.y)) * smoothstep(0., .02, min(tu.x, 1. - tu.x));
          vec3 tc = mix(vec3(.55,.80,1.), vec3(.90,.97,1.), smoothstep(.35, .65, I));
          col = mix(vec3(.02,.03,.05), tc, tx); a = max(a, mix(.62*pill, 1., tx));
        }
        if (a < .01) discard;
        gl_FragColor = vec4(col * .85, a * uLens);
      }`,
    transparent: true, depthWrite: false, depthTest: false,
  }));
  const lens = new THREE.Mesh(lensGeo, lensMat); lens.frustumCulled = false; lens.visible = false; lens.renderOrder = 30; scene.add(lens);
  const leadGeo = keep(new THREE.BufferGeometry());
  leadGeo.setAttribute('position', new THREE.Float32BufferAttribute([0, -1, 0, 1, -1, 0, 1, 1, 0, 0, 1, 0], 3)); leadGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const leadMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...lensU },
    vertexShader: G.ENV_UNIFORMS + LENS_POS + /* glsl */`
      uniform float uAsp;
      void main(){ vec3 R, U, A; vec3 c = lensCentre(R, U, A);
        vec3 e = c + normalize(A - c) * uLensOff.z * .96;
        vec4 c0 = projectionMatrix * viewMatrix * vec4(A, 1.), c1 = projectionMatrix * viewMatrix * vec4(e, 1.);
        vec2 n0 = c0.xy / c0.w, n1 = c1.xy / c1.w; vec2 dir = normalize((n1 - n0) * vec2(uAsp, 1.)); vec2 nr = vec2(-dir.y, dir.x) / vec2(uAsp, 1.);
        vec4 cc = mix(c0, c1, position.x); cc.xy += nr * position.y * .0028 * cc.w; cc.z = 0.; gl_Position = cc; }`,
    fragmentShader: /* glsl */`uniform float uLens; void main(){ gl_FragColor = vec4(vec3(.82), .9 * uLens); }`,
    transparent: true, depthWrite: false, depthTest: false,
  }));
  const lead = new THREE.Mesh(leadGeo, leadMat); lead.frustumCulled = false; lead.visible = false; lead.renderOrder = 29; scene.add(lead);

  const ex = { prevE: 0, phi: 0, on: false };
  function resetSlabs(done) {
    for (let i = 0; i < NSL; i++) { const s = slabs[i]; s.start = done && s.e0 <= 1 ? -1e4 : 1e9; s.landed = true; iB[i * 4 + 3] = s.start; }
    aB.needsUpdate = true;
  }
  function updExfol(dt, sp) {
    const st = geo.stage, E = geo.exfoliation;
    const on = st > 1.2 && st < 2.62;
    if (on !== ex.on) { ex.on = on; core.visible = slabMesh.visible = on; if (!on) { grit.visible = lens.visible = lead.visible = false; } }
    if (!on) { ex.prevE = E; return false; }
    domeU.uDomeAmt.value = 1 - sstep(2.02, 2.6, st);
    domeU.uXt.value = clock;
    const dE = E - ex.prevE;
    if (dE < -1e-5 && E < 1e-3) { resetSlabs(false); ex.phi = 0; }
    else if (dE !== 0 || E > 0) {
      let dirty = false;
      for (let i = 0; i < NSL; i++) {
        const s = slabs[i];
        if (s.start > 1e8) {
          if (s.e0 <= E) {
            s.start = dE > .08 ? -1e4 : clock; s.landed = dE > .08; s.land = s.start + s.delay + s.tau * .93;
            iB[i * 4 + 3] = s.start; dirty = true;
            if (!s.landed) ctx.events.emit('rockRelease', { x: HD[0], y: HD[1], z: hd2 + DH * .5, kind: 'sheet', seed: s.seed });
            if (!s.landed && s.seed > .5) {                                   // a puff where the sheet cracks loose
              ellJS(s.rho, s.th, tmp2); warpJS(tmp2);
              emit(HD[0] + tmp2[0], HD[1] + tmp2[1], hd2 + domeHJS(tmp2[0], tmp2[1]) + s.off + 14, tmp2[0] * .01, tmp2[1] * .01, 2, 14, 4.5, .7, .30, s.seed);
            }
          }
        } else if (!s.landed && clock >= s.land) {
          s.landed = true;
          const gz = terrain.heightAt(s.fx, s.fy, 2) + 8, k = s.seed;
          ctx.events.emit('rockImpact', { x: s.fx, y: s.fy, z: gz, energy: s.thick * 1000, kind: 'sheet', seed: k });
          for (let j = 0; j < 3; j++) {
            const a = (k * 7 + j * 2.1) % 6.283, v = 5 + 6 * ((k * 13 + j * .37) % 1);
            emit(s.fx + Math.cos(a) * 14, s.fy + Math.sin(a) * 14, gz + j * 5, (s.fx - HD[0]) * .012 + Math.cos(a) * v, (s.fy - HD[1]) * .012 + Math.sin(a) * v, 3 + 3 * j, 20 + 9 * j, 6 + 3 * ((k * 5 + j * .61) % 1), .75, .42, (k + j * .31) % 1);
          }
        }
      }
      if (dirty) aB.needsUpdate = true;
    }
    ex.prevE = E;
    // freeze-thaw: ~12 sim-seconds per cycle (1.2 s in the 10x timelapse, 12 s in the real-time hold)
    if (E > 0) ex.phi += dt * geo.timeScale / 12;
    const fr = ex.phi - Math.floor(ex.phi), ice = sstep(.38, .58, fr) * (1 - sstep(.86, .99, fr));
    const widen = 1 - Math.exp(-(Math.floor(ex.phi) + sstep(.42, .72, fr)) / 6);
    const amt = sstep(0, .04, E) * domeU.uDomeAmt.value;
    domeU.uIce.value = ice; domeU.uCrackW.value = amt > 0 ? (1.6 + 6.4 * widen) * (1 + .1 * ice) * amt : 0;
    const cp = ctx.camera.position, cd = Math.hypot(cp.x - HD[0], cp.z + HD[1], cp.y - hd2 * env.uExag.value);
    const la = sstep(.5, .64, E) * sstep(.8, 1, domeU.uDomeAmt.value) * (1 - env.uPhotoMix.value) * (1 - sstep(2600, 3800, cd));
    lens.visible = lead.visible = la > .002;
    lensU.uLens.value = la; lensU.uWiden.value = widen; lensU.uIceL.value = ice;
    const g = sstep(.5, .95, E) * domeU.uDomeAmt.value;
    grit.visible = g > .002; gritMat.uniforms.uGrit.value = g;
    return E > 0;
  }

  // ================================================================== 2. rockfall
  const NB = 640, BSTR = 12;
  const bArr = new Float32Array(NB * BSTR);
  const rockGeo = keep(new THREE.InstancedBufferGeometry()); rockGeo.setAttribute('position', BGEO.attributes.position); if (BGEO.index) rockGeo.setIndex(BGEO.index);
  const rockBuf = new THREE.InstancedInterleavedBuffer(bArr, BSTR); rockBuf.setUsage(THREE.DynamicDrawUsage);
  rockGeo.setAttribute('iPos', new THREE.InterleavedBufferAttribute(rockBuf, 3, 0));
  rockGeo.setAttribute('iQuat', new THREE.InterleavedBufferAttribute(rockBuf, 4, 3));
  rockGeo.setAttribute('iScl', new THREE.InterleavedBufferAttribute(rockBuf, 4, 7));
  rockGeo.instanceCount = NB;
  const rockMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, uAmt: { value: 0 } },
    vertexShader: HEAD + SUNVIS_GLSL + /* glsl */`
      attribute vec3 iPos; attribute vec4 iQuat, iScl; uniform float uAmt;
      varying vec3 vW; varying vec3 vO; varying vec2 vVT;
      void main(){
        if (iScl.x <= 0.) { gl_Position = vec4(2., 2., 2., 1.); return; }
        vec3 o = position * (1. + .22*sin(dot(position, vec3(3.1,4.7,2.3))*1.7 + iScl.w*40.));
        vec3 v = o * iScl.xyz * uAmt;
        v += 2. * cross(iQuat.xyz, cross(iQuat.xyz, v) + iQuat.w * v);
        vec3 w = vec3(iPos.x, iPos.z * uExag, -iPos.y) + v;
        vW = w; vO = o * iScl.xyz * .35; vVT = vec2(sunVis(iPos.xy, iPos.z + iScl.x), iScl.w);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: BOULDER_FRAG(G),
  }));
  const rocks = new THREE.Mesh(rockGeo, rockMat); rocks.frustumCulled = false; rocks.visible = false; scene.add(rocks);

  // pool state
  const bSt = new Uint8Array(NB), bGen = new Uint8Array(NB), bSeq = new Uint32Array(NB);
  const bP = new Float32Array(NB * 3), bV = new Float32Array(NB * 3), bW = new Float32Array(NB * 3), bQ = new Float32Array(NB * 4);
  const bS = new Float32Array(NB * 4), bR = new Float32Array(NB), bAge = new Float32Array(NB), bRest = new Float32Array(NB), bTrail = new Float32Array(NB);
  const rk = { on: false, t: 0, k: 0, next: 0, peb: 0, seq: 1, vol: 0, G: 0, silent: false, rand: rng(777), free: 0 };
  const hT = terrain.heightToday;
  const EV = [0.5, 2.3, 4.0, 5.8, 7.5, 9.2];
  const evTime = (k) => k < EV.length ? EV[k] : 19 + 8 * (k - EV.length);

  // release points: steep parts of the nose, 1720-1960 m, facing the beat's camera
  const cands = [];
  for (let y = 1300; y <= 1520; y += 6) for (let x = 2290; x <= 2530; x += 6) {
    const h = hT(x, y); if (h < 1720 || h > 1960) continue;
    const gx = (hT(x + 4, y) - hT(x - 4, y)) / 8, gy = (hT(x, y + 4) - hT(x, y - 4)) / 8, gl = Math.hypot(gx, gy);
    if (gl < 1.9) continue;
    const nx = -gx / gl, ny = -gy / gl, cl = Math.hypot(2750 - x, 820 - y);
    if (nx * (2750 - x) / cl + ny * (820 - y) / cl < .25) continue;
    cands.push(x, y, h, nx, ny);
  }
  if (!cands.length) cands.push(2440, 1440, 1850, .7, -.7);
  const NC = cands.length / 5;

  function spawn(x, y, z, vx, vy, vz, r, gen) {
    let i = -1;
    for (let n = 0; n < NB; n++) { const j = (rk.free + n) % NB; if (!bSt[j]) { i = j; rk.free = (j + 1) % NB; break; } }
    if (i < 0) { let best = 4e9; for (let j = 0; j < NB; j++) if (bSt[j] === 2 && bSeq[j] < best) { best = bSeq[j]; i = j; } if (i < 0) return -1; }
    const R = rk.rand;
    bSt[i] = 1; bGen[i] = gen; bSeq[i] = rk.seq++; bAge[i] = 0; bRest[i] = 0; bTrail[i] = R() * .2; bR[i] = r;
    bP[i * 3] = x; bP[i * 3 + 1] = y; bP[i * 3 + 2] = z; bV[i * 3] = vx; bV[i * 3 + 1] = vy; bV[i * 3 + 2] = vz;
    bW[i * 3] = (R() - .5) * 1.5; bW[i * 3 + 1] = (R() - .5) * 1.5; bW[i * 3 + 2] = (R() - .5) * 1.5;
    let qx = R() - .5, qy = R() - .5, qz = R() - .5, qw = R() - .5; const ql = Math.hypot(qx, qy, qz, qw) || 1;
    bQ[i * 4] = qx / ql; bQ[i * 4 + 1] = qy / ql; bQ[i * 4 + 2] = qz / ql; bQ[i * 4 + 3] = qw / ql;
    bS[i * 4] = r * (.8 + .5 * R()); bS[i * 4 + 1] = r * (.55 + .5 * R()); bS[i * 4 + 2] = r * (.8 + .5 * R()); bS[i * 4 + 3] = R();
    return i;
  }
  function fire(k) {
    const R = rng(9000 + k * 131), big = k < EV.length;
    let c = Math.floor(R() * NC) * 5; if (!big) for (let n = 0; n < 6 && cands[c + 2] < 1840; n++) c = Math.floor(R() * NC) * 5;
    const cx = cands[c], cy = cands[c + 1], cz = cands[c + 2], nx = cands[c + 3], ny = cands[c + 4];
    const nb = big ? 5 + Math.floor(R() * 4) : 3 + Math.floor(R() * 2);
    for (let j = 0; j < nb; j++) {
      const r = big ? 5.5 + 6 * R() * R() + (j === 0 ? 3.5 : 0) : 3.2 + 2.8 * R();
      const tx = (R() - .5) * (big ? 30 : 12), up = (R() - .5) * (big ? 34 : 12);
      const x = cx - ny * tx, y = cy + nx * tx, z = hT(x, y) + up;
      const out = 1.5 + 3.5 * R();
      spawn(x + nx * (r + 3), y + ny * (r + 3), Math.max(z, hT(x + nx * (r + 3), y + ny * (r + 3)) + r), nx * out + (R() - .5) * 2, ny * out + (R() - .5) * 2, -R() * 3 - j * .6, r, 0);
    }
    if (!rk.silent) for (let j = 0; j < (big ? 9 : 4); j++) {
      const s = big ? 12 + 10 * R() : 6 + 4 * R();
      emit(cx + nx * 8 + (R() - .5) * 30, cy + ny * 8 + (R() - .5) * 30, cz + (R() - .5) * 40, nx * (3 + 5 * R()), ny * (3 + 5 * R()), -2 - 5 * R(), s, 6 + 5 * R(), .8, .5, R());
    }
    if (!rk.silent) ctx.events.emit('rockRelease', { x: cx, y: cy, z: cz, big, n: nb });
  }
  function rest(i) {
    bSt[i] = 2; bP[i * 3 + 2] -= bR[i] * .3;
    if (bGen[i] < 3) rk.vol += bR[i] * bR[i] * bR[i];
  }
  function step(h) {
    const R = rk.rand;
    for (let i = 0; i < NB; i++) {
      if (bSt[i] !== 1) continue;
      const a = i * 3; let px = bP[a], py = bP[a + 1], pz = bP[a + 2], vx = bV[a], vy = bV[a + 1], vz = bV[a + 2];
      vz -= 9.81 * h; px += vx * h; py += vy * h; pz += vz * h; bAge[i] += h;
      const r = bR[i], rr = r * .65, g = hT(px, py);
      if (pz - rr < g) {
        const gx = (hT(px + 1.5, py) - hT(px - 1.5, py)) / 3, gy = (hT(px, py + 1.5) - hT(px, py - 1.5)) / 3, gl = 1 / Math.hypot(gx, gy, 1);
        const nx = -gx * gl, ny = -gy * gl, nz = gl;
        const pen = (g + rr - pz) * nz; px += nx * pen; py += ny * pen; pz += nz * pen;
        const vn = vx * nx + vy * ny + vz * nz;
        if (vn < 0) {
          const imp = -vn, e = bGen[i] === 0 ? .30 : .38, fr = nz > .6 ? .72 : .86;
          let tx = vx - vn * nx, ty = vy - vn * ny, tz = vz - vn * nz;
          tx *= fr; ty *= fr; tz *= fr;
          vx = tx - e * vn * nx; vy = ty - e * vn * ny; vz = tz - e * vn * nz;
          // spin from the tangential slip
          bW[a] = (ny * tz - nz * ty) / r + (R() - .5) * imp * .12; bW[a + 1] = (nz * tx - nx * tz) / r + (R() - .5) * imp * .12; bW[a + 2] = (nx * ty - ny * tx) / r + (R() - .5) * imp * .12;
          if (imp > 5 && !rk.silent) {
            ctx.events.emit('rockImpact', { x: px, y: py, z: pz, energy: r * r * r * imp * imp, r, imp, gen: bGen[i] });
            const nd =Math.min(7, 2 + Math.floor(r * imp / 18));
            for (let j = 0; j < nd; j++) {
              const s = r * (2.4 + 2.2 * R()), k = imp * .16;
              emit(px + (R() - .5) * r * 2, py + (R() - .5) * r * 2, pz + R() * r, nx * (2 + k * R()) + (R() - .5) * k * 1.6, ny * (2 + k * R()) + (R() - .5) * k * 1.6, nz * (1 + k * .6 * R()) + R() * 2, s, 6 + 7 * R(), .85, .6, R());
            }
            if (bGen[i] === 0 && imp > 30 && nz > .5) for (let j = 0; j < 7; j++) {       // base surge
              const an = R() * 6.283, sv = 9 + 9 * R();
              emit(px, py, pz + 4, Math.cos(an) * sv, Math.sin(an) * sv, 2 + 4 * R(), r * (3.5 + 2 * R()), 11 + 6 * R(), .95, .55, R());
            }
          }
          if (imp > 13 && bGen[i] < 2 && r > 2.2) {                                        // shatter
            const nk = bGen[i] === 0 ? 3 + Math.floor(R() * 2) : 2, sp = Math.hypot(vx, vy, vz);
            for (let j = 0; j < nk; j++) {
              const c = spawn(px + (R() - .5) * r, py + (R() - .5) * r, pz + R() * r, vx + (R() - .5) * sp * .5 + nx * 3, vy + (R() - .5) * sp * .5 + ny * 3, vz + (R() - .5) * sp * .4 + nz * 3, r * (.36 + .22 * R()), bGen[i] + 1);
              if (c === i) break;
            }
            bR[i] = r * .7; bS[i * 4] *= .7; bS[i * 4 + 1] *= .7; bS[i * 4 + 2] *= .7; bGen[i]++;
          }
        }
        const sp2 = vx * vx + vy * vy + vz * vz;
        if (nz > .7 && sp2 < 16) { bRest[i] += h + .15; if (bRest[i] > .5) { bP[a] = px; bP[a + 1] = py; bP[a + 2] = pz; rest(i); continue; } }
        else if (sp2 < 1) { bRest[i] += h; if (bRest[i] > 1.2) { bP[a] = px; bP[a + 1] = py; bP[a + 2] = pz; rest(i); continue; } }
      } else if (!rk.silent && bGen[i] === 0) {
        bTrail[i] -= h;
        if (bTrail[i] < 0 && vz < -10) { bTrail[i] = .13; emit(px + (R() - .5) * r, py + (R() - .5) * r, pz + r, vx * .2 + (R() - .5) * 3, vy * .2 + (R() - .5) * 3, vz * .15, r * (1.3 + R()), 4 + 4 * R(), 1., .34, R()); }
      }
      if (bAge[i] > 70 || px < -1300 || px > 12600 || py < -2700 || py > 5270) { bP[a] = px; bP[a + 1] = py; bP[a + 2] = pz; rest(i); continue; }
      bP[a] = px; bP[a + 1] = py; bP[a + 2] = pz; bV[a] = vx; bV[a + 1] = vy; bV[a + 2] = vz;
      // integrate orientation (world frame: x east, y up, z south) from angular velocity in local map axes
      const wx = bW[a], wy = bW[a + 2], wz = -bW[a + 1], q = i * 4, qx = bQ[q], qy = bQ[q + 1], qz = bQ[q + 2], qw = bQ[q + 3], hh = h * .5;
      let ax = qx + hh * (wx * qw + wy * qz - wz * qy), ay = qy + hh * (wy * qw + wz * qx - wx * qz), az = qz + hh * (wz * qw + wx * qy - wy * qx), aw = qw - hh * (wx * qx + wy * qy + wz * qz);
      const il = 1 / Math.hypot(ax, ay, az, aw); bQ[q] = ax * il; bQ[q + 1] = ay * il; bQ[q + 2] = az * il; bQ[q + 3] = aw * il;
    }
  }
  function clearRocks() {
    bSt.fill(0); rk.t = 0; rk.k = 0; rk.next = evTime(0); rk.peb = 21; rk.seq = 1; rk.vol = 0; rk.G = 0; rk.rand = rng(777); rk.free = 0;
  }
  function writeRocks() {
    for (let i = 0; i < NB; i++) {
      const o = i * BSTR;
      if (!bSt[i]) { bArr[o + 7] = 0; continue; }
      bArr[o] = bP[i * 3]; bArr[o + 1] = bP[i * 3 + 1]; bArr[o + 2] = bP[i * 3 + 2];
      bArr[o + 3] = bQ[i * 4]; bArr[o + 4] = bQ[i * 4 + 1]; bArr[o + 5] = bQ[i * 4 + 2]; bArr[o + 6] = bQ[i * 4 + 3];
      bArr[o + 7] = bS[i * 4]; bArr[o + 8] = bS[i * 4 + 1]; bArr[o + 9] = bS[i * 4 + 2]; bArr[o + 10] = bS[i * 4 + 3];
    }
    rockBuf.needsUpdate = true;
  }
  // rehearsal (no visuals): where does the debris of the six big events come to rest? -> talus centre and size
  const tal = { x: 2470, y: 1330, r: 110, dx: 0, dy: -1, vref: 6000 };
  {
    clearRocks(); rk.silent = true;
    for (let k = 0; k < EV.length; k++) fire(k);
    for (let n = 0; n < 60 * 30; n++) step(1 / 30);
    let sx = 0, sy = 0, sw = 0;
    for (let i = 0; i < NB; i++) if (bSt[i] === 2) { const w = bR[i] ** 3; sx += bP[i * 3] * w; sy += bP[i * 3 + 1] * w; sw += w; }
    if (sw > 0) {
      tal.x = sx / sw; tal.y = sy / sw; let v = 0;
      for (let i = 0; i < NB; i++) if (bSt[i] === 2) { const w = bR[i] ** 3; v += w * ((bP[i * 3] - tal.x) ** 2 + (bP[i * 3 + 1] - tal.y) ** 2); }
      tal.r = clamp(Math.sqrt(v / sw) * 1.9, 70, 170); tal.vref = Math.max(rk.vol * .55, 500);
    }
    const gx = hT(tal.x + 20, tal.y) - hT(tal.x - 20, tal.y), gy = hT(tal.x, tal.y + 20) - hT(tal.x, tal.y - 20), gl = Math.hypot(gx, gy) || 1;
    tal.dx = -gx / gl; tal.dy = -gy / gl;
    rk.silent = false; clearRocks();
  }
  // talus: a low apron of fine debris plus a pile of pre-placed boulders that drop in, bottom layer first, as it grows
  const TAL_GLSL = /* glsl */`
    uniform vec4 uTal;                       // centre x, y, radius, growth 0..1
    float talH(vec2 p){                      // full-grown pile thickness (m) above today's ground
      float h = hToday(p), r = length(p - uTal.xy) / uTal.z;
      float sl = length(vec2(hToday(p + vec2(6., 0.)) - h, hToday(p + vec2(0., 6.)) - h)) / 6.;
      return 30. * exp(-r*r*2.4) * (.7 + .6*vnoise(p / 38.)) * (1. - smoothstep(1., 1.9, sl));
    }`;
  const talU = { uTal: { value: new THREE.Vector4(tal.x, tal.y, tal.r, 0) } };
  const talGeo = keep(new THREE.PlaneGeometry(2, 2, low ? 40 : 64, low ? 40 : 64));
  const talMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...talU },
    vertexShader: HEAD + TAL_GLSL + /* glsl */`
      varying vec3 vW; varying float vB;
      void main(){
        vec2 p = uTal.xy + position.xy * uTal.z * 1.6;
        float b = talH(p) * uTal.w;
        vec3 w = vec3(p.x, (hToday(p) + b * .8 - 3.) * uExag, -p.y);
        vW = w; vB = b;
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: /* glsl */`
      ${G.NOISE}
      ${G.ENV_UNIFORMS}
      ${G.FOG}
      ${ROCK_GLSL}
      varying vec3 vW; varying float vB;
      void main(){
        if (vB < 3.2) discard;
        vec3 n = normalize(cross(dFdx(vW), dFdy(vW))); if (n.y < 0.) n = -n;
        vec2 p = vec2(vW.x, -vW.z);
        float c = vnoise(p / 2.1) * .5 + vnoise(p / .8) * .5;
        n = normalize(n + vec3(vnoise(p / 1.7) - .5, 0., vnoise(p / 1.7 + 9.) - .5) * .9);
        vec3 alb = mix(vec3(.17,.16,.145), vec3(.36,.345,.32), c);
        gl_FragColor = vec4(applyFog(rockLight(alb, n, .8, .55 + .45*c), vW), 1.);
      }`,
  }));
  const talus = new THREE.Mesh(talGeo, talMat); talus.frustumCulled = false; talus.visible = false; scene.add(talus);
  const NT = low ? 500 : 1400;
  const pileGeo = keep(new THREE.InstancedBufferGeometry()); pileGeo.setAttribute('position', BGEO.attributes.position); if (BGEO.index) pileGeo.setIndex(BGEO.index);
  {
    const R = rng(3301), a = new Float32Array(NT * 4), b = new Float32Array(NT * 4), q = new Float32Array(NT * 4);
    for (let i = 0; i < NT; i++) {
      const rr = Math.sqrt(-Math.log(1 - R() * .97) / 2.4) * .8, an = R() * 6.283, lay = Math.pow(R(), .8);
      const sz = 1.3 + 3.6 * Math.pow(R(), 2.2) * (1.3 - lay * .5);
      a.set([Math.cos(an) * rr, Math.sin(an) * rr, lay, clamp(lay * .86 + R() * .12, .01, .97)], i * 4);
      b.set([sz * (.8 + .5 * R()), sz * (.55 + .4 * R()), sz * (.8 + .5 * R()), R()], i * 4);
      let x = R() - .5, y = R() - .5, z = R() - .5, w = R() - .5; const l = Math.hypot(x, y, z, w) || 1; q.set([x / l, y / l, z / l, w / l], i * 4);
    }
    pileGeo.setAttribute('tA', new THREE.InstancedBufferAttribute(a, 4)); pileGeo.setAttribute('iScl', new THREE.InstancedBufferAttribute(b, 4)); pileGeo.setAttribute('iQuat', new THREE.InstancedBufferAttribute(q, 4));
    pileGeo.instanceCount = NT;
  }
  const pileMat = keep(new THREE.ShaderMaterial({
    uniforms: { ...env, ...terrain.uniforms, ...talU },
    vertexShader: HEAD + SUNVIS_GLSL + TAL_GLSL + /* glsl */`
      attribute vec4 tA, iQuat, iScl;
      varying vec3 vW; varying vec3 vO; varying vec2 vVT;
      void main(){
        float ap = smoothstep(tA.w, tA.w + .035, uTal.w);
        vec2 p = uTal.xy + tA.xy * uTal.z;
        float th = talH(p);
        if (ap <= 0. || th < 2.5) { gl_Position = vec4(2., 2., 2., 1.); return; }
        float fall = (1. - ap); 
        float z = hToday(p) + th * tA.z * .8 + iScl.y * .3 + fall * fall * 45.;
        vec3 o = position * (1. + .22*sin(dot(position, vec3(3.1,4.7,2.3))*1.7 + iScl.w*40.));
        vec3 v = o * iScl.xyz * smoothstep(0., .25, ap);
        vec4 qq = iQuat; qq.xyz += fall * vec3(.6, .3, -.5); qq = normalize(qq);
        v += 2. * cross(qq.xyz, cross(qq.xyz, v) + qq.w * v);
        vec3 w = vec3(p.x, z * uExag, -p.y) + v;
        vW = w; vO = o * iScl.xyz * .35; vVT = vec2(sunVis(p, z), iScl.w);
        gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
      }`,
    fragmentShader: BOULDER_FRAG(G),
  }));
  const pile = new THREE.Mesh(pileGeo, pileMat); pile.frustumCulled = false; pile.visible = false; scene.add(pile);

  function updRock(dt, sp) {
    const a = geo.rockfall;
    if (a <= .001) {
      if (rk.on) { rk.on = false; rocks.visible = talus.visible = pile.visible = false; clearRocks(); clearDust(); }
      return false;
    }
    if (!rk.on) { rk.on = true; rocks.visible = talus.visible = pile.visible = true; clearRocks(); }
    rockMat.uniforms.uAmt.value = sstep(0, .5, a);
    if (dt > 0) {
      rk.t += dt;
      while (rk.t >= rk.next) { fire(rk.k); rk.k++; rk.next = evTime(rk.k); }
      while (rk.t >= rk.peb) {                                             // pebbles skittering down the talus
        const R = rng(500 + Math.round(rk.peb * 10)), ox = (R() - .5) * tal.r * .9, oy = (R() - .5) * tal.r * .9;
        const x = tal.x + ox - tal.dx * tal.r * .3, y = tal.y + oy - tal.dy * tal.r * .3;
        spawn(x, y, hT(x, y) + 6 + rk.G * 12, tal.dx * (3 + 4 * R()), tal.dy * (3 + 4 * R()), 1, 1.2 + 1.0 * R(), 3);
        rk.peb += 1.6 + 1.5 * R();
      }
      const h = dt * sp, n = Math.min(5, Math.max(1, Math.ceil(h * 55)));
      for (let s = 0; s < n; s++) step(h / n);
      const target = 1 - Math.exp(-rk.vol / tal.vref);
      rk.G += (target - rk.G) * Math.min(1, dt * .9);
    }
    talU.uTal.value.w = rk.G * sstep(0, .5, a);
    writeRocks();
    return true;
  }

  // ================================================================== frame
  return {
    update(dt) {
      const sp = speed();
      clock += dt * sp;
      const a = updExfol(dt, sp), b = updRock(dt, sp);
      const any = a || b;
      if (dustMesh.visible !== any) dustMesh.visible = any;
      if (any) { dustMat.uniforms.uClock.value = clock; if (dustDirty) { dustBuf.needsUpdate = true; dustDirty = false; } }
    },
    dispose() {
      for (const m of [dustMesh, core, slabMesh, grit, lens, lead, rocks, talus, pile]) scene.remove(m);
      for (const d of disposables) d.dispose();
    },
    // for tuning / other modules
    info: { tal, hd: hd2, domeTop: hd2 + DH, cands: NC },
  };
}
