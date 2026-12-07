// Terrain: real Yosemite elevation (3 m lidar patch + 30 m regional) with geologic-time morphing.
// Two meshes share one shader: the hi-res patch (Yosemite Valley) and the regional block around it.
import * as THREE from 'three';
import { NOISE, ENV_UNIFORMS, FOG, PHOTO, TWI } from './glsl.js';

// ---------- data loading ----------
async function loadPixels(url, onBytes, keepBitmap = false) {
  const res = await fetch(url);
  const total = +res.headers.get('Content-Length') || 0;
  const reader = res.body.getReader(); const chunks = []; let got = 0;
  for (;;) { const { done, value } = await reader.read(); if (done) break; chunks.push(value); got += value.length; onBytes && onBytes(value.length, total); }
  const blob = new Blob(chunks);
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const cv = new OffscreenCanvas(bmp.width, bmp.height);
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0);
  const out = { w: bmp.width, h: bmp.height, data: g.getImageData(0, 0, bmp.width, bmp.height).data, bmp: keepBitmap ? bmp : null };
  // The decoded bitmap and the canvas each hold another full copy of the image (about 115 MB for the height maps).
  // That memory sits outside the JS heap, so the garbage collector feels no pressure to free it. Free both now.
  cv.width = cv.height = 0;
  if (!keepBitmap) bmp.close();
  return out;
}
// RG16 -> metres, flipping rows so row 0 = south (texture v = 0 at the south edge)
function decodeRG(img, chan = 0) {
  const { w, h, data } = img; const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const src = (h - 1 - y) * w * 4, dst = y * w;
    for (let x = 0; x < w; x++) { const i = src + x * 4 + chan; out[dst + x] = (data[i] * 256 + data[i + 1]) / 10 - 1000; }
  }
  return out;
}
function floatTex(arr, w, h, fmt = THREE.RedFormat) {
  const t = new THREE.DataTexture(arr, w, h, fmt, THREE.FloatType);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  t.generateMipmaps = false; t.needsUpdate = true; return t;
}

// ---------- GLSL: terrain functions (other modules may include TERRAIN_GLSL + use terrain.uniforms) ----------
export const TERRAIN_GLSL = /* glsl */`
uniform sampler2D uHiH, uLoH, uFields;   // fields: r = S (upland), g = V (river canyon), b = U (unroofed), a = sediment
uniform sampler2D uNoise;                // r = fbm2(p / 9000), g = fbm2(p / 5200 + 3), baked over the region (bakeNoise)
uniform vec4 uPatch, uRegion;            // local rects (x0, y0, x1, y1)
uniform float uStage;                    // 0..6 geologic stage (see state.js)
uniform vec4 uVolc[4];                   // volcano cones: x, y, height, radius
uniform float uVolcAmt;                  // 0..1 how built the cones are inside stage 1
vec2 rectUV(vec2 p, vec4 r){ return (p - r.xy) / (r.zw - r.xy); }
bool inRect(vec2 p, vec4 r){ return p.x > r.x && p.y > r.y && p.x < r.z && p.y < r.w; }
float hToday(vec2 p){
  float hi = texture2D(uHiH, rectUV(p, uPatch)).r, lo = texture2D(uLoH, rectUV(p, uRegion)).r;
  return inRect(p, uPatch) ? hi : lo;
}
vec4 hFields(vec2 p){ return texture2D(uFields, rectUV(p, uRegion)); }
// hToday with explicit-LOD fetches. The height maps have no mipmaps, so the values are identical. On Windows
// (ANGLE -> D3D) a branch holding an implicit-LOD fetch gets flattened (both sides always run). These fetches let
// the stage 5-6 early-out in terrainHeight stay a real branch.
float hTodayLod(vec2 p){
  float hi = textureLod(uHiH, rectUV(p, uPatch), 0.).r, lo = textureLod(uLoH, rectUV(p, uRegion), 0.).r;
  return inRect(p, uPatch) ? hi : lo;
}
float volcanoes(vec2 p){
  float v = 0.;
  for (int i = 0; i < 4; i++){
    vec4 c = uVolc[i]; float r = length(p - c.xy) / c.w;
    float cone = c.z * pow(max(1. - r, 0.), 1.7);
    float crater = c.z * .10 * (1. - smoothstep(.0, .07, r));
    v = max(v, cone - crater);
  }
  return v;
}
float stageF(int i, vec2 p){
  float r = 0.;
  if (i <= 0) r = -650. + 160. * (texture2D(uNoise, rectUV(p, uRegion)).r - .5);
  else {
    vec4 f = hFields(p);
    if (i == 1) r = f.b + 650. + 420. * texture2D(uNoise, rectUV(p, uRegion)).g + volcanoes(p) * uVolcAmt;
    else if (i == 2) r = f.b;
    else if (i == 3) r = f.r;
    else if (i == 4) r = f.g;
    else { float t = hToday(p); r = i == 5 ? t - f.a : t; }
  }
  return r;
}
float terrainHeight(vec2 p){                 // metres, NOT exaggerated
  float g = clamp(uStage, 0., 6.);
  // stages 5-6 (the valley's last sediment, then today): the same blend as below, worked out directly. It saves
  // 1-5 ms a frame on those slides (the shadow ray alone calls this 28 times a pixel). Measured on an RTX 5060, med.
  if (g >= 5.) {
    float t = hTodayLod(p);
    if (g >= 5.9999) return t;
    return t - textureLod(uFields, rectUV(p, uRegion), 0.).a * (1. - smoothstep(0., 1., g - 5.));
  }
  int i = int(min(floor(g), 5.)); float f = g - float(i);
  float a = stageF(i, p);
  if (f < 1e-4) return a;
  float b = stageF(i + 1, p);
  return mix(a, b, smoothstep(0., 1., f));
}
`;

const VERT = /* glsl */`
${NOISE}
${ENV_UNIFORMS}
${TERRAIN_GLSL}
uniform vec4 uRect;      // this mesh's local rect
varying vec2 vP; varying vec3 vW;
void main(){
  // the grid's one attribute: position = (u, v, skirt) (see gridGeometry)
  vec2 p = mix(uRect.xy, uRect.zw, position.xy);
  float h = terrainHeight(p) - position.z * 400.;
  vec3 w = vec3(p.x, h * uExag, -p.y);
  vP = p; vW = w;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`;

const FRAG = /* glsl */`
${NOISE}
${ENV_UNIFORMS}
${TWI}
${TERRAIN_GLSL}
${FOG}
${PHOTO}
uniform sampler2D uMask;        // patch: r rock, g tree, b water, a lidar-valid
uniform float uDetail, uIsLo, uHiOn, uEps, uMode, uSnow, uForest, uRiver, uSea, uVolcGlow, uShadowOn, uSection;
varying vec2 vP; varying vec3 vW;

float shadowAt(vec2 p, float h0, vec3 s){
  vec2 d2 = vec2(s.x, -s.z); float l2 = length(d2);
  if (s.y <= 0.0) return 0.0;
  d2 /= max(l2, 1e-4); float rise = s.y / max(l2, 1e-4);
  float res = 1.0, t = 12.0;
  for (int i = 0; i < 28; i++){
    vec2 q = p + d2 * t;
    float hr = h0 + 4. + t * rise / max(uExag, 1e-3);
    float ht = terrainHeight(q);
    res = min(res, (hr - ht) / (t * 0.045 + 6.));
    if (res < -0.2) break;
    t *= 1.27;
  }
  return smoothstep(0., 1., res);
}
vec3 caustics(vec2 p, float t){
  vec2 q = p / 60.; float c = 0.;
  vec2 i = q;
  for (int n = 0; n < 4; n++){ float tt = t * (1. - 3.5 / float(n + 1)); i = q + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x)); c += 1. / length(vec2(q.x / (sin(i.x + tt) / .005), q.y / (cos(i.y + tt) / .005))); }
  c /= 4.; c = 1.17 - pow(clamp(c, 0., 4.), 1.4); return vec3(min(pow(abs(c), 8.), 4.));
}

void main(){
  vec2 p = vP;
  if (uIsLo > .5 && uHiOn > .5 && inRect(p, vec4(uPatch.xy + 20., uPatch.zw - 20.))) discard;
  if (p.x < uSection) discard;
  float h = terrainHeight(p);
  if (uMode > .5) { gl_FragColor = vec4(distance(vW, cameraPosition), 0., 0., 1.); return; }

  // before stage 5 every height comes from the 30 m regional fields: take normals a texel apart there (no facet zigzags)
  float e = uIsLo > .5 ? uEps : mix(30., uEps, smoothstep(4.5, 5., uStage));
  float hx = terrainHeight(p + vec2(e, 0.)) - terrainHeight(p - vec2(e, 0.));
  float hy = terrainHeight(p + vec2(0., e)) - terrainHeight(p - vec2(0., e));
  vec3 n = normalize(vec3(-hx * uExag, 2. * e, hy * uExag));      // world: x east, y up, z south
  // Near-vertical walls: a 2.5-D height grid has no detail ON the face (one texel row spans tens of metres of
  // height), so anything sampled per texel gets smeared down the wall as zigzag "curtains". There the normal is
  // low-passed, and all 3-D detail is keyed to the rendered surface height hm, not the texture height h.
  float hm = uIsLo > .5 ? h : vW.y / max(uExag, 1e-3);
  float wall = smoothstep(.22, .55, 1. - n.y);
  if (wall > .01) {
    float E = e * 3.2;
    float Hx = terrainHeight(p + vec2(E, 0.)) - terrainHeight(p - vec2(E, 0.));
    float Hy = terrainHeight(p + vec2(0., E)) - terrainHeight(p - vec2(0., E));
    n = normalize(mix(n, normalize(vec3(-Hx * uExag, 2. * E, Hy * uExag)), wall));
  }
  vec3 ns = n;                                   // smoothed normal, before the 3-D detail bump
  float slope = 1. - n.y;
  float g = uStage;
  {
    float st0 = smoothstep(.3, .75, slope);
    if (st0 > .01 && uDetail > .5) {      // the 3-D rock bump: 16 noise taps a pixel, skipped on q=low
      vec3 sc = mix(vec3(14.), vec3(10., 46., 10.), wall);             // walls: vertically stretched joints, flakes, dihedrals
      vec3 q = vec3(p.x, hm, p.y) / sc;
      float b0 = fbm3(q), bx = fbm3(q + vec3(.35, 0., 0.)), by = fbm3(q + vec3(0., .35, 0.)), bz = fbm3(q + vec3(0., 0., .35));
      vec3 gr = vec3(bx - b0, by - b0, bz - b0) / .35 * (14. / sc);    // d/d(east, up, north)
      vec3 gw = vec3(gr.x, gr.y, -gr.z);                               // to world (z = south)
      n = normalize(n - (gw - n * dot(gw, n)) * mix(.9, .32, wall) * st0);
    }
  }

  // ---- materials ----
  float camD = distance(vW, cameraPosition);
  float steep = smoothstep(.35, .7, slope);
  vec3 rp = vec3(p.x, hm, p.y);
  float big = fbm2(p / 900.);
  vec3 granite = mix(vec3(.40,.385,.36), vec3(.45,.41,.36), big);
  granite *= .80 + .32 * fbm3(rp / vec3(35., 18., 35.));
  // walls: slightly darker overall, tan iron-oxide stains and long dark water streaks (El Cap's "black streaks")
  granite *= mix(1., .86, steep);
  granite = mix(granite, granite * vec3(1.12, .98, .80), steep * smoothstep(.55, .8, fbm3(rp / vec3(60., 140., 60.) + 5.)) * .8);
  float streak = vnoise3(vec3(p.x / 22., hm / 260., p.y / 22.));
  granite *= mix(1., .55, smoothstep(.52, .88, streak) * steep * smoothstep(.3, .7, fbm2(p / 160.)));
  // north-facing walls (the valley's south side) stay damp: darker, with a green-grey cast of moss and lichen
  // (a near-field look: kilometres off, the haze in front decides the tone, so it fades out from 5 to 10 km)
  float north = smoothstep(.15, .75, -ns.z) * steep * (1. - smoothstep(5000., 10000., camD));
  granite *= mix(vec3(1.), vec3(.60, .71, .67), north * (.55 + .45 * fbm2(p / 70. + 3.)));
  // Mount Dana: dark reddish metamorphic rock (a roof pendant) instead of granite
  float met = 1. - smoothstep(2600., 5200., length((p - vec2(39406., 19312.)) * vec2(1., .72)));
  granite = mix(granite, vec3(.27,.19,.15) * (.75 + .5 * fbm2(p / 90.)), met);
  vec3 soil = vec3(.22,.19,.15) * (.8 + .4 * fbm2(p / 60.));
  // mixed conifer canopy seen from afar: dark green with a yellow-green cast (vegetation.js FOREST_FAR matches it)
  vec3 forestC = vec3(.066,.100,.050) * (.75 + .5 * fbm2(p / 40.));
  vec3 meadow = vec3(.22,.24,.12);

  vec4 m = vec4(0.);
  if (uIsLo < .5) { vec2 mu = rectUV(p, uPatch); m = texture2D(uMask, vec2(mu.x, 1. - mu.y)); }  // ImageBitmap: row 0 = north
  // procedural masks outside lidar
  float pRock = max(steep, smoothstep(2900., 3300., h));
  float pTree = (1. - steep) * (1. - smoothstep(2700., 3100., h)) * smoothstep(.35, .6, fbm2(p / 700.) + .15);
  float rock = mix(pRock, m.r, m.a), tree = mix(pTree, m.g, m.a), water = m.b * m.a;
  vec3 today = mix(soil, meadow, smoothstep(1260., 1215., h) * (1. - steep) * .7);
  today = mix(today, forestC, smoothstep(.06, .5, tree) * uForest);
  today = mix(today, granite, clamp(rock + steep * .6 * (1. - smoothstep(.06, .5, tree) * uForest), 0., 1.));
  // Talus (today only: rockfall since the ice left). Aprons of fallen granite blocks at the foot of the walls:
  // ground at about 22-42 degrees with a near-vertical wall rising somewhere just uphill of it. Light, fresh-broken
  // grey blocks; trees on the lower talus keep part of their cover. Costs three height taps, and only there.
  float talus = 0.;
  if (g > 5. && slope > .06 && slope < .36 && h < 2600.) {
    vec2 up = normalize(vec2(hx, hy) + 1e-6);                      // uphill, local (x east, y north)
    float w1 = (terrainHeight(p + up * 110.) - h) / 110.;
    float w2 = (terrainHeight(p + up * 260.) - h) / 260.;
    float w3 = (terrainHeight(p + up * 520.) - h) / 520.;
    float wallUp = smoothstep(.95, 1.5, max(w1, max(w2, w3)));
    talus = wallUp * smoothstep(.06, .10, slope) * (1. - smoothstep(.26, .36, slope))
          * (1. - .5 * smoothstep(.06, .5, tree) * uForest) * smoothstep(.25, .45, fbm2(p / 90. + 11.) + .2);
    if (talus > .01) {
      float cf = 1. - smoothstep(600., 4000., camD);   // blocks fade to their mean far off
      float blk = mix(.5, vnoise(p / 3.2) * .6 + vnoise(p / 8.5 + 4.) * .4, cf);
      vec3 talC = vec3(.52, .50, .47) * (.72 + .5 * smoothstep(.3, .7, blk)) * (.85 + .3 * fbm2(p / 140.));
      today = mix(today, talC, talus * smoothstep(5., 6., g));
    }
  }

  vec3 seaC = vec3(.42,.40,.34) * (.85 + .3 * fbm2(p / 300.));
  float dv = volcanoes(p) * uVolcAmt;
  vec3 arcC = mix(vec3(.25,.22,.20), vec3(.16,.13,.12), smoothstep(200., 1500., dv)) * (.8 + .4 * fbm2(p / 150.));
  // ancient land surfaces (stages 1-5): weathered granite, soils, patchy forest
  vec3 bare = mix(granite * .88, soil * 1.1, (1. - steep) * .7 * smoothstep(.3, .6, fbm2(p / 260. + 7.)));
  bare = mix(bare, forestC * 1.2, (1. - steep) * uForest * smoothstep(.3, .58, fbm2(p / 500.)) * (1. - smoothstep(2700., 3200., h)));

  vec3 alb;
  if (g < 1.) alb = mix(seaC, arcC, smoothstep(0.,1.,g));
  else if (g < 3.) {
    // Unroofing (slide 10): as erosion strips the arc's dark cover, the batholith comes up through it in light,
    // pluton-sized patches, first where its roof is thinnest; dark roof pendants go last. The fresh granite stays
    // light and plain into the next slides, then weathers to the soils and patchy forest of 'bare' by stage 3.
    float cov = fbm2(p / 7000. + 11.) * 1.25 + .12 * (fbm2(p / 1800. + 4.) - .5);
    // (cov is ~0.6 +- 0.125: about 10 % shows at stage 1.3, three quarters by the slide's end at 2)
    float ex = max(smoothstep(cov - .05, cov + .05, g * .343), smoothstep(2.2, 3., g));
    vec3 batC = mix(granite * 1.3, vec3(.70, .70, .68), .45) * (.92 + .16 * fbm2(p / 600. + 2.));
    alb = mix(arcC, mix(batC, bare, smoothstep(2.2, 3., g)), ex);
  }
  else if (g < 5.) alb = bare;
  else alb = mix(bare, today, smoothstep(0.,1.,g - 5.));

  // Snow. The line drops as uSnow rises; toward 1 it plunges to ~1450 m and the snow holds on steeper ground: the
  // photo's heavy winter coat on every rim, ledge and bench above the valley floor, streaking down the steep faces.
  // That coat is today's winter only (stage 6): the ice-age slides keep their dark, readable aretes.
  // (vegetation.js and water.js use the same snowline.) Coverage follows the smoothed normal ns, since the 3-D
  // detail bump would speckle it; the streaks on walls are keyed to the rendered height hm.
  float su = clamp(uSnow, 0., 1.), heavy = smoothstep(.7, 1., su) * smoothstep(5.5, 6., g), son = step(.001, uSnow);
  float sline = mix(3500., 1900., su) - 450. * heavy;
  float hs = h + 260. * (fbm2(p / 500.) - .5);
  float nlo = mix(.76, .52, heavy), nlo2 = mix(.50, .30, heavy);
  float snow = son * smoothstep(nlo, nlo + .16, ns.y) * smoothstep(sline, sline + mix(500., 300., heavy), hs);
  snow = max(snow, son * mix(.65, .8, heavy) * smoothstep(nlo2, nlo2 + .24, ns.y) * smoothstep(sline - 150., sline + 450., hs) * smoothstep(.32, .48, fbm2(p / 28.)));
  if (heavy * wall > .01) {
    float led = vnoise3(vec3(p.x / 14., hm / 70., p.y / 14.)) * .6 + vnoise3(vec3(p.x / 5., hm / 26., p.y / 5.)) * .4;
    // on broken, ledgy walls only (El Capitan's upper-left shoulder, the rims), never on the sheer faces
    snow = max(snow, heavy * wall * .85 * smoothstep(.46, .62, led) * smoothstep(sline + 50., sline + 450., hs) * smoothstep(.12, .28, ns.y));
  }
  snow *= 1. - .45 * smoothstep(.06, .5, tree) * uForest * smoothstep(5., 6., g);     // dark crowns dot the snow under forest
  float sw = snow * (1. - met * .6);
  vec3 albR = alb;                                // the rock / ground under the snow, lit on its own below
  alb = mix(alb, vec3(.70, .74, .82), sw);

  // ---- light ----
  // the shadow ray starts a few metres out from the surface along the (smoothed) normal, so walls don't
  // self-shadow on texel-scale bumps; real occluders (buttresses, the opposite wall) still cast
  // under the sea the floor is lit along the refracted sun (the shafts' direction), by light that has crossed the water
  // above it: filtered per channel, without the sunset colour. Eased in over the first 60 m of depth (no shoreline seam)
  // and faded out with the sun like the shafts. The water's extinction is fixed, so it reads the same from above.
  // (The extinction in Lw repeats water.js's underwater uFogExt: change both together.)
  float sub = (uSea > -9000. ? smoothstep(0., 60., uSea - h) : 0.) * smoothstep(0., .12, uSunDir.y + .04);
  vec3 Ls = uSunDir, Lc = uSunColor;
  if (sub > 0.) {
    vec2 r = uSunDir.xz / 1.333; vec3 Lr = vec3(r.x, sqrt(max(1. - dot(r, r), 0.)), r.y);
    vec3 Lw = vec3(dot(uSunColor, vec3(.2126, .7152, .0722))) * exp(-vec3(1.05e-3, 3.75e-4, 3.0e-4) * (uSea - h) / Lr.y) * .4;
    Ls = normalize(mix(uSunDir, Lr, sub)); Lc = mix(uSunColor, Lw, sub);
  }
  float off = 2. + 10. * wall;
  float sh = uShadowOn > .5 ? shadowAt(p + vec2(ns.x, -ns.z) * off, max(h, hm) + ns.y * off, Ls) : 1.;
  float ndl = max(dot(n, Ls), 0.);
  float fd = 1. - .9 * smoothstep(4500., 11000., camD);
  vec3 col = albR * (Lc * ndl * sh + uSkyAmb * (.55 + .45 * n.y) + uGroundAmb * (.5 - .5 * n.y) + twiFill(n, wall, fd));
  if (sw > .001) {
    // snow lies on the ledges, whose faces look up: light it with the normal tipped toward the sky, so the snow
    // plastered on a wall reads white instead of taking the wall's dark side light
    vec3 nS = normalize(n + vec3(0., 1.5 * wall, 0.));
    vec3 LS = Lc * max(dot(nS, Ls), 0.) * sh + uSkyAmb * (.55 + .45 * nS.y) + uGroundAmb * (.5 - .5 * nS.y) + twiFill(nS, smoothstep(.22, .55, 1. - nS.y), fd);
    col = mix(col, vec3(.70, .74, .82) * LS, sw);
  }

  // river water (today)
  float wat = water * uRiver * smoothstep(5.5, 6., g);
  if (wat > .01) {
    vec3 V = normalize(vW - cameraPosition);
    float rip = fbm2(p / 6. + vec2(0., -uSimTime * .8)) - .5;
    vec3 wn = normalize(vec3(rip * .25, 1., rip * .2));
    float fr = .04 + .96 * pow(1. - max(dot(-V, wn), 0.), 5.);
    vec3 wc = vec3(.02,.05,.05) + fr * (uFogColor * .9) + uSunColor * pow(max(dot(reflect(V, wn), uSunDir), 0.), 200.) * sh;
    col = mix(col, wc, wat);
  }
  // lava glow at the vents
  col += vec3(4.,1.2,.25) * uVolcGlow * smoothstep(.75, .98, dv / max(uVolc[0].z, 1.)) * (.6 + .4 * vnoise(p / 200. + uSimTime));
  // underwater caustics
  if (sub > 0.) {
    float depth = uSea - h;
    // the surface pattern carried down the refracted sun; a second, rotated layer breaks the lattice,
    // and past ~1 km it eases to its mean so it cannot shimmer
    vec2 cp = p + vec2(Ls.x, -Ls.z) * (depth / max(Ls.y, .2));
    float ca = caustics(cp * 2.5, uSimTime * .6).r
             * (.5 + .9 * smoothstep(0., .6, caustics(mat2(.8, .6, -.6, .8) * cp * 1.525 + 17., uSimTime * .42).r));
    float cf = 1. - smoothstep(700., 3000., camD);
    col += Lc * alb * ndl * sh * mix(.3, ca, cf) * 2. * sub;
  }

  col = applyFog(col, vW);
  vec4 ph = photoSample(vW, 1.);
  col = mix(col, ph.rgb, ph.a);
  gl_FragColor = vec4(min(col, vec3(64.)), 1.);   // never let an inf reach bloom
}`;

// Stages 0-2 add two smooth noise fields to their heights: the seafloor's relief and the arc's rolling upland.
// Computed per call, they were the terrain shader's biggest cost below stage 5: terrainHeight runs dozens of times
// a pixel, and each fbm2 is 20 hashes. They are baked once instead, on the GPU with the same maths and precision,
// into a map at the regional grid's 30 m. The finest octave is about 300 m across, so bilinear filtering reads back
// heights within a few centimetres.
function bakeNoise(renderer, w, h, rect) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, format: THREE.RGFormat, depthBuffer: false,
    minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
  const mat = new THREE.ShaderMaterial({
    uniforms: { uRegion: { value: rect }, uSize: { value: new THREE.Vector2(w, h) } },
    vertexShader: `void main(){ gl_Position = vec4(position.xy, 0., 1.); }`,
    fragmentShader: `${NOISE}
uniform vec4 uRegion; uniform vec2 uSize;
void main(){
  vec2 p = mix(uRegion.xy, uRegion.zw, gl_FragCoord.xy / uSize);     // texel centres, as rectUV() reads them back
  gl_FragColor = vec4(fbm2(p / 9000.), fbm2(p / 5200. + 3.), 0., 1.);
}`,
    depthTest: false, depthWrite: false,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(quad);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt); renderer.render(scene, new THREE.Camera()); renderer.setRenderTarget(prev);
  quad.geometry.dispose(); mat.dispose();
  return rt.texture;
}

function gridGeometry(nx, ny, skirt, hAt) {
  // (nx+1)*(ny+1) vertices on [0,1]^2, plus an optional skirt ring. hAt(u, v) (today's height) picks each
  // quad's diagonal: splitting along the diagonal with the smaller height difference follows cliffs and
  // ridges instead of sawing across them (no zigzag "curtains" on the valley walls).
  // One attribute, position = (u, v, skirt): the vertex shader places each vertex from the height maps, so the grid
  // needs nothing else. Its arrays are freed once uploaded (only the GPU copy is ever used); the high-res patch's
  // come to about 50 MB.
  const nv = (nx + 1) * (ny + 1), ring = skirt ? 2 * (nx + ny) : 0;
  const pos = new Float32Array((nv + ring) * 3);
  for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) { pos[k * 3] = i / nx; pos[k * 3 + 1] = j / ny; }
  let H = null;
  if (hAt) { H = new Float32Array(nv); for (let k = 0; k < nv; k++) H[k] = hAt(pos[k * 3], pos[k * 3 + 1]); }
  const idx = new Uint32Array(nx * ny * 6 + ring * 12);
  let o = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a = j * (nx + 1) + i, b = a + 1, c = a + nx + 1, d = c + 1;     // counter-clockwise seen from above
    if (H && Math.abs(H[a] - H[d]) < Math.abs(H[b] - H[c])) { idx[o++] = a; idx[o++] = b; idx[o++] = d; idx[o++] = a; idx[o++] = d; idx[o++] = c; }
    else { idx[o++] = a; idx[o++] = b; idx[o++] = c; idx[o++] = b; idx[o++] = d; idx[o++] = c; }
  }
  if (skirt) {
    const rv = [];
    for (let i = 0; i <= nx; i++) rv.push(i);
    for (let j = 1; j <= ny; j++) rv.push(j * (nx + 1) + nx);
    for (let i = nx - 1; i >= 0; i--) rv.push(ny * (nx + 1) + i);
    for (let j = ny - 1; j >= 1; j--) rv.push(j * (nx + 1));
    rv.forEach((v, k) => { pos[(nv + k) * 3] = pos[v * 3]; pos[(nv + k) * 3 + 1] = pos[v * 3 + 1]; pos[(nv + k) * 3 + 2] = 1; });
    for (let k = 0; k < ring; k++) {
      const a = rv[k], b = rv[(k + 1) % ring], c = nv + k, d = nv + (k + 1) % ring;
      idx.set([a, b, c, b, d, c, a, c, b, b, c, d], o); o += 12;      // both windings: skirt visible from any side
    }
  }
  const g = new THREE.BufferGeometry();
  const free = function () { this.array = null; };          // three's onUpload hook: the GPU keeps its copy
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3).onUpload(free));
  g.setIndex(new THREE.BufferAttribute(idx, 1).onUpload(free));
  // the meshes are never culled or ray-cast, but give three bounds so nothing ever computes them from the freed arrays
  g.boundingBox = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(1, 1, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(.5, .5, .5), 1);
  return g;
}

export async function createTerrain(ctx, onProgress) {
  const base = 'data/';
  const meta = await (await fetch(base + 'meta.json')).json();
  const files = ['hi_today.png', 'lo_today.png', 'lo_f_S.png', 'lo_f_V.png', 'lo_f_U.png', 'lo_f_sed.png', 'hi_mask.png'];
  let got = 0; const prog = (n) => { got += n; onProgress && onProgress(got); };
  const [hiI, loI, sI, vI, uI, dI, mkI] = await Promise.all(files.map(f => loadPixels(base + f, prog, f === 'hi_mask.png')));   // the mask's bitmap becomes a texture
  const hiH = decodeRG(hiI), loH = decodeRG(loI);
  const S = decodeRG(sI), V = decodeRG(vI), U = decodeRG(uI), sed = decodeRG(dI);
  const R = meta.regional, P = meta.patch;
  const fields = new Float32Array(R.w * R.h * 4);
  for (let i = 0; i < R.w * R.h; i++) { fields[i * 4] = S[i]; fields[i * 4 + 1] = V[i]; fields[i * 4 + 2] = U[i]; fields[i * 4 + 3] = sed[i]; }
  const maskTex = new THREE.Texture(mkI.bmp); maskTex.flipY = true; maskTex.needsUpdate = true;
  maskTex.minFilter = THREE.LinearMipmapLinearFilter; maskTex.anisotropy = 8;

  // the twilight fill (js/env/sky.js writes it). It lives on env, made here before any material copies env's keys,
  // so every material built from now on shares the same two uniform objects
  if (!ctx.env.uTwiDir) ctx.env.uTwiDir = { value: new THREE.Vector3(0, 1, 0) };
  if (!ctx.env.uTwiCol) ctx.env.uTwiCol = { value: new THREE.Color(0, 0, 0) };
  if (!ctx.env.uTwiAway) ctx.env.uTwiAway = { value: new THREE.Color(0, 0, 0) };
  if (!ctx.env.uTwilight) ctx.env.uTwilight = { value: 0 };
  if (!ctx.env.uTwiHaze) ctx.env.uTwiHaze = { value: new THREE.Vector4(0, 0, 0, 0) };

  const patchRect = new THREE.Vector4(P.x0, P.y0, P.x1, P.y1);
  const regionRect = new THREE.Vector4(R.x0, R.y0, R.x1, R.y1);
  const uniforms = {
    uHiH: { value: floatTex(hiH, P.w, P.h) }, uLoH: { value: floatTex(loH, R.w, R.h) },
    uFields: { value: floatTex(fields, R.w, R.h, THREE.RGBAFormat) },
    uNoise: { value: bakeNoise(ctx.renderer, R.w, R.h, regionRect) },
    uPatch: { value: patchRect }, uRegion: { value: regionRect },
    uStage: { value: 6 }, uVolcAmt: { value: 1 },
    uVolc: { value: [new THREE.Vector4(2500, 13000, 2900, 10000), new THREE.Vector4(17000, 3000, 3100, 11000),
                     new THREE.Vector4(30000, 16000, 2700, 9000), new THREE.Vector4(-9000, -9000, 2500, 9000)] },
  };

  const mk = (isLo, rect, nx, ny, eps) => {
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        ...ctx.env, ...ctx.photo.uniforms, ...uniforms,
        uRect: { value: rect }, uMask: { value: maskTex },
        uIsLo: { value: isLo ? 1 : 0 }, uHiOn: { value: 1 }, uEps: { value: eps }, uMode: { value: 0 },
        uSnow: { value: 1 }, uForest: { value: 1 }, uRiver: { value: 1 }, uSea: { value: -10000 },
        uVolcGlow: { value: 0 }, uShadowOn: { value: 1 }, uSection: { value: -1e9 }, uDetail: { value: ctx.quality.name === 'low' ? 0 : 1 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
    });
    const hAt = isLo ? (u, v) => bil(loH, R.w, R.h, u, v) : (u, v) => bil(hiH, P.w, P.h, u, v);
    const mesh = new THREE.Mesh(gridGeometry(nx, ny, !isLo, hAt), mat);
    mesh.frustumCulled = false; mesh.matrixAutoUpdate = false;
    return mesh;
  };
  const q = ctx.quality;
  const hi = mk(false, patchRect, q.hiGrid[0], q.hiGrid[1], 5.0);   // normal taps ~1.5 texels: no texel-grid chevrons
  const lo = mk(true, regionRect, q.loGrid[0], q.loGrid[1], 30);
  ctx.scene.add(lo); ctx.scene.add(hi);

  // ---------- CPU sampling (today, and any stage) for placing objects ----------
  function bil(arr, w, h, u, v, stride = 1, off = 0) {
    const x = Math.min(Math.max(u * w - .5, 0), w - 1.001), y = Math.min(Math.max(v * h - .5, 0), h - 1.001);
    const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
    const g = (xx, yy) => arr[(yy * w + xx) * stride + off];
    return (g(x0, y0) * (1 - fx) + g(x0 + 1, y0) * fx) * (1 - fy) + (g(x0, y0 + 1) * (1 - fx) + g(x0 + 1, y0 + 1) * fx) * fy;
  }
  const inP = (x, y) => x > P.x0 && y > P.y0 && x < P.x1 && y < P.y1;
  function heightToday(x, y) {
    if (inP(x, y)) return bil(hiH, P.w, P.h, (x - P.x0) / (P.x1 - P.x0), (y - P.y0) / (P.y1 - P.y0));
    return bil(loH, R.w, R.h, (x - R.x0) / (R.x1 - R.x0), (y - R.y0) / (R.y1 - R.y0));
  }
  function field(k, x, y) { return bil(fields, R.w, R.h, (x - R.x0) / (R.x1 - R.x0), (y - R.y0) / (R.y1 - R.y0), 4, k); }
  function maskAt(x, y) {          // {rock, tree, water, valid} from the patch mask (0s outside)
    if (!inP(x, y)) return { rock: 0, tree: 0, water: 0, valid: 0 };
    const { w, h, data } = mkI;
    const u = (x - P.x0) / (P.x1 - P.x0), v = 1 - (y - P.y0) / (P.y1 - P.y0);
    const i = ((Math.min(h - 1, (v * h) | 0)) * w + Math.min(w - 1, (u * w) | 0)) * 4;
    return { rock: data[i] / 255, tree: data[i + 1] / 255, water: data[i + 2] / 255, valid: data[i + 3] / 255 };
  }

  // CPU estimate of the surface at any geologic stage (matches terrainHeight() except the small fbm terms)
  function volcCPU(x, y) {
    let v = 0;
    for (const c of uniforms.uVolc.value) {
      const r = Math.hypot(x - c.x, y - c.y) / c.w, k = Math.min(Math.max(r / .07, 0), 1);
      v = Math.max(v, c.z * Math.pow(Math.max(1 - r, 0), 1.7) - c.z * .10 * (1 - k * k * (3 - 2 * k)));
    }
    return v * uniforms.uVolcAmt.value;
  }
  function stageCPU(i, x, y) {
    if (i <= 0) return -650;
    if (i === 1) return field(2, x, y) + 650 + 210 + volcCPU(x, y);
    if (i === 2) return field(2, x, y);
    if (i === 3) return field(0, x, y);
    if (i === 4) return field(1, x, y);
    const t = heightToday(x, y); return i === 5 ? t - field(3, x, y) : t;
  }
  function heightAt(x, y, stage = uniforms.uStage.value) {
    const g = Math.min(Math.max(stage, 0), 6), i = Math.min(Math.floor(g), 5), f = g - i;
    const a = stageCPU(i, x, y); if (f < 1e-4) return a;
    const s = f * f * (3 - 2 * f); return a + (stageCPU(i + 1, x, y) - a) * s;
  }

  return {
    meta, uniforms, hi, lo, meshes: [hi, lo], maskTex,
    heightToday, heightAt, field, maskAt,
    // local (x east, y north, z elevation m) -> three world vector, honouring exaggeration
    toWorld(x, y, z, out = new THREE.Vector3()) { return out.set(x, z * ctx.env.uExag.value, -y); },
    setMode(m) { hi.material.uniforms.uMode.value = m; lo.material.uniforms.uMode.value = m; },
    sync(geo) {
      uniforms.uStage.value = geo.stage;
      // stage 0 is the bare seafloor: the 3.4 m lidar patch adds nothing the lo mesh doesn't draw, at ~3x the cost
      const hiOn = geo.stage > 1e-3;
      hi.visible = hiOn; lo.material.uniforms.uHiOn.value = hiOn ? 1 : 0;
      for (const mm of [hi, lo]) {
        const u = mm.material.uniforms;
        u.uSnow.value = geo.snow; u.uForest.value = geo.forest; u.uRiver.value = geo.river;
        u.uSea.value = geo.sea; u.uVolcGlow.value = geo.volcano; u.uSection.value = geo.section;
      }
    },
  };
}
