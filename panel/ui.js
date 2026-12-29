// Radeon Scripter panel UI.
(function () {
  const $ = id => document.getElementById(id);
  const { fs, path, os } = RS;
  const KEY = 'radeon-scripter-v1';

  const NAMES = {
    restore: 'Restore', upscale: 'Upscale', interpolate: 'Interpolate (Flowframes style)', resize: 'Resize',
    depth: 'Depth', bgremove: 'Background Remover', moblur: 'Motion Blur', obj_detect: 'Object Detection',
    stabilize: 'Stabilize', deadframes: 'Dead Frame Remover', dedup: 'Dedup', autoclip: 'Auto Clip'
  };
  const ICONS = {
    restore: 'sparkles', upscale: 'maximize-one', interpolate: 'film', resize: 'ruler',
    depth: 'layers-three', bgremove: 'user-square', moblur: 'wind', obj_detect: 'bounding-box',
    stabilize: 'anchor', deadframes: 'daze-ghost', dedup: 'copy', autoclip: 'scissors'
  };
  const PREFERRED = {
    upscale: 'shufflecugan', interpolate: 'rife4.25', restore: 'anime1080fixer', depth: 'small_v2',
    moblur: 'rife4.25', obj_detect: 'yolov9_small', stabilize: 'classic', dedup: 'block', autoclip: 'maxxvit'
  };

  const saved = JSON.parse(localStorage.getItem(KEY) || '{}');
  const state = Object.assign({
    tab: 'chain', backend: 'rocm', encoder: 'h264_amf', quality: 16, precision: 'fp16', outDir: '',
    hideSource: true, forceRender: false, motion: !matchMedia('(prefers-reduced-motion: reduce)').matches,
    stages: [
      { type: 'restore', on: false }, { type: 'upscale', on: true },
      { type: 'interpolate', on: false, factor: 2, sens: 35, resample: 0, scene: true },
      { type: 'resize', on: false, size: '1080p' }
    ],
    tool: 'depth',
    tools: { depth: { quality: 'low' }, moblur: { factor: 8, shutter: 180 }, obj_detect: {}, stabilize: {}, dedup: { sens: 35 }, autoclip: { sens: 50 } }
  }, saved);
  // Tools added in later versions, for panels with saved settings.
  state.tools = Object.assign({ bgremove: { model: 'anime' }, deadframes: { accuracy: 'high', fast: false, small: false } }, state.tools);
  delete state.tools.segment; // replaced by the Background Remover
  if (!state.tools[state.tool]) state.tool = 'bgremove';
  const save = () => localStorage.setItem(KEY, JSON.stringify(state));

  // ---------- methods ----------
  // The chosen backend's methods first, then what only another AMD path offers.
  function options(cap) {
    const all = RS_METHODS[cap], seen = new Set(), out = [];
    for (const b of [state.backend, 'directml', 'rocm', 'ncnn', 'cpu']) {
      for (const m of all[b] || []) if (!seen.has(RS.base(m))) { seen.add(RS.base(m)); out.push(m); }
    }
    return out;
  }
  function method(cap, wanted) {
    const list = options(cap), b = RS.base(wanted || PREFERRED[cap]);
    return list.find(m => RS.base(m) === b) || list[0];
  }
  function methodLabel(m) {
    const b = /-(rocm|directml|ncnn)$/.exec(m);
    return RS.base(m) + ' · ' + (b ? { rocm: 'ROCm', directml: 'DirectML', ncnn: 'Vulkan' }[b[1]] : 'CPU');
  }

  // ---------- small DOM helpers ----------
  function el(tag, props, ...kids) {
    const e = Object.assign(document.createElement(tag), props || {});
    kids.forEach(k => e.append(k));
    return e;
  }
  const iconButton = (icon, text, props) => el('button', props, RSIcon(icon), text);
  function select(values, value, set, label) {
    const s = el('select');
    values.forEach(v => s.append(el('option', { value: v, textContent: label ? label(v) : v })));
    s.value = value;
    s.onchange = () => { set(s.value); save(); };
    return s;
  }
  function number(obj, key, min, max, step) {
    const i = el('input', { type: 'number', min, max, step: step || 1, value: obj[key] });
    i.onchange = () => { obj[key] = Math.min(max, Math.max(min, Number(i.value) || min)); i.value = obj[key]; save(); };
    return i;
  }
  function check(obj, key, text) {
    const i = el('input', { type: 'checkbox', checked: !!obj[key] });
    i.onchange = () => { obj[key] = i.checked; save(); };
    return el('label', { className: 'check' }, i, text);
  }
  const field = (text, control) => el('label', null, text, control);

  // ---------- pages ----------
  function stageBody(st) {
    const b = el('div', { className: 'body' });
    if (st.type === 'resize') {
      const i = el('input', { type: 'text', value: st.size });
      i.onchange = () => { st.size = i.value.trim(); save(); };
      b.append(field('Target (1080p, 4k, 1920x1080, 0.5x)', i));
      return b;
    }
    st.method = method(st.type, st.method);
    b.append(field('Model', select(options(st.type), st.method, v => { st.method = v; }, methodLabel)));
    if (st.type === 'upscale') {
      const i = el('input', { type: 'text', value: st.model || '', placeholder: 'none' });
      i.onchange = () => { st.model = i.value.trim(); save(); };
      const pick = iconButton('folder', 'Browse', { onclick: async e => {
        e.preventDefault();
        const f = await openFiles(false, ['onnx', 'pth', 'pt', 'safetensors']);
        if (f[0]) { st.model = i.value = f[0]; save(); }
      } });
      b.append(field('Custom model', el('span', { className: 'row' }, i, pick)));
    }
    if (st.type === 'interpolate') {
      b.append(field('Factor', number(st, 'factor', 1, 16, 0.5)),
        check(st, 'smooth', 'Smooth dedup (turn repeated frames into real motion)'),
        field('Dedup sensitivity', number(st, 'sens', 0, 100)),
        field('Resample passes (0 = off)', number(st, 'resample', 0, 6)),
        check(st, 'scene', 'Keep scene cuts clean'),
        check(st, 'slowmo', 'Slow motion (same fps, longer clip)'),
        check(st, 'ensemble', 'Ensemble (slower, cleaner)'));
    }
    return b;
  }

  function renderStages() {
    const root = $('stages');
    root.textContent = '';
    state.stages.forEach((st, n) => {
      const box = el('input', { type: 'checkbox', checked: st.on });
      const card = el('div', { className: 'card' + (st.on ? ' open' : '') });
      box.onchange = () => { st.on = box.checked; card.classList.toggle('open', st.on); save(); };
      const move = (d, icon, title) => iconButton(icon, '', { title, ariaLabel: title, disabled: !state.stages[n + d], onclick: () => {
        state.stages.splice(n + d, 0, state.stages.splice(n, 1)[0]); save(); RSFx.glide(renderStages);
      } });
      card.append(el('div', { className: 'head' }, el('label', null, box, RSIcon(ICONS[st.type]), NAMES[st.type]), move(-1, 'arrow-up', 'Move up'), move(1, 'arrow-down', 'Move down')), stageBody(st));
      root.append(card);
    });
  }

  function renderTools() {
    $('tools').textContent = '';
    Object.keys(state.tools).forEach(t => $('tools').append(iconButton(ICONS[t], NAMES[t], { className: t === state.tool ? 'on' : '',
      onclick: () => { state.tool = t; save(); renderTools(); refreshButtons(); } })));
    const o = state.tools[state.tool], root = $('toolOptions');
    root.textContent = '';
    if (state.tool === 'bgremove') return cutout.render(root, o);
    if (state.tool === 'deadframes') return deadFrameOptions(root, o);
    o.method = method(state.tool, o.method);
    root.append(field('Model', select(options(state.tool), o.method, v => { o.method = v; }, methodLabel)));
    if (state.tool === 'depth') root.append(field('Quality', select(['low', 'medium', 'high'], o.quality, v => { o.quality = v; })));
    if (state.tool === 'moblur') root.append(field('Samples', number(o, 'factor', 2, 32)), field('Shutter angle', number(o, 'shutter', 0, 360)));
    if ('sens' in o) root.append(field('Sensitivity', number(o, 'sens', 0, 100)));
    const notes = {
      depth: 'The depth map is added as a hidden layer. Use it as a matte or a blur map.',
      dedup: 'Writes no new video: repeated frames are dropped with time remap.', autoclip: 'Splits the layer at scene cuts.'
    };
    if (notes[state.tool]) root.append(el('p', { className: 'hint', textContent: notes[state.tool] }));
  }

  // Small movements works only with High and without Fast Mode, as in the original script.
  function deadFrameOptions(root, o) {
    const again = () => { save(); renderTools(); };
    root.append(field('Accuracy', select(['high', 'low'], o.accuracy, v => { o.accuracy = v; if (v === 'low') o.small = false; again(); },
      v => ({ high: 'High (most accurate)', low: 'Low (rough)' }[v]))));
    const fast = check(o, 'fast', 'Fast mode (classic 8 fps anime: skips the 2 frames after each new one)');
    const small = check(o, 'small', 'Detect small movements');
    fast.firstChild.onchange = e => { o.fast = e.target.checked; if (o.fast) o.small = false; again(); };
    small.firstChild.onchange = e => { o.small = e.target.checked; if (o.small) { o.fast = false; o.accuracy = 'high'; } again(); };
    root.append(fast, small, iconButton('trash', 'Remove KF', { title: 'Deletes the selected Time Remap keys and closes the gap', onclick: removeKeys }),
      el('p', { className: 'hint', textContent: 'Drops frames that repeat the one before and lines up the rest as time remap keys, ready for Twixtor. Nothing is rendered: the video is read straight from its file. You can select several layers. If a dead frame slips through, select its key and press Remove KF.' }));
  }

  function showTab(t) {
    state.tab = t; save();
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
    document.querySelectorAll('section').forEach(s => s.classList.toggle('on', s.dataset.page === t));
    RSFx.tab();
    refreshButtons();
  }

  // ---------- After Effects ----------
  const lit = v => JSON.stringify(v).replace(/[\u007f-\uffff]/g, c => '\\u' + ('0000' + c.charCodeAt(0).toString(16)).slice(-4));
  function ae(fn, ...args) {
    return new Promise((resolve, reject) => {
      if (!window.__adobe_cep__) return reject(new Error('The panel is not running inside After Effects.'));
      window.__adobe_cep__.evalScript(`${fn}(${args.map(lit).join(',')})`, r => {
        const p = String(r).split('|');
        if (p[0] === 'OK') resolve(p.slice(1).map(decodeURIComponent));
        else reject(new Error(p[0] === 'ERR' ? decodeURIComponent(p[1]) : 'The After Effects side did not load (' + r + '). Close and reopen the panel.'));
      });
    });
  }
  async function openFiles(many, types) {
    const r = window.cep.fs.showOpenDialogEx(many, false, 'Choose files', '', types);
    return (r.data || []).map(f => decodeURIComponent(f.replace(/^file:\/\/\//, '')).replace(/\//g, '\\'));
  }

  // ---------- running ----------
  let job = null, busy = false, stop = false;

  function status(text, err, done) {
    $('status').textContent = text;
    $('status').className = err ? 'err' : done ? 'done' : '';
    if (err || done) $('status').prepend(RSIcon(err ? 'danger-triangle' : 'check-circle'));
  }
  function progress(p) { document.querySelector('#bar i').style.width = p + '%'; RSFx.progress(p); }
  function log(l) { const e = $('log'); e.textContent = (e.textContent + l + '\n').slice(-20000); e.scrollTop = e.scrollHeight; }
  function refreshButtons() {
    const work = state.tab === 'chain' || state.tab === 'tool';
    $('runLayer').hidden = $('runFiles').hidden = busy || !work;
    const own = state.tab === 'tool' && state.tool; // these two work on layers only
    if (own === 'deadframes' || own === 'bgremove') $('runFiles').hidden = true;
    const [icon, text] = own !== 'bgremove' ? ['play', 'Apply to selected layer'] : cutout.ready() ? ['scissors', 'Remove background'] : ['film', 'Open clip'];
    $('runLayer').textContent = text;
    $('runLayer').prepend(RSIcon(icon));
    $('cancel').hidden = !busy;
    $('quick').disabled = busy;
    RSFx.busy(busy);
  }

  function settings() {
    const common = { encoder: state.encoder, quality: state.quality, precision: state.precision };
    if (state.tab === 'tool') {
      return Object.assign(common, { mode: 'tool', tool: Object.assign({ type: state.tool }, state.tools[state.tool]), label: NAMES[state.tool] });
    }
    const stages = state.stages.filter(s => s.on);
    const it = stages.find(s => s.type === 'interpolate');
    const scene = state.backend === 'rocm' ? 'ssim-rocm' : 'maxxvit-directml';
    return Object.assign(common, { mode: 'chain', stages, scenechange: it && it.scene ? scene : '', slowmo: !!(it && it.slowmo),
      label: stages.map(s => s.type).join('+') });
  }

  async function outputDir(fallback) {
    let dir = state.outDir;
    if (!dir && fallback) dir = fallback;
    if (!dir) dir = (await ae('rsProjectFolder').catch(() => ['']))[0];
    dir = dir ? path.join(dir, 'RadeonScripter') : path.join(os.homedir(), 'Videos', 'RadeonScripter');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }
  function freeName(dir, name, ext) {
    const safe = name.replace(/[<>:"/\\|?*%]/g, '_');
    for (let n = 1; ; n++) {
      const f = path.join(dir, `${safe}${n > 1 ? '_' + n : ''}${ext}`);
      if (!fs.existsSync(f)) return f;
    }
  }

  // The label survives however long the source name is.
  const resultName = (name, label) => name.replace(/\.[A-Za-z0-9]{2,4}$/, '').slice(0, 60).trim() + '_' + label.replace(/\s+/g, '-');

  // Installs the ROCm engine the first time something needs it.
  async function needRocm() {
    if (RS.rocmReady()) return;
    status('First use: installing the ROCm engine (several GB, only once)…');
    job = RS.setup(['-Rocm'], () => {}, log);
    try { await job.done; } finally { job = null; }
  }
  const getAll = () => guarded(async () => {
    RS.saveSetupChoice('all');
    status('Installing the ROCm engine (several GB)…');
    let missing = '';
    const had = RS.rocmReady();
    job = RS.setup(['-Rocm', '-Models'], (d, t, name) => { progress(d / t * 100); status(`Getting the models ready ${d}/${t} · ${name}`); },
      l => { log(l); if (/^Not ready/.test(l)) missing = l; });
    try { await job.done; } finally { job = null; }
    if (!had && RS.rocmReady()) { state.backend = $('backend').value = 'rocm'; save(); renderStages(); renderTools(); }
    return missing || 'All engines and models are ready.';
  });

  async function engineRun(s, input, output, range, prefix, noAudio) {
    const run = RS.buildRun(s, input, output, range, noAudio);
    if (/engine-rocm$/.test(run.engine)) await needRocm();
    log('> ' + run.args.map(a => /\s/.test(a) ? `"${a}"` : a).join(' '));
    status(prefix + 'Starting the engine…');
    job = RS.start(run, output, p => {
      progress(p.percent);
      status(`${prefix}${p.done}/${p.total} frames · ${p.fps.toFixed(1)} fps${p.eta ? ' · ' + p.eta + ' left' : ''}`);
    }, l => {
      log(l);
      if (/Exporting model/.test(l)) status(prefix + 'Preparing the model for this resolution (once per size)…');
      else if (/Downloading/i.test(l)) status(prefix + 'Downloading the model (only once)…');
    });
    try { await job.done; } finally { job = null; }
  }

  async function guarded(work) {
    if (busy) return;
    busy = true; stop = false; refreshButtons(); progress(0); $('log').textContent = '';
    try { status(await work(), false, true); progress(100); }
    catch (e) { status(e.message, true); (e.log || []).slice(-15).forEach(log); progress(0); }
    finally { busy = false; refreshButtons(); }
  }

  const cutout = RSCutout({ needRocm, el, field, select, ae, iconButton, status, progress, log, guarded, save, hideSource: () => state.hideSource,
    setJob: j => { job = j; }, stopped: () => stop, busy: () => busy, changed: () => refreshButtons(), rerender: () => renderTools() });
  const runCutout = () => (cutout.ready() ? cutout.apply(async (name, label, ext) => freeName(await outputDir(), resultName(name, label), ext)) : cutout.open(state.tools.bgremove));

  const removeKeys = () => guarded(async () => `${(await ae('rsRemoveKeys'))[0]} keys deleted.`);

  const runDeadFrames = () => guarded(async () => {
    const o = state.tools.deadframes, [comp, ...layers] = (await ae('rsSelection')).map(Number);
    let dead = 0, total = 0;
    for (let n = 0; n < layers.length; n++) {
      if (stop) throw new Error('Cancelled.');
      const prefix = layers.length > 1 ? `[${n + 1}/${layers.length}] ` : '';
      const [name, frameCount, ...files] = await ae('rsScanLayer', comp, layers[n]);
      const count = Number(frameCount), leaves = [];
      for (let i = 0; i < files.length; i += 3) {
        const frames = files[i + 2].split('_').map(x => (x === '' ? null : Number(x)));
        let first = Infinity, last = 0;
        for (const f of frames) if (f !== null) { first = Math.min(first, f); last = Math.max(last, f); }
        job = RS.analyzeChanges(files[i], first, last - first + 1, Number(files[i + 1]), o,
          (d, t) => { progress(d / t * 100); status(`${prefix}${d}/${t} frames scanned`); });
        try { leaves.push({ frames, first, changed: await job.done }); } finally { job = null; }
      }
      const kept = RS.liveFrames(leaves, count, o.fast);
      await ae('rsDeadFrames', comp, layers[n], kept);
      log(`${name}: kept ${kept.length} of ${count} frames`);
      dead += count - kept.length; total += count;
    }
    return `Removed ${dead} dead frames out of ${total}.`;
  });

  const runLayer = () => state.tab === 'tool' && state.tool === 'bgremove' ? runCutout() : state.tab === 'tool' && state.tool === 'deadframes' ? runDeadFrames() : guarded(async () => {
    const s = settings();
    RS.featureArgs(s);
    let [file, a, b, comp, layer, name, mode] = await ae('rsDescribe', state.forceRender, state.tab === 'tool' && (state.tool === 'dedup' || state.tool === 'autoclip'));
    a = Number(a); b = Number(b); comp = Number(comp); layer = Number(layer);
    const tool = s.mode === 'tool' ? s.tool.type : '';
    let temp = '', range = { in: a, out: b };
    if (mode === 'render') {
      status('After Effects is pre-rendering…');
      [temp] = await ae('rsPreRender', comp, layer, path.join(os.tmpdir(), 'rs_' + Date.now()), a, b);
      file = temp; range = null;
    } else if (RS.farIn(range)) {
      const copy = path.join(os.tmpdir(), 'rs_clip_' + Date.now() + '.mkv');
      status('Copying the clip out of the long video…');
      try {
        job = await RS.isolate(file, range, copy, (d, t) => { progress(d / t * 100); status(`Copying the clip out of the long video ${d}/${t}`); });
        if (job) { await job.done; file = temp = copy; range = null; }
        else log('Long clip: the engine reads the video from its start, so the first frame can take minutes.');
      } catch (e) {
        if (fs.existsSync(copy)) fs.unlinkSync(copy);
        if (stop) throw e;
        log('The clip could not be copied out, reading the video from its start: ' + e.message);
      } finally { job = null; }
      if (stop) throw new Error('Cancelled.');
      progress(0);
    }
    const out = freeName(await outputDir(), resultName(name, s.label), RS.outputExtension(s));
    try { await engineRun(s, file, out, range, '', true); }
    finally { if (temp && fs.existsSync(temp)) fs.unlinkSync(temp); }

    if (tool === 'autoclip') {
      const cuts = fs.readFileSync(out, 'utf8').split(/\s+/).map(Number).filter(n => n > 0);
      const rel = cuts.map(c => (range ? c - range.in : c)); // the engine reports source time
      const [n] = await ae('rsSplit', comp, layer, rel);
      return `Split at ${n} scene cuts.`;
    }
    if (tool === 'dedup') {
      const d = JSON.parse(fs.readFileSync(out, 'utf8'));
      await ae('rsDedup', comp, layer, d.kept, d.fps);
      return `${d.frames - d.kept.length} repeated frames removed.`;
    }
    const matte = tool === 'depth';
    const [made] = mode === 'render'
      ? await ae('rsImportBaked', out, comp, layer, s.label, matte, state.hideSource && !matte, a)
      : await ae('rsImport', out, comp, layer, s.label, matte, state.hideSource && !matte, s.slowmo === true, a);
    return `Done: ${made}`;
  });

  const runFiles = () => guarded(async () => {
    const s = settings();
    RS.featureArgs(s);
    const files = await openFiles(true, ['mp4', 'mkv', 'mov', 'avi', 'webm', 'm4v', 'm2ts', 'mts']);
    if (!files.length) throw new Error('No files were chosen.');
    let n = 0;
    for (const f of files) {
      if (stop) throw new Error('Cancelled.');
      n++;
      const out = freeName(await outputDir(path.dirname(f)), resultName(path.basename(f), s.label), await RS.containerFor(f, RS.outputExtension(s)));
      await engineRun(s, f, out, null, files.length > 1 ? `[${n}/${files.length}] ` : '');
      log('Output: ' + out);
    }
    return `${files.length} files done.`;
  });

  const quickRender = () => guarded(async () => {
    status('After Effects is rendering…');
    const [raw, name] = await ae('rsRenderComp', path.join(os.tmpdir(), 'rs_quick_' + Date.now()));
    const out = freeName(await outputDir(), name, '.mp4');
    status('Compressing with AMF…');
    try {
      const p = RS.spawnLines(RS.ffmpeg(), RS.encodeArgs(raw, out, state), {}, log);
      job = { cancel: p.cancel };
      const r = await p.done;
      if (stop) throw new Error('Cancelled.');
      if (r.code !== 0) { const e = new Error('Encoding failed: ' + (r.log.pop() || r.code)); e.log = r.log; throw e; }
    } finally { job = null; if (fs.existsSync(raw)) fs.unlinkSync(raw); }
    return 'Done: ' + out;
  });

  // ---------- start ----------
  document.querySelectorAll('#tabs button').forEach(b => { b.onclick = () => showTab(b.dataset.tab); });
  ['encoder', 'quality', 'precision', 'outDir', 'backend'].forEach(k => {
    $(k).value = state[k];
    $(k).onchange = () => { state[k] = $(k).value; save(); if (k === 'backend') { renderStages(); renderTools(); } };
  });
  ['hideSource', 'forceRender'].forEach(k => { $(k).checked = state[k]; $(k).onchange = () => { state[k] = $(k).checked; save(); }; });
  $('motion').checked = state.motion;
  $('motion').onchange = () => { state.motion = $('motion').checked; save(); RSFx.motion(state.motion); };
  RSFx.motion(state.motion);
  $('pickOut').onclick = () => {
    const r = window.cep.fs.showOpenDialogEx(false, true, 'Output folder', state.outDir || '');
    if (r.data && r.data[0]) { state.outDir = $('outDir').value = decodeURIComponent(r.data[0].replace(/^file:\/\/\//, '')).replace(/\//g, '\\'); save(); }
  };
  $('runLayer').onclick = runLayer;
  $('runFiles').onclick = runFiles;
  $('quick').onclick = quickRender;
  $('cancel').onclick = () => { stop = true; if (job) job.cancel(); };
  window.addEventListener('unload', () => { if (job) job.cancel(); cutout.close(); });

  // Until the ROCm engine is there, DirectML is the default; choosing ROCm installs it on first use.
  if (!RS.rocmReady()) {
    document.querySelector('#backend option[value=rocm]').textContent += ', installs on first use';
    if (!saved.backend) { state.backend = 'directml'; $('backend').value = 'directml'; }
  }
  const ask = on => { $('setup').hidden = !on; if (on) $('setupLater').focus(); };
  $('setupAll').onclick = () => { ask(false); getAll(); };
  $('setupLater').onclick = () => { RS.saveSetupChoice('later'); ask(false); };
  $('getAll').onclick = getAll;
  if (!RS.setupChoice()) ask(true);
  RS.cp.execFile('powershell', ['-NoProfile', '-Command', "(Get-CimInstance Win32_VideoController | Where-Object PNPDeviceID -match 'VEN_1002' | Select-Object -First 1).Name"],
    { windowsHide: true }, (e, out) => { $('gpu').textContent = e || !out.trim() ? 'No AMD graphics card found' : out.trim(); });
  RS.hasAv1().then(ok => {
    if (ok) $('encoder').append(el('option', { value: 'av1_amf', textContent: 'AV1 AMF' }));
    else if (state.encoder === 'av1_amf') state.encoder = 'h264_amf';
    $('encoder').value = state.encoder;
  });
  renderStages(); renderTools(); showTab(state.tab);
})();
