// Background Remover: shows the clip in the panel, takes clicks (keep / drop), follows the
// selection with SAM 2 and cuts everything else away in After Effects.
(function () {
  const IDLE = 10 * 60 * 1000; // the model holds about 2 GB of VRAM: let go when unused

  // h: { el, field, select, check, ae, status, progress, log, guarded, setJob, stopped, busy, save, changed }
  window.RSCutout = function (h) {
    const { fs, path, os } = RS, { el } = h;
    let sam = null, clip = null, idle = null, wanted = null, fetching = false, dropMode = false;

    // ---------- view (built once, kept while other tools are shown) ----------
    const img = el('img', { draggable: false }), canvas = el('canvas');
    const stage = el('div', { className: 'stage' }, img, canvas);
    const slider = el('input', { type: 'range', min: 0, value: 0 }), label = el('span', { className: 'frame' });
    const keep = h.iconButton('plus-circle', 'Keep', { title: 'What you click stays (left click)' });
    const drop = h.iconButton('minus-circle', 'Drop', { title: 'What you click is removed (right click)' });
    const undo = h.iconButton('undo', 'Undo'), clear = h.iconButton('trash', 'Clear');
    const add = h.iconButton('plus', 'New object', { title: 'Select a second, separate character or object' });
    const tools = el('div', { className: 'row' }, keep, drop, undo, clear, add);
    const editor = el('div', { className: 'cutout' }, stage, el('div', { className: 'row' }, slider, label), tools);
    const hint = el('p', { className: 'hint' });

    const setDrop = v => { dropMode = v; keep.classList.toggle('on', !v); drop.classList.toggle('on', v); };
    keep.onclick = () => setDrop(false);
    drop.onclick = () => setDrop(true);
    setDrop(false);

    function refresh() {
      editor.hidden = !clip;
      hint.textContent = clip
        ? 'Left click keeps, right click drops. Dark areas will be removed. If the selection drifts, go to that frame, fix it and press Remove background again.'
        : 'Select a layer or precomp, or select nothing to open the whole composition. The clip shows up here and you click what to keep.';
      const any = !!clip && clip.history.length > 0;
      undo.disabled = clear.disabled = add.disabled = !any;
      h.changed();
    }

    function render(root, o) {
      root.append(h.field('Model', h.select(['anime', 'base'], o.model || 'anime', v => { o.model = v; },
        v => ({ anime: 'Anime (drawn)', base: 'General (live action)' }[v]))), editor, hint);
      if (clip) root.append(h.iconButton('refresh', 'Open another clip', { onclick: () => open(o) }));
      refresh();
    }

    // ---------- SAM 2 session ----------
    function touch() { clearTimeout(idle); idle = setTimeout(() => { if (h.busy()) touch(); else close(); }, IDLE); }
    function session() {
      if (!sam || sam.closed()) {
        sam = RS.samSession(m => h.status(({ 'Getting the SAM 2 model ready...': 'Getting the selection model ready (downloads once)…',
          'Loading the SAM 2 model...': 'Loading the selection model…', 'Reading the video...': 'Reading the clip…' })[m] || m), h.log);
      }
      touch();
      return sam;
    }
    // Windows keeps a just-closed file locked for a moment: what stays is removed next time.
    function removeDir(dir) { try { fs.rmdirSync(dir, { recursive: true }); } catch (e) { h.log('Temporary folder will be deleted later: ' + dir); } }
    function forget() { if (clip) removeDir(clip.dir); clip = null; }
    fs.readdirSync(os.tmpdir()).filter(n => /^rs_cutout_\d+$/.test(n)).forEach(n => removeDir(path.join(os.tmpdir(), n)));
    function close() {
      clearTimeout(idle);
      if (sam) sam.close();
      sam = null;
      forget();
      refresh();
    }

    // ---------- opening ----------
    const open = o => h.guarded(async () => {
      await h.needRocm();
      h.status('Opening the clip…');
      const [kind, file, name, comp, layer, start, rate, first, count, native, width, height] = await h.ae('rsCutInfo');
      const next = { name, comp: Number(comp), layer: Number(layer), start: Number(start), rate: Number(rate), points: {}, masks: {}, mattes: '', history: [], object: 1, frame: 0, made: '' };
      next.dir = path.join(os.tmpdir(), 'rs_cutout_' + Date.now());
      fs.mkdirSync(next.dir);
      const s = session(), proxy = path.join(next.dir, 'clip.mp4');
      try {
        let source = file, from = Number(first), fps = Number(native), raw = '';
        if (kind === 'render') {
          h.status('This has several layers, so After Effects renders it once…');
          [raw] = await h.ae('rsCutRender', path.join(next.dir, 'raw'), next.comp, next.layer, next.start, Number(count) / next.rate);
          source = raw; from = 0; fps = next.rate;
        }
        const p = RS.proxy(source, from, Number(count), fps, next.rate, proxy, (d, t) => { h.progress(d / t * 100); h.status(`Preparing the clip ${d}/${t}`); });
        h.setJob(p);
        await p.done;
        // The cut is made from this at full quality; a rendered source stays until the clip closes.
        next.source = { file: source, first: from, count: Number(count), fps, rate: next.rate, width: Number(width), height: Number(height) };
        h.setJob({ cancel: close });
        next.video = await s.ask('open', { video: proxy, model: o.model || 'anime' });
        if (h.stopped()) throw new Error('Cancelled.');
      } catch (e) {
        // The session now holds a clip that is gone, or none.
        if (clip) close();
        removeDir(next.dir);
        throw e;
      } finally { h.setJob(null); }
      forget();
      clip = next;
      canvas.width = Math.min(960, clip.video.width);
      canvas.height = Math.round(canvas.width * clip.video.height / clip.video.width);
      slider.max = clip.video.frames - 1; slider.value = 0;
      h.rerender();
      await show(0);
      return `${name}: ${clip.video.frames} frames. Click what you want to keep.`;
    });

    // ---------- drawing ----------
    const load = src => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('The image could not be opened.')); i.src = src; });

    async function draw() {
      const c = clip, f = c.frame, g = canvas.getContext('2d'), w = canvas.width, hh = canvas.height;
      let src = c.masks[f] ? 'data:image/png;base64,' + c.masks[f] : '';
      const matte = c.mattes && path.join(c.mattes, ('00000' + f).slice(-6) + '.png');
      if (matte && fs.existsSync(matte)) src = 'data:image/png;base64,' + fs.readFileSync(matte).toString('base64');
      const mask = src ? await load(src) : null;
      if (c !== clip || f !== c.frame) return;
      g.clearRect(0, 0, w, hh);
      if (mask) {
        g.drawImage(mask, 0, 0, w, hh);
        const d = g.getImageData(0, 0, w, hh), p = d.data;
        for (let i = 0; i < p.length; i += 4) { const out = 255 - p[i]; p[i] = 40; p[i + 1] = 0; p[i + 2] = 4; p[i + 3] = out * 0.82; }
        g.putImageData(d, 0, 0);
      }
      const k = w / c.video.width, r = Math.max(5, w / 110);
      for (const id of Object.keys(c.points)) for (const q of c.points[id][f] || []) {
        g.beginPath(); g.arc(q.x * k, q.y * k, r, 0, 7);
        g.fillStyle = q.positive ? '#36d17c' : '#e2231a'; g.fill();
        g.lineWidth = r / 3; g.strokeStyle = '#fff'; g.stroke();
      }
    }

    // Only the newest wanted frame is fetched while the slider moves.
    async function show(f) {
      wanted = f;
      if (fetching) return;
      fetching = true;
      try {
        while (wanted !== null && clip) {
          const c = clip, now = wanted; wanted = null;
          const r = await session().ask('frame', { frame: now });
          if (c !== clip) return;
          const i = await load('data:image/jpeg;base64,' + r.jpeg);
          c.frame = now; img.src = i.src; label.textContent = `${now + 1}/${c.video.frames}`;
          await draw();
        }
      } finally { fetching = false; }
    }
    const failed = e => h.status(e.message, true);
    slider.oninput = () => { if (clip && !h.busy()) show(Number(slider.value)).catch(failed); };

    // ---------- clicks ----------
    async function send(object, frame) {
      const c = clip;
      const r = await session().ask('prompt', { object, frame, points: (c.points[object] || {})[frame] || [] });
      if (c !== clip) return;
      if (r.mask && r.area) c.masks[frame] = r.mask; else delete c.masks[frame];
      await draw();
    }
    function edited() { clip.mattes = ''; refresh(); }

    function click(e, positive) {
      if (!clip || h.busy() || fetching) return;
      const box = canvas.getBoundingClientRect(), v = clip.video, id = clip.object, f = clip.frame;
      const x = Math.min(v.width - 1, Math.max(0, (e.clientX - box.left) / box.width * v.width));
      const y = Math.min(v.height - 1, Math.max(0, (e.clientY - box.top) / box.height * v.height));
      const mine = clip.points[id] = clip.points[id] || {};
      if (!positive && !Object.keys(mine).some(k => mine[k].some(q => q.positive))) return h.status('Left click something to keep first.', true);
      mine[f] = (mine[f] || []).concat({ x: Math.round(x), y: Math.round(y), positive });
      clip.history.push({ id, f });
      edited();
      h.status('Selecting…');
      draw().then(() => send(id, f)).then(() => h.status('Selection updated.')).catch(err => { takeBack(); draw(); failed(err); });
    }
    function takeBack() {
      const last = clip && clip.history.pop();
      if (!last) return null;
      const mine = clip.points[last.id];
      mine[last.f] = mine[last.f].slice(0, -1);
      if (!mine[last.f].length) delete mine[last.f];
      if (!Object.keys(mine).length) delete clip.points[last.id];
      clip.object = last.id;
      edited();
      return last;
    }
    canvas.onclick = e => click(e, !dropMode);
    canvas.oncontextmenu = e => { e.preventDefault(); click(e, false); };
    undo.onclick = () => { if (h.busy()) return; const l = takeBack(); if (l) send(l.id, l.f).catch(failed); };
    clear.onclick = async () => {
      if (h.busy()) return;
      const ids = Object.keys(clip.points);
      clip.points = {}; clip.masks = {}; clip.history = []; clip.object = 1;
      edited();
      try { for (const id of ids) await session().ask('remove', { object: Number(id) }); await draw(); } catch (e) { failed(e); }
    };
    add.onclick = () => { clip.object = Math.max(...Object.keys(clip.points).map(Number)) + 1; setDrop(false); h.status('Click the new object.'); };

    // ---------- cutting ----------
    const apply = outFile => h.guarded(async () => {
      const c = clip, s = session();
      if (!c.history.length) throw new Error('Click what you want to keep first.');
      if (!c.mattes) {
        const dir = path.join(c.dir, 'mattes_' + Date.now());
        h.setJob({ cancel: () => s.cancel() });
        try {
          const began = Date.now();
          h.status('Tracking the selection…');
          const r = await s.ask('track', { start: 0, end: c.video.frames - 1, output: dir }, m => {
            const left = Math.round((Date.now() - began) / m.done * (m.total - m.done) / 1000);
            h.progress(m.done / m.total * 100); h.status(`Tracking ${m.done}/${m.total} frames · ${left} s left`);
          });
          if (r.cancelled || h.stopped()) throw new Error('Cancelled.');
        } finally { h.setJob(null); touch(); }
        c.mattes = dir;
        await draw();
      }
      const out = await outFile(c.name, 'no-background', '.mov');
      const p = await RS.cutVideo(c.source, c.mattes, out, (d, t) => { h.progress(d / t * 100); h.status(`Removing the background ${d}/${t}`); });
      h.setJob(p);
      try { await p.done; } finally { h.setJob(null); }
      h.status('Adding to After Effects…');
      const [made, name] = await h.ae('rsCutApply', out, c.comp, c.layer, c.start, c.name, c.made, h.hideSource());
      c.made = made;
      return c.layer ? `Added: ${name}` : `Added on top: ${name}. The layers below are untouched. Hide them to see only the cutout.`;
    });

    return { render, open, apply, close, ready: () => !!clip };
  };
})();
