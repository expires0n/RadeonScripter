// node tests/core.test.js          argument building only
// node tests/core.test.js --run    also runs the engine through the panel's own code
const assert = require('assert');
const cp = require('child_process');
const RS = require('../panel/core.js');
const METHODS = require('../panel/methods.js');
const { fs, path, os } = RS;

const chain = (stages, more) => Object.assign({ mode: 'chain', stages, encoder: 'h264_amf', quality: 16, precision: 'fp16' }, more);
const tool = (t, more) => Object.assign({ mode: 'tool', tool: t, encoder: 'h264_amf', quality: 16, precision: 'fp16' }, more);

const up = { type: 'upscale', method: 'shufflecugan-directml' };
const it = { type: 'interpolate', method: 'rife4.6-directml', factor: 2, sens: 35 };
let r = RS.buildRun(chain([up, it], { scenechange: 'maxxvit-directml' }), 'a b.mp4', 'o.mp4', { in: 1, out: 2 });
assert.ok(r.args.indexOf('--upscale') < r.args.indexOf('--interpolate'), 'stage order kept');
assert.deepStrictEqual(r.args.slice(4, 8), ['--inpoint', '1.0000', '--outpoint', '2.0000']);
assert.ok(r.engine.endsWith('engine'));
assert.ok(RS.buildRun(chain([{ type: 'upscale', method: 'span-rocm' }]), 'i', 'o.mp4').engine.endsWith('engine-rocm'));
assert.ok(RS.featureArgs(chain([Object.assign({}, it, { smooth: true })])).includes('detector=block'));
assert.throws(() => RS.featureArgs(chain([])));
assert.strictEqual(RS.outputExtension(tool({ type: 'segment', method: 'anime-directml' })), '.mov');
assert.deepStrictEqual(RS.parseProgress('in │ 720p/48fps: 71/71 (100%) 69.75 fps (34.87 src), elapsed 00:01'),
  { done: 71, total: 71, percent: 100, fps: 69.75, eta: '' });
assert.ok(!JSON.stringify(METHODS).match(/tensorrt|maxine|-kernel|-mps|openvino|cuda/), 'only AMD methods offered');
// Comp at 24 fps, drawings on threes; then the same source in a 48 fps comp.
const threes = Array.from({ length: 12 }, (_, i) => i % 3 === 0);
const leaf = (changed, frames, first) => ({ changed, frames, first: first || 0 }), seq = Array.from({ length: 12 }, (_, i) => i);
assert.deepStrictEqual(RS.liveFrames([leaf(threes, seq)], 12, false), [0, 3, 6, 9]);
assert.deepStrictEqual(RS.liveFrames([leaf(threes, seq.map(i => 11 - i))], 12, false), [0, 3, 6, 9], 'reversed clip');
assert.deepStrictEqual(RS.liveFrames([leaf(threes, seq), leaf([true, true], [null, null, null, null, 0, 0, 0, 0, 0, 0, 0, 0])], 12, false), [0, 3, 4, 6, 9], 'second video appears');
assert.deepStrictEqual(RS.liveFrames([leaf(threes, Array(12).fill(5))], 12, false), [0], 'freeze');
assert.deepStrictEqual(RS.liveFrames([leaf(threes, Array.from({ length: 24 }, (_, i) => i >> 1))], 24, false), [0, 6, 12, 18]);
assert.deepStrictEqual(RS.liveFrames([leaf(threes.map(() => true), seq)], 12, true), [0, 1, 4, 7, 10]);
console.log('PASS arguments');

async function runs(only) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rs_core_'));
  const input = path.join(dir, 'giriş klip.mp4'); // spaces and Turkish letters on purpose
  // What After Effects hands over for a pre-rendered layer: raw video with PCM sound.
  const pcm = path.join(dir, 'Uzun İsim [BD 1080p][HEVC x265 10bit][Dual-Audio].avi');
  cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=1', '-f', 'lavfi', '-i', 'sine=440:d=1', '-c:v', 'rawvideo', '-pix_fmt', 'bgr24', '-c:a', 'pcm_s16le', pcm]);
  cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=24:d=1', '-pix_fmt', 'yuv420p', input]);
  const cases = {
    chain: chain([up, it], { scenechange: 'maxxvit-directml' }),
    hevc10: chain([up], { encoder: 'hevc_amf_10bit' }),
    ncnn: chain([{ type: 'upscale', method: 'shufflecugan-ncnn' }]),
    rocm: chain([{ type: 'interpolate', method: 'rife4.25-rocm', factor: 3 }], { scenechange: 'ssim-rocm', slowmo: true }),
    stabilize: tool({ type: 'stabilize', method: 'classic' }),
    depth: tool({ type: 'depth', method: 'small_v2-directml' }),
    dedup: tool({ type: 'dedup', method: 'block', sens: 35 }),
    pcm_chain: chain([up]), pcm_prores: chain([up], { encoder: 'prores' }), pcm_x264: chain([up], { encoder: 'x264' }),
    pcm_file: chain([up]), // the Choose files path keeps the sound
    pcm_depth: tool({ type: 'depth', method: 'small_v2-rocm', quality: 'high' }),
    pcm_segment: tool({ type: 'segment', method: 'anime-rocm' }),
    pcm_moblur: tool({ type: 'moblur', method: 'rife4.25-rocm', factor: 8, shutter: 180 }),
    pcm_obj_detect: tool({ type: 'obj_detect', method: 'yolov9_small-directml' }),
    pcm_stabilize: tool({ type: 'stabilize', method: 'classic' }),
    pcm_dedup: tool({ type: 'dedup', method: 'block', sens: 35 }),
    pcm_autoclip: tool({ type: 'autoclip', method: 'maxxvit-directml', sens: 50 })
  };
  let bad = 0;
  for (const name of only.length ? only : Object.keys(cases)) {
    const s = cases[name], src = /^pcm_/.test(name) ? pcm : input, layer = name !== 'pcm_file', t = Date.now();
    const ext = layer ? RS.outputExtension(s) : await RS.containerFor(src, RS.outputExtension(s));
    const out = path.join(dir, name + ext);
    let ticks = 0;
    try {
      const run = RS.buildRun(s, src, out, name === 'chain' ? { in: 0.25, out: 0.75 } : null, layer);
      await RS.start(run, out, () => ticks++).done;
      if (name === 'pcm_file') assert.ok((await RS.probe(out)).some(x => x.codec_type === 'audio'), 'sound kept');
      const info = /\.(mp4|mov)$/.test(out) ? cp.execFileSync(RS.ffmpeg().replace('ffmpeg.exe', 'ffprobe.exe'),
        ['-v', 'error', '-select_streams', 'v', '-count_frames', '-show_entries', 'stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames', '-of', 'csv=p=0', out]).toString().trim()
        : fs.readFileSync(out, 'utf8').slice(0, 120);
      console.log(`PASS ${name} ${((Date.now() - t) / 1000).toFixed(1)}s progress=${ticks} ${info}`);
    } catch (e) { bad++; console.log(`FAIL ${name}: ${e.message}\n` + (e.log || []).slice(-12).join('\n')); }
  }
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(bad);
}
const at = process.argv.indexOf('--run');
if (at > 0) runs(process.argv.slice(at + 1));
