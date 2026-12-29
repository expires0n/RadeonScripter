// The moving theme: a woven wave behind the panel that leans to the pointer, answers clicks
// and shows the progress of a job. Decoration only: the panel works the same without it.
(function () {
  const REST = 60000; // with no pointer and no job for this long the wave stops, so AE keeps the GPU
  const canvas = document.getElementById('fx'), g = canvas.getContext('2d'), body = document.body;
  const tide = document.getElementById('tide');
  const mouse = { x: 0, y: 0, pull: 0, want: 0 };
  let w = 0, h = 0, on = true, busy = false, percent = 0, shown = 0, energy = 0;
  let phase = 0, last = 0, seen = performance.now(), frame = 0, rings = [];

  function size() {
    const d = Math.min(1.5, window.devicePixelRatio || 1);
    w = window.innerWidth; h = window.innerHeight;
    canvas.width = Math.round(w * d); canvas.height = Math.round(h * d);
    g.setTransform(d, 0, 0, d, 0, 0);
    draw(0);
    tab();
  }

  // A bundle of threads that pinches and opens; every thread is the same wave, a little later.
  function ribbon(cy, height, threads, speed, light, open) {
    const step = Math.max(7, w / 110), now = performance.now();
    const paint = g.createLinearGradient(0, 0, w, 0);
    if (busy) {
      const p = Math.min(0.999, Math.max(0.001, shown / 100));
      paint.addColorStop(0, '#a80d16'); paint.addColorStop(p * 0.85, '#ed1c24'); paint.addColorStop(p, '#ff8a4d');
      paint.addColorStop(Math.min(1, p + 0.04), '#3d0b10'); paint.addColorStop(1, '#2a080b');
    } else {
      paint.addColorStop(0, '#4a090e'); paint.addColorStop(0.45, '#c4121a'); paint.addColorStop(0.8, '#ff5a36'); paint.addColorStop(1, '#ed1c24');
    }
    g.strokeStyle = paint;
    for (let n = 0; n < threads; n++) {
      const k = n / (threads - 1);
      g.globalAlpha = light * (0.25 + 0.75 * Math.sin(Math.PI * (0.12 + 0.76 * k)));
      g.lineWidth = n % 5 === 0 ? 1.6 : 0.8;
      g.beginPath();
      for (let x = -step; x <= w + step; x += step) {
        const u = x / Math.max(w, 320), t = phase * speed;
        const spread = 0.5 + 0.5 * Math.sin(u * 4.2 - t * 0.6);
        const grow = open + (1 - open) * Math.min(1, u * u * 1.6);
        let y = cy + height * grow * (Math.sin(u * 6.4 + t + k * 2.6 * spread) * 0.7 + Math.sin(u * 11 - t * 1.4 + k * 1.7) * 0.3);
        const dx = (x - mouse.x) / 85, dy = (y - mouse.y) / 150;
        if (mouse.pull > 0.01) y += (mouse.y - y) * mouse.pull * (0.25 + 0.5 * k) * Math.exp(-dx * dx - dy * dy);
        for (const r of rings) {
          const age = (now - r.at) / 1000, far = Math.hypot(x - r.x, (y - r.y) * 0.6) - age * 420;
          y += r.power * 26 * Math.exp(-far * far / 1800 - age * 2.2) * Math.sin(far / 11);
        }
        g.lineTo(x, y);
      }
      g.stroke();
    }
    g.globalAlpha = 1;
  }

  function draw(dt) {
    energy += ((busy ? 1 : 0) - energy) * Math.min(1, dt * 2);
    mouse.pull += (mouse.want - mouse.pull) * Math.min(1, dt * 5);
    shown += (percent - shown) * Math.min(1, dt * 4);
    phase += dt * (0.85 + energy * 1.3);
    const now = performance.now();
    rings = rings.filter(r => now - r.at < 1800);
    g.clearRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    ribbon(35, 25 + energy * 5, 20, 1, 0.75, 0.12);
    // Keep the title and the card name clear of it.
    const clear = g.createLinearGradient(150, 0, 270, 0);
    clear.addColorStop(0, '#000'); clear.addColorStop(1, 'transparent');
    g.globalCompositeOperation = 'destination-out'; g.fillStyle = clear; g.fillRect(0, 0, 270, 110);
    g.globalCompositeOperation = 'lighter';
    ribbon(h - 215, 62 + energy * 14, 16, 0.7, 0.4, 0.6);
    g.globalCompositeOperation = 'source-over';
  }

  function loop(t) {
    frame = 0;
    const resting = !busy && t - seen > REST;
    body.classList.toggle('rest', resting);
    if (!on || document.hidden || resting) { last = 0; return; }
    const gap = busy ? 48 : 31; // about 20 and 30 frames a second
    if (!last || t - last >= gap) { draw(last ? Math.min(0.1, (t - last) / 1000) : 0); last = t; }
    frame = requestAnimationFrame(loop);
  }
  function wake() { seen = performance.now(); if (on && !frame) frame = requestAnimationFrame(loop); }

  function light() {
    for (const c of document.querySelectorAll('.card')) {
      const b = c.getBoundingClientRect(), near = on && mouse.want;
      c.style.setProperty('--mx', near ? mouse.x - b.left + 'px' : '-999px');
      c.style.setProperty('--my', near ? mouse.y - b.top + 'px' : '-999px');
    }
  }
  function tab() {
    const b = document.querySelector('#tabs button.on');
    if (!b) return;
    const width = Math.min(b.offsetWidth - 12, 90);
    tide.style.width = width + 'px';
    tide.style.transform = `translateX(${b.offsetLeft + (b.offsetWidth - width) / 2}px)`;
  }

  document.addEventListener('pointermove', e => {
    if (!mouse.want) { mouse.want = 1; if (mouse.pull < 0.05) mouse.pull = 0; }
    mouse.x = e.clientX; mouse.y = e.clientY;
    light(); wake();
  });
  document.documentElement.addEventListener('pointerleave', () => { mouse.want = 0; light(); });
  document.addEventListener('pointerdown', e => {
    if (!e.target.closest || !e.target.closest('button, input, select, summary')) return;
    rings.push({ x: e.clientX, y: e.clientY, at: performance.now(), power: e.target.closest('.primary') ? 1.6 : 0.8 });
    wake();
  });
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('resize', size);

  // Cards glide to their new place after a change of order.
  function glide(change) {
    const at = {}, name = c => c.querySelector('label').textContent;
    document.querySelectorAll('#stages .card').forEach(c => { at[name(c)] = c.getBoundingClientRect().top; });
    change();
    if (on) document.querySelectorAll('#stages .card').forEach(c => {
      const d = at[name(c)] - c.getBoundingClientRect().top;
      if (d) c.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], { duration: 380, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    light();
  }

  window.RSFx = {
    tab, glide,
    motion(v) { on = v; body.classList.toggle('still', !v); light(); if (v) wake(); else { rings = []; mouse.pull = mouse.want = 0; draw(0); } },
    busy(v) {
      if (v === busy) return;
      busy = v; body.classList.toggle('busy', v);
      if (v) percent = shown = 0;
      else if (percent >= 100) rings.push({ x: w / 2, y: h - 60, at: performance.now(), power: 2.2 }); // finished
      if (on) wake(); else draw(0);
    },
    progress(p) { percent = p; if (!on) { shown = p; draw(0); } }
  };
  size();
  wake();
})();
