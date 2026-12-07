// The volume panel: V (or "V volume" in the help line) opens it. Master and one slider per sound group, as
// js/audio.js lists them (volumeGroups()); audio.js applies the levels and saves them on this computer.
// The panel is fixed outside the 1920x1080 stage, so clicks on it never reach the stage's click-to-advance, and keys
// pressed in it stay in it (the arrows move a slider, not the slides). The first click outside only closes it.
// Hidden in record mode (index.html CSS).
export function createVolumePanel(getAudio) {
  const el = document.createElement('div');
  el.id = 'vol'; el.hidden = true;
  el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', 'Volume');
  document.body.appendChild(el);
  let built, muteBtn = null, rows = [];   // built: the audio the sliders were made for (null: made while sound was off)

  const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const button = (text, title, fn) => { const b = make('button', null, text); b.type = 'button'; b.title = title; b.addEventListener('click', fn); return b; };

  function build(a) {
    el.textContent = ''; muteBtn = null; rows = [];
    const head = make('div', 'v-head');
    head.append(make('span', 'v-title', 'Volume'));
    if (a) {
      muteBtn = button('Mute', 'M', () => { a.toggleMute(); sync(); });
      head.append(muteBtn, button('Reset', 'every slider back to 100 %', () => { a.resetVolumes(); build(a); }));
    }
    head.append(button('×', 'close (V or Esc)', close));
    el.append(head);
    built = a;
    if (!a) { el.append(make('div', 'v-note', 'Sound is off: still loading, or turned off with ?audio=0.')); return; }
    const v = a.volumes();
    for (const g of a.volumeGroups()) {
      const row = make('label', 'v-row' + (g.id === 'master' ? ' master' : ''));
      if (g.hint) row.title = g.hint;
      const r = make('input'); r.type = 'range'; r.min = '0'; r.max = String(g.max); r.step = '5'; r.value = String(v[g.id]);
      const val = make('span', 'v-val', v[g.id] + '%');
      r.addEventListener('input', () => { a.setVolume(g.id, +r.value); val.textContent = r.value + '%'; });
      row.append(make('span', 'v-name', g.label), r, val);
      el.append(row); rows.push({ id: g.id, r, val });
    }
    el.append(make('div', 'v-note', 'Saved on this computer. V or Esc closes.'));
    sync();
  }
  // the mute button's label and every slider, from the audio as it is now
  function sync() {
    const a = getAudio(); if (!a || a !== built) return;
    if (muteBtn) muteBtn.textContent = a.muted ? 'Unmute' : 'Mute';
    const v = a.volumes(); for (const { id, r, val } of rows) { r.value = String(v[id]); val.textContent = v[id] + '%'; }
  }
  function open() { const a = getAudio() || null; if (a !== built) build(a); else sync(); el.hidden = false; }
  function close() { el.hidden = true; if (el.contains(document.activeElement)) document.activeElement.blur(); }
  function toggle() { if (el.hidden) open(); else close(); }

  // keys typed in the panel stay in it (main.js would turn the arrows, Space and Enter into slide changes);
  // V and Esc close it, M still mutes
  el.addEventListener('keydown', (e) => {
    const k = e.key;
    if (k === 'Escape' || k === 'v' || k === 'V') { e.preventDefault(); close(); }
    else if (k === 'm' || k === 'M') { const a = getAudio(); if (a) { a.toggleMute(); sync(); } }
    e.stopPropagation();
  });
  // a click here is a gesture too: let the audio start (main.js only hears the stage and the keyboard)
  el.addEventListener('pointerdown', () => { const a = getAudio(); if (a) a.unlock(); });
  // the first click outside closes the panel and goes no further, so it doesn't change slides ([data-vol], the help
  // line's "V volume", toggles the panel itself)
  let swallow = false;
  addEventListener('pointerdown', (e) => {
    swallow = !el.hidden && !el.contains(e.target) && !(e.target.closest && e.target.closest('[data-vol]'));
    if (swallow) close();
  }, true);
  addEventListener('click', (e) => { if (swallow) { swallow = false; e.stopPropagation(); e.preventDefault(); } }, true);

  return { open, close, toggle, sync, get isOpen() { return !el.hidden; } };
}
