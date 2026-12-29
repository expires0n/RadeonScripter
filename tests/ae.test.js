// node tests/ae.test.js : host.jsx in the real After Effects.
// Starts a separate AE without a window (-m -noui) on an empty project; the script stops at
// once if that project is not empty, so an AE you have open is never touched.
// Then it checks the pictures AE rendered, frame by frame.
const assert = require('assert'), cp = require('child_process');
const RS = require('../panel/core.js');
const { fs, path, os } = RS;
const AE = process.env.RS_AE || 'C:/Program Files/Adobe/Adobe After Effects 2025/Support Files/AfterFX.exe';
const ff = (...a) => cp.execFileSync(RS.ffmpeg(), ['-y', '-v', 'error', ...a], { maxBuffer: 1 << 28 });

const dir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'rs_ae_')), p = n => path.join(dir, n), js = f => f.replace(/\\/g, '/');
fs.mkdirSync(dir, { recursive: true });

// Clip: frame n is grey 40+2n with a white box. Result: the same at twice the size, for the
// source range 0.5..2 s. Matte: white on the box only, same range.
const box = (w, h, k) => `drawbox=x=${1200 * k}:y=${300 * k}:w=${300 * k}:h=${300 * k}:c=white:t=fill`;
const grey = (n0, w, h, k, n) => ['-f', 'lavfi', '-i', `color=black:s=${w}x${h}:r=24:d=${n / 24}`, '-vf', `format=gray,geq=lum='40+2*(N+${n0})',format=yuv444p,${box(w, h, k)}`];
ff(...grey(0, 1920, 1080, 1, 72), '-c:v', 'libx264', '-crf', '4', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-color_range', 'tv', p('clip.mp4'));
ff(...grey(12, 3840, 2160, 2, 36), '-c:v', 'libx264', '-crf', '8', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', p('double.mp4'));
(async () => {
fs.mkdirSync(p('mattes'), { recursive: true });
// The matte keeps the box and the grey left of it, x 900..1500.
ff('-f', 'lavfi', '-i', 'color=black:s=1920x1080:r=24:d=1.5', '-vf', 'format=gray,drawbox=x=900:y=300:w=600:h=300:c=white:t=fill', '-start_number', '0', p('mattes/%06d.png'));
await (await RS.cutVideo({ file: p('clip.mp4'), first: 12, count: 36, fps: 24, rate: 24, width: 1920, height: 1080 }, p('mattes'), p('cut.mov'))).done;

fs.writeFileSync(p('run.jsx'), '\uFEFF' + `(function () {
  var log = new File("${js(p('log.txt'))}"), D = "${js(dir)}/";
  log.encoding = "UTF-8"; log.open("w");
  function w(k, v) { log.writeln(k + "\\t" + v); }
  if (app.project && (app.project.numItems > 0 || app.project.file)) { w("ABORT", "project in use"); log.close(); return; }
  try {
    $.evalFile(new File("${js(path.join(__dirname, '../panel/host.jsx'))}"));
    var clip = app.project.importFile(new ImportOptions(new File(D + "clip.mp4")));
    // 1280x720 comp; the clip at 2/3 size, source 0.5..2 s shown at comp 1..2.5 s.
    function scene(name, source) {
      var c = app.project.items.addComp(name, 1280, 720, 1, 4, 24), l = c.layers.add(source || clip);
      l.startTime = 0.5; l.inPoint = 1; l.outPoint = 2.5;
      l.property("ADBE Transform Group").property("ADBE Scale").setValue([200 / 3, 200 / 3, 100]);
      c.workAreaStart = 1; c.workAreaDuration = 1.5;
      return c;
    }
    function pick(c, l) {
      for (var i = 1; i <= app.project.numItems; i++) app.project.item(i).selected = false;
      c.selected = true;
      for (var j = 1; j <= c.numLayers; j++) c.layer(j).selected = c.layer(j) === l;
      if (app.project.activeItem !== c) { c.openInViewer(); }
      w("active", app.project.activeItem === c);
    }
    function f(r) { var a = r.split("|"); for (var i = 0; i < a.length; i++) a[i] = decodeURIComponent(a[i]); return a; }
    function call(k, r) { w(k, r); return f(r).slice(1); }
    function shot(name, c) { w("shot_" + name, rsRenderItem(c, D + name, 1, 1.5)); }
    var a, c, l, i;

    c = scene("plain"); l = c.layer(1); shot("plain", c); pick(c, l);
    call("describe_file", rsDescribe(false));
    call("scan", rsScanLayer(c.id, l.id));
    call("import", rsImport(D + "double.mp4", c.id, l.id, "upscale", false, true, false, 0.5)); shot("import", c);

    // Green below the clip shows where the result is transparent.
    function green(c) { var g = c.layers.addSolid([0, 1, 0], "yesil", 1280, 720, 1, 4); g.moveToEnd(); return g; }
    c = scene("cut"); l = c.layer(1); green(c); pick(c, l);
    a = call("cut_info", rsCutInfo());
    a = call("cut_apply", rsCutApply(D + "cut.mov", c.id, l.id, Number(a[5]), "clip", "", true)); shot("cut", c);
    call("cut_again", rsCutApply(D + "cut.mov", c.id, l.id, 0.5, "clip", a[0], true)); shot("cut2", c); w("layers", c.numLayers);
    // Keyed opacity must not move in time; then a layer at half speed, and one with time remap.
    c = scene("cutkeys"); l = c.layer(1); green(c);
    var op = l.property("ADBE Transform Group").property("ADBE Opacity"); op.setValueAtTime(1, 100); op.setValueAtTime(3, 100);
    call("k", rsCutApply(D + "cut.mov", c.id, l.id, 0.5, "clip", "", true)); shot("cut3", c);
    w("keytime", c.layer(1).property("ADBE Transform Group").property("ADBE Opacity").keyTime(1));
    c = scene("cutslow"); l = c.layer(1); l.stretch = 200; l.startTime = 0; l.inPoint = 1; l.outPoint = 2.5; shot("slowref", c); green(c);
    call("s", rsCutApply(D + "cut.mov", c.id, l.id, 0.5, "clip", "", true)); shot("slowcut", c);
    c = scene("cutremap"); l = c.layer(1); rsDeadFrames(c.id, l.id, [0, 3, 6, 9]); green(c);
    call("r", rsCutApply(D + "cut.mov", c.id, l.id, 0.5, "clip", "", true)); shot("remapcut", c);

    // A precomp of two layers: AE has to draw it.
    var pre = app.project.items.addComp("pre", 1920, 1080, 1, 3, 24); pre.layers.add(clip);
    var s = pre.layers.addSolid([0, 0, 1], "mavi", 100, 100, 1, 3); s.property("ADBE Transform Group").property("ADBE Position").setValue([100, 100]);
    c = scene("precomp", pre); l = c.layer(1); l.enabled = false; pick(c, l);
    a = call("pre_describe", rsDescribe(false));
    call("pre_render", rsPreRender(c.id, l.id, D + "prerender", Number(a[1]), Number(a[2]))); l.enabled = true;
    call("pre_import", rsImportBaked(D + "double.mp4", c.id, l.id, "depth", true, false, 1));
    c.layer(1).remove(); green(c); l = c.layer(1); pick(c, l);
    a = call("pre_cut_info", rsCutInfo());
    call("pre_cut_render", rsCutRender(D + "precut", c.id, l.id, Number(a[5]), Number(a[8]) / Number(a[6])));
    call("pre_cut_apply", rsCutApply(D + "cut.mov", c.id, l.id, Number(a[5]), "pre", "", true)); shot("precut_out", c);

    // Nothing selected: the whole comp.
    c = scene("whole"); pick(c, null);
    a = call("whole_describe", rsDescribe(false));
    call("whole_render", rsPreRender(c.id, 0, D + "whole", Number(a[1]), Number(a[2])));
    call("whole_import", rsImportBaked(D + "double.mp4", c.id, 0, "upscale", false, true, 1));
    c = scene("wholecut"); green(c); pick(c, null);
    a = call("whole_cut_info", rsCutInfo());
    call("whole_cut_apply", rsCutApply(D + "cut.mov", c.id, 0, Number(a[5]), "whole", "", true)); w("layers", c.numLayers); w("untouched", c.layer(2).enabled);
    c.layer(2).enabled = false; shot("wholecut_out", c);

    // Text has no source at all.
    c = scene("text"); l = c.layers.addText("RADEON"); pick(c, l);
    var tp = l.property("ADBE Text Properties").property("ADBE Text Document"), td = tp.value;
    td.applyFill = true; td.fillColor = [1, 1, 1]; td.fontSize = 200; tp.setValue(td);
    a = call("text_describe", rsDescribe(false));
    call("text_render", rsPreRender(c.id, l.id, D + "text", 1, 1.5));

    c = scene("dead"); l = c.layer(1);
    call("dead", rsDeadFrames(c.id, l.id, [0, 3, 6, 9])); w("dead_keys", l.property("ADBE Time Remapping").numKeys + "," + l.outPoint); shot("dead", c);
    // Dedup on a layer that is already remapped.
    call("dedup", rsDedup(c.id, l.id, [0, 2], 24)); shot("dedup", c);
    c = scene("slowdedup"); l = c.layer(1); l.stretch = 200; l.startTime = 0; l.inPoint = 1; l.outPoint = 2.5;
    call("sd", rsDedup(c.id, l.id, [0, 6, 12], 24)); shot("slowdedup", c);
    c = scene("split"); l = c.layer(1);
    call("split", rsSplit(c.id, l.id, [0.5, 1])); w("split_layers", c.numLayers); shot("split", c);
    c = scene("keys"); l = c.layer(1); rsDeadFrames(c.id, l.id, [0, 3, 6, 9]); pick(c, l);
    l.property("ADBE Time Remapping").setSelectedAtKey(2, true);
    call("remove", rsRemoveKeys()); shot("remove", c);
    w("queue_left", app.project.renderQueue.numItems);
    w("DONE", app.version);
  } catch (e) { w("EXCEPTION", "line " + e.line + ": " + e.message); }
  log.close();
  app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
  app.quit();
})();`);

const t0 = Date.now(), child = cp.spawn(AE, ['-m', '-noui', '-r', p('run.jsx')], { stdio: 'ignore' });
const timer = setTimeout(() => { console.error('FAIL: After Effects took too long'); child.kill(); }, 150000);
child.on('close', () => {
  clearTimeout(timer);
  console.log('AE', ((Date.now() - t0) / 1000).toFixed(0) + 's', dir);
  const text = fs.readFileSync(p('log.txt'), 'utf8').replace(/^\uFEFF/, ''), L = {};
  text.split(/\r?\n/).filter(Boolean).forEach(l => { const i = l.indexOf('\t'); const k = l.slice(0, i); (L[k] = L[k] || []).push(decodeURIComponent(l.slice(i + 1))); });
  let bad = 0;
  const check = (name, fn) => { try { fn(); console.log('PASS', name); } catch (e) { bad++; console.log('FAIL', name, '-', e.message.split('\n')[0]); } };
  // Samples of every frame of a rendered file: background and box, 0..255.
  function look(file, boxAt, backAt) {
    const raw = ff('-i', file, '-vf', 'scale=1280:720:flags=area,format=rgb24', '-f', 'rawvideo', '-'), z = 1280 * 720 * 3;
    const at = (n, [x, y]) => raw[n * z + (y * 1280 + x) * 3 + 1];
    return Array.from({ length: raw.length / z }, (_, n) => ({ box: at(n, boxAt || [900, 300]), back: at(n, backAt || [300, 600]), body: at(n, [700, 300]), red: raw[n * z + (600 * 1280 + 300) * 3] }));
  }
  const near = (a, b, tol, m) => assert.ok(Math.abs(a - b) <= tol, `${m}: ${a}, expected ${b}`);
  check('script ran to the end', () => { assert.ok(L.DONE, text); assert.ok(L.active.every(x => x === 'true')); assert.deepStrictEqual(L.queue_left, ['0']); });
  Object.keys(L).filter(k => (L[k][0] || '').startsWith('ERR|')).forEach(k => check(k, () => assert.fail(L[k][0])));
  if (L.DONE) {
    const plain = look(L.shot_plain[0]);
    check('reference', () => { assert.strictEqual(plain.length, 36); near(plain[0].back, 64, 4, 'first'); assert.ok(plain[35].back > plain[0].back + 60); });
    check('describe', () => assert.deepStrictEqual(L.describe_file[0].split('|').slice(2, 4).map(Number), [0.5, 2]));
    check('2x result lines up in place and time', () => look(L.shot_import[0]).forEach((s, n) => { near(s.back, plain[n].back, 5, 'back ' + n); assert.ok(s.box > 240); }));
    const cutIs = (name, shot, expected, count) => check('cut: ' + name, () => {
      const s = look(L['shot_' + shot][0]); assert.strictEqual(s.length, 36);
      s.slice(0, count || 36).forEach((x, n) => { assert.ok(x.box > 240, 'box ' + n + ' ' + x.box); near(x.body, expected(n), 2, 'picture ' + n); near(x.back, 255, 2, 'green ' + n); near(x.red, 0, 2, 'red ' + n); });
    });
    const same = n => plain[n].back, slow = look(L.shot_slowref[0]);
    cutIs('plain clip', 'cut', same); cutIs('second run', 'cut2', same); cutIs('animated layer', 'cut3', same);
    cutIs('half speed', 'slowcut', n => slow[n].back); cutIs('time remap', 'remapcut', n => plain[n * 3].back, 4);
    cutIs('precomp', 'precut_out', same); cutIs('whole comp', 'wholecut_out', same);
    check('one new layer, the rest left alone', () => { assert.deepStrictEqual(L.layers, ['3', '3']); assert.deepStrictEqual(L.untouched, ['true']); near(Number(L.keytime[0]), 1, 1e-6, 'key time'); });
    check('dedup at half speed', () => { const s = look(L.shot_slowdedup[0]); [0, 6, 12].forEach((k, i) => near(s[i].back, slow[k].back, 1, 'frame ' + i)); });
    check('plain clip is not rendered', () => assert.ok(L.cut_info[0].startsWith('OK|file|')));
    check('hidden precomp is rendered for the tools', () => { assert.ok(L.pre_describe[0].includes('|render|')); const s = look(L.pre_render[0].slice(3)); assert.strictEqual(s.length, 36); s.forEach((x, n) => near(x.back, plain[n].back, 3, 'back ' + n)); });
    check('precomp is rendered for the cut', () => { assert.ok(L.pre_cut_info[0].startsWith('OK|render|')); const s = look(L.pre_cut_render[0].slice(3)); assert.ok(s.length >= 36); near(s[0].back, plain[0].back, 3, 'back'); });
    check('whole comp', () => { const s = look(L.whole_render[0].slice(3)); assert.strictEqual(s.length, 36); s.forEach((x, n) => near(x.back, plain[n].back, 2, 'back ' + n)); });
    check('text layer renders', () => assert.ok(ff('-i', L.text_render[0].slice(3), '-frames:v', '1', '-vf', 'format=gray', '-f', 'rawvideo', '-').some(v => v > 200)));
    check('dead frames', () => { assert.strictEqual(L.dead_keys[0].split(',')[0], '4'); const s = look(L.shot_dead[0]); [0, 3, 6, 9].forEach((k, i) => near(s[i].back, plain[k].back, 1, 'frame ' + i)); near(s[4].back, 0, 1, 'after the end'); });
    check('remove KF', () => { const s = look(L.shot_remove[0]); [0, 6, 9].forEach((k, i) => near(s[i].back, plain[k].back, 1, 'frame ' + i)); near(s[3].back, 0, 1, 'after the end'); });
    check('dedup on a remapped layer', () => { const s = look(L.shot_dedup[0]); [0, 6].forEach((k, i) => near(s[i].back, plain[k].back, 1, 'frame ' + i)); near(s[2].back, 0, 1, 'after the end'); });
    check('split changes nothing on screen', () => { assert.deepStrictEqual(L.split_layers, ['3']); look(L.shot_split[0]).forEach((s, n) => near(s.back, plain[n].back, 1, 'back ' + n)); });
  }
  if (!bad && !process.argv[2]) fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
  console.log(bad ? bad + ' FAILED' : 'PASS real After Effects');
  process.exit(bad ? 1 : 0);
});
})();
