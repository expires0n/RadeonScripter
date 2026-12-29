// Radeon Scripter, After Effects side (ExtendScript, ES3).
// Every entry point returns "OK|..." or "ERR|message"; fields are encodeURIComponent'd.

function rsReply(fields) {
    var out = [];
    for (var i = 0; i < fields.length; i++) out.push(encodeURIComponent(String(fields[i])));
    return "OK|" + out.join("|");
}

function rsFail(e) {
    return "ERR|" + encodeURIComponent(e && e.message ? e.message : String(e));
}

// Ids of the selected layers: comp id, then layer ids.
function rsSelection() {
    try {
        var comp = app.project ? app.project.activeItem : null;
        if (!comp || !(comp instanceof CompItem)) throw new Error("Open a composition first.");
        var ids = [comp.id];
        for (var i = 0; i < comp.selectedLayers.length; i++) ids.push(comp.selectedLayers[i].id);
        if (ids.length < 2) { // nothing selected: fine when there is only one candidate
            for (var j = 1; j <= comp.numLayers; j++) {
                var l = comp.layer(j);
                if (l instanceof AVLayer && l.source && l.enabled) ids.push(l.id);
            }
            if (ids.length !== 2) throw new Error("Select at least one video or precomp layer.");
        }
        return rsReply(ids);
    } catch (e) { return rsFail(e); }
}

// The one selected layer, or with nothing selected the whole comp (layer: null).
function rsLayer() {
    var comp = app.project ? app.project.activeItem : null;
    if (!comp || !(comp instanceof CompItem)) throw new Error("Open a composition first.");
    if (comp.selectedLayers.length > 1) throw new Error("Select one layer, or nothing for the whole composition.");
    if (!comp.numLayers) throw new Error("This composition is empty.");
    var layer = comp.selectedLayers.length ? comp.selectedLayers[0] : null;
    if (layer && !layer.hasVideo) throw new Error(layer.name + ": this layer has no picture.");
    return { comp: comp, layer: layer };
}

function rsFindLayer(compId, layerId) {
    for (var i = 1; i <= app.project.numItems; i++) {
        var item = app.project.item(i);
        if (item instanceof CompItem && item.id === compId) {
            for (var j = 1; j <= item.numLayers; j++) {
                if (item.layer(j).id === layerId) return { comp: item, layer: item.layer(j) };
            }
        }
    }
    return null;
}

function rsFindComp(compId) {
    for (var i = 1; i <= app.project.numItems; i++) {
        if (app.project.item(i) instanceof CompItem && app.project.item(i).id === compId) return app.project.item(i);
    }
    throw new Error("The composition is gone.");
}

// Fields: source path (or ""), source in, source out, comp id, layer id (0 = whole comp), name,
//         mode ("file" = engine can read the source itself, "render" = needs a pre-render),
//         "plain" or "remapped". needLayer: the tool works on one layer, not on a whole comp.
function rsDescribe(forceRender, needLayer) {
    try {
        var s = rsLayer(), layer = s.layer;
        if (!layer && needLayer) {
            for (var j = 1; j <= s.comp.numLayers; j++) {
                var one = s.comp.layer(j);
                if (!(one instanceof AVLayer) || !one.source || !one.enabled) continue;
                if (layer) throw new Error("This composition has several layers: select the one to process.");
                layer = one;
            }
            if (!layer) throw new Error("Select a video or precomp layer.");
        }
        if (!layer) {
            var start = s.comp.workAreaStart;
            return rsReply(["", start, start + s.comp.workAreaDuration, s.comp.id, 0, s.comp.name, "render", "plain"]);
        }
        var src = layer.source;
        var isFile = src && src instanceof FootageItem && src.mainSource instanceof FileSource &&
            src.file && src.hasVideo && !src.mainSource.isStill;
        var plain = isFile && !layer.timeRemapEnabled && layer.stretch === 100 &&
            Math.abs(src.mainSource.conformFrameRate) < 0.001 && src.mainSource.loop === 1;
        var ext = isFile ? src.file.name.replace(/^.*\./, "").toLowerCase() : "";
        plain = plain && /^(mp4|mkv|mov|avi|webm|m4v|m2ts|mts|mpg|mpeg|wmv|flv)$/.test(ext);
        var timing = layer.timeRemapEnabled || layer.stretch !== 100 ? "remapped" : "plain";
        var from = Math.max(layer.inPoint, 0);
        var to = Math.min(layer.outPoint, s.comp.duration);
        if (to <= from) throw new Error("The layer lies outside the composition.");
        if (plain && !forceRender) {
            var a = Math.max(0, from - layer.startTime);
            var b = Math.min(src.duration, to - layer.startTime);
            return rsReply([src.file.fsName, a, b, s.comp.id, layer.id, layer.name, "file", timing]);
        }
        return rsReply(["", from, to, s.comp.id, layer.id, layer.name, "render", timing]);
    } catch (e) { return rsFail(e); }
}

// Renders one comp range to a lossless file, leaving the user's queue as it was.
function rsRenderItem(comp, outPath, from, length) {
    var rq = app.project.renderQueue, saved = [], item = null;
    app.beginSuppressDialogs();
    try {
        for (var q = 1; q <= rq.numItems; q++) {
            var it = rq.item(q);
            if (it.status === RQItemStatus.QUEUED) { it.render = false; saved.push(it); }
        }
        item = rq.items.add(comp);
        item.timeSpanStart = from;
        item.timeSpanDuration = length;
        var om = item.outputModule(1), names = om.templates, pick = "";
        var wanted = ["Lossless", "High Quality", "Lossless with Alpha"];
        for (var w = 0; w < wanted.length && !pick; w++) {
            for (var n = 0; n < names.length; n++) if (names[n] === wanted[w]) pick = names[n];
        }
        if (pick) om.applyTemplate(pick);
        // The template decides the container (AVI or MOV): take its extension.
        var ext = om.file ? om.file.name.replace(/^.*\./, "").toLowerCase() : "";
        om.file = new File(outPath + "." + (/^(avi|mov)$/.test(ext) ? ext : "mov"));
        var made = om.file.fsName;
        rq.render();
        if (item.status !== RQItemStatus.DONE) throw new Error("The After Effects render did not finish.");
        return made;
    } finally {
        try { if (item) item.remove(); } catch (e1) {}
        for (var k = 0; k < saved.length; k++) { try { saved[k].render = true; } catch (e2) {} }
        try { app.endSuppressDialogs(false); } catch (e3) {}
    }
}

// The layer alone (effects, time remap and stretch included), from a throwaway comp copy.
function rsPreRender(compId, layerId, outPath, from, to) {
    var copy = null;
    try {
        if (!layerId) return rsReply([rsRenderItem(rsFindComp(compId), outPath, from, to - from)]);
        var found = rsFindLayer(compId, layerId);
        if (!found) throw new Error("The layer is gone.");
        copy = found.comp.duplicate();
        copy.name = "RS_TEMP";
        // Only an enabled layer has a solo switch, and a hidden one would render black.
        for (var i = 1; i <= copy.numLayers; i++) if (copy.layer(i).solo) copy.layer(i).solo = false;
        copy.layer(found.layer.index).enabled = true;
        copy.layer(found.layer.index).solo = true;
        return rsReply([rsRenderItem(copy, outPath, from, to - from)]);
    } catch (e) {
        return rsFail(e);
    } finally {
        try { if (copy) copy.remove(); } catch (e1) {}
    }
}
function rsFolder() {
    for (var i = 1; i <= app.project.numItems; i++) {
        var it = app.project.item(i);
        if (it instanceof FolderItem && it.name === "Radeon Scripter") return it;
    }
    return app.project.items.addFolder("Radeon Scripter");
}

// A transform property's value and key values, to be written back later.
function rsReadProperty(prop) {
    var r = { value: prop.numKeys ? null : prop.value, keys: [] };
    for (var n = 1; n <= prop.numKeys; n++) r.keys.push(prop.keyValue(n));
    return r;
}

// Writes the saved x and y times k. (replaceSource moves the anchor point by itself, so
// the values must come from before it.)
function rsWriteProperty(prop, saved, k) {
    function mul(v) {
        var r = [];
        for (var i = 0; i < v.length; i++) r.push(i < 2 ? v[i] * k : v[i]);
        return r;
    }
    if (saved.value) prop.setValue(mul(saved.value));
    for (var n = 0; n < saved.keys.length; n++) prop.setValueAtKey(n + 1, mul(saved.keys[n]));
}

// Puts the result above the source layer. The footage goes into a precomp at the
// source time it was cut from, and a copy of the layer points at that precomp, so
// position, keyframes, masks and effects stay where they were.
function rsImport(path, compId, layerId, label, matte, hideSource, slow, sourceIn) {
    app.beginUndoGroup("Radeon Scripter: " + label);
    try {
        var footage = app.project.importFile(new ImportOptions(new File(path)));
        footage.parentFolder = rsFolder();
        var found = rsFindLayer(compId, layerId);
        if (!found) return rsReply([footage.name, "project"]);
        var src = found.layer, source = src.source;
        var inP = src.inPoint, outP = src.outPoint;
        // Masks and effects are measured in source pixels: keep the source size for them.
        var keepSize = src.property("ADBE Mask Parade").numProperties > 0 ||
            src.property("ADBE Effect Parade").numProperties > 0;
        var w = keepSize ? source.width : footage.width, h = keepSize ? source.height : footage.height;
        var length = Math.max(source.duration, sourceIn + footage.duration);
        var pre = app.project.items.addComp(src.name + " - " + label, w, h, source.pixelAspect,
            length, footage.frameRate || found.comp.frameRate);
        pre.parentFolder = rsFolder();
        var inner = pre.layers.add(footage);
        inner.startTime = sourceIn;
        if (keepSize) {
            inner.property("ADBE Transform Group").property("ADBE Scale")
                .setValue([w / footage.width * 100, h / footage.height * 100, 100]);
        }
        var layer = src.duplicate();
        layer.moveBefore(src);
        var tg = layer.property("ADBE Transform Group");
        var anchor = rsReadProperty(tg.property("ADBE Anchor Point")), scale = rsReadProperty(tg.property("ADBE Scale"));
        layer.replaceSource(pre, false);
        layer.name = src.name + " - " + label;
        layer.inPoint = inP;
        layer.outPoint = slow ? Math.min(Math.max(inP, 0) + footage.duration, found.comp.duration) : outP;
        if (!keepSize && w !== source.width) {
            var k = w / source.width;
            rsWriteProperty(tg.property("ADBE Anchor Point"), anchor, k);
            rsWriteProperty(tg.property("ADBE Scale"), scale, 1 / k);
        }
        if (layer.hasAudio) layer.audioEnabled = false;
        if (hideSource) src.enabled = false;
        layer.enabled = !matte;
        return rsReply([layer.name, "comp"]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}
// Same, for a pre-rendered comp-sized frame: the transform is already baked in.
function rsImportBaked(path, compId, layerId, label, matte, hideSource, from) {
    app.beginUndoGroup("Radeon Scripter: " + label);
    try {
        var footage = app.project.importFile(new ImportOptions(new File(path)));
        footage.parentFolder = rsFolder();
        var found = layerId ? rsFindLayer(compId, layerId) : { comp: rsFindComp(compId), layer: null };
        if (!found) return rsReply([footage.name, "project"]);
        var layer = found.comp.layers.add(footage); // lands on top
        if (found.layer) layer.moveBefore(found.layer);
        layer.startTime = from;
        layer.name = (found.layer || found.comp).name + " - " + label;
        var ratio = found.comp.width / footage.width * 100;
        layer.property("ADBE Transform Group").property("ADBE Scale").setValue([ratio, ratio, 100]);
        if (layer.hasAudio) layer.audioEnabled = false;
        if (hideSource && found.layer) found.layer.enabled = false;
        if (matte) layer.enabled = false;
        return rsReply([layer.name, "comp"]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// Splits the layer at cut times (seconds from the start of the processed range).
function rsSplit(compId, layerId, cuts) {
    app.beginUndoGroup("Radeon Scripter: Auto Clip");
    try {
        var found = rsFindLayer(compId, layerId);
        if (!found) throw new Error("The layer is gone.");
        var layer = found.layer, base = Math.max(layer.inPoint, 0), end = layer.outPoint, count = 0;
        var fd = found.comp.frameDuration;
        for (var i = 0; i < cuts.length; i++) {
            var t = Math.round((base + cuts[i]) / fd) * fd;
            if (t <= layer.inPoint + fd / 2 || t >= end - fd / 2) continue;
            var next = layer.duplicate();
            next.moveBefore(layer);
            layer.outPoint = t;
            next.inPoint = t;
            next.outPoint = end;
            layer = next;
            count++;
        }
        return rsReply([count]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// Drops duplicate frames with hold keys on time remap. kept: indexes from the range start.
function rsDedup(compId, layerId, kept, fps) {
    app.beginUndoGroup("Radeon Scripter: Dedup");
    try {
        var found = rsFindLayer(compId, layerId);
        if (!found) throw new Error("The layer is gone.");
        var layer = found.layer;
        if (!layer.canSetTimeRemapEnabled) throw new Error("Time remap cannot be enabled on this layer.");
        var inP = Math.max(layer.inPoint, 0), fd = 1 / fps;
        // Into the middle of a video frame. A comp has pictures between its frames too: stay on the frame.
        var times = [], values = [], nudge = layer.timeRemapEnabled || layer.source instanceof CompItem ? 0.01 : 0.5;
        for (var i = 0; i < kept.length; i++) {
            times.push(inP + i * fd);
            values.push(rsLayerTime(layer, inP + (kept[i] + nudge) * fd)); // read before the keys change
        }
        layer.timeRemapEnabled = true;
        var tr = layer.property("ADBE Time Remapping");
        times.push(inP + kept.length * fd);
        values.push(values[values.length - 1]);
        tr.setValuesAtTimes(times, values);
        for (var k = tr.numKeys; k >= 1; k--) {
            var kt = tr.keyTime(k);
            if (kt < inP - fd / 2 || kt > inP + (kept.length + 0.5) * fd) tr.removeKey(k);
        }
        for (var h = 1; h <= tr.numKeys; h++) tr.setInterpolationTypeAtKey(h, KeyframeInterpolationType.HOLD);
        layer.outPoint = inP + kept.length * fd;
        return rsReply([kept.length]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// The time inside a layer's source at a comp time.
function rsLayerTime(layer, t) {
    if (layer.timeRemapEnabled) return layer.property("ADBE Time Remapping").valueAtTime(t, false);
    return (t - layer.startTime) * 100 / layer.stretch;
}

// Finds the video files a layer shows, through precomps, and which file frame each one
// shows at every time in `times` (null = not visible). Nothing is rendered.
function rsLeaves(layer, times, leaves, depth) {
    var src = layer.source, inner = [], i, seen = false;
    for (i = 0; i < times.length; i++) {
        inner.push(times[i] === null ? null : rsLayerTime(layer, times[i]));
    }
    if (src instanceof CompItem) {
        if (depth > 12) return;
        var solo = false;
        for (i = 1; i <= src.numLayers; i++) if (src.layer(i).solo) solo = true;
        for (i = 1; i <= src.numLayers; i++) {
            var sub = src.layer(i);
            if (!(sub instanceof AVLayer) || !sub.source || !sub.enabled || sub.guideLayer || (solo && !sub.solo)) continue;
            var visible = [], any = false;
            for (var k = 0; k < inner.length; k++) {
                var on = inner[k] !== null && inner[k] >= sub.inPoint - 0.0001 && inner[k] < sub.outPoint - 0.0001;
                visible.push(on ? inner[k] : null);
                any = any || on;
            }
            if (any) rsLeaves(sub, visible, leaves, depth + 1);
        }
        return;
    }
    if (!(src instanceof FootageItem) || !(src.mainSource instanceof FileSource) || !src.file || !src.hasVideo || src.mainSource.isStill) return;
    if (/\.(png|jpe?g|tiff?|tga|exr|dpx|psd|bmp)$/i.test(src.file.name)) {
        throw new Error(src.name + ": image sequences are not supported, use a video file.");
    }
    if (!src.file.exists) throw new Error(src.name + ": the source file is missing.");
    var loops = src.mainSource.loop || 1, perLoop = Math.max(1, Math.round(src.duration / loops * src.frameRate)), frames = [];
    for (i = 0; i < inner.length; i++) {
        if (inner[i] === null) { frames.push(""); continue; }
        // 0.05: a time on a frame edge must not fall to the frame before by rounding.
        var f = Math.floor(inner[i] * src.frameRate + 0.05);
        f = Math.max(0, Math.min(f, perLoop * loops - 1)) % perLoop;
        frames.push(f);
        seen = true;
    }
    if (seen) leaves.push([src.file.fsName, src.mainSource.nativeFrameRate || src.frameRate, frames.join("_")]);
}

function rsFrameTimes(comp, layer) {
    var inP = Math.max(layer.inPoint, 0), end = Math.min(layer.outPoint, comp.duration), fd = comp.frameDuration;
    if (end <= inP) throw new Error(layer.name + ": the layer lies outside the composition.");
    var times = [], count = Math.max(1, Math.round((end - inP) / fd));
    for (var i = 0; i < count; i++) times.push(inP + i * fd);
    return times;
}

// Fields: layer name, frame count, then per video file: path, fps, frame numbers.
function rsScanLayer(compId, layerId) {
    try {
        var found = rsFindLayer(compId, layerId);
        if (!found) throw new Error("The layer is gone.");
        var layer = found.layer;
        if (!(layer instanceof AVLayer) || !layer.source) throw new Error(layer.name + ": not a video layer.");
        var times = rsFrameTimes(found.comp, layer), leaves = [], out = [layer.name, times.length];
        rsLeaves(layer, times, leaves, 0);
        if (!leaves.length) throw new Error(layer.name + ": no video file found inside.");
        for (var i = 0; i < leaves.length; i++) out.push(leaves[i][0], leaves[i][1], leaves[i][2]);
        return rsReply(out);
    } catch (e) { return rsFail(e); }
}

// Keeps only the live frames: one time remap key per kept comp frame, packed one after
// another. Keys stay linear so Twixtor and friends see clean, continuous motion.
function rsDeadFrames(compId, layerId, kept) {
    app.beginUndoGroup("Radeon Scripter: Dead Frame Remover");
    try {
        var found = rsFindLayer(compId, layerId);
        if (!found) throw new Error("The layer is gone.");
        var layer = found.layer, fd = found.comp.frameDuration;
        if (!layer.canSetTimeRemapEnabled) throw new Error("Time remap cannot be enabled on this layer.");
        // Read every source time before the keys change. A plain layer gets a nudge into
        // the frame, so that rounding cannot show the frame before it.
        var grid = rsFrameTimes(found.comp, layer), inP = grid[0], times = [], values = [];
        // A comp has pictures between its frames too, so there it must stay tiny.
        var nudge = layer.timeRemapEnabled ? 0 : (layer.source instanceof CompItem ? 0.01 : 0.25) * Math.min(fd, layer.source.frameDuration || fd);
        for (var i = 0; i < kept.length; i++) {
            times.push(inP + i * fd);
            values.push(rsLayerTime(layer, grid[kept[i]]) + nudge);
        }
        layer.timeRemapEnabled = true;
        rsSetRemap(layer.property("ADBE Time Remapping"), times, values, fd);
        layer.outPoint = inP + kept.length * fd;
        return rsReply([kept.length]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// Makes `times`/`values` the only keys of a time remap property.
function rsSetRemap(tr, times, values, fd) {
    tr.setValuesAtTimes(times, values);
    for (var k = tr.numKeys; k >= 1; k--) {
        var t = tr.keyTime(k), wanted = false;
        var near = Math.round((t - times[0]) / fd);
        for (var n = Math.max(0, near - 1); n <= near + 1 && n < times.length; n++) {
            if (Math.abs(times[n] - t) < fd / 4) wanted = true;
        }
        // Keys off the frame grid (made by hand) are looked up the long way.
        for (var m = 0; !wanted && m < times.length; m++) if (Math.abs(times[m] - t) < fd / 4) wanted = true;
        if (!wanted) tr.removeKey(k);
    }
}

// Remove KF: deletes the selected time remap keys and closes the gaps they leave.
function rsRemoveKeys() {
    app.beginUndoGroup("Radeon Scripter: Remove KF");
    try {
        var comp = app.project ? app.project.activeItem : null;
        if (!comp || !(comp instanceof CompItem)) throw new Error("Open a composition first.");
        var fd = comp.frameDuration, total = 0;
        for (var i = 0; i < comp.selectedLayers.length; i++) {
            var layer = comp.selectedLayers[i];
            if (!layer.timeRemapEnabled) continue;
            var tr = layer.property("ADBE Time Remapping"), picked = {}, sel = tr.selectedKeys;
            if (!sel.length) continue;
            if (sel.length >= tr.numKeys) throw new Error("Not every key can be deleted, at least one must stay.");
            for (var s = 0; s < sel.length; s++) picked[sel[s]] = true;
            var times = [], values = [], gone = 0;
            for (var k = 1; k <= tr.numKeys; k++) {
                if (picked[k]) { gone++; continue; }
                times.push(tr.keyTime(k) - gone * fd);
                values.push(tr.keyValue(k));
            }
            var out = layer.outPoint;
            rsSetRemap(tr, times, values, fd);
            layer.outPoint = out - gone * fd;
            total += gone;
        }
        if (!total) throw new Error("Select the Time Remap keys to delete first.");
        return rsReply([total]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// ---------- Background Remover ----------
// What to cut: the selected layer's source, or with nothing selected the whole comp.
// Everything is measured in the source's own time, so the layer's position, speed, time
// remap and effects do not matter.
function rsCutTarget(compId, layerId) {
    var comp, layer = null;
    if (compId) {
        if (layerId) {
            var found = rsFindLayer(compId, layerId);
            if (!found) throw new Error("The layer is gone. Open the clip again.");
            return { comp: found.comp, layer: found.layer, source: found.layer.source };
        }
        for (var i = 1; i <= app.project.numItems; i++) if (app.project.item(i).id === compId) comp = app.project.item(i);
        if (!comp) throw new Error("The composition is gone. Open the clip again.");
        return { comp: comp, layer: null, source: comp };
    }
    comp = app.project ? app.project.activeItem : null;
    if (!comp || !(comp instanceof CompItem)) throw new Error("Open a composition first.");
    if (comp.selectedLayers.length > 1) throw new Error("Select one layer, or nothing for the whole composition.");
    if (comp.selectedLayers.length === 1) layer = comp.selectedLayers[0];
    if (!layer) {
        if (!comp.numLayers) throw new Error("This composition is empty.");
        return { comp: comp, layer: null, source: comp };
    }
    var src = layer instanceof AVLayer ? layer.source : null;
    if (!src || !(src instanceof CompItem || (src.mainSource instanceof FileSource && src.hasVideo && !src.mainSource.isStill))) {
        throw new Error(layer.name + ": not a video or precomp.");
    }
    return { comp: comp, layer: layer, source: src };
}

// Is the property at this value, without keys or an expression?
function rsIs(group, name, wanted) {
    var p = group.property(name);
    if (!p) return true;
    if (p.numKeys > 0 || p.expressionEnabled) return false;
    var v = p.value;
    if (!(wanted instanceof Array)) return Math.abs(v - wanted) < 0.001;
    for (var i = 0; i < 2; i++) if (Math.abs(v[i] - wanted[i]) > 0.01) return false;
    return true;
}

// The video file behind an item, when the item shows its picture unchanged from source
// time a to b. Null when After Effects has to draw it.
function rsDirect(src, a, b, depth) {
    if (src instanceof CompItem) {
        var only = null;
        for (var i = 1; i <= src.numLayers; i++) {
            var l = src.layer(i);
            if (!l.enabled || l.guideLayer) continue;
            if (only) return null;
            only = l;
        }
        if (!only || depth > 8 || !(only instanceof AVLayer) || !only.source || only.adjustmentLayer || only.threeDLayer ||
            only.parent || only.hasTrackMatte || only.timeRemapEnabled || only.stretch !== 100) return null;
        if (only.inPoint > a + 0.001 || only.outPoint < b - 0.001) return null;
        if (only.source.width !== src.width || only.source.height !== src.height) return null;
        if (only.property("ADBE Mask Parade").numProperties || only.property("ADBE Effect Parade").numProperties) return null;
        var tg = only.property("ADBE Transform Group"), mid = [src.width / 2, src.height / 2];
        if (tg.property("ADBE Position").dimensionsSeparated) return null;
        if (!rsIs(tg, "ADBE Anchor Point", mid) || !rsIs(tg, "ADBE Position", mid) || !rsIs(tg, "ADBE Scale", [100, 100]) ||
            !rsIs(tg, "ADBE Rotate Z", 0)) return null;
        var inner = rsDirect(only.source, a - only.startTime, b - only.startTime, depth + 1);
        if (inner) inner.start += only.startTime;
        return inner;
    }
    var m = src.mainSource;
    if (!(m instanceof FileSource) || m.isStill || !src.file || !src.file.exists || m.loop !== 1) return null;
    if (!/\.(mp4|mkv|mov|avi|webm|m4v|m2ts|mts|mpg|mpeg|wmv|flv)$/i.test(src.file.name)) return null;
    var rate = src.frameRate, total = Math.max(1, Math.round(src.duration * rate));
    var first = Math.max(0, Math.floor(a * rate + 0.05)), last = Math.min(total, Math.ceil(b * rate - 0.05));
    if (last <= first) return null;
    return { file: src.file.fsName, start: first / rate, rate: rate, first: first, count: last - first, fileRate: m.nativeFrameRate || rate };
}

// Fields: "file" or "render", path, name, comp id, layer id (0 = whole comp), source time of
//         the first frame, frame rate, first file frame, frame count, the file's own rate,
//         width, height.
function rsCutInfo() {
    try {
        var t = rsCutTarget(0, 0), src = t.source, a, b;
        if (t.layer) {
            var times = rsFrameTimes(t.comp, t.layer);
            a = b = rsLayerTime(t.layer, times[0]);
            for (var i = 1; i < times.length; i++) {
                var v = rsLayerTime(t.layer, times[i]);
                a = Math.min(a, v); b = Math.max(b, v);
            }
            b += Math.max(t.comp.frameDuration, src.frameDuration);
        } else {
            a = src.workAreaStart; b = a + src.workAreaDuration;
        }
        a = Math.max(0, a); b = Math.min(src.duration, b);
        if (b <= a) throw new Error("There is no picture in this range.");
        var name = t.layer ? t.layer.name : t.comp.name, id = t.layer ? t.layer.id : 0, d = rsDirect(src, a, b, 0);
        if (d) return rsReply(["file", d.file, name, t.comp.id, id, d.start, d.rate, d.first, d.count, d.fileRate, src.width, src.height]);
        var rate = src.frameRate, first = Math.floor(a * rate + 0.05), last = Math.ceil(b * rate - 0.05);
        return rsReply(["render", "", name, t.comp.id, id, first / rate, rate, 0, Math.max(1, last - first), rate, src.width, src.height]);
    } catch (e) { return rsFail(e); }
}

function rsCutRender(outPath, compId, layerId, from, length) {
    var temp = null;
    try {
        var src = rsCutTarget(compId, layerId).source;
        if (!(src instanceof CompItem)) {
            temp = app.project.items.addComp("RS_TEMP", src.width, src.height, src.pixelAspect, src.duration, src.frameRate);
            temp.layers.add(src);
        }
        return rsReply([rsRenderItem(temp || src, outPath, from, length)]);
    } catch (e) {
        return rsFail(e);
    } finally {
        try { if (temp) temp.remove(); } catch (e1) {}
    }
}

// Has the group or anything below it keys or expressions?
function rsAnimated(group) {
    for (var i = 1; i <= group.numProperties; i++) {
        var p = group.property(i);
        if (p.propertyType === PropertyType.PROPERTY) {
            if (p.numKeys > 0 || (p.canSetExpression && p.expressionEnabled)) return true;
        } else if (rsAnimated(p)) return true;
    }
    return false;
}

// Points `layer` at footage that starts at source time `start`, showing the same picture
// at the same comp time.
function rsRetarget(layer, footage, start, fd) {
    var inP = layer.inPoint, outP = layer.outPoint, n, tr;
    if (!layer.timeRemapEnabled && layer.stretch === 100 && !rsAnimated(layer)) {
        layer.replaceSource(footage, false);
        layer.startTime += start;
    } else {
        // Moving the layer in time would move its keyframes: shift time remap instead.
        tr = layer.property("ADBE Time Remapping");
        if (layer.timeRemapEnabled && !tr.expressionEnabled) {
            for (n = 1; n <= tr.numKeys; n++) tr.setValueAtKey(n, Math.max(0, tr.keyValue(n) - start));
        } else {
            var times = [], values = [], count = Math.max(1, Math.round((outP - inP) / fd));
            var step = layer.timeRemapEnabled ? 1 : count; // an expression is read frame by frame
            for (n = 0; n <= count; n += step) {
                times.push(inP + n * fd);
                values.push(Math.max(0, rsLayerTime(layer, inP + n * fd) - start) + 0.01 * fd);
            }
            layer.timeRemapEnabled = true;
            if (tr.expressionEnabled) tr.expressionEnabled = false;
            rsSetRemap(tr, times, values, fd);
        }
        layer.replaceSource(footage, false);
    }
    layer.inPoint = inP;
    layer.outPoint = outP;
}

// Adds the cut-out video as one layer right above the source layer (or on top of the
// comp) and leaves every other layer where it is. madeId: the footage item of an earlier
// run on this clip, which is then swapped. Fields: footage item id, layer name.
function rsCutApply(path, compId, layerId, start, name, madeId, hideSource) {
    app.beginUndoGroup("Radeon Scripter: Background Remover");
    try {
        var file = new File(path);
        if (madeId) {
            for (var i = 1; i <= app.project.numItems; i++) {
                var old = app.project.item(i);
                if (String(old.id) === String(madeId) && old instanceof FootageItem && old.usedIn.length) {
                    old.replace(file);
                    old.mainSource.alphaMode = AlphaMode.STRAIGHT;
                    return rsReply([old.id, name]);
                }
            }
        }
        var t = rsCutTarget(compId, layerId), layer;
        var footage = app.project.importFile(new ImportOptions(file));
        footage.parentFolder = rsFolder();
        footage.mainSource.alphaMode = AlphaMode.STRAIGHT;
        footage.pixelAspect = t.source.pixelAspect;
        if (t.layer) {
            layer = t.layer.duplicate();
            layer.moveBefore(t.layer);
            rsRetarget(layer, footage, start, t.comp.frameDuration);
            layer.enabled = true;
            if (hideSource) t.layer.enabled = false;
        } else {
            layer = t.comp.layers.add(footage);
            layer.startTime = start;
        }
        layer.name = name + " - no background";
        return rsReply([footage.id, layer.name]);
    } catch (e) {
        return rsFail(e);
    } finally {
        app.endUndoGroup();
    }
}

// Quick render: the active comp's work area to a lossless temporary file.
function rsRenderComp(outPath) {
    try {
        var comp = app.project ? app.project.activeItem : null;
        if (!comp || !(comp instanceof CompItem)) throw new Error("Open a composition first.");
        var r = rsRenderItem(comp, outPath, comp.workAreaStart, comp.workAreaDuration);
        return rsReply([r, comp.name]);
    } catch (e) { return rsFail(e); }
}

function rsProjectFolder() {
    try {
        return rsReply([app.project && app.project.file ? app.project.file.parent.fsName : ""]);
    } catch (e) { return rsFail(e); }
}
