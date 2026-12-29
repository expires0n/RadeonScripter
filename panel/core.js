// Radeon Scripter core: turns panel settings into an engine run. No UI in here,
// so tests/core.test.js can run it with plain Node.
(function () {
  const req = typeof cep_node !== 'undefined' ? cep_node.require : require;
  const fs = req('fs'), path = req('path'), cp = req('child_process'), os = req('os');

  const HOME = path.join(process.env.APPDATA || os.homedir(), 'RadeonScripter');
  const CRASH_ON_EXIT = 3221226505; // 0xC0000409: the ncnn runtime dies after the file is finished

  const base = m => m.replace(/-(rocm|directml|ncnn)$/, '');

  // AMF presets. The engine's own ones leave the QP at the driver default.
  function encoderArgs(s, noAudio) {
    const q = Number(s.quality) || 18;
    const amf = (c, extra) => `${c} -rc cqp -qp_i ${q} -qp_p ${q} -quality quality${extra || ''}${noAudio ? ' -an' : ''}`;
    switch (s.encoder) {
      case 'h264_amf': return ['--custom_encoder', amf('h264_amf')];
      case 'hevc_amf': return ['--custom_encoder', amf('hevc_amf')];
      case 'hevc_amf_10bit': return ['--bit_depth', '16bit', '--custom_encoder', amf('hevc_amf', ' -pix_fmt p010le')];
      case 'av1_amf': return ['--custom_encoder', amf('av1_amf')];
      default: return noAudio ? ['--custom_encoder', s.encoder + ' -an'] : ['--encode_method', s.encoder];
    }
  }

  function interpolateValues(i) {
    const v = [i.method, `${Number(i.factor) || 2}x`];
    if (i.ensemble && !/-ncnn$|ultra/.test(i.method)) v.push('ensemble');
    return v;
  }

  // s: { mode, stages: [{type, ...}], tool: {type, ...}, encoder, quality, precision, scenechange, slowmo }
  function featureArgs(s) {
    if (s.mode === 'tool') {
      const t = s.tool;
      switch (t.type) {
        case 'depth': return ['--depth', '--depth_method', t.method, '--depth_quality', t.quality || 'low'];
        case 'segment': return ['--segment', '--segment_method', t.method];
        case 'moblur': return ['--moblur', '--moblur_method', t.method, '--moblur_factor', String(t.factor || 8),
          '--moblur_shutter_angle', String(t.shutter ?? 180)];
        case 'obj_detect': return ['--obj_detect', '--obj_detect_method', t.method];
        case 'stabilize': return ['--stabilize', '--stabilize_method', t.method];
        case 'dedup': return ['--dedup', '--dedup_frames', '--dedup_method', t.method, '--dedup_sens', String(t.sens ?? 35)];
        case 'autoclip': return ['--autoclip', '--autoclip_method', t.method, '--autoclip_sens', String(t.sens ?? 50)];
      }
      throw new Error('Unknown tool: ' + t.type);
    }
    const args = [];
    let interpolates = false;
    for (const st of s.stages) {
      if (st.type === 'restore') args.push('--restore', st.method);
      if (st.type === 'upscale') args.push('--upscale', st.method, ...(st.model ? ['model=' + st.model] : []));
      if (st.type === 'resize') args.push('--resize', st.size);
      if (st.type === 'interpolate') {
        interpolates = true;
        if (st.smooth) args.push('--smooth_dedup', ...interpolateValues(st), 'detector=block', `sens=${st.sens ?? 35}`);
        else args.push('--interpolate', ...interpolateValues(st), ...(Number(st.resample) ? ['resample=' + st.resample] : []));
      }
    }
    if (!args.length) throw new Error('Turn on at least one step.');
    if (interpolates && s.scenechange) args.push('--scenechange', s.scenechange);
    if (interpolates && s.slowmo) args.push('--slowmo');
    return args;
  }

  function outputExtension(s) {
    if (s.mode === 'tool') {
      if (s.tool.type === 'segment') return '.mov';
      if (s.tool.type === 'dedup') return '.json';
      if (s.tool.type === 'autoclip') return '.txt';
    }
    return s.encoder === 'prores' ? '.mov' : '.mp4';
  }

  function engineFor(args) {
    return path.join(HOME, args.some(a => /-rocm$/.test(a)) ? 'engine-rocm' : 'engine');
  }

  // noAudio: for layers, whose sound stays on the source layer in After Effects.
  function buildRun(s, input, output, range, noAudio) {
    const args = ['--input', input, '--output', output];
    if (range && range.in > 0.0005) args.push('--inpoint', range.in.toFixed(4));
    if (range && range.out) args.push('--outpoint', range.out.toFixed(4));
    args.push(...featureArgs(s), '--precision', s.precision || 'fp16');
    const ext = path.extname(output);
    if (['.mp4', '.mov'].includes(ext) && !(s.mode === 'tool' && s.tool.type === 'segment')) {
      args.push(...encoderArgs(s, noAudio));
    }
    return { engine: engineFor(args), args };
  }

  function parseProgress(line) {
    const m = /(\d+)\/(\d+) \((\d+)%\) ([\d.]+) fps/.exec(line);
    if (!m) return null;
    const eta = /ETA ([\d:]+)/.exec(line);
    return { done: +m[1], total: +m[2], percent: +m[3], fps: +m[4], eta: eta ? eta[1] : '' };
  }

  const clean = l => l.replace(/\x1b\[[0-9;]*m/g, '').replace(/\0/g, '').trim();

  // Runs a program; resolves { code, log }. onLine gets each cleaned output line.
  function spawnLines(exe, args, opts, onLine) {
    const child = cp.spawn(exe, args, Object.assign({ windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }, opts));
    const log = [];
    const done = new Promise((resolve, reject) => {
      const feed = () => {
        let rest = '';
        return d => {
          rest += d.toString('utf8');
          const parts = rest.split(/\r\n|\n|\r/);
          rest = parts.pop();
          for (const p of parts) { const l = clean(p); if (l) { log.push(l); if (onLine) onLine(l); } }
        };
      };
      child.stdout.on('data', feed());
      child.stderr.on('data', feed());
      child.on('error', reject);
      child.on('close', code => resolve({ code, log }));
    });
    return { child, done, cancel: () => cp.spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }) };
  }

  function start(run, output, onProgress, onLine) {
    const py = path.join(run.engine, 'python.exe');
    if (!fs.existsSync(py)) throw new Error('Engine not found: ' + run.engine + ' (run install.ps1)');
    if (fs.existsSync(output)) fs.unlinkSync(output);
    // OpenCV's OpenCL hangs the process at exit on the AMD driver (seen with stabilize): keep it off.
    const env = Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1',
      RS_PROGRESS_INTERVAL: '0.5', OPENCV_OPENCL_RUNTIME: 'disabled' });
    // torch.compile needs Triton, which ROCm on Windows lacks: every run lost 4 seconds trying.
    if (/engine-rocm$/.test(run.engine)) env.TORCHDYNAMO_DISABLE = '1';
    let cancelled = false;
    const p = spawnLines(py, ['main.py', ...run.args], { cwd: run.engine, env }, l => {
      const pr = parseProgress(l);
      if (pr) onProgress(pr); else if (onLine) onLine(l);
    });
    const done = p.done.then(async ({ code, log }) => {
      if (cancelled) throw new Error('Cancelled.');
      const size = fs.existsSync(output) ? fs.statSync(output).size : -1;
      const failed = log.some(l => /Processing (FAILED|failed)/.test(l));
      const ncnnExit = code === CRASH_ON_EXIT && run.args.some(a => /-ncnn$/.test(a)) && log.some(l => /Total Execution Time/.test(l));
      const emptyOk = path.extname(output) === '.txt' && size === 0; // no cuts found
      if ((code === 0 || ncnnExit) && !failed && (size > 0 || emptyOk)) {
        if (/\.(mp4|mov)$/.test(output) && !(await probe(output)).some(x => x.codec_type === 'video')) {
          const e = new Error('The engine wrote a broken video: ' + output); e.log = log; throw e;
        }
        return { output, log };
      }
      const why = log.filter(l => /FAILED|failed|Error|error:/.test(l)).pop() || log[log.length - 1] || `exit code ${code}`;
      const oom = /out of memory|OutOfMemory|E_OUTOFMEMORY|8007000E/i.test(why);
      const err = new Error(oom ? 'The graphics card ran out of memory. Lower the quality one step, pick a smaller model or use a lower resolution clip.' : why);
      err.log = log; throw err;
    });
    return { done, cancel: () => { cancelled = true; p.cancel(); } };
  }

  // ---------- dead frames ----------
  // Same idea as the "Duplicate Frames Remover" script: a frame is dead when it does not
  // differ from the one before it. Each frame is averaged down to a small grid, which
  // hides compression noise, and the grid cells are compared. The limits were set on
  // 1080p HEVC anime against the engine's dedupnet detector.
  function deadFrameProfile(o) {
    if (o.accuracy === 'low') return { w: 32, h: 18, rank: 0, limit: 4 };
    // Small movements: a weaker change counts, if at least three cells show it.
    if (o.small && !o.fast) return { w: 64, h: 36, rank: 2, limit: 3 };
    return { w: 64, h: 36, rank: 0, limit: 4 };
  }

  // Did the picture change against the previous frame? One flag per frame.
  function analyzeChanges(file, first, count, fps, o, onProgress) {
    const p = deadFrameProfile(o), size = p.w * p.h * 3, changed = [];
    const args = ['-v', 'error', ...(first > 0 ? ['-ss', ((first - 0.25) / fps).toFixed(6)] : []), '-i', file, '-map', '0:v:0',
      '-frames:v', String(count), '-fps_mode', 'passthrough', '-vf', `scale=${p.w}:${p.h}:flags=area,format=rgb24`, '-f', 'rawvideo', '-'];
    const child = cp.spawn(ffmpeg(), args, { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let rest = Buffer.alloc(0), prev = null, err = '', cancelled = false;
    child.stderr.on('data', d => { err += d; });
    child.stdout.on('data', d => {
      rest = rest.length ? Buffer.concat([rest, d]) : d;
      while (rest.length >= size) {
        const f = rest.subarray(0, size);
        rest = rest.subarray(size);
        if (!prev) changed.push(true);
        else {
          const top = [0, 0, 0]; // the three strongest cell changes
          for (let i = 0; i < size; i += 3) {
            const v = Math.max(Math.abs(f[i] - prev[i]), Math.abs(f[i + 1] - prev[i + 1]), Math.abs(f[i + 2] - prev[i + 2]));
            if (v > top[0]) { top[2] = top[1]; top[1] = top[0]; top[0] = v; }
            else if (v > top[1]) { top[2] = top[1]; top[1] = v; }
            else if (v > top[2]) top[2] = v;
          }
          changed.push(top[p.rank] > p.limit);
        }
        prev = Buffer.from(f);
        if (onProgress && changed.length % 24 === 0) onProgress(changed.length, count);
      }
    });
    const done = new Promise((resolve, reject) => {
      child.on('error', reject);
      child.on('close', () => {
        if (cancelled) reject(new Error('Cancelled.'));
        else if (!changed.length) reject(new Error('The video could not be read: ' + (err.trim().split('\n').pop() || file)));
        else resolve(changed);
      });
    });
    return { done, cancel: () => { cancelled = true; child.kill(); } };
  }

  // Which comp frames to keep. Each leaf is one video file the layer shows: frames[k] is
  // its file frame at comp frame k (null = not visible), changed[0] belongs to file frame
  // `first`. Fast mode skips two frames after every new one.
  function liveFrames(leaves, count, fast) {
    const moved = (l, k) => {
      const a = l.frames[k - 1], b = l.frames[k];
      if (a === null || b === null) return a !== b;
      for (let i = Math.min(a, b) + 1; i <= Math.max(a, b); i++) if (l.changed[i - l.first]) return true;
      return false;
    };
    const kept = [0];
    let skip = 0;
    for (let k = 1; k < count; k++) {
      if (skip > 0) { skip--; continue; }
      if (leaves.some(l => moved(l, k))) { kept.push(k); if (fast) skip = 2; }
    }
    return kept;
  }

  // ---------- background remover ----------
  // Runs ffmpeg; rejects with its last line. total: frames, for progress.
  function ffmpegJob(args, output, total, onProgress) {
    let cancelled = false;
    const p = spawnLines(ffmpeg(), ['-y', '-v', 'error', '-progress', 'pipe:1', ...args, output], {}, l => {
      const m = /^frame=\s*(\d+)/.exec(l);
      if (m && onProgress) onProgress(Math.min(+m[1], total), total);
    });
    const done = p.done.then(r => {
      if (cancelled) throw new Error('Cancelled.');
      if (r.code !== 0 || !fs.existsSync(output)) {
        throw new Error('The video could not be prepared: ' + (r.log.filter(l => !/^\w+=/.test(l)).pop() || r.code));
      }
      return output;
    });
    return { done, cancel: () => { cancelled = true; p.cancel(); } };
  }

  // The engine cannot seek: it decodes a file from its first frame up to the clip, which for a
  // scene 40 minutes into a film takes minutes. Such a clip is first copied out, losslessly and
  // frame for frame. Resolves to null when reading from the start is the better deal.
  const SEEK_FROM = 15, COPY_MAX = 120; // seconds; a copied 1080p frame takes about 1 MB
  const farIn = range => !!range && range.in > SEEK_FROM;
  async function isolate(file, range, output, onProgress) {
    if (/\.(ts|m2ts|mts|mpe?g|vob)$/i.test(file)) return null; // seeking in these is not exact
    if (!farIn(range) || !range.out || range.out - range.in > COPY_MAX) return null;
    const v = (await probe(file, 'codec_type,avg_frame_rate,r_frame_rate')).find(x => x.codec_type === 'video') || {};
    const rate = t => { const [a, b] = String(t || '').split('/').map(Number); return a > 0 && b > 0 ? a / b : 0; };
    const fps = rate(v.avg_frame_rate) || rate(v.r_frame_rate);
    if (!fps) return null;
    const first = Math.round(range.in * fps), count = Math.max(1, Math.round(range.out * fps) - first);
    // A quarter frame early: half a frame rounds to the frame before in AVI.
    return ffmpegJob(['-ss', ((first - 0.25) / fps).toFixed(6), '-i', file, '-map', '0:v:0', '-frames:v', String(count),
      '-fps_mode', 'passthrough', '-c:v', 'ffv1', '-level', '3', '-g', '1', '-slices', '16'], output, count, onProgress);
  }

  // Input options and filter that pick source frames first..first+count, one per frame.
  const seek = (file, first, fps) => [...(first > 0 ? ['-ss', ((first - 0.25) / fps).toFixed(6)] : []), '-i', file];
  const steady = (fps, rate) => `fps=${fps.toFixed(6)}:round=near,setpts=N/(${rate.toFixed(6)}*TB)`;

  // A small, fast-seeking copy of the frames in use. Frame n of it is source frame first + n.
  function proxy(file, first, count, fps, rate, output, onProgress) {
    return ffmpegJob([...seek(file, first, fps), '-map', '0:v:0', '-an',
      '-vf', `${steady(fps, rate)},scale='min(1920,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1`,
      '-r', rate.toFixed(6), '-frames:v', String(count), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '14', '-g', '12', '-bf', '0', '-pix_fmt', 'yuv420p'],
      output, count, onProgress);
  }

  // The clip at full size with its background transparent: ProRes 4444 with alpha.
  // c: { file, first, count, fps, rate, width, height }
  async function cutVideo(c, mattes, output, onProgress) {
    const v = (await probe(c.file, 'pix_fmt,color_space')).find(x => x.pix_fmt) || {};
    const rgb = /rgb|bgr|gbr/.test(v.pix_fmt || ''), known = v.color_space && v.color_space !== 'unknown';
    const from = rgb || known ? '' : `:in_color_matrix=${c.height >= 720 ? 'bt709' : 'bt601'}`;
    const size = `${c.width}:${c.height}`;
    return ffmpegJob([...seek(c.file, c.first, c.fps), '-framerate', c.rate.toFixed(6), '-start_number', '0', '-i', path.join(mattes, '%06d.png'),
      '-filter_complex', `[0:v:0]${steady(c.fps, c.rate)},scale=${size}${from}:out_color_matrix=bt709:out_range=tv,setsar=1,format=yuv444p10le[v];[1:v]format=gray,scale=${size}:flags=bicubic,setsar=1[a];[v][a]alphamerge=shortest=1[o]`,
      '-map', '[o]', '-an', '-r', c.rate.toFixed(6), '-frames:v', String(c.count), '-c:v', 'prores_aw', '-profile:v', '4', '-vendor', 'apl0', '-pix_fmt', 'yuva444p10le',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'], output, c.count, onProgress);
  }
  // The engine's SAM 2 helper: one process that keeps the model and the clip loaded.
  function samSession(onStatus, onLine) {
    const engine = path.join(HOME, 'engine-rocm'), py = path.join(engine, 'python.exe');
    if (!fs.existsSync(py)) throw new Error('Background Remover needs the ROCm engine (run install.ps1).');
    const child = cp.spawn(py, ['main.py', '--sam_session'], { cwd: engine, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: Object.assign({}, process.env, { PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1', PYTHONUNBUFFERED: '1', OPENCV_OPENCL_RUNTIME: 'disabled', TORCHDYNAMO_DISABLE: '1' }) });
    const waiting = new Map(), mark = '@@TAS-SAM ';
    let id = 0, rest = Buffer.alloc(0), closed = false, active = null;
    const fail = why => { closed = true; waiting.forEach(w => w.reject(new Error(why))); waiting.clear(); };
    child.on('error', e => fail(e.message));
    child.on('close', () => fail('The selection engine closed. Open the clip again.'));
    child.stdin.on('error', () => {});
    child.stderr.on('data', d => { if (onLine) String(d).split(/[\r\n]+/).map(clean).filter(Boolean).forEach(onLine); });
    child.stdout.on('data', d => {
      rest = Buffer.concat([rest, d]);
      for (let n; (n = rest.indexOf(10)) >= 0; rest = rest.subarray(n + 1)) {
        const l = rest.subarray(0, n).toString('utf8').trim();
        if (!l.startsWith(mark)) continue;
        const m = JSON.parse(l.slice(mark.length));
        if (m.event === 'status') onStatus(m.message);
        else if (m.event === 'progress') { if (active) active(m); }
        else if (waiting.has(m.id)) {
          const w = waiting.get(m.id); waiting.delete(m.id);
          if (m.ok) w.resolve(m); else w.reject(new Error(m.error));
        }
      }
    });
    return {
      ask: (cmd, fields, onProgress) => new Promise((resolve, reject) => {
        if (closed) return reject(new Error('The selection engine closed. Open the clip again.'));
        if (onProgress) active = onProgress;
        waiting.set(++id, { resolve, reject });
        child.stdin.write(JSON.stringify(Object.assign({ id, cmd }, fields)) + '\n');
      }),
      cancel: () => child.stdin.write('{"cmd":"cancel"}\n'),
      closed: () => closed,
      close: () => { if (!closed) { fail('Cancelled.'); child.kill(); } }
    };
  }

  // Quick render: AMF encode of a lossless AE render.
  function encodeArgs(input, output, s) {
    const q = String(Number(s.quality) || 18);
    const ten = s.encoder === 'hevc_amf_10bit';
    const codec = /amf/.test(s.encoder) ? s.encoder.replace('_10bit', '') : 'h264_amf';
    return ['-y', '-hide_banner', '-i', input, '-vf', 'scale=out_color_matrix=bt709:out_range=tv',
      '-c:v', codec, '-rc', 'cqp', '-qp_i', q, '-qp_p', q, '-quality', 'quality', '-pix_fmt', ten ? 'p010le' : 'yuv420p',
      '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      ...(codec === 'hevc_amf' ? ['-tag:v', 'hvc1'] : []), '-c:a', 'aac', '-b:a', '320k', '-movflags', '+faststart', output];
  }

  // ---------- setup ----------
  // Copying an engine can stop half way: ROCm counts only once AMD's kernels are in.
  function rocmReady() {
    try { return fs.existsSync(path.join(HOME, 'engine-rocm', 'python.exe')) && fs.readdirSync(path.join(HOME, 'engine-rocm', 'Lib', 'site-packages')).some(n => /^amd_torch_device/.test(n)); }
    catch (e) { return false; }
  }
  // null until the user has answered "Download everything now?".
  function setupChoice() {
    try { return JSON.parse(fs.readFileSync(path.join(HOME, 'setup.json'), 'utf8')).choice || null; } catch (e) { return null; }
  }
  const saveSetupChoice = choice => fs.writeFileSync(path.join(HOME, 'setup.json'), JSON.stringify({ choice }));
  // what: '-Rocm' and/or '-Models'. onStep(done, total, name) follows the models.
  function setup(what, onStep, onLine) {
    const script = path.join(HOME, 'setup', 'install.ps1');
    if (!fs.existsSync(script)) throw new Error('The setup files are missing. Run install.ps1 again.');
    let cancelled = false;
    const p = spawnLines('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script, ...what], {}, l => {
      const m = /^@@RS-SETUP (\d+)\/(\d+) (.*)/.exec(l);
      if (m) onStep(+m[1], +m[2], m[3]); else if (onLine) onLine(l);
    });
    const done = p.done.then(({ code, log }) => {
      if (cancelled) throw new Error('Cancelled. The download continues from here next time.');
      if (code !== 0) { const e = new Error('Setup failed: ' + (log.filter(l => /could not|not found|failed|Exception/i.test(l))[0] || log[log.length - 1] || code)); e.log = log; throw e; }
      return log;
    });
    return { done, cancel: () => { cancelled = true; p.cancel(); } };
  }

  const ffmpeg = () => path.join(HOME, 'engine', 'ffmpeg_shared', 'ffmpeg.exe');

  // The file's streams; [] when it cannot be read.
  async function probe(file, fields) {
    try {
      const r = await spawnLines(path.join(path.dirname(ffmpeg()), 'ffprobe.exe'),
        ['-v', 'error', '-show_entries', 'stream=' + (fields || 'codec_type,codec_name'), '-of', 'json', file], {}).done;
      return r.code === 0 ? JSON.parse(r.log.join('\n')).streams || [] : [];
    } catch (e) { return []; }
  }

  // The engine writes a broken MP4 when it copies PCM sound into it; MOV holds PCM fine.
  async function containerFor(input, ext) {
    const pcm = (await probe(input)).some(x => /^pcm_/.test(x.codec_name || ''));
    return ext === '.mp4' && pcm ? '.mov' : ext;
  }

  async function hasAv1() {
    try {
      const r = await spawnLines(ffmpeg(), ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=640x360:d=0.1', '-c:v', 'av1_amf', '-f', 'null', '-'], {}).done;
      return r.code === 0;
    } catch (e) { return false; }
  }

  const api = { HOME, base, featureArgs, buildRun, outputExtension, parseProgress, start, spawnLines, encodeArgs, analyzeChanges, liveFrames, farIn, isolate, proxy, cutVideo, samSession, ffmpeg, probe, containerFor, hasAv1, rocmReady, setupChoice, saveSetupChoice, setup, fs, path, os, cp };
  if (typeof module !== 'undefined' && module.exports && typeof cep_node === 'undefined' && typeof document === 'undefined') module.exports = api;
  else window.RS = api;
})();
