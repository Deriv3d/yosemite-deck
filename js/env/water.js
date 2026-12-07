// Water: the ancient sea (from above and from below), Lake Yosemite, the Merced / Tenaya Creek ribbons
// and the valley's waterfalls. Runs after the sky module each frame (it overrides the fog while the
// camera is under the sea). Everything animates from env.uSimTime; nothing here uses wall time.
//
// geo read: sea, lake, river, waterfalls, stage, cutaway, tectonics, section, forest, snow (and ctx.mods.tectonics.westEdge)
// env read: uSimTime, uSun*, uSkyAmb, uFog*, uExag, uPhotoMix.  env written: uUnderwater, and
// uFogColor / uFogExt / uFogHeight / uFogBase while the camera is under water (restored on leaving).
import { TERRAIN_GLSL } from '../engine/terrain.js';

const sm = (a, b, x) => { const t = Math.min(Math.max((x - a) / (b - a), 0), 1); return t * t * (3 - 2 * t); };
function prng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export async function create(ctx) {
  const { THREE, scene, env, geo, terrain, camera, renderer } = ctx;
  const { NOISE, ENV_UNIFORMS, FOG } = ctx.glsl;
  const Q = ctx.quality.name, LOW = Q === 'low';
  const P = terrain.meta.patch;
  const inPatch = (x, y, m = 0) => x > P.x0 + m && y > P.y0 + m && x < P.x1 - m && y < P.y1 - m;

  // ------------------------------------------------------------------ shared uniforms + GLSL
  const U = {
    uSeaY: { value: -10000 }, uLakeY: { value: -10000 }, uSection: { value: -1e9 },
    uAirFog: { value: new THREE.Color(.5, .6, .7) }, uCut: { value: 0 }, uSeaFade: { value: 1 },
    uForestW: { value: 1 }, uSnowW: { value: 1 }, uRiverAmt: { value: 1 }, uFlow: { value: 1 }, uFallFade: { value: 1 },
    uGrid: { value: new THREE.Vector4(ctx.quality.hiGrid[0], ctx.quality.hiGrid[1], ctx.quality.loGrid[0], ctx.quality.loGrid[1]) },
    uBlock: { value: new THREE.Vector4(-22000, -18000, 50000, 30000) },
    uLd: { value: new THREE.Vector3(0, -1, 0) }, uPx: { value: 1000 }, uUnder: { value: 0 },
  };
  const uniforms = (extra = {}) => ({ ...env, ...terrain.uniforms, ...U, ...extra });
  const HEAD = /* glsl */`
${NOISE}
${ENV_UNIFORMS}
${TERRAIN_GLSL}
${FOG}
uniform float uPhotoMix, uSeaY, uLakeY, uSection, uCut, uSeaFade, uForestW, uSnowW, uRiverAmt, uFlow, uFallFade, uPx, uUnder;
uniform vec3 uAirFog, uLd;
uniform vec4 uGrid, uBlock;
// the air sky as the base sky draws it (uAirFog = the sky module's haze colour, saved before any underwater override)
vec3 skyCol(vec3 d){
  float day = smoothstep(-.16, .10, uSunDir.y);
  vec3 zen = mix(vec3(.003, .006, .018), vec3(.06, .16, .44), day);
  vec3 c = mix(uAirFog, zen, pow(clamp(d.y, 0., 1.), .42));
  float mu = max(dot(d, uSunDir), 0.);
  return c + uSunColor * (.018 * pow(mu, 5.) + .07 * pow(mu, 40.));
}
vec3 toWorld(vec3 l){ return vec3(l.x, l.z * uExag, -l.y); }
// height of the terrain MESH (not the height texture) under p: same grid + triangle split as terrain.js
float meshH(vec2 p){
  bool hi = inRect(p, uPatch);
  vec4 r = hi ? uPatch : uRegion; vec2 g = hi ? uGrid.xy : uGrid.zw;
  vec2 f = clamp(rectUV(p, r), 0., .99999) * g; vec2 i = floor(f); vec2 w = f - i;
  vec2 cs = (r.zw - r.xy) / g; vec2 pa = r.xy + i * cs;
  float hb = terrainHeight(pa + vec2(cs.x, 0.)), hc = terrainHeight(pa + vec2(0., cs.y));
  if (w.x + w.y < 1.) { float ha = terrainHeight(pa); return ha + (hb - ha) * w.x + (hc - ha) * w.y; }
  float hd = terrainHeight(pa + cs); return hd + (hc - hd) * (1. - w.x) + (hb - hd) * (1. - w.y);
}
// sun visibility at a local point (coarse heightfield march; used per vertex)
float sunVis(vec2 p, float h0){
  vec3 s = uSunDir; vec2 d2 = vec2(s.x, -s.z); float l2 = length(d2);
  if (s.y <= 0.) return 0.;
  d2 /= max(l2, 1e-4); float rise = s.y / max(l2, 1e-4);
  float res = 1., t = 20.;
  for (int i = 0; i < 20; i++){ vec2 q = p + d2 * t; float hr = h0 + 8. + t * rise / max(uExag, 1e-3);
    res = min(res, (hr - terrainHeight(q)) / (t * .05 + 8.)); t *= 1.40; }
  return smoothstep(0., 1., res);
}
`;
  const VHEAD = HEAD + /* glsl */`
// pull a clip position toward the eye by 'm' metres (keeps the screen position; wins the depth test over the ground)
vec4 pullClip(vec3 w, float base, float rel){
  vec4 mv = viewMatrix * vec4(w, 1.); vec4 c = projectionMatrix * mv;
  float d = length(mv.xyz); float m = min(base + rel * d, d * .5);
  vec4 c2 = projectionMatrix * vec4(mv.xyz * (1. - m / max(d, 1e-3)), 1.);
  c.z = c2.z / c2.w * c.w; return c;
}
`;
  const objs = [];
  const add = (o, order) => { o.frustumCulled = false; o.matrixAutoUpdate = false; o.renderOrder = order; scene.add(o); objs.push(o); return o; };

  // ================================================================== 1. SEA
  // a disc centred under the camera, reaching the far plane
  const seaGeo = (() => {
    const radii = [250, 1000, 4000, 16000, 60000, 160000, 385000], seg = 48, pos = [0, 0, 0], idx = [];
    for (const r of radii) for (let i = 0; i < seg; i++) { const a = i / seg * Math.PI * 2; pos.push(Math.cos(a) * r, Math.sin(a) * r, 0); }
    for (let i = 0; i < seg; i++) idx.push(0, 1 + i, 1 + (i + 1) % seg);
    for (let k = 0; k < radii.length - 1; k++) { const a = 1 + k * seg, b = a + seg; for (let i = 0; i < seg; i++) { const j = (i + 1) % seg; idx.push(a + i, b + i, a + j, a + j, b + i, b + j); } }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); return g;
  })();
  const seaMat = new THREE.ShaderMaterial({
    uniforms: uniforms(), side: THREE.DoubleSide, transparent: true, depthWrite: true,
    vertexShader: HEAD + /* glsl */`
      varying vec3 vW;
      void main(){ vW = vec3(position.x + cameraPosition.x, uSeaY * uExag, position.y + cameraPosition.z); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW;
      #define WAVE(dx, dy, L, A, S) { vec2 dr = vec2(dx, dy); float k = 6.2832 / L; float f = A * k * (1. - smoothstep(.10, .38, fp / L)); g += dr * f * cos(dot(dr, p) * k + t * S * sqrt(9.8 * k)); }
      vec2 waveGrad(vec2 p, float t, float dist, float fp){
        vec2 g = vec2(0.);
        vec2 p0 = p; p += (vec2(fbm2(p0 / 2300.), fbm2(p0 / 2300. + 7.3)) - .5) * 520.;      // warp: breaks up the regular interference
        float amp = .55 + .9 * fbm2(p0 / 1400. + vec2(t * .01, 0.));
        WAVE(0.987, -0.163, 433.0, 3.4, 0.90) WAVE(0.634, 0.773, 271.0, 2.5, 0.97) WAVE(0.958, 0.286, 173.0, 2.163, 1.04)
        WAVE(0.248, 0.969, 109.0, 1.363, 1.11) WAVE(0.896, -0.444, 67.0, 0.838, 1.18) WAVE(0.792, 0.611, 41.0, 0.513, 1.25)
        WAVE(0.505, 0.863, 23.5, 0.294, 1.32) WAVE(1.000, 0.029, 13.3, 0.166, 1.39) WAVE(-0.011, 1.000, 7.1, 0.089, 1.46)
       
        g *= amp; p = p0;
        // chop near the eye, and slow kilometre-scale roughness that still reads from very far away
        float near = exp(-dist / 900.);
        g += near * .22 * (vec2(vnoise(p / 3.1 + vec2(t * .7, 0.)), vnoise(p / 3.4 + vec2(11., -t * .6))) - .5);
        g += .05 * (1. - smoothstep(.1, .5, fp / 900.)) * (vec2(fbm2(p / 2600. + vec2(t * .012, 3.)), fbm2(p / 2600. + vec2(40., t * .011))) - .5);
        return g;
      }
      void main(){
        vec2 p = vec2(vW.x, -vW.z);
        vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
        float t = uSimTime;
        float fp = length(fwidth(p));
        vec2 g = waveGrad(p, t, dist, fp);
        vec3 N = normalize(vec3(-g.x, 1., g.y));
        vec3 light = uSunColor * (max(uSunDir.y, 0.) * .55 + .06) + uSkyAmb * 1.6;
        vec3 col; float alpha = 1.;
        if (cameraPosition.y < uSeaY * uExag) {
          // ---- from below: Snell's window. Inside ~48.6 deg of vertical the sky refracts in; outside is total internal reflection
          float c = dot(V, N);
          vec3 Tr = refract(V, -N, 1.333); if (dot(Tr, Tr) < .5) Tr = vec3(V.x, .05, V.z);
          Tr = normalize(Tr); Tr.y = abs(Tr.y);
          float win = smoothstep(.655, .72, c);
          vec3 sky = skyCol(Tr) * 1.5 + uSunColor * (10. * pow(max(dot(Tr, uSunDir), 0.), 900.) + .5 * pow(max(dot(Tr, uSunDir), 0.), 60.));
          float rip = .75 + .5 * vnoise(p / 23. + vec2(t * .25, -t * .2));
          vec3 tir = uFogColor * (.55 + .4 * rip * smoothstep(.2, .66, c));     // mirror of the deep water, brighter toward the window rim
          col = mix(tir, sky * rip, win);
        } else {
          float cutA = 1.;
          // block-diagram mode: the sea stops at the block's cut faces (the tectonics module draws the water column in section)
          if (p.x < uBlock.x || p.y < uBlock.y || p.x > uBlock.z || p.y > uBlock.w) cutA = 1. - uCut;
          if (cutA * uSeaFade < .004) discard;
          float inside = step(0., min(p.x - uRegion.x, p.y - uRegion.y)) * step(0., min(uRegion.z - p.x, uRegion.w - p.y));
          float h = inside > .5 ? terrainHeight(p) : -650.;
          float depth = uSeaY - h;
          float far = smoothstep(1500., 60000., dist);
          vec3 R = reflect(V, N); R.y = abs(R.y);
          float F = .02 + .98 * pow(1. - max(dot(-V, N), 0.), 5.);
          float patchy = fbm2(p / 5200. + vec2(t * .006, 0.));
          vec3 deep = mix(vec3(.006, .042, .105), vec3(.010, .060, .125), patchy), shal = vec3(.035, .26, .25);
          vec3 body = mix(shal, deep, 1. - exp(-max(depth, 0.) / 140.)) * light;
          col = mix(body, skyCol(R), F * mix(1., .6, far));
          // sun glitter: tight sparkles nearby, a broad sheen far away (where the waves are sub-pixel)
          float sd = max(dot(R, uSunDir), 0.);
          float spark = step(.72, vnoise(p / 2.3 + t * .9)) * exp(-dist / 5000.);
          col += uSunColor * (pow(sd, 700.) * 6. * (.35 + 2.5 * spark) * (1. - far) + pow(sd, 55.) * .55 * mix(.3, 1., far) * (.6 + .8 * patchy));
          // foam where land breaks the surface (the band widens with distance so it still reads from 150 km)
          float band = 5. + min(dist * .0045, 200.);
          float fn = fbm2(p / (band * 1.3) + vec2(t * .05, -t * .04));
          float surge = .5 + .5 * sin(t * .5 + fbm2(p / 900.) * 12.);
          float foam = (1. - smoothstep(0., band * (.6 + .5 * surge), depth)) * smoothstep(.25, .6, fn + .55 * (1. - clamp(depth / band, 0., 1.)));
          foam = max(foam, .5 * (1. - smoothstep(0., band * 1.7, depth)) * smoothstep(.56, .7, fn));
          col = mix(col, vec3(.86, .90, .92) * light * .75, foam * inside);
          alpha = mix(1., smoothstep(0., .6 + band * .12, depth), inside) * cutA * uSeaFade;
        }
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, alpha);
      }`,
  });
  const sea = add(new THREE.Mesh(seaGeo, seaMat), -1);

  // ---- under water: light shafts (instanced, wrapped around the camera) + marine snow
  const GS = LOW ? 8 : 10, CELL = 300;
  const shaftGeo = new THREE.InstancedBufferGeometry();
  shaftGeo.setAttribute('position', new THREE.Float32BufferAttribute([-.5, 0, 0, .5, 0, 0, .5, 1, 0, -.5, 1, 0], 3));
  shaftGeo.setIndex([0, 1, 2, 0, 2, 3]);
  { const c = []; for (let j = 0; j < GS; j++) for (let i = 0; i < GS; i++) c.push(i - GS / 2, j - GS / 2);
    shaftGeo.setAttribute('aCell', new THREE.InstancedBufferAttribute(new Float32Array(c), 2)); shaftGeo.instanceCount = GS * GS; }
  const shaftMat = new THREE.ShaderMaterial({
    uniforms: uniforms({ uCell: { value: CELL }, uGridN: { value: GS } }),
    side: THREE.DoubleSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: HEAD + /* glsl */`
      attribute vec2 aCell; uniform float uCell, uGridN;
      varying vec3 vW; varying vec3 vI;    // u across, v along, intensity
      varying float vR;
      void main(){
        float seaW = uSeaY * uExag;
        vec2 camS = cameraPosition.xz - uLd.xz * ((cameraPosition.y - seaW) / uLd.y);   // where the camera's own shaft meets the surface
        vec2 cell = floor(camS / uCell) + aCell;
        vec2 rnd = vec2(hash12(cell), hash12(cell + 71.3));
        vec2 S = (cell + .1 + .8 * rnd) * uCell;
        float r3 = hash12(cell + 13.7);
        float w = uCell * (.16 + .34 * r3);
        float len = 1150. * (.55 + .45 * rnd.y);
        vec3 Pw = vec3(S.x, seaW, S.y) + uLd * (position.y * len);
        vec3 sd = normalize(cross(uLd, Pw - cameraPosition));
        Pw += sd * position.x * w * (1. + position.y * .7);
        vW = Pw;
        float edge = 1. - smoothstep(.62, .98, length(S - camS) / (uGridN * .5 * uCell));
        float pulse = .55 + .45 * sin(uSimTime * (.25 + .5 * rnd.x) + r3 * 40.);
        vI = vec3(position.x * 2., position.y, edge * pulse * (.5 + .8 * rnd.y));
        vR = r3;
        gl_Position = projectionMatrix * viewMatrix * vec4(Pw, 1.);
      }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW; varying vec3 vI; varying float vR;
      void main(){
        float u = vI.x, v = vI.y;
        float prof = pow(max(1. - u * u, 0.), 2.);
        float streak = .45 + .55 * vnoise(vec2(u * 3.5 + vR * 31., uSimTime * .22 + vR * 9.)) * (.6 + .8 * vnoise(vec2(u * 11. + vR * 7., uSimTime * .4)));
        float along = smoothstep(0., .17, v) * exp(-v * 2.0) * (1. - smoothstep(.75, 1., v));
        float dist = distance(vW, cameraPosition);
        vec3 tr = applyFog(vec3(1.), vW) - applyFog(vec3(0.), vW);       // transmittance through the water
        float a = prof * streak * along * vI.z * smoothstep(60., 320., dist) * smoothstep(0., .12, uSunDir.y + .04);
        gl_FragColor = vec4(vec3(dot(uSunColor, vec3(.2126, .7152, .0722))) * vec3(.50, .85, .90) * .30 * a * tr * uUnder, 1.);   // white sunlight filtered by the water
      }`,
  });
  const shafts = add(new THREE.Mesh(shaftGeo, shaftMat), 30);

  const NM = LOW ? 1200 : Q === 'med' ? 2400 : 3600, BOX = 64;
  const moteGeo = new THREE.BufferGeometry();
  { const r = prng(9173), a = new Float32Array(NM * 3), b = new Float32Array(NM);
    for (let i = 0; i < NM; i++) { a[i * 3] = r(); a[i * 3 + 1] = r(); a[i * 3 + 2] = r(); b[i] = r(); }
    moteGeo.setAttribute('position', new THREE.BufferAttribute(a, 3)); moteGeo.setAttribute('aRnd', new THREE.BufferAttribute(b, 1)); }
  const moteMat = new THREE.ShaderMaterial({
    uniforms: uniforms({ uBox: { value: BOX } }), transparent: true, depthWrite: false,
    vertexShader: HEAD + /* glsl */`
      attribute float aRnd; uniform float uBox; varying float vA;
      void main(){
        float t = uSimTime;
        vec3 drift = vec3(sin(t * .07 + aRnd * 40.) * 1.6 + t * .05, -t * (.06 + .10 * aRnd), cos(t * .06 + aRnd * 23.) * 1.6);
        vec3 rel = mod(position * uBox + drift - cameraPosition, uBox) - uBox * .5;
        vec3 w = cameraPosition + rel;
        vec4 mv = viewMatrix * vec4(w, 1.); gl_Position = projectionMatrix * mv;
        float d = max(-mv.z, .01);
        float px = uPx * (.012 + .04 * aRnd * aRnd) / d;
        gl_PointSize = clamp(px, 1.2, 7.);
        vA = (1. - smoothstep(uBox * .3, uBox * .5, length(rel))) * smoothstep(.6, 3., d) * clamp(px / 1.2, .25, 1.) * (.45 + .55 * aRnd)
           * step(w.y, uSeaY * uExag) * uUnder;
      }`,
    fragmentShader: HEAD + /* glsl */`
      varying float vA;
      void main(){
        vec2 q = gl_PointCoord * 2. - 1.; float a = (1. - smoothstep(.2, 1., dot(q, q))) * vA;
        if (a < .01) discard;
        vec3 light = uSunColor * .22 + uFogColor * 2.2;
        gl_FragColor = vec4(vec3(.75, .88, .84) * light, a * .7);
      }`,
  });
  const motes = add(new THREE.Points(moteGeo, moteMat), 31);

  // ================================================================== 2. LAKE YOSEMITE
  const LX0 = 500, LX1 = 10600, LY0 = -300, LY1 = 4700;
  const lakeGeo = new THREE.BufferGeometry();
  lakeGeo.setAttribute('position', new THREE.Float32BufferAttribute([LX0, LY0, 0, LX1, LY0, 0, LX1, LY1, 0, LX0, LY1, 0], 3));
  lakeGeo.setIndex([0, 1, 2, 0, 2, 3]);
  const lakeMat = new THREE.ShaderMaterial({
    uniforms: uniforms({ uLakeA: { value: 1 } }), transparent: true, depthWrite: false,
    defines: { RSTEPS: LOW ? 14 : 20 },
    vertexShader: HEAD + /* glsl */`
      varying vec3 vW;
      void main(){ vW = vec3(position.x, uLakeY * uExag, -position.y); gl_Position = projectionMatrix * viewMatrix * vec4(vW, 1.); }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW; uniform float uLakeA;
      // cheap stand-in for the terrain shader, for what the lake mirrors
      vec3 shadeHit(vec2 q, float h){
        float e = 14.;
        float hx = hToday(q + vec2(e, 0.)) - hToday(q - vec2(e, 0.)), hy = hToday(q + vec2(0., e)) - hToday(q - vec2(0., e));
        vec3 n = normalize(vec3(-hx * uExag, 2. * e, hy * uExag));
        float steep = smoothstep(.35, .7, 1. - n.y);
        vec3 granite = mix(vec3(.40, .385, .36), vec3(.45, .41, .36), fbm2(q / 900.)) * (.82 + .3 * vnoise(q / 30.));
        vec3 soft = mix(vec3(.22, .19, .15), vec3(.066, .100, .050), uForestW * smoothstep(.3, .6, vnoise(q / 260.) + .25));
        vec3 alb = mix(soft, granite, steep);
        float heavy = smoothstep(.7, 1., uSnowW) * smoothstep(5.5, 6., uStage);  // same snowline as the terrain shader
        float sline = mix(3500., 1900., clamp(uSnowW, 0., 1.)) - 450. * heavy;
        alb = mix(alb, vec3(.70, .74, .82), step(.001, uSnowW) * smoothstep(mix(.72, .52, heavy), .9, n.y) * smoothstep(sline, sline + 500., h));
        // sun shadow (short march)
        vec2 d2 = vec2(uSunDir.x, -uSunDir.z); float l2 = max(length(d2), 1e-4); d2 /= l2; float rise = uSunDir.y / l2 / max(uExag, 1e-3);
        float sh = 1., t = 30.;
        for (int i = 0; i < 14; i++){ sh = min(sh, (h + 8. + t * rise - hToday(q + d2 * t)) / (t * .05 + 8.)); t *= 1.55; }
        sh = uSunDir.y > 0. ? smoothstep(0., 1., sh) : 0.;
        vec3 c = alb * (uSunColor * max(dot(n, uSunDir), 0.) * sh + uSkyAmb * (.55 + .45 * n.y) + uTwiCol * .3);
        return applyFog(c, toWorld(vec3(q, h)));
      }
      void main(){
        vec2 p = vec2(vW.x, -vW.z);
        if (p.x < uSection) discard;
        float depth = uLakeY - terrainHeight(p);
        float dam = smoothstep(650., 1000., p.x);                        // the moraine dam near Bridalveil Meadow
        float shore = smoothstep(0., .35, depth);
        float A = shore * dam * uLakeA * (1. - uPhotoMix);
        if (A < .004) discard;
        vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
        float t = uSimTime;
        float calm = exp(-dist / 2500.);
        vec2 g = (vec2(vnoise(p / 5. + vec2(t * .22, t * .05)), vnoise(p / 5. + vec2(31. - t * .06, t * .20))) - .5) * .030 * calm
               + (vec2(vnoise(p / 38. + vec2(t * .05, 0.)), vnoise(p / 38. + vec2(9., t * .045))) - .5) * .013;
        g *= .35 + .65 * smoothstep(.25, .7, fbm2(p / 420. + vec2(t * .01, 0.)));        // glassy patches between cat's-paws
        vec3 N = normalize(vec3(-g.x, 1., g.y));
        vec3 R = reflect(V, N); R.y = max(R.y, .012); R = normalize(R);
        // mirror: march the reflected ray over today's heightfield (cliffs), else the sky
        vec2 d2 = vec2(R.x, -R.z); float rise = R.y / max(uExag, 1e-3);
        vec3 refl = skyCol(R); float tt = 14., tp = 0.;
        for (int i = 0; i < RSTEPS; i++){
          vec2 q = p + d2 * tt; float hr = uLakeY + rise * tt;
          if (hToday(q) > hr){
            float a = tp, b = tt;
            for (int k = 0; k < 4; k++){ float m = .5 * (a + b); if (hToday(p + d2 * m) > uLakeY + rise * m) b = m; else a = m; }
            refl = shadeHit(p + d2 * b, uLakeY + rise * b); break;
          }
          tp = tt; tt *= 1.40;
        }
        float F = .03 + .97 * pow(1. - max(dot(-V, N), 0.), 3.4);          // a little stronger than Schlick: the mirror is the point of the shot
        // milky glacial water: rock flour scatters green-blue light back out
        vec3 light = uSunColor * (max(uSunDir.y, 0.) * .32 + .03) + uSkyAmb * 1.25;
        vec3 milk = mix(vec3(.26, .46, .40), vec3(.13, .40, .41), 1. - exp(-depth / 9.)) * light * .52;
        vec3 col = mix(milk, refl, F);
        col += uSunColor * pow(max(dot(R, uSunDir), 0.), 500.) * 3.;
        // shoreline: pale silty rim, lapping slightly
        float lap = .5 + .5 * sin(t * .9 + vnoise(p / 14.) * 12.);
        float rim = (1. - smoothstep(.05, .9 + .5 * lap, depth)) * (.55 + .45 * vnoise(p / 2.2 + t * .1));
        col = mix(col, vec3(.74, .80, .76) * light * .62, rim * .7);
        float body = 1. - exp(-depth / .9);                                // milky: opaque within a metre or two
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, A * max(max(body, F), rim));
      }`,
  });
  const lake = add(new THREE.Mesh(lakeGeo, lakeMat), 3);

  // ================================================================== 3. RIVERS
  const riverData = await fetch('data/river.json').then(r => r.json());
  function buildRiver(pts, widthFn, seed, out) {
    // Catmull-Rom resample (~12 m)
    const SUB = 5, C = [];
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(i - 1, 0)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(i + 2, pts.length - 1)];
      for (let k = 0; k < SUB; k++) {
        const t = k / SUB, t2 = t * t, t3 = t2 * t;
        const f = (a, b, c, d) => .5 * ((2 * b) + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        C.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
      }
    }
    C.push([pts[pts.length - 1][0], pts[pts.length - 1][1]]);
    const n = C.length;
    const normals = (A) => A.map((_, i) => { const a = A[Math.max(i - 1, 0)], b = A[Math.min(i + 1, n - 1)]; const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1; return [-dy / l, dx / l]; });
    const box = (a, r) => a.map((_, i) => { let s = 0, c = 0; for (let k = Math.max(0, i - r); k <= Math.min(n - 1, i + r); k++) { s += a[k]; c++; } return s / c; });
    const NA = normals(C);
    // today's channel: slide each point sideways to the lowest lidar ground nearby (inside the 3 m patch only)
    let off = new Array(n).fill(0);
    for (let i = 0; i < n; i++) {
      const [x, y] = C[i]; if (!inPatch(x, y, 60)) continue;
      let best = 1e9, bo = 0;
      for (let o = -45; o <= 45; o += 3) { const h = terrain.heightToday(x + NA[i][0] * o, y + NA[i][1] * o) + .03 * Math.abs(o); if (h < best) { best = h; bo = o; } }
      const edge = Math.min(x - P.x0, P.x1 - x, y - P.y0, P.y1 - y);
      off[i] = bo * sm(60, 260, edge);
    }
    off = box(box(off, 4), 3);
    const B = C.map((c, i) => [c[0] + NA[i][0] * off[i], c[1] + NA[i][1] * off[i]]);
    const NB = normals(B);
    // water level today (flat across the channel), filtered along the stream
    const raw = B.map((c, i) => { let m = 1e9; for (let o = -6; o <= 6; o += 3) m = Math.min(m, terrain.heightToday(c[0] + NB[i][0] * o, c[1] + NB[i][1] * o)); return m; });
    const med = raw.map((_, i) => { const w = []; for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) w.push(raw[k]); w.sort((a, b) => a - b); return w[w.length >> 1]; });
    const z6 = box(med, 2);
    const zV = box(C.map(c => terrain.field(1, c[0], c[1])), 2);
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (i) s += Math.hypot(B[i][0] - B[i - 1][0], B[i][1] - B[i - 1][1]);
      const a = Math.max(0, i - 3), b = Math.min(n - 1, i + 3), ds = Math.max((b - a) * 12, 1);
      const slB = Math.max(0, (z6[a] - z6[b]) / ds), slA = Math.max(0, (zV[a] - zV[b]) / ds);
      const still = inPatch(B[i][0], B[i][1], 40) ? sm(.07, .025, slB) : 0;
      out.push({ a: C[i], na: NA[i], b: B[i], nb: NB[i], s: s + seed * 977, hw: widthFn(B[i][0]), still, z6: z6[i] + .3, z5: z6[i] + .3 - terrain.field(3, B[i][0], B[i][1]), slA, slB, brk: i === n - 1 });
    }
  }
  const sections = [];
  buildRiver(riverData.merced, (x) => 9 + 8 * sm(11800, 9000, x) - 3 * sm(1500, -600, x), 0, sections);
  buildRiver(riverData.tenaya, (x) => 5 + 4 * sm(12500, 9600, x), 1, sections);
  { const st = sections.map(c => c.still); for (let i = 2; i < sections.length - 2; i++) if (!sections[i].brk && !sections[i - 1].brk) sections[i].still = (st[i - 2] + st[i - 1] + st[i] + st[i + 1] + st[i + 2]) / 5; }
  const ACROSS = 7;
  const riverGeo = new THREE.BufferGeometry();
  {
    const nS = sections.length, aA = new Float32Array(nS * ACROSS * 4), aB = new Float32Array(nS * ACROSS * 4), aP = new Float32Array(nS * ACROSS * 4), aZ = new Float32Array(nS * ACROSS * 4), pos = new Float32Array(nS * ACROSS * 3), idx = [];
    sections.forEach((c, i) => {
      for (let k = 0; k < ACROSS; k++) {
        const o = (i * ACROSS + k) * 4;
        aA.set([c.a[0], c.a[1], c.na[0], c.na[1]], o); aB.set([c.b[0], c.b[1], c.nb[0], c.nb[1]], o);
        aP.set([k / (ACROSS - 1) * 2 - 1, c.s, c.hw, c.still], o); aZ.set([c.z5, c.z6, c.slA, c.slB], o);
      }
      if (!c.brk && i < nS - 1) for (let k = 0; k < ACROSS - 1; k++) { const a = i * ACROSS + k, b = a + ACROSS; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    });
    riverGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    riverGeo.setAttribute('aA', new THREE.BufferAttribute(aA, 4)); riverGeo.setAttribute('aB', new THREE.BufferAttribute(aB, 4));
    riverGeo.setAttribute('aP', new THREE.BufferAttribute(aP, 4)); riverGeo.setAttribute('aZ', new THREE.BufferAttribute(aZ, 4));
    riverGeo.setIndex(idx);
  }
  const riverMat = new THREE.ShaderMaterial({
    uniforms: uniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: VHEAD + /* glsl */`
      attribute vec4 aA, aB, aP, aZ;
      varying vec3 vW; varying vec4 vI; varying vec3 vL;    // vI: side, s, half width, still;  vL: level, slope, sun
      void main(){
        float b = smoothstep(4., 5., uStage);
        vec2 c = mix(aA.xy, aB.xy, b); vec2 n = normalize(mix(aA.zw, aB.zw, b));
        float still = aP.w * smoothstep(4.6, 5., uStage);
        vec2 p = c + n * aP.x * aP.z * 1.45;
        float z56 = mix(aZ.x, aZ.y, smoothstep(0., 1., clamp(uStage - 5., 0., 1.)));
        float lvl = mix(meshH(c) + .7, z56, still);
        float y = max(lvl, meshH(p) + .3);                       // drape over the banks (steep reaches, V-canyon stage)
        vW = toWorld(vec3(p, y));
        vI = vec4(aP.x, aP.y, aP.z * 1.45, still);
        vL = vec3(lvl, mix(aZ.z, aZ.w, b), 1.);
        gl_Position = pullClip(vW, 1.2, .004);
      }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW; varying vec4 vI; varying vec3 vL;
      vec2 nz(vec2 q){ return vec2(vnoise(q * vec2(.30, .11)), vnoise(q * vec2(.62, .26) + 31.)) - .5; }
      void main(){
        vec2 p = vec2(vW.x, -vW.z);
        if (p.x < uSection) discard;
        float side = vI.x, still = vI.w;
        float a = 1. - smoothstep(mix(.6, .82, still), 1., abs(side));
        if (still > .01) a *= mix(1., smoothstep(-.05, .3, vL.x - terrainHeight(p)), still);
        a *= uRiverAmt * (1. - uPhotoMix) * smoothstep(uLakeY - .2, uLakeY + .4, vL.x);
        if (a < .01) discard;
        vec3 V = vW - cameraPosition; float dist = length(V); V /= dist;
        float slope = vL.y;
        float v = 1.3 + 46. * min(slope, .16);                   // m/s
        float t = uSimTime;
        vec2 q = vec2(side * vI.z, vI.y);
        // two-phase flow (no shear build-up where the speed changes)
        const float TT = 6.;
        float p0 = fract(t / TT), p1 = fract(t / TT + .5); float w0 = 1. - abs(2. * p0 - 1.);
        vec2 q0 = q - vec2(0., v * (p0 - .5) * TT), q1 = q - vec2(0., v * (p1 - .5) * TT) + 17.3;
        float lod = exp(-dist / 1800.);
        vec2 g = (nz(q0) * w0 + nz(q1) * (1. - w0)) * (.10 + .5 * min(slope * 8., 1.)) * (.25 + .75 * lod);
        vec3 N = normalize(vec3(g.x, 1., g.y));
        vec3 R = reflect(V, N); R.y = abs(R.y);
        float F = .03 + .97 * pow(1. - max(dot(-V, N), 0.), 5.);
        vec3 light = uSunColor * (max(uSunDir.y, 0.) * .4 + .03) + uSkyAmb * 1.3 + uTwiCol * .3;
        vec3 body = mix(vec3(.030, .085, .070), vec3(.07, .15, .12), smoothstep(.5, 1., abs(side))) * light;
        vec3 col = mix(body, skyCol(R) * .55, F);
        col += uSunColor * pow(max(dot(R, uSunDir), 0.), 260.) * 2.2 * (.3 + .7 * lod);
        // white water on steep reaches + a little along the banks
        float f0 = vnoise(q0 * vec2(.55, .16)) * w0 + vnoise(q1 * vec2(.55, .16)) * (1. - w0);
        float f1 = vnoise(q0 * vec2(1.7, .6) + 5.) * w0 + vnoise(q1 * vec2(1.7, .6) + 5.) * (1. - w0);
        float ww = smoothstep(.022, .10, slope);
        float foam = ww * smoothstep(.62 - .55 * ww, .95 - .5 * ww, f0 * .6 + f1 * .4 + .25 * ww);
        foam = max(foam, .35 * smoothstep(.55, .95, abs(side)) * smoothstep(.5, .8, f1) * (1. - still * .6));
        foam = mix(foam, ww * .75, 1. - lod);                    // far away: steep reaches simply read white
        col = mix(col, vec3(.90, .93, .95) * light * .8, foam);
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, a * mix(.92, 1., foam));
      }`,
  });
  const river = add(new THREE.Mesh(riverGeo, riverMat), 1);

  // ================================================================== 4. WATERFALLS
  // Local D8 drainage (priority flood) around each landmark finds the creek, the lip and the plunge pool.
  function flowWin(cx, cy, half, cs) {
    const n = Math.round(2 * half / cs) + 1, x0 = cx - half, y0 = cy - half, N = n * n;
    const h = new Float32Array(N); for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) h[j * n + i] = terrain.heightToday(x0 + i * cs, y0 + j * cs);
    const to = new Int32Array(N).fill(-2), order = new Int32Array(N), lv = new Float32Array(N), hp = []; let no = 0;
    const push = (i, l) => { lv[i] = l; let k = hp.length; hp.push(i); while (k > 0) { const p = (k - 1) >> 1; if (lv[hp[p]] <= l) break; hp[k] = hp[p]; k = p; } hp[k] = i; };
    const pop = () => { const top = hp[0], last = hp.pop(); if (hp.length) { let k = 0; const l = lv[last]; for (;;) { let c = 2 * k + 1; if (c >= hp.length) break; if (c + 1 < hp.length && lv[hp[c + 1]] < lv[hp[c]]) c++; if (lv[hp[c]] >= l) break; hp[k] = hp[c]; k = c; } hp[k] = last; } return top; };
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) if (i === 0 || j === 0 || i === n - 1 || j === n - 1) { to[j * n + i] = -1; push(j * n + i, h[j * n + i]); }
    while (hp.length) {
      const c = pop(); order[no++] = c; const ci = c % n, cj = (c / n) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue; const i = ci + di, j = cj + dj; if (i < 0 || j < 0 || i >= n || j >= n) continue;
        const q = j * n + i; if (to[q] !== -2) continue; to[q] = c; push(q, Math.max(h[q], lv[c]));
      }
    }
    const acc = new Float32Array(N).fill(1);
    for (let k = N - 1; k >= 0; k--) { const c = order[k]; if (to[c] >= 0) acc[to[c]] += acc[c]; }
    return { n, h, to, acc, xy: (c) => [x0 + (c % n) * cs, y0 + ((c / n) | 0) * cs] };
  }
  const fallVerts = { pos: [], tan: [], a: [], b: [], c: [], idx: [] }, mistInst = [];
  function buildFall(cx, cy, half, o) {
    if (!inPatch(cx, cy, half + 10)) return null;
    const W = flowWin(cx, cy, half, 6), { n, h, to, acc } = W, N = n * n;
    let best = -1, bs = 0;
    for (let q = 0; q < N; q++) { if (acc[q] <= bs) continue; let d = q; for (let s = 0; s < 8 && to[d] >= 0; s++) d = to[d]; if (h[q] - h[d] > 50) { bs = acc[q]; best = q; } }
    if (best < 0) return null;
    const up = new Int32Array(N).fill(-1);
    for (let q = 0; q < N; q++) { const d = to[q]; if (d >= 0 && (up[d] < 0 || acc[q] > acc[up[d]])) up[d] = q; }
    let top = best, bi = 0; for (; bi < 320 && up[top] >= 0; bi++) top = up[top];
    const path = []; for (let d = top; d >= 0 && path.length < 1200; d = to[d]) path.push(d);
    const segs = []; let cur = null;
    for (let i = 0; i < path.length - 3; i++) {
      if (h[path[i]] - h[path[i + 3]] > 14) { if (!cur) cur = { a: i }; cur.b = i + 3; }
      else if (cur && i > cur.b + 2) { segs.push(cur); cur = null; }
    }
    if (cur) segs.push(cur);
    for (const s of segs) s.drop = h[path[s.a]] - h[path[s.b]];
    // the fall is the steep reach holding the biggest-catchment steep cell; a chain (Yosemite) keeps every big drop on the creek
    const big = segs.filter(s => s.drop > 60 && (o.chain || (s.a - 6 <= bi && bi <= s.b + 6)));
    if (!big.length) return null;
    const i0 = Math.max(0, big[0].a - 45), i1 = Math.min(path.length - 1, big[big.length - 1].b + 3), m = i1 - i0 + 1;
    // per-cell arrays along the creek
    let X = new Float64Array(m), Y = new Float64Array(m); const Z = new Float64Array(m);
    for (let k = 0; k < m; k++) { const [x, y] = W.xy(path[i0 + k]); X[k] = x; Y[k] = y; Z[k] = h[path[i0 + k]]; }
    for (let pass = 0; pass < 3; pass++) { const x2 = X.slice(), y2 = Y.slice(); for (let k = 1; k < m - 1; k++) { x2[k] = (X[k - 1] + 2 * X[k] + X[k + 1]) / 4; y2[k] = (Y[k - 1] + 2 * Y[k] + Y[k + 1]) / 4; } X = x2; Y = y2; }
    const S = new Float64Array(m); for (let k = 1; k < m; k++) S[k] = S[k - 1] + Math.max(Math.hypot(X[k] - X[k - 1], Y[k] - Y[k - 1]), .5);
    const fall = new Float64Array(m), brk = new Float64Array(m).fill(.12), hw = new Float64Array(m).fill(o.w0), sway = new Float64Array(m), vel = new Float64Array(m).fill(3.5);
    const mists = [];
    for (const sg of segs) {
      const a = sg.a - i0, b = sg.b - i0; if (a < 0 || b >= m) continue;
      // cascade over the whole steep reach ...
      for (let k = a; k <= b; k++) { fall[k] = .6; brk[k] = .38; hw[k] = o.w0 * 1.3; vel[k] = Math.min(12, Math.sqrt(12 + 6 * (Z[a] - Z[k]))); }
      // ... and free fall on its near-vertical parts (small ledges are bridged)
      const runs = []; let run = null;
      for (let k = a; k < b - 1; k++) {
        if (Z[k] - Z[k + 2] > 1.6 * (S[k + 2] - S[k])) { if (run && k - run.b <= 5) run.b = k + 2; else { run = { a: k, b: k + 2 }; runs.push(run); } }
      }
      let freeDrop = 0;
      for (const r of runs) {
        const drop = Z[r.a] - Z[r.b]; if (drop < 40) continue;
        freeDrop = Math.max(freeDrop, drop);
        // water leaves the rock: take the upper convex hull of the cliff profile
        const hull = [];
        for (let k = r.a; k <= r.b; k++) {
          while (hull.length >= 2) { const p = hull[hull.length - 2], q = hull[hull.length - 1]; if ((S[q] - S[p]) * (Z[k] - Z[p]) - (Z[q] - Z[p]) * (S[k] - S[p]) >= 0) hull.pop(); else break; }
          hull.push(k);
        }
        for (let j = 0; j < hull.length - 1; j++) { const p = hull[j], q = hull[j + 1]; for (let k = p + 1; k < q; k++) Z[k] = Z[p] + (Z[q] - Z[p]) * (S[k] - S[p]) / (S[q] - S[p]); }
        const zl = Z[r.a], scale = Math.min(1, Math.max(.35, Math.pow(drop / 430, .45)));
        for (let k = r.a; k <= r.b; k++) {
          const fr = Math.min(Math.max((zl - Z[k]) / drop, 0), 1);
          fall[k] = 1; brk[k] = .1 + .9 * fr; hw[k] = o.w0 + (o.w1 * scale - o.w0) * Math.pow(fr, .7); sway[k] = o.sway * Math.pow(fr, 1.6) * Math.min(1, drop / 200); vel[k] = Math.min(85, Math.sqrt(16 + 19.6 * (zl - Z[k])));
        }
        if (drop > 60) mists.push({ k: r.b, size: 4.4 * Math.sqrt(drop), count: Math.round(6 + drop / 55), al: 1 });
      }
      if (freeDrop < 60 && sg.drop > 150) mists.push({ k: b, size: 28, count: 4, al: .6 });
    }
    for (let k = 0; k < m; k++) if (fall[k] < .9) Z[k] += .9;
    for (let pass = 0; pass < 2; pass++) for (const A of [fall, hw]) { const c = A.slice(); for (let k = 1; k < m - 1; k++) A[k] = (c[k - 1] + 2 * c[k] + c[k + 1]) / 4; }
    // resample every ~5 m of 3D path
    const Ln = new Float64Array(m); for (let k = 1; k < m; k++) Ln[k] = Ln[k - 1] + Math.hypot(S[k] - S[k - 1], Z[k] - Z[k - 1]);
    const total = Ln[m - 1], ns = Math.max(8, Math.round(total / 5)), base = fallVerts.pos.length / 3, smp = [];
    let k = 0, tau = 0;
    for (let i = 0; i <= ns; i++) {
      const l = total * i / ns; while (k < m - 2 && Ln[k + 1] < l) k++;
      const f = Math.min(Math.max((l - Ln[k]) / Math.max(Ln[k + 1] - Ln[k], 1e-6), 0), 1), lerp = (A) => A[k] + (A[k + 1] - A[k]) * f;
      const v = lerp(vel); if (i) tau += (total / ns) / v;
      smp.push({ p: [lerp(X), lerp(Y), lerp(Z)], tau, brk: lerp(brk), hw: lerp(hw), sway: lerp(sway), fall: lerp(fall), end: Math.min(1, l / 30) * Math.min(1, (total - l) / 8) });
    }
    smp.forEach((sp, i) => {
      const a = smp[Math.max(i - 1, 0)].p, b = smp[Math.min(i + 1, ns)].p;
      for (const side of [-1, 1]) {
        fallVerts.pos.push(...sp.p); fallVerts.tan.push(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        fallVerts.a.push(side, sp.tau, sp.brk, o.seed); fallVerts.b.push(sp.hw, sp.sway, sp.fall, sp.end); fallVerts.c.push(sp.tau / tau, 0);
      }
      if (i < ns) { const q = base + i * 2; fallVerts.idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
    });
    const rnd = prng(1000 + Math.round(o.seed * 1000));
    for (const ms of mists) for (let i = 0; i < ms.count; i++) {
      const ang = rnd() * 6.283, r = rnd() * ms.size * .35;
      mistInst.push(X[ms.k] + Math.cos(ang) * r, Y[ms.k] + Math.sin(ang) * r, Z[ms.k] + ms.size * (.05 + .15 * rnd()), ms.size * (.55 + .6 * rnd()), rnd(), 7 + 7 * rnd(), ms.al * (.6 + .4 * rnd()), o.seed);
    }
    return { lip: [X[big[0].a - i0], Y[big[0].a - i0], Z[big[0].a - i0]], base: [X[big[big.length - 1].b - i0], Y[big[big.length - 1].b - i0], Z[big[big.length - 1].b - i0]], drops: big.map(s => Math.round(s.drop)) };
  }
  const L = ctx.L, fallsInfo = {};
  const tryFall = (name, c, half, o) => { try { if (c) fallsInfo[name] = buildFall(c[0], c[1], half, o); } catch (e) { console.warn('water: fall skipped', name, e); } };
  tryFall('Bridalveil', L.BridalveilFall, 800, { w0: 4.5, w1: 17, sway: 11, seed: .13 });
  tryFall('Yosemite', L.YosemiteFalls && [L.YosemiteFalls[0], L.YosemiteFalls[1] - 185], 980, { w0: 7, w1: 25, sway: 7, seed: .41, chain: true });   // Upper, middle cascades, Lower
  tryFall('Ribbon', L.RibbonFall, 800, { w0: 3.2, w1: 12, sway: 8, seed: .67 });
  tryFall('Sentinel', L.SentinelFall && [L.SentinelFall[0], L.SentinelFall[1] - 780], 850, { w0: 3, w1: 8, sway: 2, seed: .89 });

  const fallGeo = new THREE.BufferGeometry();
  fallGeo.setAttribute('position', new THREE.Float32BufferAttribute(fallVerts.pos, 3));
  fallGeo.setAttribute('aTan', new THREE.Float32BufferAttribute(fallVerts.tan, 3));
  fallGeo.setAttribute('aA', new THREE.Float32BufferAttribute(fallVerts.a, 4));
  fallGeo.setAttribute('aB', new THREE.Float32BufferAttribute(fallVerts.b, 4));
  fallGeo.setAttribute('aC', new THREE.Float32BufferAttribute(fallVerts.c, 2));
  fallGeo.setIndex(fallVerts.idx);
  const fallMat = new THREE.ShaderMaterial({
    uniforms: uniforms(), transparent: true, depthWrite: false, side: THREE.DoubleSide,
    vertexShader: VHEAD + /* glsl */`
      attribute vec3 aTan; attribute vec4 aA, aB; attribute vec2 aC;
      varying vec3 vW; varying vec4 vA; varying vec4 vB;     // vA: side, tau, breakup, seed;  vB: fallness, end fade, tauN, sun
      void main(){
        vec3 w = toWorld(position); vec3 tn = normalize(toWorld(aTan));
        float fl = aB.z, seed = aA.w;
        // wind sway, growing down the fall (Bridalveil's namesake drift)
        vec3 wind = vec3(cos(seed * 21.), 0., sin(seed * 21.));
        float gust = sin(uSimTime * .31 + seed * 10.) * .65 + sin(uSimTime * .83 + seed * 4. + aA.z * 3.) * .35;
        w += wind * aB.y * gust;
        vec3 view = normalize(cameraPosition - w);
        vec3 sg = cross(tn, vec3(0., 1., 0.)); sg = sg / max(length(sg), 1e-3);
        vec3 sc = cross(tn, view); sc = sc / max(length(sc), 1e-3); if (dot(sc, sg) < 0.) sc = -sc;
        vec3 sd = normalize(mix(sg, sc, smoothstep(.15, .85, fl)));
        float halfW = aB.x * (.55 + .45 * uFlow) * (1. + .9 * smoothstep(.3, 1., fl) * aA.z);   // the veil spreads as it breaks up
        w += sd * aA.x * halfW;
        vW = w;
        vA = aA; vB = vec4(fl, aB.w, aC.x, sunVis(position.xy + vec2(wind.x, -wind.z) * 6., position.z));
        gl_Position = pullClip(w, mix(1.5, 9., fl), .003);
      }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW; varying vec4 vA; varying vec4 vB;
      void main(){
        float u = vA.x, q = uSimTime - vA.y, brk = vA.z, seed = vA.w, fl = vB.x;
        // features are emitted at the lip and ride down with the water (q = emission time), so they stretch as it speeds up
        float n1 = vnoise(vec2(u * 2.2 + seed * 17., q * .9));
        float n2 = vnoise(vec2(u * 6.5 + seed * 5., q * 2.9));
        float n3 = vnoise(vec2(u * 17. + n1 * 2., q * 7.5));
        float core = pow(max(1. - u * u, 0.), 1.3);
        float dens = core * (1.25 - .75 * brk) + (n1 * .5 + n2 * .32 + n3 * .18 - .5) * (.35 + 1.5 * brk);
        float a = smoothstep(.10, .52, dens);
        float veil = core * (.10 + .30 * brk) * (.5 + n1) * fl;            // drifting spray around the strands
        a = max(a, veil);
        float front = uFlow * 1.3;                                          // on fade-in the water pours down from the lip
        a *= (1. - smoothstep(front - .12, front, vB.z)) * smoothstep(0., .12, uFlow);
        a *= vB.y * uFallFade * (1. - uPhotoMix);
        if (a < .01) discard;
        vec3 light = uSunColor * (.50 * vB.w + .04) + uSkyAmb * 1.35 + uTwiCol * .45;
        vec3 col = vec3(.90, .94, .97) * light * (.62 + .42 * n2) * mix(.8, 1., core);
        col = applyFog(col, vW);
        gl_FragColor = vec4(col, a * .96);
      }`,
  });
  const falls = add(new THREE.Mesh(fallGeo, fallMat), 6);

  const mistGeo = new THREE.InstancedBufferGeometry();
  mistGeo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  mistGeo.setIndex([0, 1, 2, 0, 2, 3]);
  { const nI = mistInst.length / 8, a = new Float32Array(nI * 4), b = new Float32Array(nI * 4);
    for (let i = 0; i < nI; i++) { a.set(mistInst.slice(i * 8, i * 8 + 4), i * 4); b.set(mistInst.slice(i * 8 + 4, i * 8 + 8), i * 4); }
    mistGeo.setAttribute('iA', new THREE.InstancedBufferAttribute(a, 4)); mistGeo.setAttribute('iB', new THREE.InstancedBufferAttribute(b, 4)); mistGeo.instanceCount = nI; }
  const mistMat = new THREE.ShaderMaterial({
    uniforms: uniforms(), transparent: true, depthWrite: false,
    vertexShader: VHEAD + /* glsl */`
      attribute vec4 iA, iB;        // iA: base xyz (local), size;  iB: rnd, period, alpha, fall seed
      varying vec3 vW; varying vec4 vM;     // uv, alpha, rnd
      varying float vSun;
      void main(){
        // (no twilight growth: the photo's plume at dawn is modest; the bright bank at the fall's foot is valley fog)
        float ph = fract(uSimTime / iB.y + iB.x), size = iA.w * (.45 + .9 * ph);
        vec3 wind = vec3(cos(iB.w * 21.), 0., sin(iB.w * 21.));
        vec3 c = toWorld(iA.xyz) + wind * iA.w * .45 * ph * (.4 + iB.x) + vec3(0., iA.w * (.15 + .75 * ph * ph) * (.5 + iB.x), 0.);
        vec3 rt = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), upv = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        vec3 w = c + (rt * position.x + upv * position.y) * size;
        vW = w;
        vM = vec4(position.xy, sin(3.14159 * ph) * iB.z, iB.x);
        vSun = sunVis(iA.xy, iA.z + iA.w * .3);
        gl_Position = pullClip(w, iA.w * .4, .002);
      }`,
    fragmentShader: HEAD + /* glsl */`
      varying vec3 vW; varying vec4 vM; varying float vSun;
      void main(){
        float r = length(vM.xy);
        float n = fbm2(vM.xy * 1.6 + vM.w * 37. + vec2(0., -uSimTime * .06));
        float a = (1. - smoothstep(.15, 1., r)) * smoothstep(.2, .75, n + .35 * (1. - r)) * vM.z;
        a *= .34 * uFlow * smoothstep(.55, 1., uFlow + .45) * uFallFade * (1. - uPhotoMix);
        if (a < .004) discard;
        vec3 light = uSunColor * (.42 * vSun + .03) + uSkyAmb * 1.3 + uTwiCol * .6;
        gl_FragColor = vec4(applyFog(vec3(.90, .93, .96) * light, vW), a);
      }`,
  });
  const mist = add(new THREE.Mesh(mistGeo, mistMat), 7);

  // ------------------------------------------------------------------ per-frame
  const saved = { h: env.uFogHeight.value, b: env.uFogBase.value, e: env.uFogExt.value.clone() };
  let wasUnder = false;
  const size = new THREE.Vector2();
  function update() {
    const ex = env.uExag.value, pm = env.uPhotoMix ? env.uPhotoMix.value : 0, dir = ctx.dir;
    U.uSection.value = geo.section; U.uForestW.value = geo.forest; U.uSnowW.value = geo.snow;
    U.uAirFog.value.copy(env.uFogColor.value);

    // ---- sea
    const seaOn = geo.sea > -2600;
    U.uSeaY.value = geo.sea; U.uSeaFade.value = sm(-2500, -700, geo.sea); U.uCut.value = Math.min(1, Math.max(geo.cutaway, geo.tectonics));
    const tec = ctx.mods.tectonics; U.uBlock.value.x = tec && Number.isFinite(tec.westEdge) ? tec.westEdge : -22000;
    const justCut = dir && !dir.flight && dir.holdT === 0;             // after a cut the camera object is one frame stale
    const eyeY = justCut ? dir.eye.z * ex : camera.position.y;
    const under = seaOn && eyeY < geo.sea * ex;
    if (under) {
      if (!wasUnder) { saved.h = env.uFogHeight.value; saved.b = env.uFogBase.value; saved.e.copy(env.uFogExt.value); }   // air values (the sky module rewrites colour/extinction each frame anyway)
      // dense blue-green water: red dies first. A tall scale height keeps it near-uniform (slightly thicker with depth).
      const sc = env.uSunColor.value, sd = env.uSunDir.value, am = env.uSkyAmb.value;
      const lum = (.2126 * sc.r + .7152 * sc.g + .0722 * sc.b) * (.22 + .78 * Math.max(sd.y, 0)) * .34 + am.b * .9;
      env.uFogColor.value.setRGB(.035 * lum, .30 * lum, .36 * lum);
      env.uFogExt.value.set(1.05e-3, 3.75e-4, 3.0e-4);   // the seabed reads for ~3 km, then dissolves into the water before the region edge (terrain.js's Lw repeats these)
      env.uFogHeight.value = 3000; env.uFogBase.value = geo.sea - 3000;
      const s = Math.hypot(sd.x, sd.z) / 1.333, y = -Math.sqrt(Math.max(1 - s * s, 0)), l = Math.hypot(sd.x, sd.z) || 1;   // refracted sun, pointing down
      U.uLd.value.set(-sd.x / l * s, y, -sd.z / l * s);
      renderer.getDrawingBufferSize(size);
      U.uPx.value = size.y / (2 * Math.tan(camera.fov * Math.PI / 360));
    } else if (wasUnder) { env.uFogHeight.value = saved.h; env.uFogBase.value = saved.b; env.uFogExt.value.copy(saved.e); }
    wasUnder = under;
    env.uUnderwater.value = under ? 1 : 0; U.uUnder.value = under ? 1 : 0;
    sea.visible = seaOn;
    shafts.visible = motes.visible = under;

    // ---- lake: as the sediment fills the basin (stage 5 -> 6) the lake shallows into the river and is gone
    const lakeOn = geo.lake > -9000 && pm < .999;
    const fill = sm(5.25, 6, geo.stage);
    U.uLakeY.value = lakeOn ? geo.lake - 17 * fill : -10000;
    lakeMat.uniforms.uLakeA.value = 1 - sm(5.9, 5.995, geo.stage);
    lake.visible = lakeOn && lakeMat.uniforms.uLakeA.value > .002;

    // ---- river + falls
    U.uRiverAmt.value = geo.river * sm(2.9, 3.05, geo.stage);
    river.visible = U.uRiverAmt.value > .003 && pm < .999;
    U.uFlow.value = geo.waterfalls; U.uFallFade.value = sm(4.55, 4.95, geo.stage);
    falls.visible = mist.visible = geo.waterfalls > .003 && U.uFallFade.value > .003 && pm < .999;
  }

  return {
    update,
    info: { falls: fallsInfo, riverSections: sections.length }, objects: { sea, shafts, motes, lake, river, falls, mist },
    dispose() { for (const o of objs) { scene.remove(o); o.geometry.dispose(); o.material.dispose(); } },
  };
}
