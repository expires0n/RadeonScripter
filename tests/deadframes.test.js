// node tests/deadframes.test.js [clip.mkv ref.json ...]
// Known holds after lossy compression, a trimmed start, then optional real clips
// against a kept-frame list from the engine (--dedup --dedup_frames).
const assert = require('assert'), cp = require('child_process');
const RS = require('../panel/core.js');
const { fs, path, os } = RS;
const modes = { high: { accuracy: 'high' }, small: { accuracy: 'high', small: true }, low: { accuracy: 'low' }, fast: { accuracy: 'high', fast: true } };

const one = (changed, first, count, fast) => RS.liveFrames([{ changed, first, frames: Array.from({ length: count }, (_, i) => first + i) }], count, fast);

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs_dead_')), clip = path.join(dir, 'üçlü tekrar.mp4');
  // 8 drawings a second in a 24 fps file: every third frame is new.
  cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=8:d=4', '-vf', 'fps=24:round=down', '-c:v', 'libx264', '-crf', '23', '-pix_fmt', 'yuv420p', clip]);
  const want = Array.from({ length: 32 }, (_, i) => i * 3);
  for (const m of Object.keys(modes)) {
    const c = await RS.analyzeChanges(clip, 0, 96, 24, modes[m]).done;
    assert.strictEqual(c.length, 96);
    const live = one(c, 0, 96, modes[m].fast);
    if (m === 'small') { // may take compression noise for movement, but must not lose a drawing
      assert.ok(want.every(k => live.includes(k)) && live.length <= want.length + 3, 'small: ' + live);
    } else assert.deepStrictEqual(live, want, m);
  }
  const c = await RS.analyzeChanges(clip, 30, 30, 24, modes.high).done; // layer trimmed to frame 30
  assert.deepStrictEqual(one(c, 30, 30, false), Array.from({ length: 10 }, (_, i) => i * 3));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log('PASS dead frames');

  const a = process.argv.slice(2);
  for (let i = 0; i + 1 < a.length; i += 2) {
    const ref = JSON.parse(fs.readFileSync(a[i + 1], 'utf8')), kept = new Set(ref.kept), row = [];
    for (const m of Object.keys(modes)) {
      const t = Date.now(), live = one(await RS.analyzeChanges(a[i], 0, ref.frames, ref.fps, modes[m]).done, 0, ref.frames, modes[m].fast);
      row.push(`${m}: ${live.length} kept, ${live.filter(k => !kept.has(k)).length} dead left, ${ref.kept.filter(k => !live.includes(k)).length} real lost, ${Date.now() - t}ms`);
    }
    console.log(`${path.basename(a[i])} (${ref.frames} frames, reference ${kept.size})\n  ` + row.join('\n  '));
  }
})().catch(e => { console.error('FAIL', e.message); process.exit(1); });
