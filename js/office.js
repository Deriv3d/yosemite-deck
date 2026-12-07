// The deliberately dull "PowerPoint" layer (slides 1-2) and the breakout into 3D.
// The breakout: title letters peel away, the photo grows to fill the screen ("cover" fit),
// then cross-fades into the 3D scene, which is already rendering the photo-projected terrain
// from the identical camera, so the change is invisible.

export function createOffice(root) {
  const layer = document.createElement('div'); layer.className = 'office'; root.appendChild(layer);
  let cur = null;
  function render(s, idx) {
    cur = s;
    layer.classList.remove('gone', 'breaking'); layer.style.opacity = 1;
    if (s.layout === 'title') {
      layer.innerHTML = `<div class="o-slide o-title"><h1>${s.title}</h1><div class="o-sub">${s.sub}</div><div class="o-num">${idx + 1}</div></div>`;
    } else {
      layer.innerHTML = `<div class="o-slide"><h1 class="o-h1">${[...s.title].map(c => `<span class="ch">${c === ' ' ? '&nbsp;' : c}</span>`).join('')}</h1>
        <div class="o-img"><img src="${s.image.src}" alt=""><div class="o-credit">${s.image.credit}</div></div>
        <div class="o-cslo"></div><div class="o-num">${idx + 1}</div></div>`;
    }
  }
  // returns a promise that resolves when the photo fully covers the stage (time to swap to 3D)
  function breakout(sched) {
    const img = layer.querySelector('.o-img img'); const slide = layer.querySelector('.o-slide');
    if (!img) return;
    layer.classList.add('breaking');
    // letters peel off: each rotates around its top-left corner and falls, staggered
    layer.querySelectorAll('.ch').forEach((c, i) => {
      const r = ((i * 37) % 17) - 8;
      c.style.transition = `transform 1.1s cubic-bezier(.55,0,.8,.3) ${i * 0.035}s, opacity .9s ${0.25 + i * 0.035}s`;
      c.style.transform = `translateY(${520 + (i % 5) * 60}px) rotate(${40 + r * 9}deg)`;
      c.style.opacity = 0;
    });
    layer.querySelectorAll('.o-credit, .o-num, .o-cslo').forEach(e => { e.style.transition = 'opacity .4s'; e.style.opacity = 0; });
    // FLIP the photo to cover the stage
    const r = img.getBoundingClientRect(), st = root.getBoundingClientRect();
    const k = st.width / 1920;                                  // stage scale
    const x0 = (r.left - st.left) / k, y0 = (r.top - st.top) / k, w0 = r.width / k, h0 = r.height / k;
    const w1 = 1920, h1 = 1920 * img.naturalHeight / img.naturalWidth, x1 = 0, y1 = (1080 - h1) / 2;
    const big = img.cloneNode(); big.className = 'o-big';
    Object.assign(big.style, { left: x0 + 'px', top: y0 + 'px', width: w0 + 'px', height: h0 + 'px' });
    layer.appendChild(big); img.style.visibility = 'hidden';
    sched(0.55, () => {
      big.style.transition = 'left 1.25s cubic-bezier(.7,0,.2,1), top 1.25s cubic-bezier(.7,0,.2,1), width 1.25s cubic-bezier(.7,0,.2,1), height 1.25s cubic-bezier(.7,0,.2,1)';
      Object.assign(big.style, { left: x1 + 'px', top: y1 + 'px', width: w1 + 'px', height: h1 + 'px' });
      slide.style.transition = 'background-color 1s .4s'; slide.style.backgroundColor = '#000';
    });
  }
  function hide(fade = 0.5) { layer.style.transition = `opacity ${fade}s`; layer.style.opacity = 0; }
  function gone() { layer.classList.add('gone'); }
  return { render, breakout, hide, gone, el: layer };
}
