// node tests/host.test.js : host.jsx logic against a small fake of the After Effects DOM.
// It checks syntax, time and scale arithmetic. It is no proof of how After Effects itself behaves.
const assert = require('assert'), fs = require('fs'), vm = require('vm'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '../panel/host.jsx'), 'utf8').replace(/^\uFEFF/, '');

class CompItem {} class FootageItem {} class FolderItem {} class FileSource {} class AVLayer {}
class Prop {
  constructor(v) { this.value = v; this.keys = []; }
  get numKeys() { return this.keys.length; }
  setValue(v) { this.value = v; }
  keyValue(n) { return this.keys[n - 1].v; }
  valueAtTime(t) { // linear between keys
    const k = this.keys, i = k.findIndex(x => x.t > t + 1e-9);
    if (i < 0) return k[k.length - 1].v;
    if (i === 0) return k[0].v;
    return k[i - 1].v + (k[i].v - k[i - 1].v) * (t - k[i - 1].t) / (k[i].t - k[i - 1].t);
  }
  keyTime(n) { return this.keys[n - 1].t; }
  setValueAtKey(n, v) { this.keys[n - 1].v = v; }
  setValuesAtTimes(t, v) { t.forEach((x, i) => { this.keys = this.keys.filter(k => Math.abs(k.t - x) > 1e-6); this.keys.push({ t: x, v: v[i] }); }); this.keys.sort((a, b) => a.t - b.t); }
  get selectedKeys() { return this.sel || []; }
  removeKey(n) { this.keys.splice(n - 1, 1); }
  setInterpolationTypeAtKey(n, x) { this.keys[n - 1].hold = x; }
}
// ExtendScript refuses the whole file over one ES3 reserved word, even as a property name.
const bare = code.replace(/\/\/.*$/gm, '').replace(/"(?:[^"\\\n]|\\.)*"/g, '""');
const banned = bare.match(/\b(abstract|boolean|byte|char|class|const|debugger|double|enum|export|extends|final|float|goto|implements|import|int|interface|let|long|native|package|private|protected|public|short|static|super|synchronized|throws|transient|volatile|yield)\b/g);
assert.ok(!banned, 'reserved words in host.jsx: ' + banned);
let ids = 100;
function makeLayer(comp, source, name) {
  const l = new AVLayer();
  const groups = { 'ADBE Anchor Point': new Prop([960, 540, 0]), 'ADBE Scale': new Prop([50, 50, 100]), 'ADBE Position': new Prop([960, 540, 0]), 'ADBE Rotate Z': new Prop(0) };
  const remap = new Prop(0);
  Object.assign(l, { id: ids++, name, source, startTime: 0, inPoint: 0, outPoint: 10, stretch: 100, timeRemapEnabled: false,
    enabled: true, hasVideo: true, hasAudio: true, audioEnabled: true, canSetTimeRemapEnabled: true, solo: false, remap,
    property: n => n === 'ADBE Transform Group' ? { property: k => groups[k] } : n === 'ADBE Time Remapping' ? remap : { numProperties: 0 },
    duplicate() { const d = makeLayer(comp, l.source, l.name); Object.assign(d, { startTime: l.startTime, inPoint: l.inPoint, outPoint: l.outPoint }); comp.all.push(d); return d; }, setTrackMatte(m, t) { l.matte = m; l.matteType = t; },
    moveBefore(o) { comp.all.splice(comp.all.indexOf(l), 1); comp.all.splice(comp.all.indexOf(o), 0, l); },
    numProperties: 0, replaceSource(s) { const a = groups['ADBE Anchor Point'], k = s.width / l.source.width; a.value = [a.value[0] * k, a.value[1] * k, 0]; l.source = s; } });
  return l;
}
function makeComp(o) {
  const c = Object.assign(new CompItem(), { id: ids++, all: [], width: 1920, height: 1080, duration: 60, frameDuration: 1 / 24, frameRate: 24, selectedLayers: [], workAreaStart: 0, workAreaDuration: 60, pixelAspect: 1 }, o);
  Object.defineProperty(c, 'numLayers', { get: () => c.all.length });
  c.layer = i => c.all[i - 1];
  c.layers = { add(s) { const l = makeLayer(c, s, s.name); c.all.unshift(l); return l; } };
  return c;
}
function world() {
  const items = [];
  const src = Object.assign(new FootageItem(), { name: 'clip.mp4', file: { exists: true, name: 'clip.mp4', fsName: 'C:\\clip.mp4' }, hasVideo: true, width: 1920, height: 1080,
    pixelAspect: 1, duration: 20, frameRate: 24, frameDuration: 1 / 24, mainSource: Object.assign(new FileSource(), { nativeFrameRate: 24, isStill: false, conformFrameRate: 0, loop: 1 }) });
  const comp = makeComp({ name: 'main' });
  const layer = makeLayer(comp, src, 'clip');
  Object.assign(layer, { startTime: -2, inPoint: 1, outPoint: 5 });
  comp.all.push(layer); comp.selectedLayers = [layer]; items.push(src, comp);
  comp.layers.precompose = (idx, name) => { const c = makeComp({ name }); c.all = comp.all; comp.all = [makeLayer(comp, c, name)]; items.push(c); return c; };
  const app = { beginUndoGroup() {}, endUndoGroup() {}, project: {
    activeItem: comp, item: i => items[i - 1], get numItems() { return items.length; },
    items: { addFolder: n => { const f = Object.assign(new FolderItem(), { name: n }); items.push(f); return f; },
      addComp: (name, w, h, pa, d, fr) => { const c = makeComp({ name, width: w, height: h, pixelAspect: pa, duration: d, frameRate: fr }); items.push(c); return c; } },
    importFile: () => { const f = Object.assign(new FootageItem(), { id: ids++, name: 'out.mp4', mainSource: {}, width: 3840, height: 2160, duration: 4, frameRate: 48, usedIn: [comp], replace(x) { f.replaced = x; } }); items.push(f); return f; } } };
  const ctx = vm.createContext({ app, CompItem, FootageItem, FolderItem, FileSource, AVLayer, ImportOptions: class {}, File: class {},
    AlphaMode: { STRAIGHT: 'S' }, PropertyType: { PROPERTY: 1 }, KeyframeInterpolationType: { HOLD: 'H' }, encodeURIComponent });
  vm.runInContext(code, ctx);
  return { ctx, comp, layer, src };
}
const ok = r => { assert.ok(r.startsWith('OK|'), decodeURIComponent(r)); return r.split('|').slice(1).map(decodeURIComponent); };

let w = world();
let d = ok(w.ctx.rsDescribe(false));
assert.deepStrictEqual(d.slice(0, 3), ['C:\\clip.mp4', '3', '7'], 'comp 1..5 with start -2 is source 3..7');
assert.strictEqual(d[6], 'file');
w.layer.timeRemapEnabled = true;
assert.strictEqual(ok(w.ctx.rsDescribe(false))[6], 'render');

w = world();
ok(w.ctx.rsImport('o.mp4', w.comp.id, w.layer.id, 'upscale', false, true, false, 3));
const made = w.comp.all[0], tg = made.property('ADBE Transform Group');
assert.strictEqual(w.layer.enabled, false);
assert.deepStrictEqual([made.startTime, made.inPoint, made.outPoint], [-2, 1, 5]);
assert.deepStrictEqual(Array.from(tg.property('ADBE Anchor Point').value), [1920, 1080, 0]);
assert.deepStrictEqual(Array.from(tg.property('ADBE Scale').value), [25, 25, 100], '2x result shows at the same size');
assert.strictEqual(made.source.all[0].startTime, 3, 'result sits at its source time');
assert.strictEqual(made.audioEnabled, false);

w = world();
assert.deepStrictEqual(ok(w.ctx.rsSplit(w.comp.id, w.layer.id, [1, 2.5, 99])), ['2']);
assert.deepStrictEqual(w.comp.all.map(l => [l.inPoint, l.outPoint]).reverse(), [[1, 2], [2, 3.5], [3.5, 5]]);

w = world();
ok(w.ctx.rsDedup(w.comp.id, w.layer.id, [0, 2, 4], 24));
assert.strictEqual(w.layer.remap.numKeys, 4);
assert.ok(Math.abs(w.layer.remap.keyValue(2) - (3 + 2.5 / 24)) < 1e-9, 'second key shows source frame 2 of the range');
assert.ok(w.layer.remap.keys.every(k => k.hold === 'H'));
w = world();
assert.deepStrictEqual(ok(w.ctx.rsSelection()), [String(w.comp.id), String(w.layer.id)]);
const range = (a, n, step) => Array.from({ length: n }, (_, i) => a + i * (step || 1)).join('_');
d = ok(w.ctx.rsScanLayer(w.comp.id, w.layer.id));
assert.deepStrictEqual(d, ['clip', '96', 'C:\\clip.mp4', '24', range(72, 96)], 'comp 1s with start -2 is file frame 72');
w.layer.stretch = 50; w.layer.startTime = 1;
assert.strictEqual(ok(w.ctx.rsScanLayer(w.comp.id, w.layer.id))[4], range(0, 96, 2), 'double speed');
// Precomp, trimmed inside: the file is found through it, hidden and guide layers are not.
w = world();
{
  const pre = makeComp({ name: 'pre', duration: 20 }), a = makeLayer(pre, w.src, 'a'), b = makeLayer(pre, w.src, 'b'), g = makeLayer(pre, w.src, 'g');
  Object.assign(a, { startTime: 1, inPoint: 4, outPoint: 20 }); b.enabled = false; g.guideLayer = true;
  pre.all.push(a, b, g); w.layer.source = pre;
  d = ok(w.ctx.rsScanLayer(w.comp.id, w.layer.id));
  assert.strictEqual(d.length, 5, 'one visible video');
  assert.strictEqual(d[4], '_'.repeat(24) + range(72, 72), 'pre time 3..7 less start 1, visible from 4');
}
w = world();
w.layer.remap.keys = [{ t: -2, v: 0 }, { t: 18, v: 20 }]; // what AE adds when time remap goes on
ok(w.ctx.rsDeadFrames(w.comp.id, w.layer.id, [0, 3, 6, 9]));
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-9, x + ' vs ' + y), tr = w.layer.remap;
assert.strictEqual(tr.numKeys, 4);
[0, 3, 6, 9].forEach((k, i) => { near(tr.keyTime(i + 1), 1 + i / 24); near(tr.keyValue(i + 1), 3 + (k + 0.25) / 24); });
near(w.layer.outPoint, 1 + 4 / 24);
w.layer.timeRemapEnabled = true; tr.sel = [2];
assert.deepStrictEqual(ok(w.ctx.rsRemoveKeys()), ['1']);
assert.strictEqual(tr.numKeys, 3);
[0, 6, 9].forEach((k, i) => { near(tr.keyTime(i + 1), 1 + i / 24); near(tr.keyValue(i + 1), 3 + (k + 0.25) / 24); });
near(w.layer.outPoint, 1 + 3 / 24);
// A second run on the already remapped layer reads through its keys.
assert.strictEqual(ok(w.ctx.rsScanLayer(w.comp.id, w.layer.id))[4], '72_78_81');
ok(w.ctx.rsDeadFrames(w.comp.id, w.layer.id, [0, 2]));
assert.strictEqual(tr.numKeys, 2); near(tr.keyValue(2), 3 + 9.25 / 24);
tr.sel = [];
assert.ok(w.ctx.rsRemoveKeys().startsWith('ERR|'));
// ---------- background remover ----------
w = world();
assert.deepStrictEqual(ok(w.ctx.rsCutInfo()), ['file', 'C:\\clip.mp4', 'clip', String(w.comp.id), String(w.layer.id), '3', '24', '72', '96', '24', '1920', '1080']);
{ // time remapped and backwards: still the source range that is on screen
  const v = world(); v.layer.timeRemapEnabled = true; v.layer.remap.keys = [{ t: 1, v: 8 }, { t: 5, v: 4 }];
  const r = ok(v.ctx.rsCutInfo());
  assert.strictEqual(r[0], 'file'); assert.ok(Number(r[7]) <= 97 && Number(r[7]) + Number(r[8]) >= 193, r.join());
}
{ // a precomp that is just the clip is read from the file; with a second layer it is drawn
  const v = world(), pre = makeComp({ name: 'pre', duration: 20 }), a = makeLayer(pre, v.src, 'a');
  a.property('ADBE Transform Group').property('ADBE Scale').value = [100, 100, 100];
  Object.assign(a, { startTime: 1, inPoint: 1, outPoint: 20 }); pre.all.push(a); v.layer.source = pre;
  assert.deepStrictEqual(ok(v.ctx.rsCutInfo()).slice(5, 10), ['3', '24', '48', '96', '24'], 'pre time 3 is file time 2');
  a.property('ADBE Transform Group').property('ADBE Position').keys = [{ t: 0, v: [0, 0] }];
  assert.strictEqual(ok(v.ctx.rsCutInfo())[0], 'render', 'animated position');
  a.property('ADBE Transform Group').property('ADBE Position').keys = [];
  pre.all.push(makeLayer(pre, v.src, 'b'));
  assert.deepStrictEqual(ok(v.ctx.rsCutInfo()).filter((_, i) => i === 0 || (i > 4 && i < 10)), ['render', '3', '24', '0', '96', '24']);
}
let cut = ok(w.ctx.rsCutApply('m.mov', w.comp.id, w.layer.id, 3, 'clip', '', true));
assert.strictEqual(w.comp.all.length, 2, 'one new layer');
const top = w.comp.all[0];
assert.deepStrictEqual([top.startTime, top.inPoint, top.outPoint, top.enabled, w.layer.enabled], [1, 1, 5, true, false]);
assert.strictEqual(w.layer.source, w.src, 'the source layer keeps its source'); assert.ok(top.source instanceof FootageItem, 'no precomp');
ok(w.ctx.rsCutApply('m2.mov', w.comp.id, w.layer.id, 3, 'clip', cut[0], true));
assert.strictEqual(w.comp.all.length, 2, 'a second run swaps the video only'); assert.ok(top.source.replaced);
w = world(); w.comp.selectedLayers = []; w.comp.workAreaStart = 2; w.comp.workAreaDuration = 1;
d = ok(w.ctx.rsCutInfo()); assert.deepStrictEqual([d[0], d[4], d[5], d[8]], ['render', '0', '2', '24'], 'nothing selected: the whole comp');
ok(w.ctx.rsCutApply('m.mov', w.comp.id, 0, 2, 'main', '', true));
assert.strictEqual(w.comp.all.length, 2); assert.strictEqual(w.comp.all[0].startTime, 2); assert.strictEqual(w.layer.enabled, true, 'other layers are left alone');
w = world(); w.comp.selectedLayers = [];
assert.strictEqual(ok(w.ctx.rsDescribe(false, true))[4], String(w.layer.id), 'the only layer is taken');
console.log('PASS host.jsx (fake AE)');
