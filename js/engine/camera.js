// Camera director: keyframed flights in LOCAL map coords (x east, y north, z elevation m), eased Catmull-Rom on
// eye and target, then a gentle "hold" drift so the frame never freezes.
//
// Seamless wherever the camera is when the slide changes:
//  - every new flight starts from the pose on screen (hold drift included), and the move it replaces keeps
//    running underneath while it is cross-faded out (C2 weight: position, velocity AND acceleration stay
//    continuous), whether the camera was parked, drifting, mid-flight or already mid-blend. The aim is mixed by
//    yaw and pitch, so even opposite directions swing round smoothly instead of flipping;
//  - inside a flight the speed runs smoothly through the keys (each key is still reached at the same moment, so
//    labels timed to arrivals stay in step); before, every key was a sudden change of speed;
//  - a terrain guard keeps the eye above the ground of the CURRENT geologic stage (ignoring terrain the
//    cross-section has cut away). It looks ahead along the move's own future path and along any stage change
//    under way, so the camera climbs early and smoothly before a ridge or rising ground instead of being shoved,
//    and its margin grows with speed. It stands down while the photo's projection lock is on (the photographer's
//    eye sits a few metres above the ground on purpose).
import * as THREE from 'three';
import { ease } from './state.js';

const smoother = (x) => x <= 0 ? 0 : x >= 1 ? 1 : x * x * x * (x * (x * 6 - 15) + 10);   // C2 ease 0..1
const REGION = { x0: -22000, x1: 50000, y0: -18000, y1: 30000 };   // the terrain's extent; beyond it there is no ground
// seconds ahead along the planned path. Samples past FADE[0] count for less and less, so high ground coming into
// the window grows into the guard's envelope gradually instead of appearing in it all at once.
const LOOKAHEAD = [0.06, 0.12, 0.2, 0.3, 0.45, 0.6, 0.8, 1.05, 1.35, 1.7, 2.1, 2.6, 3.1, 3.6, 4.1, 4.6];
const CATCH = 2;               // s: within this much look-ahead the guard also makes sure it will clear the ground in time
const FADE = [3.5, 4.5];
const ENV_K = 160;             // m/s²: how sharply the guard's lift may bend (it rises ahead of high ground, sinks after it)
const HIST = 3.5;              // s of past requirements the guard remembers, so it sinks back along the same curve
const NEAR_RINGS = [12, 30, 75, 180, 450, 1100];                     // m: rings sampled for the near plane
const TAU = Math.PI * 2;

class Pose {
  constructor() { this.eye = new THREE.Vector3(); this.look = new THREE.Vector3(); this.fov = 30; this.roll = 0; }
}

// One camera move: a keyed flight through the keys, ending in a hold drift around the last key.
// keys: [{p:[x,y,z], t:[x,y,z], fov, roll}], all with fov filled in.
class Shot {
  constructor(keys, dur, opts) {
    const P = keys.map(k => new THREE.Vector3(k.p[0], k.p[1], k.p[2])), T = keys.map(k => new THREE.Vector3(k.t[0], k.t[1], k.t[2]));
    const curve = (a) => a.length > 2 ? new THREE.CatmullRomCurve3(a, false, 'centripetal', .5) : new THREE.LineCurve3(a[0], a[1]);
    this.n = keys.length;
    this.pc = this.n > 1 ? curve(P) : null; this.tc = this.n > 1 ? curve(T) : null;
    this.pEnd = P[this.n - 1]; this.tEnd = T[this.n - 1];
    this.fovs = keys.map(k => k.fov); this.rolls = keys.map(k => k.roll || 0);
    this.dur = this.n > 1 ? Math.max(dur, 1e-3) : 0;
    this.fn = opts.ease || ease.inOutSine;
    this.hold = opts.hold || { yaw: 2.5, period: 40, bob: 0.004 };
    this.t = 0;
    if (this.n > 2) this.buildWarp();
    // each key's aim as yaw/pitch/distance. A segment whose moving target point passes close to the camera (closer
    // than half the keys' own aiming distance, e.g. a target sliding from Half Dome over to El Cap's base) would
    // whip the view round in a moment: such a segment is aimed along the keys' directions instead (see pose). At the
    // keys both ways of aiming agree exactly, so switching per segment never jumps.
    this.kd = keys.map((k, i) => {
      const dx = T[i].x - P[i].x, dy = T[i].y - P[i].y, dz = T[i].z - P[i].z, L = Math.hypot(dx, dy, dz) || 1;
      return { yaw: Math.atan2(dy, dx), pit: Math.asin(THREE.MathUtils.clamp(dz / L, -1, 1)), L };
    });
    this.ang = [];
    if (this.n > 1) {
      const a = new THREE.Vector3(), b = new THREE.Vector3();
      for (let i = 0; i < this.n - 1; i++) {
        let mn = Infinity;
        for (let j = 0; j <= 16; j++) {
          const u = (i + j / 16) / (this.n - 1), s = ease.inOutSine(j / 16);
          this.pc.getPoint(u, a); this.tc.getPoint(u, b);
          mn = Math.min(mn, a.distanceTo(b) / (this.kd[i].L + (this.kd[i + 1].L - this.kd[i].L) * s));
        }
        this.ang.push(!!opts.turn || mn < .5);           // opts.turn: always (an arrival's even turn, main.js)
      }
    }
  }
  // A Catmull-Rom curve gives every segment the same share of time, so a long segment after a short one meant a
  // sudden jump in speed at the key between them. Time is re-mapped per segment (monotone cubic) so that the speed
  // arriving at a key equals the speed leaving it (the harmonic mean of the two segments' average speeds), while
  // every key is still reached at k/(n-1) of the eased time.
  buildWarp() {
    const n = this.n, h = 1 / (n - 1), d = 1e-4, a = new THREE.Vector3(), b = new THREE.Vector3();
    const avg = [], sl = [], sr = [];
    for (let k = 0; k < n - 1; k++) {
      let L = 0; this.pc.getPoint(k * h, a);
      for (let j = 1; j <= 24; j++) { this.pc.getPoint((k + j / 24) * h, b); L += a.distanceTo(b); a.copy(b); }
      avg.push(L / h);                                                    // metres per unit of eased time
    }
    for (let k = 0; k < n; k++) {                                         // one-sided |dP/du| at each key
      const u = k * h;
      if (k > 0) { this.pc.getPoint(u, a); this.pc.getPoint(u - d, b); sl[k] = a.distanceTo(b) / d; }
      if (k < n - 1) { this.pc.getPoint(u, a); this.pc.getPoint(u + d, b); sr[k] = a.distanceTo(b) / d; }
    }
    const v = [avg[0]];
    for (let k = 1; k < n - 1; k++) v.push(avg[k - 1] > 1e-6 && avg[k] > 1e-6 ? 2 / (1 / avg[k - 1] + 1 / avg[k]) : 0);
    v.push(avg[n - 2]);
    // an inner key's speed may not ask for more than 3x the curve's own rate on either side (the monotone limit):
    // otherwise that side alone would be clamped and the speed would jump at the key
    for (let k = 1; k < n - 1; k++) v[k] = Math.min(v[k], 3 * sl[k], 3 * sr[k]);
    const slope = (vk, dk) => dk > 1e-6 ? Math.min(3, Math.max(0, vk / dk)) : 1;   // <= 3 keeps the cubic monotone
    this.wa = []; this.wb = [];
    for (let k = 0; k < n - 1; k++) { this.wa.push(slope(v[k], sr[k])); this.wb.push(slope(v[k + 1], sl[k + 1])); }
  }
  param(e) {
    if (!this.wa) return e;
    const n = this.n, h = 1 / (n - 1), k = Math.min(Math.floor(e / h), n - 2), x = Math.min(Math.max((e - k * h) / h, 0), 1);
    const x2 = x * x, x3 = x2 * x;
    return (k + (-2 * x3 + 3 * x2) + (x3 - 2 * x2 + x) * this.wa[k] + (x3 - x2) * this.wb[k]) * h;
  }
  advance(dt) { this.t += dt; }
  get flying() { return this.t < this.dur; }
  get holdT() { return Math.max(0, this.t - this.dur); }
  poseAt(d, out) { const t0 = this.t; this.t += d; this.pose(out); this.t = t0; return out; }
  pose(out) {
    if (this.t < this.dur) {
      const u = this.param(this.fn(Math.min(this.t / this.dur, 1)));
      this.pc.getPoint(u, out.eye); this.tc.getPoint(u, out.look);
      const seg = u * (this.n - 1), i = Math.min(Math.floor(seg), this.n - 2), s = ease.inOutSine(seg - i);
      out.fov = this.fovs[i] + (this.fovs[i + 1] - this.fovs[i]) * s;
      out.roll = this.rolls[i] + (this.rolls[i + 1] - this.rolls[i]) * s;
      if (this.ang[i]) {                                   // aim along the keys' directions (see the constructor)
        const A = this.kd[i], B = this.kd[i + 1], E = out.eye;
        let dk = B.yaw - A.yaw; dk -= Math.round(dk / TAU) * TAU;
        const yaw = A.yaw + dk * s, pit = A.pit + (B.pit - A.pit) * s, L = A.L + (B.L - A.L) * s, c = Math.cos(pit);
        out.look.set(E.x + Math.cos(yaw) * c * L, E.y + Math.sin(yaw) * c * L, E.z + Math.sin(pit) * L);
      }
    } else {
      out.eye.copy(this.pEnd); out.look.copy(this.tEnd); out.fov = this.fovs[this.n - 1]; out.roll = this.rolls[this.n - 1];
    }
    // hold drift: slow orbit of the eye around the look point + tiny bob, fading in over 3 s once parked
    // (C2 fade-in: the drift's speed has no kink where the fade-in ends)
    const hd = this.hold, ht = this.holdT;
    if (hd && ht > 0) {
      const k = smoother(ht / 3);
      const ang = THREE.MathUtils.degToRad(hd.yaw) * Math.sin(ht * TAU / hd.period) * k;
      const E = out.eye, L = out.look, dx = E.x - L.x, dy = E.y - L.y, c = Math.cos(ang), s = Math.sin(ang);
      E.x = L.x + dx * c - dy * s; E.y = L.y + dx * s + dy * c;
      E.z += Math.hypot(dx, dy) * hd.bob * Math.sin(ht * TAU / (hd.period * .7)) * k;
    }
    return out;
  }
}

// The move being replaced (a) keeps running while it fades into the new one (b) with a C2 weight (slope and
// curvature 0 at both ends, so velocity and acceleration are continuous at the start and at the end of the blend).
// Eye positions are mixed directly; the aim is mixed as yaw/pitch (yaw the short way round, kept on the same side
// from frame to frame so it can never flip) plus distance to the target.
class Blend {
  constructor(a, b, dur) {
    this.a = a; this.b = b; this.dur = Math.max(dur, 1e-3); this.t = 0; this.dyaw = null;
    this.pa = new Pose(); this.pb = new Pose(); this.qa = new Pose(); this.qb = new Pose();
  }
  advance(dt) {
    this.a.advance(dt); this.b.advance(dt); this.t += dt;
    if (this.a instanceof Blend && this.a.done) this.a = this.a.b;
  }
  get done() { return this.t >= this.dur; }
  get flying() { return this.b.flying; }
  get holdT() { return this.b.holdT; }
  poseAt(d, out) { return this.mix(this.a.poseAt(d, this.qa), this.b.poseAt(d, this.qb), smoother((this.t + d) / this.dur), out, false); }
  pose(out) { return this.mix(this.a.pose(this.pa), this.b.pose(this.pb), smoother(this.t / this.dur), out, true); }
  mix(A, B, s, out, keep) {
    out.eye.lerpVectors(A.eye, B.eye, s);
    const ax = A.look.x - A.eye.x, ay = A.look.y - A.eye.y, az = A.look.z - A.eye.z, la = Math.hypot(ax, ay, az) || 1;
    const bx = B.look.x - B.eye.x, by = B.look.y - B.eye.y, bz = B.look.z - B.eye.z, lb = Math.hypot(bx, by, bz) || 1;
    const ya = Math.atan2(ay, ax), yb = Math.atan2(by, bx);
    const pa = Math.asin(THREE.MathUtils.clamp(az / la, -1, 1)), pb = Math.asin(THREE.MathUtils.clamp(bz / lb, -1, 1));
    let dy = yb - ya; dy -= Math.round(dy / TAU) * TAU;                     // short way round ...
    if (this.dyaw !== null) dy += Math.round((this.dyaw - dy) / TAU) * TAU; // ... but stay on last frame's side
    if (keep) this.dyaw = dy;
    const yaw = ya + dy * s, pit = pa + (pb - pa) * s, L = la + (lb - la) * s, c = Math.cos(pit);
    out.look.set(out.eye.x + Math.cos(yaw) * c * L, out.eye.y + Math.sin(yaw) * c * L, out.eye.z + Math.sin(pit) * L);
    out.fov = A.fov + (B.fov - A.fov) * s; out.roll = A.roll + (B.roll - A.roll) * s;
    return out;
  }
}

export class Director {
  constructor(camera, ctx) {
    this.cam = camera; this.ctx = ctx; this.t = 0;
    this.root = null;                                         // the current move (a Shot, or a Blend of moves)
    this.raw = new Pose();                                    // the moves' pose, before the terrain guard
    this._fp = new Pose();                                    // scratch: a future pose, for the guard
    // pose on screen (local coords): eye includes the guard's lift
    this.eye = new THREE.Vector3(); this.look = new THREE.Vector3(); this.fov = camera.fov; this.roll = 0;
    this.guard = true;                                        // terrain guard on/off (testing)
    this.lift = 0; this.liftV = 0; this.liftA = 0;            // metres the guard currently raises the eye; rate; acceleration
    this.hT = new Float64Array(1024); this.hR = new Float64Array(1024); this.hN = 0; this.hI = 0;   // recent requirements
    this.vel = new THREE.Vector3(); this.prev = new THREE.Vector3(); this.hasPrev = false; this.dv = new THREE.Vector3();
    // lock: 0..1 blend of the projection toward lockProj(near, far, outMatrix) (the photo's exact lens)
    this.lock = 0; this.lockProj = null; this._m = new THREE.Matrix4();
  }
  // (water.js reads flight/holdT/eye right after a cut, before the camera object has caught up)
  get flight() { return this.root && this.root.flying ? this.root : null; }
  get flying() { return !!this.flight; }
  get holdT() { return this.root ? this.root.holdT : 0; }

  // keys: [{p:[x,y,z], t:[x,y,z], fov, roll}]; the move starts from the pose on screen unless opts.fromCurrent === false.
  // opts: { hold, ease, blend (s, how long the previous move takes to fade out), turn (aim along the keys'
  //        directions in every segment, so a big turn is spread evenly over the flight) }
  fly(keys, dur, opts = {}) {
    const r = this.raw, ks = keys.map(k => ({ ...k, fov: k.fov ?? r.fov }));
    if (opts.fromCurrent !== false) ks.unshift({ p: [r.eye.x, r.eye.y, r.eye.z], t: [r.look.x, r.look.y, r.look.z], fov: r.fov, roll: r.roll });
    const shot = new Shot(ks, dur, opts);
    // The cross-fade keeps its wall-clock length when the deck runs faster (ctx.pace, main.js): engine time runs
    // pace x faster, so a fade sized in engine seconds would hand over pace^2 x as sharply. Capped at half the flight.
    const pace = this.ctx.pace || 1, base = THREE.MathUtils.clamp(dur * .25, 1.2, 2.5);
    const blend = opts.blend ?? Math.min(base * pace, Math.max(base, dur * .5));
    this.root = this.root ? new Blend(this.root, shot, blend) : shot;
    return dur;
  }
  // a hard cut (only ever used behind black, behind the office slides, or for tests)
  cut(key, hold) {
    const k = { p: key.p, t: key.t, fov: key.fov || this.fov, roll: key.roll || 0 };
    this.root = new Shot([k], 0, { hold: hold || { yaw: 2, period: 40, bob: 0.003 } });
    this.root.pose(this.raw);
    this.eye.copy(this.raw.eye); this.look.copy(this.raw.look); this.fov = this.raw.fov; this.roll = this.raw.roll;
    this.hasPrev = false; this.vel.set(0, 0, 0); this.lift = 0; this.liftV = 0; this.liftA = 0; this.hN = 0;
  }

  // highest ground of the current stage (or of `stage`) within r metres of (x, y); -Infinity where there is none
  floorAt(x, y, r, stage) {
    const T = this.ctx.terrain, sec = this.ctx.geo.section;
    let f = -Infinity;
    for (let i = 0; i < 7; i++) {
      const a = i * Math.PI / 3, px = i ? x + r * Math.cos(a) : x, py = i ? y + r * Math.sin(a) : y;
      if (px < REGION.x0 || px > REGION.x1 || py < REGION.y0 || py > REGION.y1 || px < sec) continue;
      const h = T.heightAt(px, py, stage); if (h > f) f = h;
    }
    return f;
  }
  // distance from the eye to the closest sampled ground point on rings around it (up to `max`)
  groundDist(E, max) {
    const T = this.ctx.terrain, sec = this.ctx.geo.section;
    if (!T) return max;
    let d = max;
    for (let j = 0; j < NEAR_RINGS.length; j++) {
      const r = NEAR_RINGS[j];
      if (r > d) break;                                       // farther rings can't be closer than what we have
      for (let i = 0; i < 12; i++) {
        const a = (i + (j & 1) * .5) * Math.PI / 6, px = E.x + r * Math.cos(a), py = E.y + r * Math.sin(a);   // staggered rings
        if (px < REGION.x0 || px > REGION.x1 || py < REGION.y0 || py > REGION.y1 || px < sec) continue;
        const k = Math.hypot(r, T.heightAt(px, py) - E.z); if (k < d) d = k;
      }
    }
    return d;
  }

  update(dt) {
    this.t += dt;
    const ctx = this.ctx, T = ctx.terrain;
    if (this.root) {
      this.root.advance(dt);
      if (this.root instanceof Blend && this.root.done) this.root = this.root.b;
      this.root.pose(this.raw);
    }
    const R = this.raw, E = this.eye.copy(R.eye);
    this.look.copy(R.look); this.fov = R.fov; this.roll = R.roll;

    // smoothed velocity of the moves (before the guard): sets the guard's margin
    if (dt > 0) {
      if (this.hasPrev) this.vel.lerp(this.dv.subVectors(E, this.prev).divideScalar(dt), 1 - Math.exp(-dt / .2));
      this.prev.copy(E); this.hasPrev = true;
    }

    // terrain guard
    let floorHere = -Infinity;
    if (T) {
      floorHere = this.floorAt(E.x, E.y, 30);
      const w = this.guard ? 1 - THREE.MathUtils.clamp(this.lock, 0, 1) : 0;
      if (dt > 0) {
        // the full margin (grows with speed) is what the smooth follow aims for; only the last ~30 % of it is a
        // hard floor, so the camera is never shoved while it still has room, and never gets near the ground
        const margin = Math.max(3, Math.min(120, .6 * this.vel.length()));
        const need = floorHere > -Infinity ? Math.max(0, floorHere + Math.max(3, .3 * margin) - E.z) * w : 0;
        // The lift follows an ENVELOPE of what is needed. Every requirement (now, remembered from the last few
        // seconds, or seen ahead) counts as a downward parabola centred on its moment, and the envelope is their
        // maximum: the camera starts climbing well before high ground, arrives with the climb spent, and sinks back
        // the same way afterwards. The look-ahead follows the planned path exactly (a dive that levels out as
        // designed is not mistaken for a crash) and the stage too (the ground itself may be about to rise).
        const reqNow = floorHere > -Infinity ? floorHere + margin - E.z : -Infinity;
        const H = this.hT.length;
        this.hT[this.hI] = this.t; this.hR[this.hI] = reqNow; this.hI = (this.hI + 1) % H; this.hN = Math.min(this.hN + 1, H);
        let env = reqNow;
        for (let j = 0; j < this.hN; j++) {
          const age = this.t - this.hT[j];
          if (age <= HIST) { const r = this.hR[j] - ENV_K * age * age; if (r > env) env = r; }
        }
        // (catch: the steady climb that clears the ground coming within CATCH s with 60 % of the margin)
        let catchA = -Infinity;
        if (w > 0 && this.root) {
          const tw = ctx.tw, F = this._fp;
          for (const d of LOOKAHEAD) {
            this.root.poseAt(d, F);
            const sf = tw && tw.peek ? tw.peek(ctx.geo, 'stage', d) : undefined;
            const f = this.floorAt(F.eye.x, F.eye.y, 30, sf);
            if (f > -Infinity) {
              const r = (f + margin - F.eye.z) * (1 - smoother((d - FADE[0]) / (FADE[1] - FADE[0]))) - ENV_K * d * d;
              if (r > env) env = r;
              if (d <= CATCH) catchA = Math.max(catchA, 2 * ((f + .6 * margin - F.eye.z) * w - this.lift - this.liftV * d) / (d * d));
            }
          }
        }
        const target = Math.max(0, env) * w;
        // critically damped follow of the envelope (one stiffness both ways: switching it would kink the motion),
        // unless that would leave the eye too low a moment from now (ground close ahead at speed, or a click that
        // sends the camera somewhere new): then the least steady climb that clears it in time; and never below
        // what is needed right now. The acceleration itself builds up over ~0.1 s (no sudden push at a click).
        const om = 5, cmd = Math.max(om * om * (target - this.lift) - 2 * om * this.liftV, catchA);
        this.liftA += (cmd - this.liftA) * (1 - Math.exp(-dt / .1));
        this.liftV += this.liftA * dt;
        this.lift = Math.max(this.lift + this.liftV * dt, need);
        if (this.lift <= 1e-3 && target <= 0 && cmd <= 0) { this.lift = 0; this.liftV = 0; this.liftA = 0; }
      }
      E.z += this.lift;
    }

    const ex = ctx.env.uExag.value;
    this.cam.position.set(E.x, E.z * ex, -E.y);
    this.cam.up.set(0, 1, 0);
    this.cam.lookAt(this.look.x, this.look.z * ex, -this.look.y);
    if (this.roll) this.cam.rotateZ(THREE.MathUtils.degToRad(this.roll));
    this.cam.fov = this.fov;
    // dynamic near plane (keeps depth precision without log depth): a quarter of the distance to the closest CURRENT
    // ground, measured below the eye and around it (a cliff beside the camera can be much closer than the ground
    // under it, and the plane must never cut into it); using today's ground cut into terrain that stood higher in the past
    const g = floorHere > -Infinity ? floorHere : (T ? -1e5 : 0);
    const alt = Math.max(E.z - Math.max(g, ctx.geo.sea), 1);
    this.cam.near = THREE.MathUtils.clamp(Math.min(alt, this.groundDist(E, alt)) * 0.25, 0.5, 250);
    this.cam.far = 400000;
    this.cam.updateProjectionMatrix();
    if (this.lock > 0 && this.lockProj) {
      const m = this.lockProj(this.cam.near, this.cam.far, this._m).elements, e = this.cam.projectionMatrix.elements;
      for (let i = 0; i < 16; i++) e[i] += (m[i] - e[i]) * Math.min(this.lock, 1);
      this.cam.projectionMatrixInverse.copy(this.cam.projectionMatrix).invert();
    }
  }
}
