// Presentation state: shared shader uniforms (env), geologic-time state (geo) and a dt-driven tween system.
// Everything animates from the engine clock, never wall time, so record mode is deterministic.
import * as THREE from 'three';

export const ease = {
  linear: t => t,
  inOut: t => t < .5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2,
  out: t => 1 - Math.pow(1 - t, 3),
  in: t => t * t * t,
  inOutSine: t => -(Math.cos(Math.PI * t) - 1) / 2,
  outExpo: t => t === 1 ? 1 : 1 - Math.pow(2, -10 * t),
  inOutQuint: t => t < .5 ? 16 * t ** 5 : 1 - Math.pow(-2 * t + 2, 5) / 2,
};

// ---------- shared uniforms (one object; every material spreads the ones it needs) ----------
export function createEnv() {
  const u = {
    uTime: { value: 0 }, uSimTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(-0.6, 0.25, 0.3).normalize() },
    uSunColor: { value: new THREE.Color(4.0, 3.1, 2.3) },
    uSkyAmb: { value: new THREE.Color(0.32, 0.40, 0.55) },
    uGroundAmb: { value: new THREE.Color(0.10, 0.09, 0.08) },
    uFogColor: { value: new THREE.Color(0.55, 0.60, 0.72) },
    uFogExt: { value: new THREE.Vector3(1.1e-5, 1.5e-5, 2.1e-5) },
    uFogHeight: { value: 1800 }, uFogBase: { value: 1100 },
    uExag: { value: 1 }, uUnderwater: { value: 0 }, uTonemap: { value: 1 },
  };
  return u;
}

// ---------- geologic state: plain numbers the beats animate; terrain/env modules read them ----------
// geo.stage: continuous 0..6
//   0 seafloor   1 volcanic arc   2 unroofed granite (pre-uplift)   3 uplifted & tilted upland
//   4 V-shaped river canyon   5 glacial U (lake basin, before sediment)   6 today
export function createGeo() {
  return {
    stage: 6,
    exag: 1,
    sea: -10000,        // sea surface elevation (m); -10000 = no sea
    lake: -10000,       // Lake Yosemite surface (m)
    ice: 0,             // glacier thickness factor 0..1
    forest: 1,          // trees/vegetation growth 0..1
    snow: 1,            // snow dusting 0..1
    volcano: 0,         // extra volcano activity 0..1 (smoke, glow, eruptions)
    magma: 0,           // magma glow in the cutaway 0..1
    pluton: 0,          // plutons crystallized 0..1 (glow -> granite)
    cutaway: 0,         // block-diagram walls / cross-section visibility 0..1
    tectonics: 0,       // subduction diorama visibility 0..1
    sediment: 0,        // seafloor layer stacking 0..1
    exfoliation: 0,     // sheet peeling progress 0..1
    waterfalls: 1,      // waterfall flow 0..1
    rockfall: 0,        // rockfall activity 0..1
    river: 1,           // river water visible 0..1
    mist: 1,            // valley mist banks 0..1
    timeOfDay: 0.78,    // 0..1 (0.25 sunrise, 0.5 noon, 0.75 sunset); fractional days add up (timelapse spins it)
    timeScale: 1,       // sim-time speed: water flow, clouds, mist run this many times faster (timelapse)
    section: -1e9,      // x (local, m) of a vertical cross-section cut; terrain west of it is removed (-1e9 = off)
    clockMa: 0,         // displayed era clock, millions of years ago
  };
}

// ---------- tweens ----------
export class Tweens {
  constructor() { this.list = []; this.tag = 0; }
  // to(obj, {key: value,...}, dur, ease, delay) -> promise-ish handle
  to(obj, props, dur = 1, fn = ease.inOut, delay = 0) {
    // keys are claimed when a tween STARTS (see update), so delayed tweens on the same key chain correctly
    const tw = { obj, props: { ...props }, dur: Math.max(dur, 1e-4), fn, t: -delay, from: null, done: false, tag: this.tag };
    this.list.push(tw); return tw;
  }
  set(obj, props) { for (const o of this.list) if (o.obj === obj) for (const k in props) delete o.props[k]; Object.assign(obj, props); }
  call(fn, delay = 0) { const tw = { call: fn, t: -delay, done: false, tag: this.tag }; this.list.push(tw); return tw; }
  cancel(tag) { this.list = this.list.filter(t => t.tag !== tag); }
  // the value obj[key] will have `ahead` seconds from now, from the tweens queued on it (same rule as update: at any
  // moment the tween that started last owns the key). Lets the camera guard see the ground rising before it does.
  peek(obj, key, ahead) {
    const L = this.list.filter(w => !w.done && !w.call && w.obj === obj && key in w.props);
    if (!L.length) return obj[key];
    const at = (time, skip) => {
      let best = null, bs = -Infinity;
      for (const w of L) { if (skip.has(w)) continue; const s = -w.t; if (s <= time && s >= bs) { best = w; bs = s; } }
      if (!best) return obj[key];
      let from;
      if (best.from && key in best.from) from = best.from[key];
      else { skip.add(best); from = at(bs, skip); skip.delete(best); }
      return from + (best.props[key] - from) * best.fn(Math.min(Math.max((time - bs) / best.dur, 0), 1));
    };
    return at(ahead, new Set());
  }
  clear() { this.list.length = 0; }
  update(dt) {
    for (const tw of this.list) {
      if (tw.done) continue;
      tw.t += dt;
      if (tw.t < 0) continue;
      if (tw.call) { tw.call(); tw.done = true; continue; }
      if (!tw.from) {
        // a starting tween takes its keys over from tweens already running on the same object
        for (const o of this.list) if (o !== tw && o.obj === tw.obj && o.from && !o.done) for (const k in tw.props) delete o.props[k];
        tw.from = {}; for (const k in tw.props) tw.from[k] = tw.obj[k];
      }
      const a = Math.min(tw.t / tw.dur, 1), e = tw.fn(a);
      for (const k in tw.props) if (k in tw.from) tw.obj[k] = tw.from[k] + (tw.props[k] - tw.from[k]) * e;
      if (a >= 1) tw.done = true;
    }
    this.list = this.list.filter(t => !t.done);
  }
}
