// Light snowfall that bridges the slide -> 3D handoff. The flakes fall through a box of air that travels with the
// camera (world-oriented, so they turn with the view) and are projected with the live camera, photo lens included,
// onto a 2D canvas. During the breakout that canvas sits above the office layer, so the snow starts falling in front
// of the photo; once the office layer is gone it drops below the HUD. The same flakes keep falling as the 3D view
// takes over, so the eye has one continuous thing to follow across the switch. Because the box moves with the
// camera, the fast push-off that follows doesn't turn near flakes into flicker; the flurry thins out by then anyway.
// Behind the near flakes falls a screen-space layer of small far flakes (too far away for any parallax, so they
// only follow the view's turns): that layer is what makes it read as snowfall rather than a few drifting specks.
// Driven by engine time only (record mode stays deterministic); randomness from a fixed seed.
import * as THREE from 'three';

const N0 = 4000, BOX = 36;                // near flakes, and the size of the box of air around the camera (world metres)
const NF0 = 1500;                         // far flakes (screen space)
const TAU = Math.PI * 2;

// density: 1 = the full flurry; the low tier passes less (each flake is a canvas draw on the CPU)
export function createSnowfall(stage, camera, density = 1) {
  const N = Math.round(N0 * density), NF = Math.round(NF0 * density);
  const cv = document.createElement('canvas'); cv.width = 1920; cv.height = 1080;
  cv.style.cssText = 'position:absolute;left:0;top:0;width:1920px;height:1080px;pointer-events:none;z-index:35;display:none';
  stage.appendChild(cv);
  const g = cv.getContext('2d');

  // one soft flake sprite, drawn at every size
  const spr = document.createElement('canvas'); spr.width = spr.height = 32;
  const sg = spr.getContext('2d'), grd = sg.createRadialGradient(16, 16, 0, 16, 16, 16);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(.4, 'rgba(244,247,255,.8)'); grd.addColorStop(1, 'rgba(235,242,255,0)');
  sg.fillStyle = grd; sg.fillRect(0, 0, 32, 32);

  let seed = 20261205;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const P = new Float32Array(N * 3), size = new Float32Array(N), fall = new Float32Array(N), ph = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    P[i * 3] = rnd() * BOX; P[i * 3 + 1] = rnd() * BOX; P[i * 3 + 2] = rnd() * BOX;
    size[i] = .012 + rnd() * .02;                        // flake radius, metres (a little large, so it reads on a big screen)
    fall[i] = .75 + rnd() * .6;                          // fall speed, m/s
    ph[i] = rnd() * TAU;
  }
  // far layer: stage px, a depth factor (nearer = bigger, brighter, faster) and a flutter phase
  const FX = new Float32Array(NF), FY = new Float32Array(NF), FD = new Float32Array(NF), FP = new Float32Array(NF);
  for (let i = 0; i < NF; i++) { FX[i] = rnd() * 1960 - 20; FY[i] = rnd() * 1120 - 20; FD[i] = .3 + rnd() * .7; FP[i] = rnd() * TAU; }
  let level = 0, target = 0, rate = 1, t = 0, shown = false, pyaw = null, ppit = 0;
  const v = new THREE.Vector3(), d = new THREE.Vector3(), fw = new THREE.Vector3();

  function setShown(on) { if (on !== shown) { shown = on; cv.style.display = on ? 'block' : 'none'; if (!on) g.clearRect(0, 0, 1920, 1080); } }

  return {
    el: cv,
    // begin snowing (fade in over `fade` s) on top of everything, so it also falls in front of the office photo
    start(fade = .8) { target = 1; rate = 1 / Math.max(fade, .05); cv.style.zIndex = 35; if (!shown) pyaw = null; setShown(true); },
    // once the office layer is gone: let the HUD read over the snow
    below() { cv.style.zIndex = 15; },
    stop(fade = 1.5) { target = 0; rate = 1 / Math.max(fade, .05); },
    get level() { return level; },
    update(dt) {
      if (!shown) return;
      level += Math.sign(target - level) * Math.min(Math.abs(target - level), rate * dt);
      if (level <= 0 && target === 0) { setShown(false); return; }
      t += dt;
      // gentle down-valley breeze with slow gusts (world: x east, y up, z south)
      const wx = .55 + .35 * Math.sin(t * .37), wz = -.18 + .12 * Math.sin(t * .23 + 1.3);
      for (let i = 0; i < N; i++) {
        const s = Math.sin(t * (1.1 + .4 * (i % 7) / 7) + ph[i]) * .35;   // flutter
        P[i * 3] += (wx + s) * dt; P[i * 3 + 1] -= fall[i] * dt; P[i * 3 + 2] += (wz + s * .6) * dt;
      }
      camera.updateMatrixWorld();
      const cp = camera.position, fy = camera.projectionMatrix.elements[5] * 540;   // vertical focal length, stage px
      const fx = camera.projectionMatrix.elements[0] * 960;
      g.clearRect(0, 0, 1920, 1080);
      // far layer first (it lies behind the near flakes). It turns with the view: a turn left moves it right, etc.
      camera.getWorldDirection(fw);
      const yaw = Math.atan2(fw.x, -fw.z), pit = Math.asin(THREE.MathUtils.clamp(fw.y, -1, 1));
      let sx = 0, sy = 0;
      if (pyaw !== null) { let dy = yaw - pyaw; dy -= Math.round(dy / TAU) * TAU; sx = -dy * fx; sy = (pit - ppit) * fy; }
      pyaw = yaw; ppit = pit;
      if (Math.abs(sx) > 400 || Math.abs(sy) > 400) { sx = 0; sy = 0; }          // a cut: just carry on
      for (let i = 0; i < NF; i++) {
        const k = FD[i];
        FX[i] += (wx * 28 + Math.sin(t * 1.3 + FP[i]) * 9) * k * dt + sx;
        FY[i] += (34 + 30 * k) * k * dt + sy;
        FX[i] = ((FX[i] + 20) % 1960 + 1960) % 1960 - 20; FY[i] = ((FY[i] + 20) % 1120 + 1120) % 1120 - 20;
        const rr = (.8 + 1.7 * k) * 2.2;
        g.globalAlpha = level * (.18 + .5 * k);
        g.drawImage(spr, FX[i] - rr, FY[i] - rr, rr * 2, rr * 2);
      }
      for (let i = 0; i < N; i++) {
        // wrap each flake into the box centred on the camera
        const x = cp.x + (((P[i * 3] % BOX) + BOX * 1.5) % BOX) - BOX / 2;
        const y = cp.y + (((P[i * 3 + 1] % BOX) + BOX * 1.5) % BOX) - BOX / 2;
        const z = cp.z + (((P[i * 3 + 2] % BOX) + BOX * 1.5) % BOX) - BOX / 2;
        const dist = d.set(x - cp.x, y - cp.y, z - cp.z).length();
        if (dist < 1.2) continue;
        v.set(x, y, z).project(camera);
        if (v.z > 1 || v.z < -1 || v.x < -1.05 || v.x > 1.05 || v.y < -1.05 || v.y > 1.05) continue;
        const r = size[i] * fy / dist;                       // radius in px
        const a = level * Math.min(1, (dist - 1.2) / 2.5) * (1 - Math.min(1, Math.max(0, (dist - BOX * .32) / (BOX * .18))))
          * Math.min(1, r / .45) * .9;
        if (a < .02) continue;
        const rr = Math.max(r, .45) * 2.2;
        g.globalAlpha = a;
        g.drawImage(spr, (v.x * .5 + .5) * 1920 - rr, (-v.y * .5 + .5) * 1080 - rr, rr * 2, rr * 2);
      }
      g.globalAlpha = 1;
    },
  };
}
