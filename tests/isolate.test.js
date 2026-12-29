// node tests/isolate.test.js : a clip deep inside a video is copied out frame for frame.
const assert = require('assert'), RS = require('../panel/core.js'), { fs, path, os, cp } = RS;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs_iso_ş ')), p = n => path.join(dir, n);
const ff = (...a) => cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', ...a], { maxBuffer: 1 << 28 }).toString();
const frames = (f, vf) => ff('-i', f, '-map', '0:v:0', ...(vf ? ['-vf', vf, '-fps_mode', 'passthrough'] : []), '-pix_fmt', 'gbrp16le', '-f', 'framemd5', '-').split('\n').filter(l => /^0,/.test(l)).map(l => l.split(',').pop().trim());
(async () => {
  const kinds = { 'b.mp4': ['-c:v', 'libx264', '-bf', '3'], '10bit.mkv': ['-c:v', 'libx265', '-pix_fmt', 'yuv420p10le', '-x265-params', 'log-level=0'], 'late.mkv': ['-c:v', 'libx264', '-output_ts_offset', '7'], 'pcm.avi': ['-c:v', 'rawvideo', '-pix_fmt', 'bgr24'] };
  for (const k in kinds) {
    ff('-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24000/1001:d=24', ...kinds[k], p(k));
    const fps = 24000 / 1001, a = 431, b = 480, out = p(k + '.mkv');
    await (await RS.isolate(p(k), { in: a / fps, out: b / fps }, out)).done;
    const got = frames(out), want = frames(p(k), `select=between(n\\,${a}\\,${b - 1})`);
    assert.strictEqual(got.length, b - a, k); assert.deepStrictEqual(got, want, k);
  }
  assert.strictEqual(await RS.isolate(p('b.mp4'), { in: 3, out: 5 }, p('x.mkv')), null); // near the start
  assert.strictEqual(await RS.isolate(p('b.ts'), { in: 18, out: 20 }, p('x.mkv')), null); // seeking is not exact there
  assert.strictEqual(await RS.isolate(p('b.mp4'), null, p('x.mkv')), null);
  fs.rmSync(dir, { recursive: true });
  console.log('PASS clip copy');
})().catch(e => { console.error('FAIL', e.message.slice(0, 600)); process.exit(1); });
