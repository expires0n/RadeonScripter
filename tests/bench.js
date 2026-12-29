// Times the panel's features on this machine, through the panel's own code.
//   node tests/bench.js <1080p clip> <540p clip> <clip with cuts> <work folder> [group ...]
// Every run is a fresh engine process, as in the panel, so start-up and model loading count.
// Each case runs twice: the first run may download a model or compile kernels, the second
// one is the result. Results are merged into <work folder>/bench.json.
const RS = require('../panel/core.js'), M = require('../panel/methods.js');
const { fs, path, cp, os } = RS;
const [full, half, cuts, work, ...only] = process.argv.slice(2);
if (!work) { console.error('usage: node tests/bench.js <1080p clip> <540p clip> <clip with cuts> <work folder> [group ...]'); process.exit(2); }

const chain = (type, method, more) => ({ mode: 'chain', stages: [Object.assign({ type, method }, more)] });
const tool = (type, method, more) => ({ mode: 'tool', tool: Object.assign({ type, method }, more) });
const known = (cap, list) => list.filter(m => Object.values(M[cap]).some(x => x.includes(m)));
const cases = [];
const add = (group, input, cap, list, make) => known(cap, list).forEach(m => cases.push({ group, input, name: m, s: make(m) }));

add('upscale', half, 'upscale', ['shufflecugan-rocm', 'shufflecugan-directml', 'shufflecugan-ncnn', 'span-rocm', 'span-directml', 'span-ncnn', 'cyte-rocm', 'cyte-directml',
  'open-proteus-rocm', 'aniscale2-rocm', 'rtmosr-rocm', 'saryn-rocm', 'fallin_soft-rocm', 'fallin_strong-rocm', 'smosr-rocm', 'adore-directml', 'artcnn_c4f16-directml', 'artcnn_c4f32-directml', 'artcnn_r8f64-directml'], m => chain('upscale', m));
add('upscale4k', full, 'upscale', ['shufflecugan-rocm', 'shufflecugan-directml', 'span-rocm', 'cyte-rocm'], m => chain('upscale', m));
add('interpolate', full, 'interpolate', ['rife4.6-rocm', 'rife4.6-directml', 'rife4.6-ncnn', 'rife4.22-lite-rocm', 'rife4.22-lite-directml', 'rife4.22-lite-ncnn', 'rife4.25-rocm', 'rife4.25-directml',
  'rife4.25-lite-rocm', 'rife4.25-heavy-rocm', 'rife_elexor-rocm'], m => chain('interpolate', m, { factor: 2 }));
add('restore', full, 'restore', ['anime1080fixer-rocm', 'anime1080fixer-directml', 'deh264_span-rocm', 'dehalo-rocm', 'fastlinedarken-rocm', 'linethinner-lite-rocm', 'hurrdeblur-rocm', 'scunet-rocm', 'autocas'], m => chain('restore', m));
add('depth', full, 'depth', ['small_v2-rocm', 'small_v2-directml', 'limbo_v3-rocm', 'small_v3-rocm', 'base_v3-rocm', 'video_small_v2-rocm', 'video_limbo_v3-rocm'], m => tool('depth', m, { quality: 'low' }));
for (const quality of ['medium', 'high']) for (const m of ['small_v2-rocm', 'limbo_v3-rocm']) cases.push({ group: 'depth', input: full, name: `${m} ${quality}`, s: tool('depth', m, { quality }) });
add('tools', full, 'moblur', ['rife4.6-rocm', 'rife4.25-rocm', 'rife4.25-directml'], m => tool('moblur', m, { factor: 8, shutter: 180 }));
add('tools', full, 'obj_detect', ['yolov9_small-directml', 'yolov9_medium-directml', 'yolov9_large-directml'], m => tool('obj_detect', m));
add('tools', full, 'stabilize', ['classic', 'dut-rocm'], m => tool('stabilize', m));
add('tools', full, 'dedup', ['block', 'ssim', 'ssim-rocm', 'flownets-rocm', 'vmaf', 'dedupnet'], m => tool('dedup', m, { sens: 35 }));
add('autoclip', cuts, 'autoclip', ['maxxvit-directml', 'transnetv2-rocm', 'omnishotcut-rocm', 'pyscenedetect'], m => tool('autoclip', m, { sens: 50 }));
cases.push({ group: 'chain', input: half, name: 'shufflecugan + rife4.25 (ROCm)', s: { mode: 'chain', scenechange: 'ssim-rocm', stages: [{ type: 'upscale', method: 'shufflecugan-rocm' }, { type: 'interpolate', method: 'rife4.25-rocm', factor: 2 }] } });

const frames = f => Number(cp.execFileSync(RS.ffmpeg().replace('ffmpeg.exe', 'ffprobe.exe'), ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries', 'stream=nb_read_packets', '-of', 'csv=p=0', f]).toString().replace(/[^\d]/g, ''));

(async () => {
  fs.mkdirSync(work, { recursive: true });
  const file = path.join(work, 'bench.json'), all = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const keep = (key, v) => { all[key] = v; fs.writeFileSync(file, JSON.stringify(all, null, 1)); console.log(key, JSON.stringify(v)); };
  for (const c of cases) {
    if (only.length && !only.includes(c.group)) continue;
    const kind = c.s.mode === 'tool' ? c.s.tool.type : c.group, key = `${c.group}/${kind}/${c.name}`;
    if (all[key] && !all[key].error) continue;
    const s = Object.assign({ encoder: 'h264_amf', quality: 16, precision: 'fp16', scenechange: '' }, c.s);
    const out = path.join(work, key.replace(/[^\w.+-]+/g, '_') + RS.outputExtension(s)), seconds = [];
    try {
      let busy = 0;
      for (let n = 0; n < 2; n++) {
        const t = Date.now(), r = await RS.start(RS.buildRun(s, c.input, out, null, true), out, () => {}).done;
        seconds.push(+((Date.now() - t) / 1000).toFixed(1));
        const m = r.log.map(l => /Total Execution Time: ([\d.]+)/.exec(l)).filter(Boolean).pop(); busy = m ? +m[1] : 0; // without start-up
      }
      keep(key, { frames: frames(c.input), first: seconds[0], second: seconds[1], processing: busy, out: path.basename(out) });
    } catch (e) { keep(key, { error: e.message.slice(0, 200) }); }
  }
  if (!only.length || only.includes('cutout')) {
    const n = frames(full), size = JSON.parse(cp.execFileSync(RS.ffmpeg().replace('ffmpeg.exe', 'ffprobe.exe'), ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height,r_frame_rate', '-of', 'json', full])).streams[0];
    const [a, b] = size.r_frame_rate.split('/').map(Number), fps = a / b, r = { frames: n }, p = f => path.join(work, f);
    for (let run = 0; run < 2; run++) {
      let t = Date.now(); const lap = k => { r[k] = +((Date.now() - t) / 1000).toFixed(1); t = Date.now(); };
      fs.rmSync(p('mattes'), { recursive: true, force: true });
      await RS.proxy(full, 0, n, fps, fps, p('proxy.mp4')).done; lap('proxy');
      const sam = RS.samSession(() => {});
      try {
        const v = await sam.ask('open', { video: p('proxy.mp4'), model: 'anime' }); r.drawings = v.drawings; lap('open');
        // Where to click: RS_CLICKS="x,y x,y" as shares of the frame.
        const points = (process.env.RS_CLICKS || '0.5,0.5').split(' ').map(q => q.split(',').map(Number)).map(([x, y]) => ({ x: x * v.width, y: y * v.height, positive: true }));
        await sam.ask('prompt', { frame: 0, object: 1, points }); lap('click');
        await sam.ask('track', { start: 0, end: n - 1, output: p('mattes') }); lap('track');
      } finally { sam.close(); }
      await (await RS.cutVideo({ file: full, first: 0, count: n, fps, rate: fps, width: size.width, height: size.height }, p('mattes'), p('cut.mov'))).done; lap('cut');
    }
    keep('cutout', r);
  }
  keep('machine', { cpu: os.cpus()[0].model.trim(), ramGB: Math.round(os.totalmem() / 2 ** 30), windows: os.release(),
    gpu: cp.execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_VideoController | Where-Object PNPDeviceID -match 'VEN_1002' | ForEach-Object { $_.Name + ' | driver ' + $_.DriverVersion }"]).toString().trim() });
})();
