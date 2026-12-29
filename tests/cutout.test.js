// node tests/cutout.test.js : the Background Remover's engine side on the real GPU.
// A numbered-by-colour clip checks that proxy frames are the right source frames; a moving
// disc checks that a click on it is followed and comes back as a matte video.
const assert = require('assert'), cp = require('child_process');
const RS = require('../panel/core.js');
const { fs, path, os } = RS;
const ff = (...a) => cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', ...a], { maxBuffer: 1 << 28 });
const gray = (file, w, h, vf) => ff('-i', file, '-vf', (vf ? vf + ',' : '') + `scale=${w}:${h}:flags=area,format=gray`, '-f', 'rawvideo', '-');

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs_cut_ş ')), p = n => path.join(dir, n);
  const t0 = Date.now(), T = () => ((Date.now() - t0) / 1000).toFixed(1) + 's';
  // Frame n has brightness 16 + 4n, at the film rate.
  ff('-f', 'lavfi', '-i', "color=black:s=320x180:r=24000/1001:d=2.1,format=gray,geq=lum='16+4*N'", '-c:v', 'libx264', '-qp', '0', '-bf', '3', '-pix_fmt', 'yuv420p', p('count.mkv'));
  const rate = 24000 / 1001;
  await RS.proxy(p('count.mkv'), 20, 10, rate, rate, p('part.mp4')).done;
  const got = [...gray(p('part.mp4'), 1, 1)], all = [...gray(p('count.mkv'), 1, 1)];
  assert.strictEqual(got.length, 10);
  got.forEach((v, i) => assert.ok(Math.abs(v - all[20 + i]) <= 1, `proxy frame ${i}: ${v}, source ${all[20 + i]}`));

  // A red disc crossing a textured background, 20 frames.
  ff('-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=24:d=0.8', '-vf', "eq=saturation=0.3,format=rgb24,geq=r='if(lt(hypot(X-300-20*N,Y-360),110),230,r(X,Y))':g='if(lt(hypot(X-300-20*N,Y-360),110),30,g(X,Y))':b='if(lt(hypot(X-300-20*N,Y-360),110),30,b(X,Y))'",
    '-c:v', 'libx264', '-crf', '12', '-pix_fmt', 'yuv420p', p('disc.mp4'));
  const sam = RS.samSession(() => {});
  try {
    const v = await sam.ask('open', { video: p('disc.mp4'), model: 'anime' });
    console.log(T(), 'open', v.frames, v.device);
    const c = await sam.ask('prompt', { frame: 0, object: 1, points: [{ x: 300, y: 360, positive: true }] });
    assert.ok(Math.abs(c.area / (Math.PI * 110 * 110) - 1) < 0.1, 'click area ' + c.area);
    let last = 0;
    await sam.ask('track', { start: 0, end: v.frames - 1, output: p('mattes') }, m => { last = m.done; });
    assert.strictEqual(last, v.frames);
    console.log(T(), 'track');
    await (await RS.cutVideo({ file: p('disc.mp4'), first: 0, count: v.frames, fps: 24, rate: 24, width: 1280, height: 720 }, p('mattes'), p('matte.mov'))).done;
    const w = 1280, h = 720, m = gray(p('matte.mov'), w, h, 'alphaextract');
    assert.strictEqual(m.length / (w * h), v.frames, 'one matte per frame');
    for (const f of [0, v.frames - 1]) {
      let sum = 0, sx = 0;
      for (let i = 0; i < w * h; i++) { const a = m[f * w * h + i]; sum += a; sx += a * (i % w + 0.5); }
      assert.ok(Math.abs(sx / sum - (300 + 20 * f)) < 12, `frame ${f}: disc at ${sx / sum}`);
    }
    const x = await sam.ask('prompt', { frame: 0, object: 1, points: [] });
    assert.ok(!x.area, 'undo empties the selection');
    await assert.rejects(sam.ask('frame', { frame: 999 }));
  } finally { sam.close(); }
  await new Promise(r => setTimeout(r, 800));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(T(), 'PASS background remover');
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
