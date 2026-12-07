// HUD overlay (DOM, 1920x1080 stage coords): title card, era clock + geologic timeline, bullet panel,
// constructive/destructive process chips, and 3D-anchored landmark labels.
//
// Labels never overlap the rest of the HUD or each other. Every frame, update() places them in priority order,
// earlier `delay` first:
// - The dot stays on its target. The card takes the first placement that fits: above-right, above-left, the same
//   two with longer stems, then below. A placement fits when the card is inside the stage with a margin and
//   clear of the fixed HUD (title card, panel, chips, clock, timeline, CSLO tag), of the labels already placed,
//   and of the dots of the labels still to come (those give way only when nothing else fits). It is tested where
//   the label is now and where its screen motion takes it LOOK seconds later, so a card moves before it touches.
// - Hysteresis: a card keeps its placement while that still fits with smaller margins, and goes back to a
//   preferred one only after it has stayed free for RETURN seconds.
// - Moves are CSS transitions (index.html) on the card offset and the stem length. Going between above and
//   below would sweep the card across its own dot, so that change fades out, snaps and fades back in.
// - A label with no room, or whose dot is covered, off the stage or behind the camera, fades out. It fades back
//   in once it has had room for SHOW seconds.
// - Card sizes are measured once per label set (after fonts load) and the fixed HUD only when it changes, so
//   nothing is measured per frame.
import * as THREE from 'three';

const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };

// timeline marks (Ma) on a log-ish scale
const MARKS = [[500, '500'], [220, '220'], [100, '100'], [65, '65'], [20, '20'], [2.6, '2.6'], [0.015, '0.015'], [0, 'Today']];
const tpos = (ma) => { const x = Math.log10(1 + ma * 10) / Math.log10(1 + 5000); return 1 - x; };

// label placement
const W = 1920, H = 1080;
const PAD = 24, PAD_KEEP = 12;      // card to stage edge (px): to take a placement / to keep it
const GAP = 12, GAP_KEEP = 4;       // card to any other HUD element (px): to take a placement / to keep it
const DOT_PAD = 10, DOT_GAP = 4;    // a shown label's dot must stay this far inside the stage and from the fixed HUD,
const DOT_PAD_IN = 18, DOT_GAP_IN = 10;   // and a hidden label's dot this far before the label comes back
const LOOK = 0.4, LOOK_MAX = 120;   // look-ahead along the label's screen motion: seconds, and a cap in px
const MOVE = 0.6, FADE = 0.35;      // seconds: the .h-pin transitions in index.html
const RETURN = 1.5, SHOW = 0.4;     // seconds a preferred placement must stay free before the card goes back to it,
                                    // and a hidden label must have room before it fades back in
const PLACES = [];                  // in order of preference
for (const below of [false, true]) for (const stem of [74, 134, 194]) for (const left of [false, true]) PLACES.push({ below, stem, left });
const hit = (a, b, g) => a[0] < b[0] + b[2] + g && b[0] < a[0] + a[2] + g && a[1] < b[1] + b[3] + g && b[1] < a[1] + a[3] + g;
const union = (a, b) => {
  const x = Math.min(a[0], b[0]), y = Math.min(a[1], b[1]);
  return [x, y, Math.max(a[0] + a[2], b[0] + b[2]) - x, Math.max(a[1] + a[3], b[1] + b[3]) - y];
};
// [card, stem] rectangles [x, y, w, h] of a w x h card at placement p, for a dot at (x, y)
const shape = (p, w, h, x, y) => [
  [x + (p.left ? 16 - w : -16), y + (p.below ? p.stem + 12 : -p.stem - 12 - h), w, h],
  [x - 1, y + (p.below ? 9 : -p.stem - 9), 2, p.stem],
];
const dotBox = ([x, y]) => [x - 7, y - 7, 14, 14];

export function createHUD(root, ctx) {
  const hud = el('div', 'hud'); root.appendChild(hud);
  const title = el('div', 'h-title'); const tt = el('div', 'h-title-main'); const te = el('div', 'h-title-era'); const tk = el('div', 'h-kicker');
  title.append(tk, tt, te);
  const panel = el('div', 'h-panel');
  const left = el('div', 'h-left'); left.append(title, panel); hud.appendChild(left);
  const chips = el('div', 'h-chips'); hud.appendChild(chips);
  const clock = el('div', 'h-clock', '<div class="h-clock-num">0</div><div class="h-clock-unit">MILLION YEARS AGO</div>'); hud.appendChild(clock);
  const tl = el('div', 'h-timeline'); const tlBar = el('div', 'h-tl-bar'); const tlFill = el('div', 'h-tl-fill'); const tlHead = el('div', 'h-tl-head');
  tlBar.append(tlFill, tlHead); tl.appendChild(tlBar);
  for (const [ma, lab] of MARKS) { const m = el('div', 'h-tl-mark', `<span>${lab}</span>`); m.style.left = (tpos(ma) * 100) + '%'; tlBar.appendChild(m); }
  tl.appendChild(el('div', 'h-tl-cap', 'MILLIONS OF YEARS AGO')); hud.appendChild(tl);
  const labels = el('div', 'h-labels'); hud.appendChild(labels);
  const cslo = el('div', 'h-cslo'); hud.appendChild(cslo);

  const clockNum = clock.querySelector('.h-clock-num'), clockUnit = clock.querySelector('.h-clock-unit');
  const state = {
    ma: 0, maShown: 0, clockOn: 0, tlOn: 0, labels: [], bulletsOn: true, hudOn: true,
    order: [],          // labels by priority (earlier delay first)
    fixed: [],          // the fixed HUD as rectangles [x, y, w, h] in stage px
    dirty: true,        // the fixed HUD changed: measure it again
    fonts: false,       // the HUD fonts have loaded, so sizes are final
    clockKey: '',
  };
  const v = new THREE.Vector3();

  function fmtMa(ma) {
    if (ma >= 10) return { n: Math.round(ma).toLocaleString(), u: 'MILLION YEARS AGO' };
    if (ma >= 1) return { n: ma.toFixed(1), u: 'MILLION YEARS AGO' };
    if (ma >= 0.001) return { n: Math.round(ma * 1e6).toLocaleString(), u: 'YEARS AGO' };
    return { n: 'TODAY', u: '' };
  }

  // ---------------------------------------------------------------- measuring (on change only)
  function remeasure() { state.dirty = true; state.labels.forEach(measureLabel); spaceMarks(); }
  Promise.all(['480 66px Fraunces', '16px "Inter Tight"', '500 12px "JetBrains Mono"'].map(f => document.fonts.load(f)))
    .catch(() => { }).then(() => document.fonts.ready).then(() => { state.fonts = true; remeasure(); });
  document.fonts.addEventListener('loadingdone', () => { if (state.fonts) remeasure(); });

  // timeline mark labels sit centred under their ticks; one that would run into its right-hand neighbour
  // ("0.015" next to "Today") moves left until there is a 10 px gap
  function spaceMarks() {
    const spans = tlBar.querySelectorAll('.h-tl-mark span'), bw = tlBar.offsetWidth;
    let limit = Infinity;
    for (let i = spans.length - 1; i >= 0; i--) {
      const w = spans[i].offsetWidth, c = tpos(MARKS[i][0]) * bw, dx = Math.min(0, limit - 10 - (c + w / 2));
      spans[i].style.translate = dx < 0 ? `${dx.toFixed(1)}px 0` : '';
      limit = c - w / 2 + dx;
    }
  }

  function measureLabel(L) {
    if (!state.fonts) return;
    L.w = L.card.offsetWidth; L.h = L.card.offsetHeight;
    L.tw = L.tEl.offsetWidth; L.sw = L.sEl ? L.sEl.offsetWidth : 0;
    L.sized = L.w > 0 && L.h > 0;
    if (L.place >= 0) pose(L);                   // right-aligned lines depend on the widths
  }

  // the fixed HUD in stage px: the letters of the title card (not its 1100 px wide box), and the boxes of the
  // panel, the chips, the clock, the timeline strip and the CSLO tag. Layout boxes, so entrance transforms
  // don't matter.
  function measureFixed() {
    state.dirty = false;
    const hb = hud.getBoundingClientRect(), k = hb.width / W || 1, R = [];
    const at = (e) => { let x = 0, y = 0; for (; e && e !== hud; e = e.offsetParent) { x += e.offsetLeft; y += e.offsetTop; } return [x, y]; };
    const box = (e) => [...at(e), e.offsetWidth, e.offsetHeight];
    const lines = (e) => {
      const [x, y] = at(e), b = e.getBoundingClientRect(), r = document.createRange();
      r.selectNodeContents(e);
      return [...r.getClientRects()].map(q => {
        const t = Math.max(0, (q.top - b.top) / k), u = Math.min(e.offsetHeight, (q.bottom - b.top) / k);
        return [x + (q.left - b.left) / k, y + t, q.width / k, u - t];
      }).filter(q => q[2] > 0 && q[3] > 0);
    };
    if (title.classList.contains('in')) {
      const kl = lines(tk);                      // the kicker, from its rule to the end of its text
      if (kl.length) { const [x, y, , h] = box(tk); R.push([x, y, Math.max(...kl.map(q => q[0] + q[2])) - x, h]); }
      R.push(...lines(tt), ...lines(te));
    }
    if (panel.classList.contains('in') && !panel.classList.contains('hidden') && panel.firstChild) R.push(box(panel));
    for (const c of chips.children) R.push(box(c));
    if (state.clockOn) {
      R.push(box(clock));
      let s = box(tl);                           // the bar, with its caption above and mark labels below
      for (const e of [tl.querySelector('.h-tl-cap'), ...tlBar.querySelectorAll('.h-tl-mark span')]) {
        const q = e.getBoundingClientRect();
        s = union(s, [(q.left - hb.left) / k, (q.top - hb.top) / k, q.width / k, q.height / k]);
      }
      R.push(s);
    }
    if (cslo.textContent) R.push(box(cslo));
    state.fixed = R;
  }

  // ---------------------------------------------------------------- label placement
  // write placement PLACES[L.place]: the card offset, stem length and direction, and right-aligned lines when
  // the card is on the left (the narrower line slides over, so the alignment change is a transition too)
  function pose(L) {
    const p = PLACES[L.place], wl = Math.max(L.tw, L.sw);
    L.el.classList.toggle('flip', p.left); L.el.classList.toggle('below', p.below);
    L.stem.style.height = p.stem + 'px';
    L.card.style.translate = `${p.left ? 'calc(16px - 100%)' : '-16px'} ${p.below ? p.stem + 12 + 'px' : `calc(-100% - ${p.stem + 12}px)`}`;
    L.tEl.style.translate = p.left && L.tw < wl ? `${wl - L.tw}px 0` : '';
    if (L.sEl) L.sEl.style.translate = p.left && L.sw < wl ? `${wl - L.sw}px 0` : '';
  }
  // apply class and style changes with transitions off (for a label nobody can see yet)
  function snap(L, fn) { L.el.classList.add('snap'); fn(); void L.el.offsetWidth; L.el.classList.remove('snap'); }

  function show(L, b, first) {
    const jump = first || L.place < 0 || L.fadeT <= 0;          // not visible: no move to watch
    if (b !== L.place) { if (!jump) { L.from = L.place; L.moveT = MOVE; } L.place = b; }
    L.shown = true; L.showT = 0; L.betterT = 0; L.want = -1;
    if (jump) snap(L, () => { pose(L); if (first) L.el.classList.remove('nofit'); });
    else pose(L);
    L.el.classList.remove('nofit');
  }
  function hide(L, first) {
    L.showT = 0; L.betterT = 0;
    if (first) { L.shown = false; snap(L, () => L.el.classList.add('nofit')); return; }
    if (L.shown) { L.shown = false; L.fadeT = FADE; L.el.classList.add('nofit'); }
  }
  function move(L, b) {
    L.betterT = 0;
    if (b === L.place) return;
    if (PLACES[b].below !== PLACES[L.place].below) { hide(L, false); L.showT = SHOW; return; }   // fade, snap, fade in
    L.from = L.place; L.place = b; L.moveT = MOVE; pose(L);
  }

  function decide(L, dt, fixed, placed, later) {
    const first = !L.started; L.started = true;
    L.want = -1;
    if (!L.free || L.pts.some(q => placed.some(o => hit(dotBox(q), o, L.shown ? 2 : 6)))) { hide(L, first); return; }
    const fits = (i, gap, pad, soft) => {
      for (const [x, y] of L.pts) {
        const [c, s] = shape(PLACES[i], L.w, L.h, x, y);
        if (c[0] < pad || c[1] < pad || c[0] + c[2] > W - pad || c[1] + c[3] > H - pad) return false;
        for (const list of soft ? [fixed, placed, later] : [fixed, placed]) for (const o of list) if (hit(c, o, gap) || hit(s, o, 2)) return false;
      }
      return true;
    };
    // the first placement that fits, among those before index n; `side` (true: below, false: above) narrows it
    const firstFit = (soft, n = PLACES.length, side) => {
      for (let i = 0; i < n; i++) if ((side == null || PLACES[i].below === side) && fits(i, GAP, PAD, soft)) return i;
      return -1;
    };
    if (L.shown) {
      const side = PLACES[L.place].below;
      if (fits(L.place, GAP_KEEP, PAD_KEEP, true)) {
        const b = firstFit(true, L.place, side);                         // back to a preferred placement, same side only
        if (b < 0) L.betterT = 0; else if ((L.betterT += dt) >= RETURN) move(L, b);
        return;
      }
      let b = firstFit(true, PLACES.length, side);                       // a slide on the same side of the dot ...
      if (b < 0) b = firstFit(true);                                     // ... before a fade across it
      if (b < 0 && fits(L.place, GAP_KEEP, PAD_KEEP, false)) return;      // the dots still to come give way
      if (b < 0) b = firstFit(false);
      if (b < 0) hide(L, false); else move(L, b);
      return;
    }
    let b = firstFit(true);
    if (b < 0) b = firstFit(false);
    if (b < 0) { L.showT = 0; if (first) hide(L, true); return; }
    L.want = b;
    if (first) { show(L, b, true); return; }
    if ((L.showT += dt) < SHOW) return;
    if (L.fadeT > 0 && PLACES[b].below !== PLACES[L.place].below) return;   // still fading out on the other side
    show(L, b, false);
  }

  // what a label takes up, for the labels placed after it: its card (and, mid-move, the path to its new
  // placement), stem and dot, now and LOOK s ahead; also the placement a hidden label is about to fade in at
  function occupied(L, out) {
    if (!L.pts || !L.sized) return;
    const add = (i, j) => {
      for (const q of L.pts) {
        let [c, s] = shape(PLACES[i], L.w, L.h, q[0], q[1]);
        if (j >= 0) { const [c2, s2] = shape(PLACES[j], L.w, L.h, q[0], q[1]); c = union(c, c2); s = union(s, s2); }
        out.push(c, s, dotBox(q));
      }
    };
    if (L.place >= 0 && (L.shown || L.fadeT > 0)) add(L.place, L.moveT > 0 ? L.from : -1);
    if (!L.shown && L.want >= 0) add(L.want, -1);
  }

  function placeLabels(dt, camera) {
    if (state.dirty && state.fonts) measureFixed();
    const ex = ctx.env.uExag.value, fixed = state.fixed, order = state.order;
    for (const L of state.labels) {
      v.set(L.p[0], L.p[2] * ex, -L.p[1]).project(camera);
      L.front = v.z < 1;
      if (!L.front) { L.vx = L.vy = 0; continue; }          // behind the camera: it fades where it was
      const x = (v.x * .5 + .5) * W, y = (-v.y * .5 + .5) * H;
      if (dt > 0 && L.x != null) { const a = Math.min(1, dt / 0.15); L.vx += ((x - L.x) / dt - L.vx) * a; L.vy += ((y - L.y) / dt - L.vy) * a; }
      L.x = x; L.y = y;
      L.el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
    }
    // where each dot is now and LOOK s ahead, and whether it has something to point at
    for (const L of order) {
      if (L.x == null) { L.pts = null; L.free = false; continue; }
      let dx = L.vx * LOOK, dy = L.vy * LOOK;
      const m = Math.hypot(dx, dy);
      if (m > LOOK_MAX) { dx *= LOOK_MAX / m; dy *= LOOK_MAX / m; }
      L.pts = m > 1 ? [[L.x, L.y], [L.x + dx, L.y + dy]] : [[L.x, L.y]];
      const pad = L.shown ? DOT_PAD : DOT_PAD_IN, gap = L.shown ? DOT_GAP : DOT_GAP_IN;
      L.free = L.sized && L.front && L.pts.every(q => q[0] > pad && q[0] < W - pad && q[1] > pad && q[1] < H - pad
        && !fixed.some(o => hit(dotBox(q), o, gap)));
    }
    const placed = [];
    order.forEach((L, i) => {
      const later = [];
      for (let j = i + 1; j < order.length; j++) if (order[j].free) for (const q of order[j].pts) later.push(dotBox(q));
      if (L.sized) decide(L, dt, fixed, placed, later);
      occupied(L, placed);
      L.moveT = Math.max(0, L.moveT - dt); L.fadeT = Math.max(0, L.fadeT - dt);
    });
  }

  const api = {
    el: hud,
    setVisible(on) { state.hudOn = on; hud.classList.toggle('off', !on); },
    toggleBullets() { state.bulletsOn = !state.bulletsOn; panel.classList.toggle('hidden', !state.bulletsOn); state.dirty = true; },
    // slide card: kicker (e.g. "03 / ROCKS"), title, era text
    card(s, idx, total) {
      title.classList.remove('in'); void title.offsetWidth;
      tk.textContent = `${String(idx + 1).padStart(2, '0')} · ${s.kicker || s.id.toUpperCase()}`;
      tt.textContent = s.title; te.textContent = s.era || '';
      title.classList.add('in');
      cslo.textContent = '';                     // CSLO tags are no longer shown (Ez, 2026-12-05)
      state.dirty = true;
    },
    hideCard() { title.classList.remove('in'); state.dirty = true; },
    // dark ink on white for the end card (the refs slide fades the scene to white)
    paper(on) { hud.classList.toggle('paper', !!on); },
    // items before index `from` are shown at once (no entrance animation), the rest stagger in
    bullets(list, delay = 1.2, step = 0.55, from = 0) {
      panel.innerHTML = ''; state.dirty = true;
      if (!list || !list.length) { panel.classList.remove('in'); return; }
      panel.classList.toggle('dense', list.length > 9);          // long lists (references): wide, two columns
      const ul = el('ul');
      list.forEach((b, i) => {
        const sub = b.startsWith('- '); const li = el('li', sub ? 'sub' : '', sub ? b.slice(2) : b);
        if (i < from) li.classList.add('shown'); else li.style.animationDelay = (delay + (i - from) * step) + 's';
        ul.appendChild(li);
      });
      panel.appendChild(ul); panel.classList.add('in');
    },
    clearBullets() { panel.classList.remove('in'); state.dirty = true; },
    chips(proc, delay = 2.2) {
      chips.innerHTML = ''; state.dirty = true;
      if (!proc) return;
      let i = 0;
      for (const [k, cls, sign] of [['C', 'c', '+'], ['D', 'd', '−']]) for (const p of (proc[k] || [])) {
        const c = el('div', 'h-chip ' + cls, `<b>${sign}</b><span class="k">${k === 'C' ? 'CONSTRUCTIVE' : 'DESTRUCTIVE'}</span><span class="p">${p}</span>`);
        c.style.animationDelay = (delay + i++ * 0.35) + 's'; chips.appendChild(c);
      }
    },
    clock(on, ma) { state.clockOn = on ? 1 : 0; if (ma != null) state.ma = ma; clock.classList.toggle('in', !!on); tl.classList.toggle('in', !!on); state.dirty = true; },
    setMa(ma) { state.ma = ma; },
    // labels: [{id, p:[x,y,z] local, title, sub, kind:'ig'|'sed'|'met'|'c'|'d'|'', delay}]
    setLabels(list) {
      labels.innerHTML = ''; state.labels = [];
      for (const L of list || []) {
        // starts hidden (.nofit) until update() has placed it
        const d = el('div', 'h-pin nofit ' + (L.kind || ''), `<div class="h-fit"><div class="dot"></div><div class="arm"><div class="stem"></div></div><div class="card"><div class="t">${L.title}</div>${L.sub ? `<div class="s">${L.sub}</div>` : ''}</div></div>`);
        d.style.setProperty('--delay', (L.delay || 0) / (ctx.pace || 1) + 's');   // engine seconds -> wall clock (main.js PACE)   // not --d: that is the destructive colour (.h-pin.d)
        labels.appendChild(d);
        state.labels.push({
          ...L, el: d, card: d.querySelector('.card'), stem: d.querySelector('.stem'), tEl: d.querySelector('.t'), sEl: d.querySelector('.s'),
          x: null, y: null, vx: 0, vy: 0, pts: null, front: false, free: false, sized: false, started: false,
          place: -1, from: -1, want: -1, shown: false, moveT: 0, fadeT: 0, showT: 0, betterT: 0,
        });
      }
      state.labels.forEach(measureLabel);
      state.order = state.labels.slice().sort((a, b) => (a.delay || 0) - (b.delay || 0));
    },
    update(dt, camera) {
      // clock: ease the shown value toward the target (log space) so digits roll
      const a = Math.log10(1 + state.maShown * 1000), b = Math.log10(1 + state.ma * 1000);
      const n = a + (b - a) * Math.min(1, dt * 3.5);
      state.maShown = Math.abs(b - n) < 1e-4 ? state.ma : (Math.pow(10, n) - 1) / 1000;
      const f = fmtMa(state.maShown); clockNum.textContent = f.n; clockUnit.textContent = f.u;
      const key = f.n.length + f.u; if (key !== state.clockKey) { state.clockKey = key; state.dirty = true; }   // the clock's width changed
      const x = tpos(state.maShown) * 100; tlFill.style.width = x + '%'; tlHead.style.left = x + '%';
      if (state.labels.length) placeLabels(dt, camera);
    },
  };
  return api;
}
