// Sound for the deck. Optional: main.js imports this lazily, and ?audio=0 leaves it out.
//
// Recorded beds and one-shots (audio/*.mp3: national-park and Wikimedia Commons recordings, see audio/CREDITS.md)
// carry the real places: the valley, the sea, the NPS recording of a Yosemite rockfall, and small rock ticks and
// trickling grains for the weathering on Half Dome. Web Audio synthesis covers what no free recording does well:
// tectonic and magma rumble, waterfall roar, the underwater hum, ice groans and cracks, eruption booms, fault jolts
// and the rewind swell. Each slide mixes these from the live geo/env state (see scene() below).
//
// Rules kept here:
//  - Driven by engine time (dt, t) and the geo/env state only. Random choices come from seeded generators that
//    restart on every slide, so a slide sounds the same on every run. No Date, no Math.random.
//  - Nothing cuts. Every layer glides to its level (setTargetAtTime), so slide changes crossfade over ~1.5-4 s,
//    in either direction.
//  - Recorded beds loop with an equal-power crossfade over the seam, which also hides the MP3 padding.
//  - Timelapses never pitch anything up. Faster time thins out discrete calls instead.
//  - Paused (dt = 0): no new events; the beds keep breathing at a lower level.
//  - Master: high-pass, glue compressor (its built-in makeup gain is measured and undone), soft ceiling, so short
//    peaks stay under -10 dBFS.
//
// main.js: createAudio(ctx) -> { update(dt, info), unlock(), toggleMute() }; js/volume.js (the V panel) uses
// volumeGroups(), volumes(), setVolume(id, pct) and resetVolumes() (see GROUPS).
// Bus: listens for 'rockRelease' and 'rockImpact' (js/env/effects.js); emits 'faultJolt' { strength } on uplift.
// Console: __deck.ctx.audio.levels() (layer levels now), .status() (files), .capture.start(sec) then
// .capture.stop() -> WAV ArrayBuffer of the same mix rendered offline (loudness checks, or a video soundtrack).
// Testing aids: .solo('river') plays one layer alone, .solo('events') only the one-shots (.solo() undoes either);
// .trace() starts a log of one-shots
// ([time, sound, dB, pan]) and .trace(false) returns it.

const LOOK = 0.03;          // s ahead of the audio clock for anything scheduled "now"
const TAU = 0.8;            // default glide time constant (s): ~95 % of a level change in 2.4 s

const FILES = [
  'forest_birds', 'pines_wind', 'river', 'alpine_wind', 'surf', 'rain', 'lake_lapping', 'mud_bubbling',      // beds
  'rockfall', 'gust', 'bird_jay', 'bird_raven', 'bird_nuthatch', 'bird_flicker', 'bird_robin', 'bird_thrush',   // one-shots
  'weather_ticks', 'weather_trickle',                                                                         // sprites
];
// sprites hold several short sounds, one per fixed slot (audio/_tools/build_audio.py SPRITES)
const TICKS = { slot: .5, ticks: 6 };                 // weather_ticks: six small cracks, one per slot
const TRICKLES = { slot: 2.5, n: 4 };                 // weather_trickle: grains and pebbles running down
// dB trims to taste: the rockfall recording, and every weathering tick, tap and trickle on the exfoliation slide
const TRIM = { rockfall: 10, weathering: 0 };      // rockfall +10: at 0 it was lost under the river and falls (Ez, slide 18)
// Volume groups for the panel (js/volume.js, the V key). Every layer and every one-shot category belongs to exactly
// one group; createEngine warns about any that doesn't. Levels are percent, gain = (pct / 100)^2: 50 % is -12 dB,
// 150 % is +7 dB. Master (0-100 %) sits after the soft ceiling, a plain output volume. Saved in localStorage.
const GROUPS = [
  { id: 'birds', label: 'Birds', hint: 'birdsong and bird calls', layers: ['birds'], cats: ['bird'] },
  { id: 'wind', label: 'Wind', hint: 'wind in the pines, high wind, the breakout gust', layers: ['pines', 'alpine'], cats: ['gust'] },
  { id: 'water', label: 'Water', hint: 'river, waterfalls, lake, meltwater, rain', layers: ['river', 'fall0', 'fall1', 'fall2', 'fall3', 'lake', 'melt', 'rain'], cats: [] },
  { id: 'sea', label: 'Sea & underwater', hint: 'surf, the underwater hum, bubbles', layers: ['surf', 'under'], cats: ['bub'] },
  { id: 'earth', label: 'Earth rumble', hint: 'tectonic rumble, volcanoes, magma, fault jolts', layers: ['rumble', 'vent', 'mud'], cats: ['boom', 'jolt'] },
  { id: 'ice', label: 'Ice', hint: 'glacier groans, cracks, calving', layers: [], cats: ['ice', 'ice2', 'calve'] },
  { id: 'weathering', label: 'Weathering', hint: 'rock ticks and taps, trickling grains, grit', layers: ['grit'], cats: ['tick', 'trickle'] },
  { id: 'rockfall', label: 'Rockfall', hint: 'the rockfall recording (slide 18)', layers: [], cats: ['rockfall'] },
  { id: 'swell', label: 'Rewind swell', hint: "the rewind's swell and its bloom", layers: ['swell'], cats: ['bloom'] },
];
const VOL_IDS = ['master', ...GROUPS.map((g) => g.id)];
const VOL_MAX = (id) => id === 'master' ? 100 : 150;
const VOL_KEY = 'yosemite-deck.volume';
// bird calls: [file, weight]. Winter (snowy valley, as in the Tunnel View photo): year-round residents only.
const WINTER = [['bird_jay', 3], ['bird_nuthatch', 3], ['bird_raven', 2], ['bird_flicker', 1]];
const SPRING = [['bird_robin', 3], ['bird_thrush', 3], ['bird_jay', 2], ['bird_nuthatch', 2], ['bird_flicker', 2], ['bird_raven', 1]];
// the valley's falls: [name in water.js, relative loudness, landmark fallback]
const FALLS = [['Yosemite', 1, 'YosemiteFalls'], ['Bridalveil', .9, 'BridalveilFall'], ['Ribbon', .45, 'RibbonFall'], ['Sentinel', .3, 'SentinelFall']];
const FAULT = [51000, -18000, 1500];        // east-side fault (uplift slide label)
const DOME = [11463, 2945];                 // Half Dome (exfoliation slide)
const FROST = [.40, .47, .55, .62];        // freeze-thaw phase marks: ice prying the joints (taps), then a tick

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const dB = (d) => Math.pow(10, d / 20);
const volGain = (pct) => Math.pow(clamp(pct, 0, 150) / 100, 2);
// saved levels; storage can be missing or throw (a sandboxed frame, as on claude.ai): then every group is at 100 %
function loadVolumes() {
  const v = {};
  try {
    const s = JSON.parse(localStorage.getItem(VOL_KEY) || '{}');
    for (const id of VOL_IDS) if (Number.isFinite(s[id])) v[id] = clamp(s[id], 0, VOL_MAX(id));
  } catch (e) { /* defaults */ }
  return v;
}
function saveVolumes(v) { try { localStorage.setItem(VOL_KEY, JSON.stringify(v)); } catch (e) { /* not saved */ } }
function rng(seed) {                         // mulberry32
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6D2B79F5) >>> 0; let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const FADE_IN = new Float32Array(64).map((_, i) => Math.sin(i / 63 * Math.PI / 2));     // equal-power seam
const FADE_OUT = new Float32Array(64).map((_, i) => Math.cos(i / 63 * Math.PI / 2));

// soft ceiling: unity up to -16 dBFS, then a tanh knee that never passes -10.5 dBFS
const CEILING = (() => {
  const k = dB(-16), c = dB(-10.5), n = 8193, a = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1) * 2 - 1, ax = Math.abs(x);
    a[i] = Math.sign(x) * (ax <= k ? ax : k + (c - k) * Math.tanh((ax - k) / (c - k)));
  }
  return a;
})();
function makeComp(ac) {
  const c = ac.createDynamicsCompressor();
  c.threshold.value = -22; c.knee.value = 10; c.ratio.value = 3; c.attack.value = .006; c.release.value = .25;
  return c;
}
// DynamicsCompressorNode adds its own makeup gain. Measure it once (a quiet tone, below threshold) and undo it.
async function compMakeup(sr) {
  const n = 16384, oac = new OfflineAudioContext(1, n, sr), o = oac.createOscillator(), g = oac.createGain();
  o.frequency.value = 997; g.gain.value = .01;
  o.connect(g).connect(makeComp(oac)).connect(oac.destination); o.start(0);
  const d = (await oac.startRendering()).getChannelData(0);
  let s = 0; for (let i = n / 2; i < n; i++) s += d[i] * d[i];
  const rms = Math.sqrt(s / (n / 2));
  return rms > 1e-7 ? clamp(.01 / Math.SQRT2 / rms, dB(-24), dB(6)) : 1;
}

// ================================================================== synthesis (fixed seeds: identical every run)
const lpK = (f, sr) => 1 - Math.exp(-2 * Math.PI * f / sr);           // one-pole low-pass coefficient
function normalize(chs, peak, rms) {
  let p = 0, s = 0, n = 0;
  for (const a of chs) for (let i = 0; i < a.length; i++) { const v = Math.abs(a[i]); if (v > p) p = v; s += v * v; n++; }
  const g = rms ? rms / (Math.sqrt(s / n) || 1) : peak / (p || 1);
  for (const a of chs) for (let i = 0; i < a.length; i++) a[i] *= g;
  return chs;
}
// a seamless loop: render sec + xf seconds, then fold the extra tail over the head with an equal-power crossfade
function loopData(sr, sec, ch, seed, fill, rms = .1, xf = .5) {
  const n = Math.round(sec * sr), m = Math.round(xf * sr), out = [];
  for (let c = 0; c < ch; c++) {
    const a = new Float32Array(n + m); fill(a, rng(seed + 101 * c), sr);
    for (let i = 0; i < m; i++) { const w = i / m * Math.PI / 2; a[i] = a[i] * Math.sin(w) + a[n + i] * Math.cos(w); }
    out.push(a.slice(0, n));
  }
  return normalize(out, 0, rms);
}
function shotData(sr, sec, seed, fill) { const a = new Float32Array(Math.round(sec * sr)); fill(a, rng(seed), sr); return normalize([a], .9); }
// two-pole resonator (band-pass) at f Hz, bandwidth bw Hz
function reson(f, bw, sr) {
  const r = Math.exp(-Math.PI * bw / sr), c = 2 * r * Math.cos(2 * Math.PI * f / sr), r2 = r * r, g = (1 - r2) * .5;
  let y1 = 0, y2 = 0;
  return (x) => { const y = g * x + c * y1 - r2 * y2; y2 = y1; y1 = y; return y; };
}
// a sparse train of tiny decaying pings (grains, gravel, crackle); density(t) in pings per second
function pings(a, R, sr, density, f0, f1, amp = 1, t0 = 0) {
  let i = Math.round(t0 * sr);
  while (i < a.length) {
    const d = density(i / sr);
    if (d <= .05) { i += Math.round(.01 * sr); continue; }
    i += Math.max(1, Math.round(-Math.log(1 - R() * .999) / d * sr));
    if (i >= a.length) break;
    const w = 2 * Math.PI * (f0 + (f1 - f0) * R()) / sr, tau = (.0005 + .0022 * R()) * sr;
    const g = amp * (.15 + .85 * R() * R()) * (R() < .5 ? -1 : 1), L = Math.min(a.length - i, Math.round(tau * 5));
    for (let k = 0; k < L; k++) a[i + k] += g * Math.exp(-k / tau) * Math.sin(w * k);
  }
}
const fillPink = (a, R) => {                 // Paul Kellet's pink filter
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < a.length; i++) {
    const w = R() * 2 - 1;
    b0 = .99886 * b0 + w * .0555179; b1 = .99332 * b1 + w * .0750759; b2 = .969 * b2 + w * .153852;
    b3 = .8665 * b3 + w * .3104856; b4 = .55 * b4 + w * .5329522; b5 = -.7616 * b5 - w * .016898;
    a[i] = b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * .5362; b6 = w * .115926;
  }
};
const fillBrown = (a, R) => { let y = 0; for (let i = 0; i < a.length; i++) { y = (y + .02 * (R() * 2 - 1)) / 1.02; a[i] = y; } };
const fillGrit = (a, R, sr) => { const p = R() * 6.28; pings(a, R, sr, (t) => 70 + 35 * Math.sin(t * .9 + p) + 20 * Math.sin(t * 2.3 + 2 * p), 1800, 6500); };

const SHOTS = {
  thud(a, R, sr) {                           // a boulder hitting the ground: falling sine + a burst of low noise
    let ph = 0, n = 0; const k = lpK(500, sr);
    for (let i = 0; i < a.length; i++) {
      const t = i / sr; ph += 2 * Math.PI * (42 + 55 * Math.exp(-t / .05)) / sr; n += k * ((R() * 2 - 1) - n);
      a[i] = Math.sin(ph) * (1 - Math.exp(-t / .002)) * Math.exp(-t / .13) + n * 2.2 * Math.exp(-t / .03);
    }
  },
  crack(a, R, sr) {                          // rock or ice snapping: a click plus a few short rock resonances
    const modes = [[1150, .035, 1], [2350, .022, .8], [3900, .014, .6], [640, .05, .7]].map(([f, d, g]) => [f * (.9 + .2 * R()), d, g, R() * 6.28]);
    let prev = 0;
    for (let i = 0; i < a.length; i++) {
      const t = i / sr, w = R() * 2 - 1;
      let v = w * Math.exp(-t / .0015) * 1.5 + (w - prev) * .18 * Math.exp(-t / .05); prev = w;
      for (const [f, d, g, p] of modes) v += g * Math.sin(2 * Math.PI * f * t + p) * Math.exp(-t / d);
      a[i] = v * (1 - Math.exp(-t / .0004));
    }
  },
  debris(a, R, sr) {                         // gravel settling after a hit
    pings(a, R, sr, (t) => 150 * Math.exp(-t / .45), 1200, 4800, 1, .02);
    let y = 0; const k = lpK(160, sr);
    for (let i = 0; i < a.length; i++) { const t = i / sr; y += k * ((R() * 2 - 1) - y); a[i] += y * 1.8 * (1 - Math.exp(-t / .02)) * Math.exp(-t / .4); }
  },
  boom(a, R, sr) {                           // a distant eruption: low noise swell, a sub thump, a little crackle
    let y1 = 0, y2 = 0, ph = 0; const k = lpK(170, sr);
    for (let i = 0; i < a.length; i++) {
      const t = i / sr; y1 += k * ((R() * 2 - 1) - y1); y2 += k * (y1 - y2); ph += 2 * Math.PI * 36 / sr;
      a[i] = y2 * 9 * (1 - Math.exp(-t / .03)) * Math.exp(-t / .95) + Math.sin(ph) * .5 * (1 - Math.exp(-t / .01)) * Math.exp(-t / .7);
    }
    pings(a, R, sr, (t) => 25 * Math.exp(-t / .8), 600, 2600, .12, .05);
  },
  groan(a, R, sr) {                          // glacier ice groaning: slow stick-slip pulses through two low resonances
    const r0 = 26 + 34 * R(), p0 = R() * 6.28, len = a.length / sr, b1 = reson(130 + 90 * R(), 25, sr), b2 = reson(300 + 180 * R(), 45, sr);
    let ph = 0, drift = 0;
    for (let i = 0; i < a.length; i++) {
      const t = i / sr; drift = (drift + (R() - .5) * .002) * .9995;
      ph += r0 * (1 + .3 * Math.sin(2 * Math.PI * .35 * t + p0) + drift * 10) / sr;
      let x = (R() * 2 - 1) * .04; if (ph >= 1) { ph -= 1; x += .6 + .4 * R(); }
      const env = sstep(0, .5, t) * (1 - sstep(len - .9, len, t)) * (.75 + .25 * Math.sin(2 * Math.PI * 1.3 * t + p0));
      a[i] = (b1(x) + .7 * b2(x)) * env;
    }
  },
  splash(a, R, sr) {                         // a block of ice calving into meltwater
    let y1 = 0, y2 = 0; const k = lpK(2400, sr);
    for (let i = 0; i < a.length; i++) { const t = i / sr; y1 += k * ((R() * 2 - 1) - y1); y2 += k * (y1 - y2); a[i] = y2 * (1 - Math.exp(-t / .006)) * Math.exp(-t / .28); }
    for (let j = 0; j < 10; j++) {
      const t0 = .12 + 1.3 * R(), f0 = 500 + 900 * R(), A = .25 * Math.exp(-t0 / .6), i0 = Math.round(t0 * sr), L = Math.min(a.length - i0, Math.round(.08 * sr));
      let ph = 0; for (let m = 0; m < L; m++) { const t = m / sr; ph += 2 * Math.PI * f0 * (1 + 2 * t / .08) / sr; a[i0 + m] += A * Math.sin(ph) * Math.exp(-t / .02); }
    }
  },
  jolt(a, R, sr) {                           // a fault slipping: sub thump, rumble, rattle of loose rock
    let y1 = 0, y2 = 0, ph = 0; const k = lpK(90, sr);
    for (let i = 0; i < a.length; i++) {
      const t = i / sr; y1 += k * ((R() * 2 - 1) - y1); y2 += k * (y1 - y2); ph += 2 * Math.PI * 31 * (1 + .6 * Math.exp(-t / .05)) / sr;
      a[i] = Math.sin(ph) * .9 * (1 - Math.exp(-t / .004)) * Math.exp(-t / .38) + y2 * 14 * (1 - Math.exp(-t / .06)) * Math.exp(-t / .9);
    }
    pings(a, R, sr, (t) => 110 * Math.exp(-t / .55), 1400, 5200, .3, .08);
  },
  // a big, slow bubble: a low, soft "bloop" (210 -> ~400 Hz over its audible part). Small bright bubbles (380 ->
  // 1300 Hz with a 2 ms click, as before) read as bird chirps and rock ticks under the sea (Ez, slide 07).
  bubble(a, R, sr) {
    let ph = 0; const L = a.length / sr;
    for (let i = 0; i < a.length; i++) { const t = i / sr; ph += 2 * Math.PI * 210 * (1 + 1.6 * t / L) / sr; a[i] = Math.sin(ph) * (1 - Math.exp(-t / .007)) * Math.exp(-t / .055); }
  },
  bloom(a, R, sr) {                          // the rewind lands at 500 Ma: a soft low chord and a breath of air
    let y1 = 0, y2 = 0, p1 = 0, p2 = 0, p3 = 0; const k = lpK(600, sr);
    for (let i = 0; i < a.length; i++) {
      const t = i / sr; y1 += k * ((R() * 2 - 1) - y1); y2 += k * (y1 - y2);
      p1 += 2 * Math.PI * 55 / sr; p2 += 2 * Math.PI * 82.41 / sr; p3 += 2 * Math.PI * 110 / sr;
      const env = sstep(0, .35, t) * Math.exp(-Math.max(t - .35, 0) / 1.7);
      a[i] = (Math.sin(p1) * .6 + Math.sin(p2) * .35 + Math.sin(p3) * .2) * env + y2 * 6 * (1 - Math.exp(-t / .06)) * Math.exp(-t / .8);
    }
  },
};
// name: loops [sec, channels, seed, fill] | one-shots [sec, seed, generator]
const SYN_LOOPS = { brown: [8, 2, 11, fillBrown], pink: [8, 1, 23, fillPink], pinkS: [6, 2, 29, fillPink], grit: [7, 2, 31, fillGrit] };
const SYN_SHOTS = {
  thud: [.7, 41, 'thud'], crack: [.4, 43, 'crack'], debris: [1.8, 47, 'debris'], boom: [4, 53, 'boom'],
  groan0: [2.8, 59, 'groan'], groan1: [2.4, 61, 'groan'], groan2: [3.2, 67, 'groan'],
  splash: [2, 89, 'splash'], jolt: [3.2, 97, 'jolt'], bubble: [.18, 101, 'bubble'], bloom: [6, 103, 'bloom'],
};
const idle = () => new Promise((r) => setTimeout(r, 0));
async function synthesize(ac, st) {
  const sr = ac.sampleRate, put = (name, chs) => {
    const b = ac.createBuffer(chs.length, chs[0].length, sr); chs.forEach((d, c) => b.copyToChannel(d, c)); st.buf[name] = b;
  };
  for (const [name, [sec, ch, seed, fill]] of Object.entries(SYN_LOOPS)) { put(name, loopData(sr, sec, ch, seed, fill)); await idle(); }
  for (const [name, [sec, seed, gen]] of Object.entries(SYN_SHOTS)) { put(name, shotData(sr, sec, seed, SHOTS[gen])); await idle(); }
}

// ================================================================== loading
function createStore(ac) {
  const st = { buf: {}, err: {}, trim: dB(-9), onTrim: null };
  const base = new URL('../audio/', import.meta.url);
  const files = Promise.all(FILES.map(async (n) => {
    try {
      const r = await fetch(new URL(n + '.mp3', base));
      if (!r.ok) throw new Error('HTTP ' + r.status);
      st.buf[n] = await ac.decodeAudioData(await r.arrayBuffer());
    } catch (e) { st.err[n] = String(e && e.message || e); console.warn('audio: could not load', n, e); }
  }));
  st.ready = Promise.all([files, synthesize(ac, st).catch((e) => { st.err.synth = String(e); console.warn('audio: synthesis failed', e); })]);
  compMakeup(ac.sampleRate).then((v) => { st.trim = v; if (st.onTrim) st.onTrim(v); }).catch(() => {});
  return st;
}

// a recorded bed, looped: passes overlap by xf seconds with equal-power fades (the first pass fades in = load fade)
function looper(ac, buf, out, { rate = 1, off0 = 0, xf = 2, edge = .06 }) {
  const usable = buf.duration - 2 * edge;        // MP3 encoder padding lives in the edges
  let next = -1, first = true;
  return {
    tick(now) {
      if (next < now - .05) next = now;            // first start, or a restart after the page slept
      while (next < now + 1.2) {
        const o = first ? clamp(off0, 0, Math.max(usable - 6 * xf, 0)) : 0; first = false;
        const len = usable - o, dur = len / rate, x = Math.min(xf, dur / 3);
        const s = ac.createBufferSource(), g = ac.createGain();
        s.buffer = buf; s.playbackRate.value = rate; g.gain.value = 0;
        g.gain.setValueCurveAtTime(FADE_IN, next, x);
        g.gain.setValueCurveAtTime(FADE_OUT, next + dur - x, x);
        s.connect(g); g.connect(out);
        s.start(next, edge + o, len); s.stop(next + dur + .05);
        s.onended = () => g.disconnect();
        next += dur - x;
      }
    },
  };
}

// ================================================================== camera and landmarks, once per frame
function segDist(px, py, pz, a, b) {
  const vx = b[0] - a[0], vy = b[1] - a[1], vz = b[2] - a[2], l2 = vx * vx + vy * vy + vz * vz;
  const u = l2 > 0 ? clamp(((px - a[0]) * vx + (py - a[1]) * vy + (pz - a[2]) * vz) / l2, 0, 1) : 0;
  return Math.hypot(px - a[0] - u * vx, py - a[1] - u * vy, pz - a[2] - u * vz);
}
function createWorld(ctx) {
  const { THREE, camera, geo, env } = ctx;
  const qi = new THREE.Quaternion(), v = new THREE.Vector3();
  let riverPts = null, tanH = 1;
  fetch(new URL('../data/river.json', import.meta.url)).then((r) => r.ok ? r.json() : null).then((j) => {
    if (!j) return;
    const pts = [...(j.merced || []), ...(j.tenaya || [])], a = new Float32Array(pts.length * 4);
    pts.forEach((p, i) => a.set([p[0], p[1], p[2], p[3]], i * 4)); riverPts = a;
  }).catch(() => {});
  const W = {
    cx: 0, cy: 0, cz: 0, ex: 1, under: 0, river: null, falls: [null, null, null, null],
    pulse: [1, 1, 1, 1], ventPan: [0, 0, 0, 0], domeD: 1e9, domePan: 0, faultPan: .5,
  };
  const R0 = { d: 1e9, pan: 0 };
  // stereo position of a local point [x east, y north, z up] as seen on screen (-1 left .. 1 right)
  W.pan = (x, y, z) => {
    v.set(x - camera.position.x, z * W.ex - camera.position.y, -y - camera.position.z).applyQuaternion(qi);
    const fwd = -v.z;
    if (fwd <= 1e-3 * Math.abs(v.x) + 1e-6) return v.x >= 0 ? .85 : -.85;      // behind: to the side it is on
    return clamp(v.x / (fwd * tanH), -1, 1) * .85;
  };
  W.dist = (x, y, z) => Math.hypot(x - W.cx, y - W.cy, z - W.cz);
  W.frame = () => {
    const p = camera.position; W.ex = geo.exag || 1;
    W.cx = p.x; W.cy = -p.z; W.cz = p.y / W.ex;
    qi.copy(camera.quaternion).invert(); tanH = Math.tan(camera.fov * Math.PI / 360) * (camera.aspect || 16 / 9);
    W.under = ctx.mods.water ? env.uUnderwater.value : (geo.sea > -2600 && p.y < geo.sea * W.ex ? 1 : 0);
    // the Merced / Tenaya: nearest point of the bed (V-canyon height before the glaciers, today's after)
    W.river = null;
    if (riverPts && geo.river > .001 && geo.stage > 2.85) {
      const f = sstep(4, 5, geo.stage); let best = 1e30, bi = 0;
      for (let i = 0; i < riverPts.length; i += 4) {
        const dz = riverPts[i + 3] + (riverPts[i + 2] - riverPts[i + 3]) * f - W.cz, dx = riverPts[i] - W.cx, dy = riverPts[i + 1] - W.cy, d2 = dx * dx + dy * dy + dz * dz;
        if (d2 < best) { best = d2; bi = i; }
      }
      R0.d = Math.sqrt(best); R0.pan = W.pan(riverPts[bi], riverPts[bi + 1], riverPts[bi + 3] + (riverPts[bi + 2] - riverPts[bi + 3]) * f); W.river = R0;
    }
    // waterfalls: distance to the fall line (lip to plunge pool), heard from its middle
    const info = ctx.mods.water && ctx.mods.water.info && ctx.mods.water.info.falls, L = ctx.L;
    for (let i = 0; i < FALLS.length; i++) {
      const [name, w, lm] = FALLS[i]; let a = null, b = null;
      if (info && info[name]) { a = info[name].lip; b = info[name].base; } else if (L && L[lm]) a = b = L[lm];
      if (!a) { W.falls[i] = null; continue; }
      const F = W.falls[i] || (W.falls[i] = {});
      F.w = w; F.d = segDist(W.cx, W.cy, W.cz, a, b); F.pan = W.pan((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2);
    }
    // volcano plumes surge with this (same formula as js/env/tectonics.js)
    const s = env.uSimTime.value;
    for (let k = 0; k < 4; k++) W.pulse[k] = .62 + .38 * Math.sin(s * .09 + k * 2.1 + Math.sin(s * .031 + k) * 2);
    const vc = geo.volcano > .01 && ctx.terrain && ctx.terrain.uniforms.uVolc && ctx.terrain.uniforms.uVolc.value;
    if (vc) for (let k = 0; k < 4; k++) if (vc[k]) W.ventPan[k] = W.pan(vc[k].x, vc[k].y, vc[k].z || 0);
    const fx = ctx.mods.effects && ctx.mods.effects.info, dz = fx ? (fx.hd + fx.domeTop) / 2 : 2500;
    W.domeD = W.dist(DOME[0], DOME[1], dz); W.domePan = W.pan(DOME[0], DOME[1], dz);
    W.faultPan = W.pan(FAULT[0], FAULT[1], FAULT[2]);
  };
  return W;
}

// ================================================================== one mixing engine per AudioContext
// (the live one, and a second on an OfflineAudioContext while a capture runs: same inputs, same mix)
function createEngine(ac, store, W, ctx, primary) {
  const geo = ctx.geo;
  const g0 = (v = 0) => { const g = ac.createGain(); g.gain.value = v; return g; };
  const biq = (type, f, q) => { const b = ac.createBiquadFilter(); b.type = type; b.frequency.value = f; if (q != null) b.Q.value = q; return b; };

  // master: mix -> pause duck -> mute -> high-pass -> glue compressor -> trim -> soft ceiling -> volume -> out
  const mix = g0(1), pauseG = g0(1), muteG = g0(1), trim = g0(store.trim), ev = g0(1), birdBus = g0(0);
  const vol = (id) => volGain(store.vol[id] ?? 100), master = g0(vol('master'));
  // one gain per volume group (GROUPS, the V panel): layers and one-shots reach the mix through their group's gain
  const grp = {}, layerGrp = {}, catGrp = {}, unmapped = {};
  for (const G of GROUPS) {
    grp[G.id] = g0(vol(G.id)); grp[G.id].connect(mix);
    for (const l of G.layers) layerGrp[l] = grp[G.id];
    for (const c of G.cats) catGrp[c] = grp[G.id];
  }
  const warnUnmapped = (what) => { if (primary && !unmapped[what]) { unmapped[what] = 1; console.warn(`audio: ${what} has no volume group (GROUPS)`); } };
  birdBus.connect(grp.birds);                          // calls fade with their scene (rewind, Mount Dana, slide changes)
  const shaper = ac.createWaveShaper(); shaper.curve = CEILING; shaper.oversample = '2x';
  mix.connect(pauseG); pauseG.connect(muteG);
  muteG.connect(biq('highpass', 30, .7)).connect(makeComp(ac)).connect(trim).connect(shaper).connect(master).connect(ac.destination);
  ev.connect(mix);                                     // one-shots of a category no group lists (warned)

  // layers: source -> [high-pass] -> [low-pass] -> [slow LFO swell] -> [panner] -> level -> group volume -> mix
  const layers = {};
  function layer(name, o) {
    const L = { o, out: g0(0), last: 0, started: false, lastPan: null };
    if (layerGrp[name]) L.out.connect(layerGrp[name]); else { warnUnmapped('layer ' + name); L.out.connect(mix); }
    let entry = L.out;
    if (o.pan) { L.pan = ac.createStereoPanner(); L.pan.connect(entry); entry = L.pan; }
    if (o.lfo) {
      L.mod = g0(1); const osc = ac.createOscillator(), depth = g0(o.lfo[1]);
      osc.frequency.value = o.lfo[0]; osc.connect(depth); depth.connect(L.mod.gain); osc.start(0);
      L.mod.connect(entry); entry = L.mod;
    }
    if (o.lp) { L.lp = biq('lowpass', o.lp, o.q); L.lp.connect(entry); entry = L.lp; }
    if (o.hp) { L.hp = biq('highpass', o.hp); L.hp.connect(entry); entry = L.hp; }
    L.entry = entry; layers[name] = L; return L;
  }
  layer('pines', { bed: 'pines_wind', lp: 9000 });            // wind in the pines
  layer('birds', { bed: 'forest_birds' });                     // forest birdsong bed
  layer('river', { bed: 'river', lp: 12000, pan: true });      // the Merced
  layer('alpine', { bed: 'alpine_wind', lp: 16000 });          // high, open wind
  layer('surf', { bed: 'surf', lp: 9000 });                    // waves (muffled under water)
  layer('rain', { bed: 'rain' });
  layer('lake', { bed: 'lake_lapping' });
  layer('mud', { bed: 'mud_bubbling', rate: .8, lp: 1500 });   // magma bubbling (mud pots, slower and darker)
  layer('melt', { bed: 'river', off0: 17, hp: 700, lp: 9000 }); // trickles: meltwater, runoff
  layer('rumble', { syn: 'brown', lp: 90, lfo: [.07, .3] });   // tectonic / magma / glacial rumble
  layer('vent', { syn: 'brown', offset: 3.1, lp: 260, lfo: [.13, .3] });            // volcanoes venting
  layer('under', { syn: 'brown', offset: 5.3, lp: 420, q: 4, lfo: [.11, .35] });    // under water
  layer('grit', { syn: 'grit', hp: 1100, lp: 7000, pan: true }); // grains trickling, erosion, rolling debris
  for (let i = 0; i < 4; i++) layer('fall' + i, { syn: 'pink', offset: 1.9 * i, hp: 90, lp: 3000, pan: true });   // FALLS[i]
  const sw = layer('swell', { syn: 'pinkS', lp: 200 });        // the rewind swell: air + a low chord, opening up
  for (const [f, a] of [[55, .3], [55.25, .3], [82.41, .22], [82.2, .22], [110, .12], [110.3, .12]]) {
    const o = ac.createOscillator(), g = g0(a); o.type = 'triangle'; o.frequency.value = f; o.connect(g); g.connect(sw.entry); o.start(0);
  }

  const S = {
    idx: -1, id: '', step: 0, stepT: 0, time: 0, live: false, pz: 1, R: rng(1), T: {}, P: {}, tau: { under: .25, surf: .3, swell: .35 },
    lastF: {}, voices: [], uw: 0, dSt: 0, dStK: 0, prevStage: null, prevIce: null, meltK: 0, ex: { prevE: 0, phi: 0 }, frostEv: [],
    thaw: 0, prevPulse: [1, 1, 1, 1], weather: 0, lastTick: -1e9, lastTrickle: -1e9, rf: null, rfT: -1e9, rfPend: null, rfPos: null, rfPanL: 0,
  };
  for (const k in layers) S.T[k] = 0;

  // ---------------------------------------------------------------- voices (one-shots)
  const count = (cat, now) => { let n = 0; for (const v of S.voices) if (v.cat === cat && v.end > now) n++; return n; };
  function voice(name, when, o) {
    const buf = store.buf[name];
    if (!buf || !S.live || !(o.gain > 1e-5) || !Number.isFinite(when) || (o.max && count(o.cat, when) >= o.max)) return null;
    const src = ac.createBufferSource(); src.buffer = buf; if (o.rate) src.playbackRate.value = o.rate;
    let head = src;
    if (o.hp) { const f = biq('highpass', o.hp); head.connect(f); head = f; }
    if (o.lp && o.lp < 15000) { const f = biq('lowpass', o.lp); head.connect(f); head = f; }
    const g = g0(o.gain); head.connect(g); head = g;
    const off = o.offset || 0, dur = Math.max(.01, Math.min(o.dur || Infinity, buf.duration - off)), end = when + dur / (o.rate || 1);
    if (o.fadeIn) { g.gain.setValueAtTime(0, when); g.gain.linearRampToValueAtTime(o.gain, when + o.fadeIn); }
    if (o.fadeOut) { g.gain.setValueAtTime(o.gain, Math.max(when + (o.fadeIn || 0), end - o.fadeOut)); g.gain.linearRampToValueAtTime(0, end); }
    let p = null;
    if (o.pan || o.panner) { p = ac.createStereoPanner(); p.pan.value = clamp(o.pan || 0, -1, 1); head.connect(p); head = p; }
    if (!o.bus && !catGrp[o.cat]) warnUnmapped('one-shot category ' + o.cat);
    head.connect(o.bus || catGrp[o.cat] || ev);
    src.start(when, off, dur);
    S.voices.push({ cat: o.cat, end });
    if (store.trace) store.trace.push([+S.time.toFixed(2), name, +(20 * Math.log10(o.gain)).toFixed(1), +(o.pan || 0).toFixed(2)]);
    src.onended = () => { try { head.disconnect(); } catch (e) { /* already gone */ } };
    return { src, g, p, end };
  }
  function pick(set, R, avoid) {
    let tot = 0; for (const [, w] of set) tot += w;
    let r = R() * tot, i = 0; for (; i < set.length - 1; i++) { r -= set[i][1]; if (r < 0) break; }
    if (set[i][0] === avoid && set.length > 1) i = (i + 1) % set.length;
    return set[i][0];
  }

  // ---------------------------------------------------------------- slide changes
  function enter(info, now) {
    const prevId = S.id;
    if (S.rf && S.rf.end > now) {                      // a rockfall still rumbling: let it go with the slide, no cut
      const gp = S.rf.g.gain; if (gp.cancelAndHoldAtTime) gp.cancelAndHoldAtTime(now); else gp.cancelScheduledValues(now);
      gp.setTargetAtTime(0, now, .5);
    }
    S.idx = info.index; S.id = info.slide.id; S.step = info.step; S.stepT = 0;
    S.R = rng(0x9E3779B1 ^ Math.imul(info.index + 1, 0x85EBCA77));
    S.breakout = prevId === 'photo' && S.id === 'flyover';
    S.gust = S.breakout; S.resolved = false; S.rf = S.rfPend = S.rfPos = null; S.rfT = S.lastTick = S.lastTrickle = -1e9;
    S.birdT = 0; S.birdNext = .8 + 2.5 * S.R(); S.lastBird = '';
    S.joltT = 0; S.joltNext = 1.2 + 1.2 * S.R(); S.puffT = 0; S.puffNext = 2 + 3 * S.R(); S.bubT = 0; S.bubNext = 1 + S.R();
    S.gT = 0; S.gNext = 1 + S.R(); S.cT = 0; S.cNext = 1.5 + S.R(); S.calT = 0; S.calNext = 1 + S.R();
    S.tickT = 0; S.tickNext = .8 + 1.5 * S.R(); S.trickT = 0; S.trickNext = 3 + 4 * S.R();
    for (let k = 0; k < 4; k++) S.prevPulse[k] = W.pulse[k];
  }

  // ---------------------------------------------------------------- state that needs memory (smoothed with engine dt)
  function derive(dt) {
    const k = (tau) => dt > 0 ? 1 - Math.exp(-dt / tau) : 0;
    S.uw += (W.under - S.uw) * k(.15);
    if (S.prevStage == null) { S.prevStage = geo.stage; S.prevIce = geo.ice; }
    if (dt > 0) {
      S.dSt += (Math.abs(geo.stage - S.prevStage) / dt - S.dSt) * k(.4); S.prevStage = geo.stage;
      const di = (geo.ice - S.prevIce) / dt; S.prevIce = geo.ice;
      S.meltK += (clamp(-di * 1.6, 0, 1) - S.meltK) * k(.8);
    }
    S.dStK = clamp(S.dSt / .5, 0, 1);
    // freeze-thaw on Half Dome: the same phase js/env/effects.js runs (~12 sim-seconds per cycle)
    const ex = S.ex, st = geo.stage, E = geo.exfoliation; S.frostEv.length = 0;
    if (!(st > 1.2 && st < 2.62)) { ex.prevE = E; S.thaw = 0; return; }
    if (E - ex.prevE < -1e-5 && E < 1e-3) ex.phi = 0;
    ex.prevE = E;
    const before = ex.phi; if (E > 0) ex.phi += dt * geo.timeScale / 12;
    if (ex.phi > before) {
      const f0 = before - Math.floor(before), f1 = ex.phi - Math.floor(ex.phi), wrap = Math.floor(ex.phi) !== Math.floor(before);
      for (const th of FROST) if (wrap ? (f0 < th || f1 >= th) : (f0 < th && f1 >= th)) S.frostEv.push(th);
    }
    const fr = ex.phi - Math.floor(ex.phi), dome = 1 - sstep(2.02, 2.6, st);
    S.thaw = fr > .86 ? sstep(0, .04, E) * dome : 0;
  }

  // ---------------------------------------------------------------- what each slide sounds like
  function valley(k, birds = 1, alpine = 1, fallsK = 1) {   // Yosemite Valley today, heard from wherever the camera is
    k *= 1 - S.uw;                    // none of it under the sea: Back from the seafloor starts the rewind's valley there
    if (k <= .001) return;
    const T = S.T, f = geo.forest, winter = geo.snow > .55;
    const low = 1 - sstep(2200, 3400, W.cz), high = sstep(2500, 3900, W.cz);   // climbing out: valley -> high country
    T.pines += k * .4 * (.25 + .75 * f) * low;
    T.birds += k * (winter ? .12 : .2) * f * low * birds;
    T.alpine += k * .7 * high * alpine;
    river(k * low, .38, 150, .06);
    falls(k * fallsK, .5);
    S.birdRate += k * f * low * birds * (winter ? .14 : .24);
    S.birdSet = winter ? WINTER : SPRING;
  }
  function river(k, base, near, floor) {               // only where the river is drawn (water.js gates it the same way)
    const R = W.river, amt = k * geo.river * sstep(2.9, 3.05, geo.stage);
    if (!R || amt <= .001) return;
    const prox = clamp(Math.pow(near / Math.max(R.d, 1), .8), floor, 1);
    S.T.river += base * amt * prox; S.P.riverLP = 1500 + 10500 * prox; S.P.riverPan = R.pan;
  }
  function falls(k, base, focus = -1, boost = 1) {     // roar rises with geo.waterfalls, like the drawn falls
    const vis = k * geo.waterfalls * sstep(4.55, 4.95, geo.stage);
    if (vis <= .001) return;
    for (let i = 0; i < 4; i++) {
      const F = W.falls[i]; if (!F) continue;
      const prox = clamp(Math.pow(380 / Math.max(F.d, 1), .85), .03, 1);
      S.T['fall' + i] += base * F.w * vis * prox * (i === focus ? boost : 1); S.P['fallLP' + i] = 700 + 5200 * prox; S.P['fallPan' + i] = F.pan;
    }
  }
  function sea(k) {                                    // surf above the water, a muffled hum below it
    if (geo.sea < -2600 || k <= .001) return;
    const uw = S.uw, alt = Math.max(W.cz - geo.sea, 0), near = 1 - sstep(150, 9000, alt), T = S.T;
    T.surf += k * ((1 - uw) * (.08 + .36 * near) + uw * .2) * sstep(-2500, -700, geo.sea);
    S.P.surfLP = uw > .5 ? 330 : 1500 + 7500 * near;
    T.under += k * uw * .5;
    T.alpine += k * (1 - uw) * .2 * sstep(2500, 14000, alt);
    S.bubbleRate += k * uw * .3;                       // now and then: a busy stream of them reads as birdsong
  }
  function vents(k) {                                  // volcanoes: venting roar follows the plumes' surges
    const v = k * geo.volcano; if (v <= .01) return;
    S.T.vent += .28 * v * (W.pulse[0] + W.pulse[1] + W.pulse[2] + W.pulse[3]) / 4; S.ventK = v;
  }
  function scene(info, now) {
    const T = S.T, P = S.P, g = geo, t = info.t, ts = Math.abs(g.timeScale);
    for (const k in T) T[k] = 0;
    P.pinesLP = 9000; P.rumbleLP = 90; P.swellLP = 200; P.gritLP = 7000; P.gritPan = 0; P.alpineLP = 16000;
    S.birdRate = 0; S.birdSet = WINTER; S.bubbleRate = 0; S.ventK = 0; S.groanRate = 0; S.crackRate = 0; S.calveRate = 0;
    S.jolts = false; S.frost = false; S.weather = 0; S.tau.swell = S.resolved ? 1.1 : .35;
    if (store.solo && store.solo !== 'events') { if (store.solo in T) T[store.solo] = .5; return; }   // testing aid: one layer alone
    const s = info.slide; if (s.layout === 'title' || s.layout === 'image') return;     // the two office slides: silence
    switch (S.id) {
      case 'flyover':                // after the breakout the valley fades in as the 3D takes over from the photo
        valley(S.breakout ? sstep(1.7, 5.5, t) : 1, info.step === 2 ? 1 - sstep(0, 4, S.stepT) : 1);
        if (info.step === 2) S.birdRate = 0;                       // Mount Dana: high wind, no birds
        break;
      case 'rockcycle': T.pines += .1; P.pinesLP = 1300; break;   // the 2D cycle on black: a soft, far-off bed
      case 'today': case 'annotated': valley(1); break;
      // the fall itself is the NPS recording, started by the first rock to land (events()); the valley bed ducks
      // about 6 dB under it while it rumbles, so it reads over the river and the falls
      case 'rockfall': valley(S.rf && S.rf.end > now ? .5 : 1); break;
      case 'rewind': {
        valley(1, 1, .3);            // un-happens by itself as forest, river and falls go
        sea(1);
        T.rumble += .2 * S.dStK;     // the land reshaping under the camera
        const p = clamp(Math.log1p(Math.max(g.clockMa, 0)) / Math.log(501), 0, 1);
        if (!S.resolved && g.clockMa >= 499) { S.resolved = true; S.tau.swell = 1.1; voice('bloom', now, { gain: dB(-12), cat: 'bloom', max: 1 }); }
        if (!S.resolved) { T.swell += .02 + .2 * Math.pow(p, 1.6); P.swellLP = 140 + 2600 * p * p; }
        break;
      }
      case 'seafloor': sea(1); break;
      case 'subduction': sea(1); T.rumble += .16 + .3 * g.tectonics; P.rumbleLP = 70 + 50 * g.tectonics; vents(1); break;
      case 'batholith': {
        const m = g.magma * (1 - .75 * g.pluton);
        T.rumble += .22 + .4 * m; P.rumbleLP = 55 + 70 * m;
        T.mud += .55 * g.magma * (1 - .85 * g.pluton);             // bubbling fades as the plutons cool
        vents(.7); break;
      }
      case 'unroofing': {
        const tl = sstep(2, 8, ts);
        T.rain += .42; T.alpine += .2 + .1 * tl; T.grit += .04 + .1 * tl; T.melt += .2;
        T.rumble += .3 * g.magma; T.mud += .4 * g.magma * (1 - .85 * g.pluton); vents(.5); break;
      }
      case 'exfoliation':            // wind on the dome; now and then a tick, a tap or a trickle of grains (events())
        T.alpine += .42; P.alpineLP = 3500;             // a duller wind leaves the top octaves to the ticks and grains
        T.melt += .1 * S.thaw; S.weather = 1 - sstep(3000, 7000, W.domeD); S.frost = true; break;
      case 'uplift': T.alpine += .4; T.rumble += .18 + .3 * S.dStK; P.rumbleLP = 60 + 60 * S.dStK; T.pines += .16 * g.forest; S.jolts = t > 1.2; break;
      case 'river': {
        const tl = sstep(2, 10, ts);
        river(1, 1, 600, .35); T.grit += .05 * tl; T.rumble += .1 * tl; T.pines += .18 * g.forest; T.alpine += .08; break;
      }
      case 'glaciers': {
        const ice = g.ice;
        T.alpine += .34 + .16 * ice; river(1 - ice, .4, 300, .12);
        T.melt += .5 * S.meltK + .06 * (1 - ice);                  // meltwater as the ice retreats
        T.rumble += (.06 + .22 * S.dStK) * ice; P.rumbleLP = 75;   // grinding while it carves
        T.pines += .12 * g.forest;
        if (ice > .3) { S.groanRate = .45 * ice; S.crackRate = .25 * ice; }
        S.calveRate = .6 * S.meltK; break;
      }
      case 'hanging':                // Bridalveil Fall is the subject: its roar a little forward of the others
        falls(1, 1.8, 1, 1.35); river(1, .4, 300, .1); T.pines += .22 * g.forest; T.alpine += .08; S.birdRate += .03; break;
      case 'halfdome':               // up the valley to Half Dome at golden hour, ~1.2 km above the floor: wind in the
                                     // pines and open air, the river below, the falls far behind, a faint bird bed, no calls
        valley(1, .3, 1, .35); T.pines += .16; T.alpine += .22; S.birdRate = 0; break;
      case 'lake': {
        const lk = (g.lake > -9000 ? 1 : 0) * (1 - sstep(5.9, 5.995, g.stage)), fr = sstep(.5, 1, g.forest);
        T.lake += .5 * lk; river(1 - lk, .4, 250, .1); falls(1, .45);
        T.pines += .18 + .22 * fr; T.birds += .2 * fr; S.birdRate += .04 + .3 * fr; S.birdSet = SPRING;   // birds return with the forest
        break;
      }
      case 'refs': valley(1 - sstep(.5, 7, t)); break;           // everything fades out
    }
    if (store.solo === 'events') { for (const k in T) T[k] = 0; S.birdRate = 0; }      // testing aid: one-shots alone
  }

  // ---------------------------------------------------------------- levels and filters glide to their targets
  function setF(param, key, f, now, tau) {
    const last = S.lastF[key]; if (!Number.isFinite(f) || (last != null && Math.abs(f - last) < .03 * last)) return;
    S.lastF[key] = f; param.setTargetAtTime(f, now, tau);
  }
  function apply(now) {
    for (const k in layers) {
      const L = layers[k], v = S.T[k] || 0;
      if (Math.abs(v - L.last) > .0015 + .02 * Math.max(v, L.last)) { L.out.gain.setTargetAtTime(v, now, S.tau[k] || TAU); L.last = v; }
    }
    setF(layers.pines.lp.frequency, 'pines', S.P.pinesLP, now, .8);
    setF(layers.alpine.lp.frequency, 'alpine', S.P.alpineLP, now, .8);
    setF(layers.surf.lp.frequency, 'surf', S.P.surfLP, now, .2);
    setF(layers.rumble.lp.frequency, 'rumble', S.P.rumbleLP, now, .8);
    setF(layers.swell.lp.frequency, 'swell', S.P.swellLP, now, .35);
    setF(layers.river.lp.frequency, 'river', S.P.riverLP, now, .5);
    setF(layers.grit.lp.frequency, 'grit', S.P.gritLP, now, .5);
    const pan = (L, p) => { if (!Number.isFinite(p) || (L.lastPan != null && Math.abs(p - L.lastPan) < .02)) return; L.lastPan = p; L.pan.pan.setTargetAtTime(p, now, .25); };
    pan(layers.river, S.P.riverPan); pan(layers.grit, S.P.gritPan);
    for (let i = 0; i < 4; i++) { setF(layers['fall' + i].lp.frequency, 'fall' + i, S.P['fallLP' + i], now, .5); pan(layers['fall' + i], S.P['fallPan' + i]); }
  }

  // ---------------------------------------------------------------- discrete sounds, scheduled from engine time
  const airLP = (d) => clamp(9000 * Math.pow(450 / Math.max(d, 1), .6), 1600, 14000);
  // the rockfall: the NPS recording, started when the first rock of a fall reaches the ground, panned on that spot
  // (kept there as the camera moves, in events()). One recording covers a burst of falls; a later, smaller fall
  // gets a shorter, quieter excerpt. A distant event under the narration, not a jump: at -27 dB it sits about 5 LU
  // under the valley bed (TRIM.rockfall +3 to +5 brings it forward).
  function rockfall(e, now, big) {
    const d = W.dist(e.x, e.y, e.z), pan = W.pan(e.x, e.y, e.z) * .8;
    S.rfPend = null; S.rfT = S.time; S.rfPos = [e.x, e.y, e.z]; S.rfPanL = pan;
    S.rf = voice('rockfall', now, { gain: dB(-27 + TRIM.rockfall - (big ? 0 : 5)), dur: big ? 0 : 6.5, fadeOut: big ? 0 : 2,
      lp: clamp(airLP(d), 2500, 9000), pan, panner: true, cat: 'rockfall', max: 1 });
  }
  // weathering on Half Dome, all faint: small cracks (thermal stress, a sheet letting go), duller taps (ice prying a
  // joint), grains and pebbles trickling down. Recordings of real stones (weather_ticks / weather_trickle sprites).
  function tick(now, lv) {
    const R = S.R, k = Math.floor(R() * TICKS.ticks), pan = clamp(W.domePan + (R() - .5) * .7, -1, 1);
    if (voice('weather_ticks', now, { offset: k * TICKS.slot, dur: TICKS.slot - .05, gain: dB(lv + TRIM.weathering), rate: .92 + .2 * R(),
      lp: clamp(airLP(W.domeD) * 2.5, 6000, 12000), pan, cat: 'tick', max: 2 })) S.lastTick = S.time;
  }
  function knock(now, lv) {                            // ice prying a joint: a tick played slower and duller, a tap
    const R = S.R, k = Math.floor(R() * TICKS.ticks), pan = clamp(W.domePan + (R() - .5) * .5, -1, 1);
    if (voice('weather_ticks', now, { offset: k * TICKS.slot, dur: TICKS.slot - .05, gain: dB(lv + TRIM.weathering), rate: .78 + .1 * R(),
      lp: 7000, pan, cat: 'tick', max: 2 })) S.lastTick = S.time;
  }
  function trickle(now, e, lv) {                       // e: where a sheet landed (else somewhere on the dome)
    const R = S.R, k = Math.floor(R() * TRICKLES.n), d = e ? W.dist(e.x, e.y, e.z) : W.domeD;
    const pan = e ? W.pan(e.x, e.y, e.z) : clamp(W.domePan + (R() - .5) * .5, -1, 1);
    if (voice('weather_trickle', now, { offset: k * TRICKLES.slot, dur: TRICKLES.slot - .1, gain: dB(lv + TRIM.weathering),
      lp: clamp(airLP(d), 2500, 12000), pan, cat: 'trickle', max: 2 })) S.lastTrickle = S.time;
  }
  function sheet(e, now, land) {                       // exfoliation: a sheet cracking loose, or landing below
    const R = S.R, ts = Math.abs(geo.timeScale);
    if (R() > (ts > 3 ? 3 / ts : 1)) return;           // thin out in the timelapse
    if (!land) { if (S.time - S.lastTick > 1.6 && R() < .12) tick(now, -31 + 4 * R()); }   // now and then, not per sheet
    else if (S.time - S.lastTrickle > 2.2 + 1.5 * R()) trickle(now, e, -34 + 3 * R());
  }
  function boom(v, big, now) {                         // a volcano erupting (big: a plume surge; else a small puff)
    const R = S.R, rate = big ? .85 + .15 * R() : 1.1 + .2 * R();
    voice('boom', now, { gain: dB(-15 + 10 * Math.log10(S.ventK) - (big ? 0 : 7)), rate, lp: 520, pan: W.ventPan[v], cat: 'boom', max: 3 });
  }
  function events(dt, info, bus, now) {
    const R = S.R, ts = Math.abs(geo.timeScale), thin = ts > 3 ? ts / 3 : 1;
    if (S.gust && S.live) {                            // breakout: a soft gust as the photo grows into the 3D view
      S.gust = false; if (info.t < 1.2) voice('gust', now, { gain: dB(-14), offset: 1.2 + info.t, fadeIn: .3, cat: 'gust', max: 1 });
    }
    if (dt <= 0) return;                               // paused: nothing new
    if (S.birdRate > .005) {
      S.birdT += dt;
      if (S.birdT >= S.birdNext) {
        S.birdT = 0; S.birdNext = (.35 + 1.3 * R()) / S.birdRate * thin;
        const name = pick(S.birdSet, R, S.lastBird), far = R() < .45, lv = -17 - 7 * R() - (far ? 6 : 0), pan = (R() - .5) * 1.5;
        S.lastBird = name; voice(name, now, { gain: dB(lv), lp: far ? 3800 : 12000, pan, fadeIn: .03, fadeOut: .35, bus: birdBus, cat: 'bird', max: 2 });
      }
    }
    if (S.bubbleRate > .005) {
      S.bubT += dt;
      if (S.bubT >= S.bubNext) {
        S.bubT = 0; S.bubNext = (.4 + 1.6 * R()) / S.bubbleRate * thin;
        const n = 1 + Math.floor(R() * 2), pan = (R() - .5) * 1.2;
        for (let j = 0, at = now; j < n; j++) { const rate = .8 + .45 * R(), lv = -29 - 6 * R(); voice('bubble', at, { gain: dB(lv), rate, lp: 1400, pan, cat: 'bub', max: 6 }); at += .07 + .08 * R(); }
      }
    }
    if (S.ventK > .01) {
      for (let v = 0; v < 4; v++) if (W.pulse[v] > .93 && S.prevPulse[v] <= .93) boom(v, true, now);
      S.puffT += dt;
      if (S.puffT >= S.puffNext) { S.puffT = 0; S.puffNext = (3 + 6 * R()) * thin; const v = Math.floor(R() * 4); if (R() < W.pulse[v]) boom(v, false, now); }
    }
    for (let v = 0; v < 4; v++) S.prevPulse[v] = W.pulse[v];
    if (S.jolts) {                                     // uplift: small fault jolts every few seconds
      S.joltT += dt;
      if (S.joltT >= S.joltNext) {
        const fast = ts > 3, str = fast ? .75 + .25 * R() : .4 + .35 * R(), pan = W.faultPan * .7, lag = .2 + .2 * R();
        S.joltT = 0; S.joltNext = fast ? 1.8 + 1.4 * R() : 2.6 + 2.8 * R();
        voice('jolt', now, { gain: dB(-13 + 7 * (str - 1)), pan, cat: 'jolt', max: 2 });
        voice('debris', now + lag, { gain: dB(-25 + 5 * str), lp: 5200, pan, cat: 'jolt', max: 3 });   // dust off the east cliffs
        if (primary) ctx.events.emit('faultJolt', { strength: str });
      }
    }
    if (S.groanRate > 0) {                             // glacier: groans and cracks while the ice is thick
      S.gT += dt;
      if (S.gT >= S.gNext) {
        S.gT = 0; S.gNext = (.6 + 1.4 * R()) / S.groanRate;
        const k = Math.floor(R() * 3), lv = -18 - 5 * R(), rate = .85 + .3 * R(), pan = W.pan(1800 + 2600 * R(), 900 + 800 * R(), 1500);
        voice('groan' + k, now, { gain: dB(lv) * geo.ice, rate, lp: 2200, pan, cat: 'ice', max: 3 });
      }
    }
    if (S.crackRate > 0) {
      S.cT += dt;
      if (S.cT >= S.cNext) {
        S.cT = 0; S.cNext = (.6 + 1.4 * R()) / S.crackRate;
        const lv = -25 - 4 * R(), rate = .55 + .25 * R(), pan = W.pan(1800 + 2600 * R(), 900 + 800 * R(), 1500);
        voice('crack', now, { gain: dB(lv) * geo.ice, rate, lp: 4500, pan, cat: 'ice', max: 3 });
        voice('thud', now + .01, { gain: dB(-29) * geo.ice, rate: .8, lp: 900, pan, cat: 'ice2', max: 3 });
      }
    }
    if (S.calveRate > .02) {                           // the melting front calves blocks into the meltwater
      S.calT += dt;
      if (S.calT >= S.calNext) {
        S.calT = 0; S.calNext = (.6 + 1.4 * R()) / S.calveRate;
        const lv = -23 - 4 * R(), rate = .9 + .2 * R(), pan = W.pan(2600 + 1800 * R(), 900 + 700 * R(), 1300);
        voice('thud', now, { gain: dB(-24), rate, lp: 1500, pan, cat: 'calve', max: 3 });
        voice('splash', now + .12, { gain: dB(lv), lp: 5000, pan, cat: 'calve', max: 2 });
      }
    }
    if (S.weather > .01) {                             // Half Dome weathering, now and then (engine time, sparser in the timelapse)
      const w = 20 * Math.log10(S.weather);
      S.tickT += dt / thin; S.trickT += dt / thin;
      if (S.tickT >= S.tickNext && S.time - S.lastTick > 1) { S.tickT = 0; S.tickNext = 1.2 + 2.8 * R(); tick(now, -34 + 5 * R() + w); }
      if (S.trickT >= S.trickNext) { S.trickT = 0; S.trickNext = 6 + 7 * R(); if (S.time - S.lastTrickle > 2) trickle(now, null, -37 + 3 * R() + w); }
    }
    if (S.frost && W.domeD < 4200) for (const th of S.frostEv) {     // freeze-thaw: ice prying the joints, then a tick
      if (ts > 3 && (th !== .40 || R() > .35)) continue;               // timelapse: a tap in about one cycle of three
      if (S.time - S.lastTick < .35) continue;
      if (th < .6) knock(now, -33 + 3 * R() - (ts > 3 ? 3 : 0)); else tick(now, -33 + 3 * R());
    }
    // rockfall and exfoliation, as js/env/effects.js reports them (see rockfall() and sheet() above)
    for (const [name, e] of bus) {
      if (!e || !Number.isFinite(e.x) || !Number.isFinite(e.y) || !Number.isFinite(e.z)) continue;
      // sheets sound on the exfoliation slide only (S.frost); one still falling when the slide changes lands silently
      if (e.kind === 'sheet') { if (S.frost) sheet(e, now, name === 'rockImpact'); continue; }
      if (name === 'rockRelease') { if (S.time - S.rfT > 9) S.rfPend = { big: !!e.big, t: S.time }; }
      else if (name === 'rockImpact' && S.rfPend && (e.gen | 0) === 0 && S.time - S.rfPend.t < 9) rockfall(e, now, S.rfPend.big);
    }
    if (S.rf && S.rf.p && S.rf.end > now && S.rfPos) {
      const pan = W.pan(S.rfPos[0], S.rfPos[1], S.rfPos[2]) * .8;
      if (Math.abs(pan - S.rfPanL) > .02) { S.rf.p.pan.setTargetAtTime(pan, now, .3); S.rfPanL = pan; }
    }
  }

  return {
    update(dt, info, bus, now, live) {
      S.live = live;
      if (info.index !== S.idx) enter(info, now);
      if (info.step !== S.step) { S.step = info.step; S.stepT = 0; }
      S.stepT += dt; S.time += dt;
      derive(dt);
      scene(info, now);
      apply(now);
      events(dt, info, bus, now);
      for (const k in layers) {                        // start each source once its buffer exists, keep beds looping
        const L = layers[k];
        if (L.loop) { L.loop.tick(now); continue; }
        if (L.started) continue;
        const b = store.buf[L.o.bed || L.o.syn]; if (!b) continue;
        L.started = true;
        if (L.o.bed) { L.loop = looper(ac, b, L.entry, L.o); L.loop.tick(now); }
        else { const s = ac.createBufferSource(); s.buffer = b; s.loop = true; s.connect(L.entry); s.start(now, (L.o.offset || 0) % b.duration); }
      }
      const pz = info.paused ? .35 : 1;                 // paused: the beds keep breathing, quieter
      if (pz !== S.pz) { pauseG.gain.setTargetAtTime(pz, now, .4); S.pz = pz; }
      const bb = clamp(S.birdRate / .03, 0, 1);
      if (Math.abs(bb - (S.bb ?? -1)) > .02) { birdBus.gain.setTargetAtTime(bb, now, .45); S.bb = bb; }
      if (S.voices.length > 40) S.voices = S.voices.filter((v) => v.end > now);
    },
    setMute(m) { muteG.gain.setTargetAtTime(m ? 0 : 1, ac.currentTime, .06); },
    setTrim(v) { trim.gain.value = v; },
    setVolume(id, pct) {                               // a short glide, so dragging a slider doesn't crackle
      const g = id === 'master' ? master : grp[id]; if (!g) return;
      if (primary) g.gain.setTargetAtTime(volGain(pct), ac.currentTime, .03); else g.gain.value = volGain(pct);
    },
    levels() {
      const o = { slide: S.id, step: S.step, underwater: +S.uw.toFixed(2), layers: {} };
      for (const k in layers) { const T = S.T[k] || 0, g = layers[k].out.gain.value; if (T > .001 || g > .001) o.layers[k] = { target: +T.toFixed(3), now: +g.toFixed(3) }; }
      o.voices = S.voices.filter((v) => v.end > ac.currentTime).length;
      if (S.rf && S.rf.end > ac.currentTime) o.rockfallPan = +S.rfPanL.toFixed(2);
      if (S.weather > 0) { o.weathering = +S.weather.toFixed(2); o.domeD = Math.round(W.domeD); }
      return o;
    },
  };
}

// 32-bit float WAV of the first n frames of an AudioBuffer
function wav(buf, n) {
  const ch = buf.numberOfChannels, sr = buf.sampleRate, bytes = n * ch * 4, out = new ArrayBuffer(44 + bytes), v = new DataView(out);
  const tag = (o, s) => { for (let i = 0; i < 4; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  tag(0, 'RIFF'); v.setUint32(4, 36 + bytes, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 3, true); v.setUint16(22, ch, true); v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 4, true);
  v.setUint16(32, ch * 4, true); v.setUint16(34, 32, true); tag(36, 'data'); v.setUint32(40, bytes, true);
  const d = []; for (let c = 0; c < ch; c++) d.push(buf.getChannelData(c));
  for (let i = 0, o = 44; i < n; i++) for (let c = 0; c < ch; c++, o += 4) v.setFloat32(o, d[c][i], true);
  return out;
}

// ================================================================== entry point (main.js)
export async function createAudio(ctx) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) throw new Error('Web Audio is not available');
  const ac = new AC({ latencyHint: 'interactive' });
  const store = createStore(ac), W = createWorld(ctx), queue = [];
  store.vol = loadVolumes();                           // before the engines: they build their group gains from it
  if (ctx.events) for (const n of ['rockRelease', 'rockImpact']) ctx.events.on(n, (e) => { if (queue.length < 400) queue.push([n, e]); });
  const rt = createEngine(ac, store, W, ctx, true);
  store.onTrim = (v) => rt.setTrim(v);
  let cap = null, muted = false, warned = false;

  const api = {
    update(dt, info) {
      try {
        W.frame();
        const bus = queue.splice(0, queue.length);
        rt.update(dt, info, bus, ac.currentTime + LOOK, ac.state === 'running');
        if (cap) { cap.eng.update(dt, info, bus, cap.t + LOOK, true); cap.t += dt; }
      } catch (e) {
        if (!warned) { warned = true; console.warn('audio: update failed, continuing', e); }
      }
    },
    unlock() { if (ac.state !== 'running') ac.resume().catch(() => {}); },
    toggleMute() { muted = !muted; rt.setMute(muted); return muted; },
    get muted() { return muted; },
    // the volume panel (js/volume.js): a percent per group (GROUPS) and master, saved in localStorage
    volumeGroups: () => [{ id: 'master', label: 'Master', hint: 'everything', max: 100 },
      ...GROUPS.map(({ id, label, hint }) => ({ id, label, hint, max: VOL_MAX(id) }))],
    volumes: () => Object.fromEntries(VOL_IDS.map((id) => [id, store.vol[id] ?? 100])),
    setVolume(id, pct) {
      if (!VOL_IDS.includes(id)) return;
      const v = clamp(Math.round(+pct || 0), 0, VOL_MAX(id));
      store.vol[id] = v; rt.setVolume(id, v); if (cap) cap.eng.setVolume(id, v);
      saveVolumes(store.vol);
    },
    resetVolumes() {
      for (const id of VOL_IDS) { store.vol[id] = 100; rt.setVolume(id, 100); if (cap) cap.eng.setVolume(id, 100); }
      saveVolumes(store.vol);
    },
    ac, ready: store.ready,
    levels: () => rt.levels(),
    solo(name = null) { store.solo = name; },          // testing aid: play only this layer (null: back to normal)
    trace(on = true) { const t = store.trace; store.trace = on ? [] : null; return t; },   // testing aid: log one-shots
    status: () => ({
      state: ac.state, sampleRate: ac.sampleRate, trim: +store.trim.toFixed(4), errors: store.err, volumes: api.volumes(),
      buffers: Object.fromEntries(Object.entries(store.buf).map(([k, b]) => [k, +b.duration.toFixed(2)])),
    }),
    // render the mix offline from now on, with the same inputs as the live one (deterministic), then stop() -> WAV
    capture: {
      start(maxSec = 60) {
        const oac = new OfflineAudioContext(2, Math.ceil(maxSec * ac.sampleRate), ac.sampleRate);
        cap = { oac, eng: createEngine(oac, store, W, ctx, false), t: 0 }; return true;
      },
      async stop() {
        const c = cap; cap = null; if (!c) return null;
        const b = await c.oac.startRendering();
        return wav(b, Math.min(b.length, Math.ceil((c.t + .3) * b.sampleRate)));
      },
      get running() { return !!cap; },
    },
  };
  ctx.audio = api;
  return api;
}
