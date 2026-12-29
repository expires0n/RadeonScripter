// Background Remover on held drawings: middle click, two objects, a long hold, a cut-in range. Needs the GPU.
const assert = require('assert'), path = require('path'), fs = require('fs'), os = require('os'), cp = require('child_process');
const RS = require('../panel/core.js');
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs_held_')), p = f => path.join(dir, f), ff = (...a) => cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', ...a], { maxBuffer: 1 << 28 });
  // Two discs that step every 3rd frame for 24 frames, then stand still for 60.
  const step = 'floor(min(N,24)/3)*12';
  const disc = (x, y, c) => `if(lt(hypot(X-(${x}),Y-(${y})),70),${c[0]},`;
  const ch = i => `${disc('200+' + step, 240, [[230, 60, 50], [40, 90, 220]].map(c => c[i]))}${disc('900-' + step, 480, [[40, 90, 220]].map(c => c[i]))}${[120, 130, 110][i]}))`;
  ff('-f', 'lavfi', '-i', `color=gray:s=1280x720:r=24,format=gbrp,geq=r='${ch(0)}':g='${ch(1)}':b='${ch(2)}'`, '-frames:v', '84', '-c:v', 'libx264', '-crf', '12', '-g', '12', '-bf', '0', '-pix_fmt', 'yuv420p', p('two.mp4'));
  const sam = RS.samSession(() => {});
  try {
    const v = await sam.ask('open', { video: p('two.mp4'), model: 'anime' });
    assert.strictEqual(v.frames, 84); assert(v.drawings >= 8 && v.drawings <= 11, 'drawings ' + v.drawings);
    await sam.ask('prompt', { frame: 13, object: 1, points: [{ x: 248, y: 240, positive: true }] });
    await sam.ask('prompt', { frame: 14, object: 2, points: [{ x: 852, y: 480, positive: true }] });
    let last = 0; await sam.ask('track', { start: 2, end: 83, output: p('m') }, m => { assert(m.done >= last && m.done <= m.total); last = m.done; });
    assert.strictEqual(last, 82, 'progress counts video frames');
    const names = fs.readdirSync(p('m')).filter(f => /^\d{6}\.png$/.test(f)); assert.strictEqual(names.length, 82); assert.strictEqual(names[0], '000002.png');
    for (const f of [2, 5, 13, 23, 24, 83]) {
      const b = ff('-i', p('m/' + ('00000' + f).slice(-6) + '.png'), '-f', 'rawvideo', '-pix_fmt', 'gray', '-'), s = Math.floor(Math.min(f, 24) / 3) * 12;
      const got = [0, 0], at = [0, 0]; for (let i = 0; i < b.length; i++) if (b[i] > 127) { const k = (i / 1280 | 0) < 360 ? 0 : 1; got[k]++; at[k] += i % 1280; }
      [200 + s, 900 - s].forEach((x, k) => { assert(Math.abs(got[k] / (Math.PI * 4900) - 1) < .03, `area ${f}/${k} ${got[k]}`); assert(Math.abs(at[k] / got[k] - x) < 1.5, `centre ${f}/${k} ${at[k] / got[k]} ${x}`); });
    }
    await sam.ask('remove', { object: 2 }); await sam.ask('prompt', { frame: 13, object: 1, points: [] });
    await assert.rejects(sam.ask('track', { start: 0, end: 83, output: p('n') }), /Click on an object/);
    console.log('PASS held drawings');
  } finally { sam.close(); }
  // Depth: every frame is written, and held frames are the same picture.
  for (const method of ['small_v2-rocm', 'limbo_v3-rocm', 'small_v2-directml']) {
    const out = p(method + '.mp4'); await RS.start(RS.buildRun({ mode: 'tool', tool: { type: 'depth', method, quality: 'low' }, encoder: 'h264_amf', quality: 16, precision: 'fp16' }, p('two.mp4'), out, null, true), out, () => {}).done;
    const b = ff('-i', out, '-vf', 'scale=320:180', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'), z = 320 * 180; assert.strictEqual(b.length / z, 84, method + ' frames');
    let d = 0; for (let i = 0; i < z; i++) d += Math.abs(b[40 * z + i] - b[70 * z + i]); assert(d / z < 2, `${method} still ${d / z}`); console.log('PASS depth', method, (d / z).toFixed(2));
  }
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
})().catch(e => { console.error('FAIL', e); process.exit(1); });
