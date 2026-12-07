// Cinematic deck. Slides 1-2 are a deliberately dull "PowerPoint" (DOM); behind them the 3D engine boots
// and waits, already rendering the Tunnel View photo projected onto the terrain from the photo's own
// solved camera. On the click from slide 2 the title peels away, the photo fills the frame, and the 3D
// scene takes over at the identical framing. Everything after that is one continuous shot.
//
// Keys: → / Space / click = next (or next step), ← = back, N notes, R record mode (auto-advance,
// fixed 60 fps timestep), B bullets, H HUD, F fullscreen, P pause.  URL: ?q=low|med|high  #slide-id
import * as THREE from 'three';
import { SLIDES } from './slides.js';
import { BEATS, updateLook } from './beats.js';
import { ease, createEnv, createGeo, Tweens } from './engine/state.js';
import { createTerrain } from './engine/terrain.js';
import { createPhoto, hToV } from './engine/photo.js';
import { Director } from './engine/camera.js';
import { createPost } from './engine/post.js';
import { createSkyBase, applyTimeOfDay } from './engine/skybase.js';
import * as GLSL from './engine/glsl.js';
import { createHUD } from './hud.js';
import { createOffice } from './office.js';
import { createRockCycle } from './env/rockcycle.js';
import { createSnowfall } from './snowfall.js';
import { createVolumePanel } from './volume.js';

const $ = (q) => document.querySelector(q);
const params = new URLSearchParams(location.search);
const QUALITY = {
  // maxW caps the drawing-buffer width (a 4K laptop screen otherwise asks an office GPU for 2560 px);
  // msaa is the scene target's sample count; minRes is how far dynamic resolution may drop
  // low is for school / office PCs (Intel UHD, Iris, AMD APUs): a smaller terrain grid (its cost is per vertex, so no
  // resolution drop removes it), no bloom, a 30 fps cap, a thinner snow flurry and no blur behind the HUD glass
  low: { name: 'low', hiGrid: [768, 438], loGrid: [384, 256], res: 0.7, shadows: 0, maxRes: 1, maxW: 1280, msaa: 0, minRes: 0.5, fps: 30, bloom: false, snow: 0.35 },
  med: { name: 'med', hiGrid: [1536, 877], loGrid: [512, 341], res: 0.85, shadows: 1, maxRes: 1, maxW: 1600, msaa: 2, minRes: 0.55 },
  high: { name: 'high', hiGrid: [3072, 1754], loGrid: [768, 512], res: 1.0, shadows: 1, maxRes: 1, maxW: 1920, msaa: 2, minRes: 0.55 },
};
// No ?q= given: pick the tier from the GPU. Integrated office graphics (Intel UHD / HD, software renderers) get
// 'low'; Iris Xe, AMD APUs, Apple chips and ordinary discrete cards (an RTX 5060 ran at 100 % on 'high') 'med';
// only the top cards 'high'. ?q= always wins.
function autoQuality() {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return 'low';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const r = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    if (/swiftshader|llvmpipe|basic render|software/i.test(r)) return 'low';
    if (/rtx\s*[3-9]0[89]0|radeon rx\s*(79|90)\d\d/i.test(r)) return 'high';            // xx80 / xx90 class
    if (/nvidia|geforce|quadro|rtx|gtx|radeon (rx|pro)|\barc\b/i.test(r)) return 'med';
    if (/apple/i.test(r)) return 'med';
    // integrated graphics (Intel UHD / HD / Iris, AMD APUs' plain "Radeon Graphics" and Vega) and anything unknown
    if (/iris|radeon|vega|intel|uhd|hd graphics|mali|adreno|powervr/i.test(r)) return 'low';
    return 'low';
  } catch (e) { return 'low'; }
}
const quality = QUALITY[params.get('q')] || QUALITY[autoQuality()];
console.info('quality:', quality.name, params.get('q') ? '(from ?q=)' : '(auto)');
let ENV_MODULES = [];          // filled from js/env/modules.json: each js/env/<name>.js exports create(ctx)
const CLOCK = new Set(['rewind', 'seafloor', 'subduction', 'batholith', 'unroofing', 'exfoliation', 'uplift', 'river', 'glaciers', 'hanging', 'halfdome', 'lake']);
const STILL = { yaw: 0, period: 40, bob: 0 };
const DATA_BYTES = 23.4e6;     // approx. size of the five terrain PNGs, for the progress line

// ---------------------------------------------------------------- stage, renderer, shared state
const stage = $('#stage'), canvas = $('#gl');
let rec = params.has('rec'), paused = false, hudOn = params.get('hud') !== '0', resScale = 1;
// Frame cap: a 144 Hz monitor would otherwise draw 144 frames a second and keep the GPU at 100 %. ?fps= to change.
// The low tier defaults to 30. A GPU still over budget at the lowest resolution step drops to 30 as well (frame()).
let FPS = Math.max(15, +params.get('fps') || quality.fps || 60), FRAME_MS = 1000 / FPS;
document.body.classList.add('q-' + quality.name);     // q-low: the HUD drops its backdrop blur (index.html)
// Slides wait for Ez: arriving shows a slide's start (state, camera, card, cues) and the first click or arrow plays
// it. Record mode plays on arrival; ?autoplay restores that live.
const AUTOPLAY = params.has('autoplay');
// Pace: how fast the engine's clock runs against the wall clock. Every flight, timelapse, tween, label time and sound
// cue runs on the engine clock, so the whole show speeds up together. 1.3 (Ez, 2026-12-05) brings the animations from
// about 5.5 to about 4.3 minutes, so the talk fits under 5 minutes without silences. ?pace=1 restores the old speed.
const PACE = Math.min(2, Math.max(0.5, +params.get('pace') || 1.3));
const env = createEnv(), geo = createGeo(), tw = new Tweens();
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance', stencil: false });
renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.NoToneMapping; renderer.setPixelRatio(1);
// Shader error checks are synchronous GPU round trips on each program's first draw. ?debug turns them back on.
renderer.debug.checkShaderErrors = params.has('debug');
// The terrain grid's arrays are freed once they're on the GPU (terrain.js), so a lost context can't be rebuilt in
// place. Reload instead; the #slide in the URL brings the show back to the same slide.
canvas.addEventListener('webglcontextlost', () => setTimeout(() => location.reload(), 500));
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 16 / 9, 1, 400000);
// tiny event bus: modules emit moments other systems react to (e.g. effects -> audio: 'rockImpact')
const listeners = {};
const events = {
  on(name, fn) { (listeners[name] ||= []).push(fn); },
  emit(name, data) { for (const fn of listeners[name] || []) { try { fn(data); } catch (e) { console.error('event', name, e); } } },
};
const ctx = { THREE, renderer, scene, camera, env, geo, tw, quality, pace: PACE, glsl: GLSL, L: null, terrain: null, photo: null, sky: null, mods: {}, stageSize: [1920, 1080], events };
const dir = new Director(camera, ctx); ctx.dir = dir;
const hud = createHUD(stage, ctx); hud.setVisible(false);
const office = createOffice(stage);
const rcHost = $('#rc'); const rc = createRockCycle(rcHost); rc.setVisible(false);
// a light snow flurry carries the eye across the slide -> 3D handoff (?snowfall=0 turns it off)
const snowfall = params.get('snowfall') === '0' ? null : createSnowfall(stage, camera, quality.snow || 1);
let post = null, ready = false, pending = null, officeCover = true;
// sound (js/audio.js) is optional: without it the deck runs silently. ?audio=0 turns it off.
let audio = null;
if (params.get('audio') !== '0') {
  import('./audio.js').then(m => m.createAudio(ctx)).then(a => { audio = a || null; if (audio && gestured) audio.unlock(); })
    .catch(e => console.warn('audio skipped:', e));
}
let gestured = false;            // browsers only allow sound after the first click or key press
function gesture() { gestured = true; if (audio) audio.unlock(); }

function fit() {
  const k = Math.min(innerWidth / 1920, innerHeight / 1080) * (rec ? 1 : 0.96);
  stage.style.transform = `scale(${k})`;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  const w = Math.round(Math.min(quality.maxW, Math.max(Math.min(960, quality.maxW * quality.minRes), 1920 * k * dpr * quality.res * resScale)));
  const h = Math.round(w * 9 / 16);
  // Resizing the canvas clears it to black, even to the same size, so only resize when the size really changes.
  if (canvas.width !== w || canvas.height !== h) {
    renderer.setSize(w, h, false);
    if (post) post.setSize(w, h);
    drawNow = true;            // the cleared canvas gets a fresh frame in this same animation frame (see frame())
  }
  return [w, h];
}
// A resize clears the canvas. Resizing outside the frame loop (a window resize, fullscreen, the scaler after its
// frame was drawn) showed black until the next draw: the black flicker. So every resize waits for the top of the
// next frame, which then draws, even under a full fade or the frame cap.
let needFit = false, drawNow = false;
addEventListener('resize', () => { needFit = true; });

// ---------------------------------------------------------------- loading
const loadEl = $('#load');
function setLoad(f, msg) {
  loadEl.style.setProperty('--p', Math.min(1, f).toFixed(3));
  loadEl.classList.toggle('done', f >= 1);
  if (msg) loadEl.dataset.msg = msg;
}
function fail(e) {
  console.error(e);
  const box = $('#err'); box.textContent = '3D failed to load: ' + (e && e.message || e) + '\nTry Chrome or Edge with hardware acceleration on.';
  box.style.display = 'block';
}

async function boot() {
  const [w, h] = fit();
  if (!renderer.capabilities.isWebGL2) throw new Error('WebGL2 is not available');
  setLoad(0.02);
  ctx.L = await (await fetch('data/landmarks.json')).json();
  // ?mods=a,b loads only those modules (module development); otherwise js/env/modules.json
  ENV_MODULES = params.has('mods') ? params.get('mods').split(',').filter(Boolean)
    : await fetch('js/env/modules.json').then(r => r.ok ? r.json() : []).catch(() => []);
  ctx.photo = await createPhoto(ctx);
  env.uPhotoMix = ctx.photo.uniforms.uPhotoMix;   // beats tween it alongside env.uTonemap
  ctx.terrain = await createTerrain(ctx, (b) => setLoad(0.02 + 0.9 * b / DATA_BYTES));
  for (const m of ctx.terrain.meshes) m.material.uniforms.uShadowOn.value = quality.shadows;
  ctx.sky = createSkyBase(ctx); scene.add(ctx.sky.mesh);
  scene.add(ctx.photo.dome);
  post = createPost(renderer, scene, camera, w, h, quality.msaa); ctx.post = post;
  if (quality.bloom === false) post.bloom.enabled = false;   // low: the bloom's blur chain costs more than it shows
  applyTimeOfDay(env, geo.timeOfDay); ctx.terrain.sync(geo);
  await precompile();          // the terrain's program, off the main thread, before the bake draws with it
  ctx.photo.bake(renderer, scene, ctx.terrain, 1);
  // environment modules (each optional; a failing one is skipped, never fatal)
  const res = await Promise.allSettled(ENV_MODULES.map(n => import(`./env/${n}.js`).then(m => m.create(ctx))));
  res.forEach((r, i) => { if (r.status === 'fulfilled' && r.value) ctx.mods[ENV_MODULES[i]] = r.value; else console.warn('env module skipped:', ENV_MODULES[i], r.reason); });
  lockToPhoto();
  dir.update(0); ctx.sky.update(camera);
  await precompile();          // every module's programs as well, and every texture uploaded
  warmUp();
  post.render(env.uTonemap.value, 0);   // the composer's own passes (bloom, grade) build their programs here too
  ready = true; setLoad(1);
  if (pending != null) { const p = pending; pending = null; go(p); }
}
// Build every shader program and upload every texture while the loading bar is up, so nothing compiles or uploads
// mid-show. A first-use compile stalled the deck for 0.4-6.5 s. On Windows the terrain's own compile takes about
// 25 s the first time after its source changes; after that the browser keeps it on disk.
// The composer's scene buffer is bound because three keys a program on its output. With nothing bound it builds
// the screen's variant, which the composer never draws with.
async function precompile() {
  renderer.setRenderTarget(post.composer.readBuffer);
  try { await renderer.compileAsync(scene, camera); }
  finally { renderer.setRenderTarget(null); }
  scene.traverse((o) => {
    for (const m of [].concat(o.material || [])) {
      for (const k in m.uniforms || {}) {
        for (const v of [].concat(m.uniforms[k] && m.uniforms[k].value)) {
          if (v && v.isTexture && !v.isRenderTargetTexture) renderer.initTexture(v);
        }
      }
    }
  });
}
// Draw everything once, offscreen and tiny. A mesh's buffers only go up to the GPU on its first draw (some are tens
// of MB), and on Windows the driver finishes some shader work there too. Without this, the first frame that showed
// something new (the exfoliation sheets, say) stalled for up to half a second, even with every program built.
function warmUp() {
  const rt = post.composer.readBuffer.clone(); rt.setSize(64, 36);
  const saved = [];
  scene.traverse((o) => { saved.push([o, o.visible, o.frustumCulled]); o.visible = true; o.frustumCulled = false; });
  try { renderer.setRenderTarget(rt); renderer.render(scene, camera); }
  finally {
    renderer.setRenderTarget(null);
    for (const [o, v, f] of saved) { o.visible = v; o.frustumCulled = f; }
    rt.dispose();
  }
}

// the 3D camera sits exactly where the photographer stood, with the photo's lens, showing the photo
function lockToPhoto() {
  env.uPhotoMix.value = 1; env.uTonemap.value = 0;
  dir.lockProj = ctx.photo.stageProj; dir.lock = 1;
  dir.cut(ctx.photo.shot(), STILL);
  if (post) post.u.uFade.value = 0;
}

// ---------------------------------------------------------------- beats api
const api = {
  geo, env, tw, dir, hud, rc, ctx,
  get slide() { return SLIDES[cur]; },
  get post() { return post; }, get photo() { return ctx.photo; }, get terrain() { return ctx.terrain; },
  get L() { return ctx.L; }, get mods() { return ctx.mods; },
  sched: (t, fn) => tw.call(fn, t),
  fly: (keys, dur, opts) => dir.fly(keys, dur, opts),
  section: (to, dur, delay) => sweepSection(to, dur, delay),
  labels: (list) => hud.setLabels(list),
  shot: (name) => (name === 'photo' || name === 'tunnel') ? ctx.photo.shot() : name,
};

// ---------------------------------------------------------------- slides
let cur = -1, step = 0, slideT = 0, stepT = 0, beat = null, navTok = 0, clockT = 0;   // clockT: engine seconds since the slide started playing
let armed = false;             // a slide that has arrived but not started: the next click plays it (see AUTOPLAY)
const notesEl = $('#notes');
function showNotes(s, i) {
  const l = s.live || {};
  notesEl.textContent = `[${i + 1}/${SLIDES.length}] #${s.id} · ${s.duration || 20}s${beat && beat.steps ? ` · ${beat.steps.length} steps (click)` : ''}\n\n${s.notes || ''}\n\nTIMELAPSE: ${l.timelapse || '-'}\nWHILE TALKING: ${l.hold || '-'}`;
}

function go(i) {
  i = Math.max(0, Math.min(SLIDES.length - 1, i));
  const s = SLIDES[i], isOffice = s.layout === 'title' || s.layout === 'image';
  if (!isOffice && !ready) { pending = i; loadEl.classList.add('waiting'); return; }
  const prev = cur, prevBeat = beat; navTok++;
  // live: moving between two 3D slides, in any direction or by a jump. Then everything eases and nothing cuts.
  const live = ready && prev >= 2 && !isOffice;
  tw.cancel(prev);
  if (snowfall && !(prev === 1 && i === 2)) snowfall.stop(isOffice ? 0.4 : 1.2);
  cur = i; step = 0; slideT = 0; stepT = 0; clockT = 0; tw.tag = i; armed = false;
  if (prevBeat && prevBeat.exit) prevBeat.exit(api);     // after the cancel, so anything it eases back keeps running
  beat = isOffice ? null : (BEATS[s.id] || null);
  if (location.hash.slice(1) !== s.id) history.replaceState(null, '', '#' + s.id);
  showNotes(s, i);
  if (isOffice) {
    document.body.classList.remove('cine'); officeCover = true;
    hud.setVisible(false); hud.setLabels([]); hud.clock(false); hud.hideCard(); hud.clearBullets(); hud.chips(null); hud.paper(false);
    rc.setVisible(false);
    office.render(s, i);
    if (ready) lockToPhoto();
    return;
  }
  document.body.classList.add('cine');
  if (prev === 1 && i === 2) {
    // breakout: letters peel off, the photo grows to fill the frame, then the 3D view (identical) takes over
    // (wall-clock timers: the DOM side runs on CSS transitions, which are wall-clock too)
    officeCover = false;
    const tok = navTok, at = (t, fn) => setTimeout(() => { if (tok === navTok) fn(); }, t * 1000);
    office.breakout(at);
    if (snowfall) {
      // flakes start falling over the slide, keep falling as the 3D takes over (the same flakes, now behind the
      // HUD), and thin out once the camera pushes off
      at(0.1, () => snowfall.start(1.1));
      at(2.2, () => snowfall.below());
      at(3.2, () => snowfall.stop(2.6));
    }
    at(1.85, () => office.hide(0.25));
    at(2.2, () => office.gone());
    at(1.9, () => enterBeat(s, i, true));
    return;
  }
  officeCover = false; office.gone();
  enterBeat(s, i, prev === i - 1, live);
}

function enterBeat(s, i, seq, live = false) {
  hud.setVisible(hudOn); hud.setLabels([]); hud.paper(false);
  if (!beat) { hud.card(s, i, SLIDES.length); hud.bullets(s.cues || s.bullets); return; }
  // While a slide waits for its click, the view rests on that slide's own frame (beat.open), so the card and the
  // picture always agree. Every way in (the next slide, back, a jump) flies there; a cold start (a load, or the
  // office slides) cuts there. A beat without `open` keeps the frame it arrives on (the photo after the breakout).
  // Its arrive() runs after this, so a beat can still take over (the rock cycle's black, today's fade-up).
  // The flight is planned before the snap: one that starts under rising land times the land's rise (see planArrival).
  const open = typeof beat.open === 'function' ? beat.open(api) : beat.open;
  const plan = open && (seq || live) ? planArrival(open) : null;
  applySnap(beat.snap, seq ? 0.9 : live ? 2.0 : 0, plan && plan.deep ? DEEP : null);
  if (live) easeBack();
  if (plan) arriveCam(plan, beat.rest);
  else if (open) placeCam(open, beat.rest);
  else if (!seq && !live) placeCam(beat.cam0);
  // bare: the clock and the timeline only (the rewind plays as a pure time-lapse)
  if (!beat.noCard && !beat.bare) hud.card({ ...s, kicker: beat.kicker }, i, SLIDES.length); else hud.hideCard();
  hud.clock(CLOCK.has(s.id), geo.clockMa);
  if (beat.bare) hud.clearBullets();
  else if (!beat.steps || beat.keepBullets) hud.bullets(s.cues || s.bullets || [], 1.6, 0.45);   // cues: the bare-bones list Ez talks over
  hud.chips(beat.noCard || beat.bare ? null : s.processes, 2.6);
  if (beat.arrive) beat.arrive(api);         // the frame a slide rests on while it waits (rock cycle: black)
  if (rec || AUTOPLAY) beat.enter(api); else armed = true;
}
function play() { armed = false; slideT = 0; stepT = 0; clockT = 0; beat.enter(api); }

// each beat declares the geologic state its timelapse starts from; arriving in order eases there (0.9 s), a jump
// while the 3D is live eases there more slowly (2 s), and only a cold start (load, or from the office slides) snaps
function applySnap(snap, dur, deep = null) {
  if (!snap) return;
  const t = {};
  for (const k in snap) {
    if (k === 'section') continue;                                   // the cut plane slides, below
    if (k === 'sea' || k === 'lake') { waterTo(k, snap[k], dur); continue; }
    if (k === 'timeOfDay') { const v = snap[k] + Math.round(geo[k] - snap[k]); if (Math.abs(v - geo[k]) > 1e-3) t[k] = v; }
    else if (geo[k] !== snap[k]) t[k] = snap[k];
  }
  // a big jump in geologic time (an early click, or a jump across slides) morphs the land through every stage in
  // between: give it ~0.7 s per stage so it reads as a fast time-lapse rather than a flicker, and so the camera
  // guard can climb ahead of ground that rises under it
  if (dur > 0 && 'stage' in t && Math.abs(t.stage - geo.stage) > 0.5) {
    if (deep) tw.to(geo, { stage: t.stage }, deep.morph, ease.inOutSine, deep.wait);   // under a deep arrival's camera
    else tw.to(geo, { stage: t.stage }, Math.max(dur, 0.7 * Math.abs(t.stage - geo.stage)), ease.inOutSine);
    delete t.stage;
  }
  if (dur > 0) tw.to(geo, t, dur, ease.inOut); else Object.assign(geo, t);
  if ('section' in snap) sweepSection(snap.section, dur > 0 ? Math.max(dur, 2.2) : 0);
}
// Water levels: "off" is -10000 m, so a plain tween from or to it would all but pop. Rising water starts just under
// the lowest ground it can show over, and draining water sinks there before it switches off (the sea also fades out
// between -700 and -2500 m in water.js; the lake only shows in the valley basin, whose floor is 1103 m at its lowest).
const WATER_OFF = -9000, WATER_LOW = { sea: -2600, lake: 1090 };
function waterTo(k, to, dur) {
  const from = geo[k];
  if (from === to) return;
  if (dur <= 0) { geo[k] = to; return; }
  const on = (v) => v > WATER_OFF;
  if (!on(from) && !on(to)) { geo[k] = to; return; }
  if (!on(from)) { tw.call(() => { geo[k] = WATER_LOW[k]; }, 0); tw.to(geo, { [k]: to }, dur, ease.inOut); return; }
  if (!on(to)) { tw.to(geo, { [k]: WATER_LOW[k] }, dur, ease.inOut); tw.call(() => { geo[k] = to; }, dur + 1e-3); return; }
  tw.to(geo, { [k]: to }, dur, ease.inOut);
}
// The cross-section plane (terrain west of x = geo.section is cut away) slides instead of popping.
// -1e9 means "off" (the section caps hide below -1e8); the terrain starts at x = -22000, so a plane there cuts
// nothing: sweeps run between the real position and that edge, and switch to "off" when they arrive.
const SECTION_OFF = -1e9, SECTION_EDGE = -22000;
function sweepSection(to, dur = 2.5, delay = 0) {
  const a = Math.max(geo.section, SECTION_EDGE), b = Math.max(to, SECTION_EDGE);
  if (dur <= 0) { geo.section = to; return; }
  if (Math.abs(a - b) < 1) { tw.call(() => { geo.section = to; }, delay); return; }
  tw.call(() => { geo.section = Math.max(geo.section, SECTION_EDGE); }, delay);   // runs before the tween reads its start
  tw.to(geo, { section: b }, dur, ease.inOut, delay);
  if (to <= SECTION_EDGE) tw.call(() => { geo.section = SECTION_OFF; }, delay + dur + 1e-3);
}
// Leaving a slide out of order while the 3D is live: ease its special states (black or white fade, the photo and
// its exact lens, the rock-cycle layer) back to normal instead of cutting. The beat's own tweens, which start
// after these, take over anything it wants differently.
function easeBack() {
  if (post.u.uFade.value > 0) tw.to(post.u.uFade, { value: 0 }, 1.2, ease.inOut);
  if (env.uPhotoMix.value > 0) tw.to(env.uPhotoMix, { value: 0 }, 2.5, ease.inOut);
  if (env.uTonemap.value < 1) tw.to(env.uTonemap, { value: 1 }, 2.5, ease.inOut);
  if (dir.lock > 0) tw.to(dir, { lock: 0 }, 2, ease.inOut);
  rc.setVisible(false);
}
function placeCam(c, rest) {
  if (c === 'photo') { lockToPhoto(); return; }
  env.uPhotoMix.value = 0; env.uTonemap.value = 1; dir.lock = 0;
  post.u.uFade.value = 0; rc.setVisible(false);
  if (c === 'tunnel') { restAtTunnel(); dir.cut(ctx.photo.shot(), STILL); }
  else if (Array.isArray(c)) dir.cut({ p: c[0], t: c[1], fov: hToV(50) }, rest || null);
  else if (c && c.p) dir.cut(c, rest || calmHold(c));
}
// The Tunnel View's eye stands in steep forest a few metres above the ground, on purpose. The terrain guard would
// lift it there, and any sway would swing it into the trees beside the sight line, so a slide resting there holds
// still under the photo's lens lock (the guard stands down under the lock). Its click eases the lock off.
function restAtTunnel() { dir.lockProj = ctx.photo.stageProj; dir.lock = 1; }
// A wait's drift: about 60 m of sway at the eye, whatever the distance to the look point, and never more than 3 deg.
function calmHold(k) {
  const d = Math.hypot(k.t[0] - k.p[0], k.t[1] - k.p[1]) || 1;
  return { yaw: Math.min(3, THREE.MathUtils.radToDeg(60 / d)), period: 40, bob: .0015 };
}
// Fly from wherever the camera is to a slide's resting frame. The time grows with the distance and the turn
// (3 s for a short hop, 7 s for the 100 km pull-back to the tilted range or turning right round), and the turn is
// spread evenly over the flight (a look point sliding past close by would swing the view round in a moment).
function planArrival(c) {
  const photo = c === 'tunnel' || c === 'photo';
  const k = photo ? ctx.photo.shot() : Array.isArray(c) ? { p: c[0], t: c[1], fov: hToV(50) } : c;
  const E = dir.raw.eye, L = dir.raw.look;
  const dist = Math.hypot(k.p[0] - E.x, k.p[1] - E.y, k.p[2] - E.z);
  const a = Math.atan2(L.y - E.y, L.x - E.x), b = Math.atan2(k.t[1] - k.p[1], k.t[0] - k.p[0]);
  const turn = Math.abs(THREE.MathUtils.radToDeg(Math.atan2(Math.sin(b - a), Math.cos(b - a))));
  if (dist < 1 && turn < .1) return { photo, k, here: true };
  const plan = { photo, k, dur: THREE.MathUtils.clamp(2.5 + dist / 20000 + turn / 40, 3, 8) };
  // Deep: the camera starts under land the snap is about to raise (back from the sea floor to today's valley). The
  // land rises through every stage in between, and some stand higher than either end (the arc's volcanoes, the
  // uplifted range before the valley was cut: 2.3 km at the Tunnel View, which sits at 1.3 km today). So the camera
  // climbs clear of all of them, crosses high while the land rises underneath, and comes down once it has settled.
  const s0 = geo.stage, s1 = beat.snap && beat.snap.stage;
  if (s1 != null && s1 > s0 + .5) {
    const eye = dir.eye;
    if (eye.z < groundMax(eye.x, eye.y, s0, s1) + 150) {
      let top = Math.max(k.p[2] + 300, eye.z);
      for (let i = 0; i <= 8; i++) { const u = i / 8; top = Math.max(top, groundMax(eye.x + (k.p[0] - eye.x) * u, eye.y + (k.p[1] - eye.y) * u, s0, s1) + 300); }
      const ox = eye.x + (k.p[0] - eye.x) * .75, oy = eye.y + (k.p[1] - eye.y) * .75;
      plan.deep = { up: { p: [eye.x, eye.y, top], t: k.t, fov: k.fov }, over: { p: [ox, oy, top], t: k.t, fov: k.fov } };
      plan.dur = DEEP.climb - DEEP.lead + DEEP.down;
      return plan;
    }
  }
  plan.via = overpass(E, k, s0, s1);
  if (plan.via) plan.dur += 1;
  return plan;
}
// a deep arrival (planArrival): the climb and cross (s), when the land starts to rise and how long it takes, the
// descent to the frame, and how much the descent overlaps the end of the cross
const DEEP = { climb: 4.4, wait: 1.6, morph: 3, down: 3.6, lead: .2 };
function arriveCam(plan, rest) {
  const { photo, k } = plan;
  // already there: under the photo's lock, this claims the lock back from easeBack's release (the newest tween wins)
  if (plan.here) { if (photo) tw.to(dir, { lock: 1 }, 1, ease.inOut); return; }
  const hold = photo ? STILL : rest || calmHold(k);
  if (plan.deep) {
    dir.fly([plan.deep.up, plan.deep.over], DEEP.climb, { hold: STILL, turn: true });
    tw.call(() => dir.fly([k], DEEP.down, { hold, turn: true }), DEEP.climb - DEEP.lead);
  } else dir.fly(plan.via ? [plan.via, k] : [k], plan.dur, { hold, turn: true });
  if (photo) { dir.lockProj = ctx.photo.stageProj; tw.to(dir, { lock: 1 }, 1.2, ease.inOut, plan.dur - .6); }
}
// the highest ground at (x, y) over the stages from s0 to s1 (just the stage now without s1); -Infinity off the terrain
function groundMax(x, y, s0, s1) {
  if (x < -22000 || x > 50000 || y < -18000 || y > 30000) return -Infinity;
  const Tr = ctx.terrain;
  if (s1 == null) return Tr.heightAt(x, y);
  let h = Tr.heightAt(x, y, s1);
  for (let s = Math.min(s0, s1); s < Math.max(s0, s1); s += .25) h = Math.max(h, Tr.heightAt(x, y, s));
  return h;
}
// The straight way to a resting frame can run through ground, of the stage now or of any stage the snap passes
// through on its way. Then the flight climbs over the highest ground on the way first, so the terrain guard isn't
// left to shove the camera up kilometres in a moment.
function overpass(E, k, s0, s1) {
  // the way may run as low over the ground as its ends do (the Tunnel View's eye stands a few metres up), no lower
  const fin = (c) => Number.isFinite(c) ? c : 60;           // (an end off the terrain: no ground under it)
  const cA = fin(E.z - groundMax(E.x, E.y, s0, s1)), cB = fin(k.p[2] - groundMax(k.p[0], k.p[1], s0, s1));
  let top = -Infinity, clash = false;
  for (let i = 1; i < 16; i++) {
    const u = i / 16, x = E.x + (k.p[0] - E.x) * u, y = E.y + (k.p[1] - E.y) * u, z = E.z + (k.p[2] - E.z) * u;
    const h = groundMax(x, y, s0, s1);
    if (h > top) top = h;
    if (z < h + Math.min(60, .8 * Math.max(0, cA + (cB - cA) * u))) clash = true;
  }
  if (!clash) return null;
  return { p: [(E.x + k.p[0]) / 2, (E.y + k.p[1]) / 2, Math.max(top + 300, (E.z + k.p[2]) / 2)], t: k.t, fov: k.fov };
}

function next() {
  if (armed && beat) { play(); return; }
  if (beat && beat.steps && step < beat.steps.length - 1) { step++; stepT = 0; beat.step(api, step); return; }
  if (cur < SLIDES.length - 1) go(cur + 1);
}
function autoAdvance(dt) {
  if (!rec || cur < 0) return;
  slideT += dt; stepT += dt;
  if (beat && beat.steps) { if (stepT >= beat.steps[step]) next(); }
  else if (slideT >= (SLIDES[cur].duration || 20) && cur < SLIDES.length - 1) go(cur + 1);
}

// ---------------------------------------------------------------- frame loop
let last = performance.now(), T = 0, frameN = 0, slowAcc = 0, slowN = 0, lastResize = 0, advancing = false;
function tick(dt, draw) {
  dt *= PACE;                                // engine seconds (see PACE)
  T += dt; frameN++;
  if (!armed) clockT += dt;     // the slide's clock (audio cues key on it) starts with the click, not the arrival
  tw.update(dt);
  if (beat && beat.update && !armed) beat.update(dt, api);
  autoAdvance(dt);
  if (audio && cur >= 0) {
    try { audio.update(dt, { slide: SLIDES[cur], index: cur, step, t: clockT, T, paused, rec }); }
    catch (e) { console.error('audio', e); audio = null; }
  }
  env.uTime.value = T; env.uSimTime.value += dt * geo.timeScale; env.uExag.value = geo.exag;
  rc.update(dt);
  if (!ready) return;
  if (!(ctx.mods.sky && ctx.mods.sky.ownsLighting)) applyTimeOfDay(env, geo.timeOfDay);
  ctx.terrain.sync(geo);
  for (const k in ctx.mods) {
    try { ctx.mods[k].update && ctx.mods[k].update(dt, T); } catch (e) { console.error('env module', k, e); delete ctx.mods[k]; }
  }
  updateLook(dt, api, beat);                 // after the sky module: reads this frame's sun
  dir.update(dt);
  if (snowfall) snowfall.update(dt);
  ctx.sky.update(camera);
  hud.setMa(geo.clockMa); hud.update(dt, camera);
  // nothing to draw under a full fade (the rock cycle's black, the white end card): the GPU rests there
  const hidden = (officeCover && frameN % 12) || post.u.uFade.value >= 0.999;
  // stills (advance, view) and record mode get the whole forest on the frame after a cut, as the live show
  // has a few frames later; live, the catch-up is spread over frames to avoid a long one
  if (ctx.mods.vegetation) ctx.mods.vegetation.eager = !!rec || advancing;
  if (draw && (!hidden || drawNow)) { post.render(env.uTonemap.value, T); drawNow = false; }
  else if (draw && ctx.mods.vegetation && ctx.mods.vegetation.prefetch) ctx.mods.vegetation.prefetch();   // trees stream on unseen
}
// GPU time per frame, where the browser exposes it (EXT_disjoint_timer_query_webgl2): dynamic resolution then aims
// at the GPU being busy about half of each frame, so a mid-range card is not pinned at 100 % and a weak one drops
// resolution before it drops frames. Without it, frame intervals stand in (they only show a GPU that falls behind).
const gl = renderer.getContext(), tq = gl.getExtension('EXT_disjoint_timer_query_webgl2');
const qPend = []; let gpuAcc = 0, gpuN = 0, nextAt = 0, rafAvg = FRAME_MS, lastRaf = 0;
// Dynamic resolution moves in whole steps. A handful of sizes means the buffers aren't reallocated at a new size
// every few seconds.
const RES_STEPS = [1, .9, .8, .7, .6, .5].filter(s => s >= quality.minRes - 1e-6);
let resK = 0;
function gpuPoll() {
  if (!tq) return;
  const lost = gl.getParameter(tq.GPU_DISJOINT_EXT);
  while (qPend.length && gl.getQueryParameter(qPend[0], gl.QUERY_RESULT_AVAILABLE)) {
    const q = qPend.shift(); if (!lost) { gpuAcc += gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gpuN++; } gl.deleteQuery(q);
  }
}
function frame(now) {
  requestAnimationFrame(frame);
  // Frame cap, paced on a fixed schedule (60 on a 144 Hz screen averages 60, not every third tick). A screen that
  // refreshes at about the cap's rate draws on every refresh instead. A "60 Hz" panel really runs at 59.9-60.1 Hz,
  // and the schedule would drift ahead of it and drop a frame every second or two.
  if (lastRaf) rafAvg += (Math.min(now - lastRaf, 100) - rafAvg) * .05;
  lastRaf = now;
  // (a pending resize skips the cap's wait: the canvas may already be cleared)
  if (!rec && rafAvg < FRAME_MS * .85 && !needFit) {
    if (now < nextAt - 1) return;
    nextAt += FRAME_MS;
    if (nextAt < now) nextAt = now + FRAME_MS * .5;        // fell behind (a hitch, a hidden tab): restart the schedule
  } else nextAt = now;
  const real = Math.min((now - last) / 1000, 0.25); last = now;
  gpuPoll();
  // dynamic resolution (live use only; record mode keeps a fixed size). It decides BEFORE this frame draws, so the
  // resize's cleared canvas is drawn over in the same animation frame instead of showing black.
  if (!rec && !officeCover && ready) {
    slowAcc += real; slowN++;
    if (slowN >= 90) {
      const avg = slowAcc / slowN * 1000, gpu = gpuN >= 30 ? gpuAcc / gpuN : -1; slowAcc = 0; slowN = 0; gpuAcc = 0; gpuN = 0;
      // GPU time decides wherever the browser reports it. Frame intervals, the fallback, also count main-thread
      // hitches and a hidden window's throttling, which no resolution fixes, so they're used only without a timer.
      const over = gpu >= 0 ? gpu > 0.62 * FRAME_MS : !tq && avg > 1.15 * FRAME_MS && avg < 4 * FRAME_MS;
      const under = gpu >= 0 && gpu < 0.38 * FRAME_MS;
      const k = document.hidden ? resK : over ? Math.min(resK + 1, RES_STEPS.length - 1) : under ? Math.max(resK - 1, 0) : resK;
      if (k !== resK && now - lastResize > 2000) { resK = k; resScale = RES_STEPS[k]; lastResize = now; needFit = true; }
      // already at the lowest resolution and still over budget (a weak school GPU): halve the frame rate instead
      else if (over && !document.hidden && resK === RES_STEPS.length - 1 && FPS > 30 && !params.get('fps') && now - lastResize > 4000) {
        FPS = 30; FRAME_MS = 1000 / FPS; lastResize = now; console.info('frame cap lowered to 30 fps');
      }
      window.__perf = { gpuMs: +gpu.toFixed(2), frameMs: +avg.toFixed(1), resScale: +resScale.toFixed(2), w: renderer.domElement.width, fps: FPS };
    }
  }
  if (needFit) { needFit = false; fit(); }
  const q = tq && qPend.length < 4 && !rec ? gl.createQuery() : null;
  if (q) gl.beginQuery(tq.TIME_ELAPSED_EXT, q);
  tick(paused ? 0 : rec ? 1 / 60 : Math.min(real, 1 / 20), true);
  if (q) { gl.endQuery(tq.TIME_ELAPSED_EXT); qPend.push(q); }
}
// testing aid: run the engine forward `sec` seconds at a fixed 60 Hz step, drawing only the last frame
function advance(sec) {
  const n = Math.max(1, Math.round(sec * 60)); advancing = true;
  try { for (let k = 0; k < n; k++) tick(1 / 60, k === n - 1); } finally { advancing = false; }
  return T;
}
// testing aid: freeze the show and frame a still. view({ p:[x,y,z], t:[x,y,z], hfov, geo:{...}, env:{...}, photoMix, settle })
function view(o = {}) {
  paused = true; tw.clear(); beat = null; updateLook(0, api, null, true);
  if (o.geo) Object.assign(geo, o.geo);
  if (o.env) for (const k in o.env) env[k].value = o.env[k];
  env.uPhotoMix.value = o.photoMix || 0; env.uTonemap.value = o.photoMix ? 0 : 1; dir.lock = 0;
  post.u.uFade.value = 0; rc.setVisible(false); office.gone(); officeCover = false;
  if (snowfall) snowfall.stop(0.01);
  if (o.p) dir.cut({ p: o.p, t: o.t, fov: hToV(o.hfov || 50) }, { yaw: 0, period: 40, bob: 0 });
  return advance(o.settle || 0.02);
}

// ---------------------------------------------------------------- input
// the volume panel (V, or "V volume" in the help line): see js/volume.js
const vol = createVolumePanel(() => audio);
for (const el of document.querySelectorAll('#help [data-vol]')) el.addEventListener('click', () => vol.toggle());
addEventListener('keydown', (e) => {
  const k = e.key;
  gesture();
  if (['ArrowRight', 'PageDown', ' ', 'Enter'].includes(k)) { e.preventDefault(); next(); }
  else if (k === 'm' || k === 'M') { if (audio) audio.toggleMute(); vol.sync(); }
  else if (k === 'v' || k === 'V') vol.toggle();
  else if (k === 'Escape') vol.close();
  else if (['ArrowLeft', 'PageUp'].includes(k)) { e.preventDefault(); go(cur - 1); }
  else if (k === 'Home') go(0);
  else if (k === 'End') go(SLIDES.length - 1);
  else if (k === 'n' || k === 'N') document.body.classList.toggle('show-notes');
  else if (k === 'c' || k === 'C' || k === '?') document.body.classList.toggle('show-help');   // the controls line, hidden by default
  else if (k === 'b' || k === 'B') hud.toggleBullets();
  else if (k === 'h' || k === 'H') { hudOn = !hudOn; if (cur > 1) hud.setVisible(hudOn); }
  else if (k === 'p' || k === 'P') paused = !paused;
  else if (k === 'f' || k === 'F') { const q = !document.fullscreenElement ? document.documentElement.requestFullscreen() : document.exitFullscreen(); if (q) q.catch(() => {}); }
  else if (k === 'r' || k === 'R') {
    rec = !rec; document.body.classList.toggle('record', rec);
    if (rec) { document.body.classList.remove('show-notes'); slideT = 0; stepT = 0; }
    resScale = 1; resK = 0; needFit = true;
  }
});
stage.addEventListener('click', (e) => { gesture(); if (e.clientX < innerWidth * 0.2) go(cur - 1); else next(); });
addEventListener('hashchange', () => { const i = SLIDES.findIndex(s => s.id === location.hash.slice(1)); if (i >= 0 && i !== cur) go(i); });

// rock-cycle layer: remember whether it is showing (the 3D render can rest while it covers the frame)
const rcSet = rc.setVisible.bind(rc);
rc.setVisible = (on) => { rcHost.dataset.on = on ? '1' : '0'; rcSet(on); };

document.body.classList.toggle('record', rec);
const startAt = Math.max(0, SLIDES.findIndex(s => s.id === location.hash.slice(1)));
go(startAt <= 1 ? startAt : 0);
if (startAt > 1) pending = startAt;
requestAnimationFrame(frame);
boot().catch(fail);
window.__deck = { ctx, api, go, next, advance, view, SLIDES, BEATS, snowfall, get cur() { return cur; }, get T() { return T; }, set paused(v) { paused = v; }, get armed() { return armed; } };
