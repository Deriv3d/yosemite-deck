// Cinematic choreography, one beat per slide id. Coordinates are LOCAL metres: [x east, y north, z elevation].
// Every beat: a TIMELAPSE (fast, obvious) that settles into a real-time HOLD that keeps moving while Ez talks.
//
// A slide arrives, flies to its `open` frame and waits there for Ez's click (main.js enterBeat). `open` shows the
// slide's own subject before its timelapse, so the card and the view always agree. `rest` is the drift while it
// waits (default: about 60 m of sway). The click runs enter(), whose flight starts from `open`.
//
// api: geo, env, tw, dir, hud, post, photo, mods, rc, L (landmarks), sched(t, fn), fly(keys, dur, opts),
//      stage(to, dur, ease), ma(to, dur), timelapse(dur, days, speed), labels(list), slide, steps
import { ease } from './engine/state.js';
import { hToV } from './engine/photo.js';

// key: eye p, target t (local metres), fov = HORIZONTAL field of view in degrees (16:9 stage)
const K = (p, t, fov) => ({ p, t, fov: hToV(fov) });
const STILL = { yaw: 0, period: 40, bob: 0 };

// geologic "snap" states: where each beat's timelapse starts (used when jumping to a slide directly)
const BASE = {
  stage: 6, exag: 1, sea: -10000, lake: -10000, ice: 0, forest: 1, snow: .3, volcano: 0, magma: 0, pluton: 0,
  cutaway: 0, tectonics: 0, sediment: 0, exfoliation: 0, waterfalls: 1, rockfall: 0, river: 1, mist: 1,
  timeOfDay: 0.78, timeScale: 1, section: -1e9, clockMa: 0,
};
const S = (o) => ({ ...BASE, ...o });

// Fresh snow and ice under a high sun blow out into a white veil through the bloom. While a beat with `glare: true`
// is up, the bloom catches only real highlights and the exposure dips a little with the daylight. main.js runs this
// every frame whatever slide is up, so the normal grade always eases back, however the slide is left.
const GLARE = { th: 1.6, dip: .2, tau: .9 };
const look = { base: null, w: 0, day: 0, on: false };
const sstep = (a, b, x) => { const u = Math.min(Math.max((x - a) / (b - a), 0), 1); return u * u * (3 - 2 * u); };
export function updateLook(dt, api, beat, snap = false) {
  const p = api.post, env = api.env;
  if (!p) return;
  const want = beat && beat.glare ? 1 : 0;
  if (!want && !look.on) return;                                     // idle: the grade is left alone
  look.base ??= { th: p.bloom.threshold, exp: p.u.uExposure.value };
  const c = env.uSunColor.value, sun = (.3 * c.r + .5 * c.g + .2 * c.b) * Math.max(env.uSunDir.value.y, 0);   // ~1.85 at noon, <.35 by moonlight
  const a = snap ? 1 : 1 - Math.exp(-dt / GLARE.tau);
  look.w += (want - look.w) * a; look.day += (sstep(.5, 1.6, sun) - look.day) * a;
  look.on = want > 0 || look.w > 1e-3;
  const w = look.on ? look.w : 0, B = look.base;
  p.bloom.threshold = B.th + (GLARE.th - B.th) * w;
  p.u.uExposure.value = B.exp * (1 - GLARE.dip * look.day * w);
}

// the glacier slide's first label, shown again with the second (its two steps)
const PLUCK = { p: [2700, 1300, 1800], kind: 'd', title: 'Plucking & abrasion', sub: 'Ice tears out blocks and grinds the walls', delay: 0 };
export const BEATS = {
  // ------------------------------------------------------------------ 3: one rock of each type
  flyover: {
    // snow 1 and dawn twilight (sun 2.35 deg down, behind Half Dome): the photo's moment, as tools/photo_match.js's
    // PHOTO_STATE has it (change the two together)
    kicker: 'THREE ROCK TYPES', snap: S({ snow: 1, timeOfDay: 0.19 }), cam0: 'photo',
    open: 'photo',                      // after the breakout it is already there; back here, the 3D Tunnel View at dawn
    // After the breakout the full-frame photo cross-fades into the identical 3D still (the snowy Tunnel View at dawn)
    // and holds there, under the photo's lens lock, while Ez talks. The click flies to the igneous stop.
    // (Back and jump arrivals already come in with the photo eased out.)
    arrive(api) {
      if (api.env.uPhotoMix.value > 0) {
        api.tw.to(api.env.uPhotoMix, { value: 0 }, 3, ease.inOut, 0.8);
        api.tw.to(api.env.uTonemap, { value: 1 }, 3, ease.inOut, 0.8);
      }
    },
    steps: [14, 12, 14],                // record-mode seconds per step (Ez can also click through)
    enter(api) {
      const { L } = api;
      // once the photo has dissolved, the sun slowly comes up over the three stops
      const t0 = 0.19 + Math.round(api.geo.timeOfDay - 0.19);            // where the snap puts (or eases) the clock
      api.tw.to(api.geo, { timeOfDay: t0 + .045 }, 34, ease.inOutSine, 5.5);
      // a click before the arrival's cross-fade has finished: finish it as the camera pushes off
      if (api.env.uPhotoMix.value > 0) {
        api.tw.to(api.env.uPhotoMix, { value: 0 }, 2, ease.inOut);
        api.tw.to(api.env.uTonemap, { value: 1 }, 2, ease.inOut);
      }
      api.tw.to(api.dir, { lock: 0 }, 2.5, ease.inOut, 0.2);
      api.hud.clock(false);
      this.step(api, 0);
    },
    step(api, i) {
      const { L } = api;
      const s = api.slide;
      const list = s.cues || s.bullets, per = s.cues ? 1 : 2;              // cues: one line per rock; bullets: line + detail
      api.hud.bullets(list.slice(0, per * (i + 1)), i ? 0.4 : 2.2, 0.35, per * i);
      if (i === 0) {
        api.fly([
          K([-700, 120, 1420], [2150, 1250, 1720], 52),
          K([600, 380, 1560], [2280, 1350, 1780], 50),
          K([650, 420, 1560], [2280, 1380, 1780], 46),
        ], 11, { hold: { yaw: 3, period: 30, bob: .004 } });             // 3 deg at 1.9 km: ~100 m of sway
        api.labels([{ p: [2290, 1380, 1760], kind: 'ig', title: 'IGNEOUS · El Capitan Granite', sub: 'Intrusive · phaneritic (big crystals) · felsic', delay: 7.5 }]);
      } else if (i === 1) {
        // up the middle of the valley (clear of El Cap's talus) to an open flat of river sand and silt beside the
        // Merced, seen from ~80 m up so no trees stand between the camera and the label point
        api.fly([
          K([2600, 700, 1480], [5200, 1700, 1250], 50),
          K([5000, 1600, 1360], [6150, 2450, 1212], 50),
          K([5780, 2120, 1290], [6120, 2500, 1210], 50),
        ], 8, { hold: { yaw: 6, period: 30, bob: .004 } });
        api.labels([{ p: [6000, 2339, 1211], kind: 'sed', title: 'SEDIMENTARY · valley-floor sand & silt', sub: 'Weathered granite grains → sandstone / siltstone if buried and cemented', delay: 5.5 }]);
      } else {
        api.fly([
          K([9000, 3500, 3200], [16000, 7000, 2600], 55),
          K([24000, 10500, 5200], [36000, 17500, 3600], 50),
          K([35600, 15700, 4550], [39406, 19312, 3800], 44),
        ], 12, { hold: { yaw: 1.1, period: 30, bob: .002 } });           // 1.1 deg at 5.2 km: ~100 m of sway
        api.tw.to(api.geo, { snow: 0 }, 7, ease.inOut, 3);       // summer at Mount Dana, so the rock shows
        api.labels([{ p: [39406, 19312, 3965], kind: 'met', title: 'METAMORPHIC · Mount Dana', sub: 'Old volcanic rock changed by heat & pressure (a roof pendant)', delay: 9.5 }]);
      }
    },
  },

  // ------------------------------------------------------------------ 4: rock cycle (2D, on black)
  rockcycle: {
    kicker: 'ROCK CYCLE', snap: S({}), cam0: 'tunnel', noCard: true,
    // arriving fades to black and waits there; the click draws the cycle in
    arrive(api) {
      api.hud.clearBullets(); api.labels([]); api.hud.hideCard();
      api.post.u.uFadeColor.value.set(0, 0, 0);
      api.tw.to(api.post.u.uFade, { value: 1 }, 1.4, ease.inOut);
    },
    enter(api) {
      const wait = 1.4 * (1 - api.post.u.uFade.value);                   // what is left of the fade to black
      // behind the cycle the camera rests on the Tunnel View under the photo's lock, as today waits (unlocked, the
      // guard lifts the eye into the trees, and a jump away from here would start among them)
      api.sched(wait, () => {
        api.rc.setVisible(true); api.rc.start();
        api.dir.lockProj = api.photo.stageProj; api.dir.lock = 1; api.dir.cut(api.shot('tunnel'), STILL);
      });
    },
    exit(api) { api.rc.setVisible(false); },
  },

  // ------------------------------------------------------------------ 5: back to the valley today
  today: {
    kicker: 'TODAY', snap: S({}), cam0: 'tunnel', open: 'tunnel',
    // In from the rock cycle, which ends on black: arriving fades up on the Tunnel View; any other way in flies
    // there. It waits still, under the photo's lens lock: the eye stands in forest, and a sway swung it into the
    // trees beside the sight line. The click eases the lock off and pushes in.
    arrive(api) {
      api.rc.setVisible(false);
      if (api.post.u.uFade.value > .5) {
        api.post.u.uFadeColor.value.set(0, 0, 0); api.post.u.uFade.value = 1;
        api.tw.to(api.post.u.uFade, { value: 0 }, 2.2, ease.inOut, 0.2);
        api.dir.lockProj = api.photo.stageProj; api.dir.lock = 1;
        api.dir.cut(api.shot('tunnel'), STILL);
      }
    },
    enter(api) {
      const { L } = api;
      api.tw.to(api.post.u.uFade, { value: 0 }, 1.2, ease.inOut);       // (a click before the fade-up ended)
      api.tw.to(api.dir, { lock: 0 }, 2.5, ease.inOut, 0.2);
      api.fly([K([-860, 130, 1395], [2600, 1200, 1500], 48)], 20, { ease: ease.linear, hold: { yaw: 1.6, period: 40, bob: .002 } });   // ~100 m of sway
      api.labels([
        { p: L.ElCapNose, kind: '', title: 'El Capitan', sub: 'Sheer granite cliff', delay: 2.0 },
        { p: L.HalfDome, kind: '', title: 'Half Dome', sub: 'Rounded top, one sheer face', delay: 2.6 },
        { p: [L.BridalveilFall[0], L.BridalveilFall[1], 1500], kind: '', title: 'Bridalveil Fall', sub: 'Drops from a hanging valley', delay: 3.2 },
        { p: [3600, 1500, 1230], kind: '', title: 'U-shaped valley', sub: 'Steep walls, flat floor', delay: 3.8 },
        { p: [1900, 1380, 1335], kind: '', title: 'Talus', sub: 'Broken rock at the cliff base', delay: 4.4 },
      ]);
    },
  },

  // ------------------------------------------------------------------ 6: rewind 500 million years
  rewind: {
    kicker: 'REWIND', snap: S({}), cam0: 'tunnel',
    open: K([-2500, -1800, 2600], [5000, 1500, 1500], 50),            // today's valley, from up over its west end
    bare: true,                  // no card, cues or chips: only the clock (million years ago) and the timeline
    enter(api) {
      const g = api.geo, tw = api.tw;
      api.labels([]);
      api.hud.clock(true, 0);
      // the valley un-happens, newest first
      tw.to(g, { forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0 }, 1.6, ease.inOut, 0.2);
      tw.to(g, { stage: 5 }, 1.8, ease.inOut, 1.0);                                    // sediment removed
      // Lake Yosemite comes back as the sediment drains out from under it (the water module fades it in below stage 6),
      // then drains before the ice returns. 1190 m is under today's lowest floor; 1090 m is under the bare glacial floor.
      tw.call(() => { g.lake = 1190; }, 0.9); tw.to(g, { lake: 1222 }, 1.4, ease.inOut, 1.0);
      tw.to(g, { lake: 1090 }, 1.0, ease.inOut, 2.8); tw.call(() => { g.lake = -10000; }, 3.85);
      tw.to(g, { ice: 1 }, 1.4, ease.inOut, 3.0); tw.to(g, { stage: 4 }, 2.0, ease.inOut, 3.6);   // glaciers un-carve
      tw.to(g, { ice: 0 }, 1.2, ease.inOut, 5.4);
      tw.to(g, { stage: 3 }, 1.8, ease.inOut, 6.2);                                    // river canyon fills
      tw.to(g, { stage: 2, exag: 1.6 }, 2.0, ease.inOut, 8.0);                         // range un-tilts
      tw.to(g, { stage: 1, volcano: .6 }, 2.0, ease.inOut, 10.0);                      // granite re-buried, volcanoes return
      tw.to(g, { stage: 0, volcano: 0, sea: 0 }, 2.0, ease.inOut, 12.0);               // under the sea
      tw.to(g, { timeOfDay: g.timeOfDay - 12 }, 14, ease.inOutSine, 0);               // sun spins backward
      tw.to(g, { timeScale: -30 }, 1, ease.inOut, 0); tw.to(g, { timeScale: 1 }, 1.5, ease.inOut, 13);
      tw.to(g, { clockMa: 0.015 }, 2.5, ease.inOut, 0.5); tw.to(g, { clockMa: 2.6 }, 2.5, ease.inOut, 3.0);
      tw.to(g, { clockMa: 15 }, 2.5, ease.inOut, 6.0); tw.to(g, { clockMa: 85 }, 2.0, ease.inOut, 8.5);
      tw.to(g, { clockMa: 220 }, 2.0, ease.inOut, 10.5); tw.to(g, { clockMa: 500 }, 2.0, ease.inOut, 12.5);
      api.fly([                                                         // from `open`, up and away as time runs back
        K([-14000, -24000, 16000], [10000, 4000, 800], 45),
        K([-22000, -46000, 21000], [12000, 4000, -400], 42),
      ], 14, { hold: { yaw: 3, period: 50, bob: .002 } });
    },
  },

  // ------------------------------------------------------------------ 7: ancient seafloor
  seafloor: {
    kicker: '500 MA', snap: S({ stage: 0, sea: 0, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1.6, clockMa: 500 }), cam0: [[-22000, -46000, 21000], [12000, 4000, -400]],
    open: K([-22000, -46000, 21000], [12000, 4000, -400], 42),        // = where the rewind ends: the open sea from high up
    rest: { yaw: 3, period: 50, bob: .002 },
    enter(api) {
      const g = api.geo; api.hud.clock(true);
      api.tw.to(g, { clockMa: 400 }, 18, ease.linear, 1);
      api.tw.to(g, { sediment: 1 }, 12, ease.inOutSine, 2.5);
      api.tw.to(g, { timeScale: 12 }, 1.5, ease.inOut, 2.5); api.tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 13);
      api.fly([
        K([2000, -6000, 400], [8000, 3000, -700], 55),
        K([5600, 600, -430], [7600, 3000, -650], 58),                  // ~220 m above the sandy floor, looking down at it
      ], 9, { hold: { yaw: 1.8, period: 36, bob: .004 } });            // 1.8 deg at 3.1 km: ~100 m of sway, a 12 m bob
      api.labels([{ p: [7600, 3000, -640], kind: 'c', title: 'Layers of sand & lime mud', sub: 'Deposition → sandstone, limestone', delay: 7 }]);
    },
  },

  // ------------------------------------------------------------------ 8: subduction + volcanic arc
  subduction: {
    kicker: '220 MA', snap: S({ stage: 0, sea: 0, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1.6, sediment: 1, clockMa: 400 }), cam0: [[5600, 600, -430], [7600, 3000, -650]],
    // up out of the seafloor's water to look over the sea where the arc will rise (the click pulls back to the block)
    open: K([-6000, -30000, 4000], [6000, 0, -2000], 50),
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { clockMa: 220 }, 3, ease.inOut, 0.3);
      tw.to(g, { tectonics: 1, cutaway: 1 }, 2.5, ease.inOut, 1.0);
      tw.to(g, { stage: 1 }, 11, ease.inOut, 3.0);                                     // land rises out of the sea, cones grow
      tw.to(g, { volcano: 1 }, 4, ease.inOut, 9.0);
      tw.to(g, { timeScale: 15 }, 1.5, ease.inOut, 3); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 13);
      api.fly([
        K([-35000, -240000, 19000], [-35000, -18000, -24500], 52),    // whole block diagram: trench, slab, arc (cone in frame)
      ], 6, { hold: { yaw: 4, period: 40, bob: .003 } });
      api.sched(6.5, () => api.labels([
        { p: [-64000, -18000, -20500], kind: '', title: 'Farallon Plate (oceanic)', sub: 'Moving east, sinking', delay: 0 },
        { p: [20000, -18000, -14000], kind: '', title: 'North American Plate', sub: 'Continental crust', delay: .5 },
        { p: [-45000, -18000, -45000], kind: '', title: 'Subduction', sub: 'Ocean–continent convergent boundary', delay: 1.0 },
        { p: [2500, 13000, 4200], kind: 'c', title: 'Composite volcano (stratovolcano)', sub: 'Tall, steep, explosive · andesite', delay: 4.5 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 9: plutons build a batholith
  batholith: {
    kicker: '105–85 MA', snap: S({ stage: 1, sea: 0, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1.6, sediment: 1, tectonics: 1, cutaway: 1, volcano: 1, clockMa: 220 }),
    cam0: [[-35000, -240000, 19000], [-35000, -18000, -28000]],
    open: K([-35000, -240000, 19000], [-35000, -18000, -24500], 52),  // = where subduction ends: the block diagram
    rest: { yaw: 4, period: 40, bob: .003 },
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { clockMa: 105 }, 3, ease.inOut, 0.3); tw.to(g, { clockMa: 85 }, 12, ease.inOut, 4);
      tw.to(g, { tectonics: 0.35 }, 3, ease.inOut, 0.5);
      tw.to(g, { magma: 1 }, 6, ease.inOut, 1.5);                                      // magma bodies rise
      tw.to(g, { pluton: 1 }, 10, ease.inOutSine, 7);                                  // ... and cool into granite
      tw.to(g, { stage: 1.3 }, 14, ease.linear, 2);                                    // volcanoes already wearing down
      tw.to(g, { timeScale: 15 }, 1.5, ease.inOut, 1.5); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 16);
      api.fly([K([14000, -84000, 6500], [14000, -18000, -3600], 48)], 7, { hold: { yaw: 5, period: 40, bob: .003 } });   // whole arc: cones, plutons, aureole
      api.sched(4, () => api.labels([
        { p: [12000, -18000, -6500], kind: 'c', title: 'Plutons', sub: 'Magma cooling slowly miles underground', delay: 0 },
        { p: [30000, -18000, -9000], kind: 'c', title: 'Sierra Nevada Batholith', sub: 'Many plutons merged together', delay: 6 },
        { p: [16000, -18000, 2300], kind: 'c', title: 'Contact metamorphism', sub: 'Surrounding rock baked by the heat', delay: 9 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 10: erosion unroofs the batholith
  unroofing: {
    kicker: '85–15 MA', snap: S({ stage: 1.3, sea: 0, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1.6, sediment: 1, tectonics: .35, cutaway: 1, volcano: 1, magma: 1, pluton: 1, clockMa: 85 }),
    cam0: [[14000, -84000, 6500], [14000, -18000, -3600]],
    open: K([14000, -84000, 6500], [14000, -18000, -3600], 48),        // = where the batholith ends: the whole arc
    rest: { yaw: 5, period: 40, bob: .003 },
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { tectonics: 0, magma: 0, volcano: 0, sea: -10000 }, 3, ease.inOut, 0.5);
      tw.to(g, { stage: 2 }, 12, ease.inOut, 1.5);
      tw.to(g, { clockMa: 15 }, 12, ease.inOut, 1.5);
      tw.to(g, { timeOfDay: g.timeOfDay + 5 }, 13, ease.inOutSine, 1.0);
      tw.to(g, { timeScale: 20 }, 1.5, ease.inOut, 1.5); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 13.5);
      api.fly([K([-34000, -62000, 15000], [12000, -4000, -1500], 48)], 9, { hold: { yaw: 4, period: 44, bob: .002 } });
      api.sched(12, () => api.labels([{ p: [11463, 2945, 1900], kind: 'd', title: 'Granite exposed', sub: 'Overlying rock weathered & eroded away', delay: 0 }]));
    },
  },

  // ------------------------------------------------------------------ 11: exfoliation & weathering
  exfoliation: {
    kicker: 'WEATHERING', snap: S({ stage: 2, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1.6, cutaway: 1, clockMa: 15 }),
    cam0: [[-34000, -62000, 15000], [12000, -4000, -1500]],
    // in toward the bare dome that will become Half Dome (the click closes in as the sheets peel)
    open: (api) => { const hd = api.terrain.field(2, 11463, 2945); return K([4000, -3000, hd + 3500], [11463, 2945, hd + 300], 45); },
    enter(api) {
      const g = api.geo, tw = api.tw;
      const hd = api.terrain.field(2, 11463, 2945);
      tw.to(g, { cutaway: 0, exag: 1 }, 3, ease.inOut, 0.5);
      tw.to(g, { exfoliation: 1 }, 12, ease.inOutSine, 4);
      tw.to(g, { timeScale: 10 }, 1.5, ease.inOut, 4); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 15);
      api.fly([
        K([10050, 1650, hd + 480], [11463, 2945, hd + 260], 48),
      ], 7, { hold: { yaw: 3, period: 30, bob: .004 } });              // 3 deg at 1.9 km: ~100 m of sway
      api.sched(8, () => api.labels([
        { p: [11463, 2945, hd + 370], kind: 'd', title: 'Exfoliation', sub: 'Curved sheets peel off → rounded dome', delay: 0 },
        { p: [11100, 2700, hd + 150], kind: 'd', title: 'Frost wedging', sub: 'Water freezes in cracks and widens them', delay: 4 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 12: uplift & westward tilt
  uplift: {
    kicker: '20–10 MA', snap: S({ stage: 2, forest: 0, snow: 0, river: 0, waterfalls: 0, mist: 0, exag: 1, exfoliation: 1, clockMa: 15 }),
    cam0: [[10050, 1650, 2008], [11463, 2945, 1788]],   // = where exfoliation ends
    open: K([20000, -108000, 17000], [20000, -18000, -1500], 52),      // the whole range from far south: it tilts on the click
    rest: { yaw: 3, period: 40, bob: .003 },
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { exag: 1.8, cutaway: 1 }, 3, ease.inOut, 0.5);
      tw.to(g, { stage: 3 }, 12, ease.inOut, 3.5);
      tw.to(g, { forest: .5, snow: .4 }, 8, ease.inOut, 8);
      tw.to(g, { clockMa: 10 }, 12, ease.inOut, 3.5);
      tw.to(g, { timeOfDay: g.timeOfDay + 4 }, 12, ease.inOutSine, 3.5);
      tw.to(g, { timeScale: 15 }, 1.5, ease.inOut, 3.5); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 14);
      // (the camera waits at `open` already: no flight)
      api.sched(9, () => api.labels([
        { p: [51000, -18000, 1500], kind: 'c', title: 'Fault system (east side)', sub: 'Range lifted along the fault', delay: 0 },
        { p: [6000, 6000, 2308], kind: 'c', title: 'Block tilts west', sub: 'Steeper rivers flow faster', delay: 2.5 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 13: river cuts a V
  river: {
    kicker: 'STREAM EROSION', snap: S({ stage: 3, forest: .5, snow: .4, river: 1, waterfalls: 0, mist: 0, exag: 1.8, cutaway: 1, section: 2600, clockMa: 10 }),
    cam0: [[20000, -108000, 17000], [20000, -18000, -1500]],
    open: K([-4000, -3500, 4200], [3000, 1200, 1700], 48),            // above the river's young canyon (it deepens on the click)
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { exag: 1, cutaway: 0 }, 3, ease.inOut, 0.2);
      tw.to(g, { stage: 4 }, 11, ease.inOut, 4.0);
      tw.to(g, { clockMa: 3 }, 11, ease.inOut, 4.0);
      tw.to(g, { timeOfDay: g.timeOfDay + 4 }, 11, ease.inOutSine, 4.0);
      tw.to(g, { timeScale: 25 }, 1.5, ease.inOut, 4); tw.to(g, { timeScale: 1 }, 3, ease.inOut, 14);
      api.fly([
        K([-1800, 300, 2900], [4500, 1700, 1500], 46),
      ], 5, { hold: { yaw: .9, period: 34, bob: .002 } });             // 0.9 deg at 6.5 km: ~100 m of sway
      api.sched(9, () => api.labels([
        { p: [2600, 1000, 1500], kind: 'd', title: 'V-shaped canyon', sub: 'Downcutting by the Merced River', delay: 0 },
        { p: [6000, 2500, 1500], kind: 'c', title: 'Sediment dropped downstream', sub: 'Where the water slows', delay: 3 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 14: glaciers carve a U, melt on Ez's click
  glaciers: {
    kicker: 'GLACIAL EROSION', snap: S({ stage: 4, forest: .5, snow: .4, river: 1, waterfalls: 0, mist: 0, section: 2600, clockMa: 3 }),
    cam0: [[-1800, 300, 2900], [4500, 1700, 1500]],   // = where the river ends
    // up high and south of the cut, so the ice winding up-valley shows above the cross-section's walls
    open: K([-1500, -1500, 3800], [4500, 1600, 1500], 50),
    rest: { yaw: .85, period: 30, bob: .002 },                         // 0.85 deg at 6.8 km: ~100 m of sway
    glare: true,                                       // white ice at noon: see updateLook
    steps: [14, 9],                                    // 0: the ice fills the V and carves the U, and stays; 1 (click): it melts
    keepBullets: true,                                 // the cues show all at once, as on the other slides (not per step)
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { clockMa: 2.6 }, 1, ease.inOut, 0); tw.to(g, { clockMa: 0.03 }, 10, ease.inOut, 1);
      tw.to(g, { snow: 1 }, 2, ease.inOut, .5);
      tw.to(g, { ice: 1 }, 3.0, ease.inOut, 1.0);
      tw.to(g, { stage: 5 }, 6.5, ease.inOut, 3.5);
      tw.to(g, { timeOfDay: g.timeOfDay + 2 }, 10, ease.inOutSine, 0);
      tw.to(g, { timeScale: 20 }, 1, ease.inOut, 0); tw.to(g, { timeScale: 1 }, 2, ease.inOut, 9.5);
      api.sched(7, () => api.labels([PLUCK]));
    },
    step(api, i) {
      if (i !== 1) return;                             // the melt, when Ez clicks
      const g = api.geo, tw = api.tw;
      tw.to(g, { ice: 0 }, 3.0, ease.inOut, 0);
      tw.to(g, { clockMa: 0.018 }, 3, ease.inOut, 0);
      tw.to(g, { timeOfDay: g.timeOfDay + 1 }, 4, ease.inOutSine, 0);
      tw.to(g, { timeScale: 20 }, .8, ease.inOut, 0); tw.to(g, { timeScale: 1 }, 2, ease.inOut, 3);
      api.labels([PLUCK, { p: [3300, 1150, 1240], kind: 'c', title: 'Moraine deposits', sub: 'Rock dropped as the ice melts back', delay: 1.5 }]);
    },
  },

  // ------------------------------------------------------------------ 15: hanging valleys & Bridalveil Fall
  // late-afternoon light: at sunset the north-facing cliff and the valley above it sit in shadow
  hanging: {
    kicker: 'HANGING VALLEYS', snap: S({ stage: 5, forest: .5, snow: .6, river: 1, waterfalls: 0, mist: .3, clockMa: 0.018, timeOfDay: 0.72 }),
    cam0: [[-1500, -1500, 3800], [4500, 1600, 1500]],   // = where glaciers end
    // down at the valley's west end, high enough to see over the fall's lip into the side valley it drains
    // (2.7 deg at the 2.2 km to the look point is ~100 m of sway)
    open: K([-300, 1100, 2100], [1300, -350, 1450], 55),
    rest: { yaw: 2.7, period: 36, bob: .002 },
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { ice: 0, stage: 5 }, 1.5, ease.inOut);
      tw.to(g, { waterfalls: 1, mist: .6 }, 4, ease.inOut, 2);
      tw.to(g, { clockMa: 0.016 }, 8, ease.inOut, 0);
      api.labels([
        { p: [1396, -31, 1480], kind: '', title: 'Bridalveil Fall', sub: 'Drops 620 ft to the main valley floor', delay: 5 },
        { p: [2050, -1100, 1690], kind: 'd', title: 'Hanging valley', sub: 'Its smaller glacier cut less deep', delay: 7.5 },
      ]);
    },
  },

  // ------------------------------------------------------------------ 16: Half Dome
  halfdome: {
    kicker: 'HALF DOME', snap: S({ stage: 5, forest: .5, snow: .6, river: 1, waterfalls: 1, mist: .6, clockMa: 0.016, timeOfDay: 0.72 }),
    cam0: [[-300, 1100, 2100], [1300, -350, 1450]],     // = where hanging ends
    open: K([4200, 900, 2100], [9000, 2500, 1900], 50),                // up the middle of the valley
    enter(api) {
      const g = api.geo, tw = api.tw, L = api.L;
      const t0 = 0.72 + Math.round(g.timeOfDay - 0.72);                 // where the snap is easing the clock to
      tw.to(g, { timeOfDay: t0 + .065 }, 10, ease.inOutSine, 1);         // the light turns gold as Half Dome comes up
      // Half Dome in profile. 1.6 deg at the 3.6 km to the look point is ~100 m of sway
      api.fly([K([8000, 1900, 2450], [11463, 2945, 2350], 46)], 8, { hold: { yaw: 1.6, period: 34, bob: .003 } });
      api.labels([
        { p: L.HalfDome, kind: 'd', title: 'Half Dome', sub: 'Face steepened by glaciers · top rounded by exfoliation', delay: 8 },
      ]);
    },
  },

  // ------------------------------------------------------------------ 17: Lake Yosemite fills in
  lake: {
    kicker: '15,000 YEARS AGO', snap: S({ stage: 5, forest: .5, snow: .6, river: 1, waterfalls: 1, mist: .6, clockMa: 0.016 }),
    cam0: [[8000, 1900, 2450], [11463, 2945, 2350]],   // = where halfdome ends
    // high over the west end, looking down the whole (still empty) basin with Half Dome beyond.
    // The drift stays small (the look point is ~4.4 km off, so 1.5 deg is ~115 m of sway).
    open: K([3500, 1200, 2400], [7500, 2700, 1225], 62),
    rest: { yaw: 1.5, period: 40, bob: .0015 },
    enter(api) {
      const g = api.geo, tw = api.tw;
      api.sched(0, () => { g.lake = 1090; }); tw.to(g, { lake: 1222 }, 3.5, ease.out, 0.3);    // rises from under the deepest floor
      tw.to(g, { stage: 6 }, 11, ease.inOut, 3.5);
      tw.to(g, { lake: -10000 }, .01, ease.linear, 14.6);
      tw.to(g, { forest: 1, snow: .3 }, 6, ease.inOut, 10);
      tw.to(g, { clockMa: 0 }, 12, ease.inOut, 3);
      tw.to(g, { timeOfDay: g.timeOfDay + 3 }, 11, ease.inOutSine, 3.5);
      tw.to(g, { timeScale: 20 }, 1.5, ease.inOut, 3.5); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 13);
      // (the camera waits at `open` already: no flight)
      api.sched(3, () => api.labels([{ p: [7000, 2600, 1225], kind: 'c', title: 'Lake Yosemite', sub: 'Dammed by the moraine, filled with sand & silt', delay: 0 }]));
      api.sched(15, () => api.labels([{ p: [7000, 2600, 1215], kind: 'c', title: 'Flat valley floor', sub: 'Up to ~300 ft of lake sediment', delay: 0 }]));
    },
  },

  // ------------------------------------------------------------------ 18: rockfall & talus
  rockfall: {
    kicker: 'TODAY', snap: S({}), cam0: [[3500, 1200, 2400], [7500, 2700, 1225]],   // = where the lake ends
    open: K([3200, 900, 1450], [2400, 1450, 1900], 50),               // down on the floor, facing the north wall
    enter(api) {
      const g = api.geo, tw = api.tw;
      tw.to(g, { rockfall: 1 }, 1, ease.inOut, 2);
      tw.to(g, { timeScale: 12 }, 1.5, ease.inOut, 2); tw.to(g, { timeScale: 1 }, 2.5, ease.inOut, 13);
      tw.to(g, { timeOfDay: g.timeOfDay + 3 }, 12, ease.inOutSine, 2);
      api.fly([
        K([2750, 820, 1290], [2251, 1532, 1523], 65),            // wall base + talus, both right of the bullet panel
      ], 6, { hold: { yaw: 5, period: 30, bob: .004 } });
      api.sched(6, () => api.labels([
        { p: [2430, 1430, 1700], kind: 'd', title: 'Rockfall', sub: 'Mass wasting · >1,000 recorded in 150 years', delay: 0 },
        { p: [2440, 1330, 1322], kind: 'c', title: 'Talus', sub: 'Fallen rock piling up at the base', delay: 3 },
      ]));
    },
  },

  // ------------------------------------------------------------------ 19: back to the photo, annotated
  annotated: {
    kicker: 'READING THE LANDSCAPE', snap: S({ snow: 1 }), cam0: 'tunnel',
    open: 'tunnel',                     // the 3D Tunnel View; the click brings the dawn over the snowscape
    // The slide rests on the snow-covered 3D valley (Ez asked to end on the snowscape, not the photo). The snow
    // settles in over the arrival flight rather than the snap's 0.9 s.
    arrive(api) { api.tw.to(api.geo, { snow: 1 }, 4, ease.inOut); },
    enter(api) {
      const L = api.L;
      api.hud.clock(false);
      api.dir.lockProj = api.photo.stageProj;
      api.fly([api.shot('photo')], 9, { hold: STILL });
      api.tw.to(api.geo, { snow: 1 }, 2, ease.inOut);                    // (already full, unless clicked mid-arrival)
      // the photo's dawn twilight (0.19): dusk -> night -> dawn on the way home, over the 3D snowscape
      const t0 = 0.78 + Math.round(api.geo.timeOfDay - 0.78);            // where the snap eases the clock to
      api.tw.to(api.geo, { timeOfDay: Math.ceil(t0 - 0.19) + 0.19 }, 6.4, ease.inOutSine, 1);
      api.tw.to(api.dir, { lock: 1 }, 1.6, ease.inOut, 7.6);
      api.labels([
        { p: L.ElCapNose, kind: 'c', title: 'El Capitan', sub: 'C: granite intrusion · D: glacial erosion', delay: 7.5 },
        { p: L.HalfDome, kind: 'd', title: 'Half Dome', sub: 'D: glacial erosion, exfoliation', delay: 8.3 },
        { p: [1396, -31, 1430], kind: 'd', title: 'Bridalveil Fall', sub: 'D: glacial erosion (hanging valley)', delay: 9.1 },
        { p: [2142, 159, 1650], kind: 'c', title: 'Cathedral Rocks', sub: 'C: granite intrusion, uplift', delay: 9.9 },
        { p: [700, 1150, 1450], kind: 'd', title: 'Talus slope', sub: 'D: mass wasting · C: talus builds up', delay: 10.7 },
        { p: [3600, 1500, 1215], kind: 'c', title: 'Flat valley floor', sub: 'C: lake sediment deposition', delay: 11.5 },
        { p: [5200, 2000, 1500], kind: 'd', title: 'U-shaped valley', sub: 'D: glacial erosion', delay: 12.3 },
      ]);
    },
  },

  // ------------------------------------------------------------------ 20: references
  refs: {
    kicker: 'REFERENCES', snap: S({ timeOfDay: 0.19, snow: 1 }), cam0: 'tunnel',   // the photo's dawn, carried on
    // waits on the Tunnel View under the photo's lock (unlocked there, the guard lifts the eye into the trees)
    open: 'tunnel',
    enter(api) {
      api.labels([]);
      api.tw.to(api.env.uPhotoMix, { value: 0 }, 3, ease.inOut);
      api.tw.to(api.env.uTonemap, { value: 1 }, 3, ease.inOut);
      api.fly([K([-1200, -400, 3200], [6000, 1500, 1500], 44)], 30, { ease: ease.inOutSine });
      // sunrise under the fade to white. Relative to the snap: the clock has run up whole days by now, and an
      // absolute target would spin it back through all of them
      api.tw.to(api.geo, { timeOfDay: 0.23 + Math.round(api.geo.timeOfDay - 0.19) }, 20, ease.inOutSine, 0.9);
      api.tw.to(api.dir, { lock: 0 }, 2, ease.inOut);
      api.sched(6, () => { api.post.u.uFadeColor.value.set(1, 1, 1); api.tw.to(api.post.u.uFade, { value: 1 }, 3, ease.inOut); api.hud.paper(true); });
    },
  },
};
