"""A faster, sharper Background Remover session (Radeon Scripter patch).

- Anime holds each drawing for two or three frames. Only the frames where something
  changes go through SAM 2; the others get the matte of the drawing they repeat.
- Decoding and PNG writing run beside the GPU instead of in turn with it.
- Each drawing gets a second, close-up look for its outline (see zoomed).

Serves what the panel uses: open, prompt, frame, remove and track in both directions.
"""

import bisect
import logging
import os
import shutil
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np
import torch
import torch.nn.functional as F

from src.sam import session as base

# A frame repeats the last kept one when no cell of a 160 x 90 grid differs by more than
# this (0..255). Film scenes measured 3-4 on held drawings (grain, compression) and 13 or
# more as soon as anything moves.
_GRID = (160, 90)
_HELD_LIMIT = 5
_CHUNK = 8
# The longest run of video frames decoded in one read.
_SPAN = 24
# The close-up: room around the object, the share of the frame above which it shows nothing
# new, how far from the tracked edge it may change, and how well it must agree.
_MARGIN = 0.05
_WORTH = 0.8
# The crop is stretched to a square: how far from one it may be, and its least size. A
# thin strip or a few magnified pixels made SAM 2 draw blocks.
_ASPECT = 1.8
_SMALLEST = 384
_BAND = 24
_AGREE = 0.85
# A hole in the matte is filled when it is smaller than this share of the object and its
# colour is not found in the background beside it (largest channel difference, 0..255).
_HOLE = 0.01
_SAME_COLOUR = 14


def keptFrames(path: str, count: int) -> list[int]:
    """The frames that differ from the last one kept; always starts with 0."""
    import nelux

    kept, last = [], None
    reader = nelux.VideoReader(path, backend="numpy")
    for index, frame in enumerate(reader):
        if index >= count:
            break
        if frame.dtype != np.uint8:
            frame = (frame >> 8).astype(np.uint8)
        small = cv2.resize(frame, _GRID, interpolation=cv2.INTER_AREA).astype(np.int16)
        if last is None or np.abs(small - last).max() > _HELD_LIMIT:
            kept.append(index)
            last = small
    return kept or [0]


def _span(low: int, high: int, size: float, limit: int):
    """`low..high` grown to `size` around its middle and kept inside `0..limit`."""
    size = min(limit, max(high - low, round(size)))
    low = min(max(0, (low + high - size) // 2), limit - size)
    return low, low + size


def zoomed(model, logits, picture):
    """``logits`` [H, W] of one object, redrawn from a close-up of the picture around it.

    SAM 2 always sees 1024 x 1024 and draws on 256 x 256, so an object that fills a part
    of the frame gets its outline at a fraction of the detail. A second look at just that
    part, prompted with the tracked mask and its box, gives the outline back (half the
    edge error on clips with known mattes). The tracked mask stays in charge: only a band
    around its edge may change, and a second look that disagrees with it is dropped.
    """
    coverage = base.edgeCoverage(logits)
    height, width = logits.shape
    inside = logits > 0
    rows, columns = torch.nonzero(inside.any(1)), torch.nonzero(inside.any(0))
    if not len(rows):
        return coverage
    y0, y1 = int(rows[0]), int(rows[-1]) + 1
    x0, x1 = int(columns[0]), int(columns[-1]) + 1
    my, mx = int((y1 - y0) * _MARGIN) + 16, int((x1 - x0) * _MARGIN) + 16
    top, bottom, left, right = y0 - my, y1 + my, x0 - mx, x1 + mx
    tall = max(bottom - top, (right - left) / _ASPECT, _SMALLEST)
    wide = max(right - left, (bottom - top) / _ASPECT, _SMALLEST)
    top, bottom = _span(top, bottom, tall, height)
    left, right = _span(left, right, wide, width)
    if (bottom - top) * (right - left) > _WORTH * height * width:
        return coverage

    side, device = base._IMAGE_SIZE, logits.device
    mean = torch.tensor(base._IMAGE_MEAN, device=device).view(1, 3, 1, 1)
    std = torch.tensor(base._IMAGE_STD, device=device).view(1, 3, 1, 1)
    image = picture[top:bottom, left:right].permute(2, 0, 1)[None].float() / 255.0
    image = F.interpolate(image, (side, side), mode="bicubic", antialias=True)
    features = model.forward_image((image.clamp(0.0, 1.0) - mean) / std)
    _, flat, _, sizes = model._prepare_backbone_features(features)
    maps = [
        x.permute(1, 2, 0).view(x.size(1), x.size(2), *size)
        for x, size in zip(flat, sizes)
    ]
    embedding = maps[-1] + model.no_mem_embed.permute(1, 2, 0)[..., None]
    sx, sy = side / (right - left), side / (bottom - top)
    corners = [[(x0 - left) * sx, (y0 - top) * sy], [(x1 - left) * sx, (y1 - top) * sy]]
    box = {
        "point_coords": torch.tensor([corners], device=device, dtype=torch.float32),
        "point_labels": torch.tensor([[2, 3]], device=device, dtype=torch.int32),
    }
    hint = logits[top:bottom, left:right].float().clamp(-10, 10)[None, None]
    hint = F.interpolate(hint, (side // 4, side // 4), mode="bilinear", antialias=True)
    low = model._forward_sam_heads(embedding, box, hint, maps[:-1], multimask_output=False)[3]
    close = logits.float().clone()
    close[top:bottom, left:right] = F.interpolate(
        low.float(), (bottom - top, right - left), mode="bilinear", align_corners=False
    )[0, 0]

    agreed = close > 0
    if (inside & agreed).sum() < _AGREE * (inside | agreed).sum():
        return coverage
    mask = inside.float()[None, None]
    size = 2 * _BAND + 1
    band = F.max_pool2d(mask, size, 1, _BAND) + F.max_pool2d(1 - mask, size, 1, _BAND) > 1.5
    return torch.where(band[0, 0], base.edgeCoverage(close), coverage)

def fillHoles(matte: np.ndarray, picture) -> np.ndarray:
    """``matte`` (uint8) without the small holes SAM 2 leaves in eyes and other light spots.

    A gap that shows the background, between strands of hair for example, has the colour
    of the background around it and stays open.
    """
    outside = (matte < 128).astype(np.uint8)
    count, labels, stats, _ = cv2.connectedComponentsWithStats(outside, connectivity=4)
    if count < 3:
        return matte
    height, width = matte.shape
    limit = _HOLE * (matte.size - int(outside.sum()))
    boxes = [tuple(int(v) for v in row) for row in stats]
    small = [
        i
        for i, (x, y, w, h, area) in enumerate(boxes)
        if i and area < limit and x > 0 and y > 0 and x + w < width and y + h < height
    ]
    if not small:
        return matte
    enclosed = np.zeros(count, dtype=bool)
    enclosed[small] = True
    matte = matte.copy()
    for i in small:
        x, y, w, h, _ = boxes[i]
        reach = 60 + 2 * max(w, h)
        while True:
            top, bottom = max(0, y - reach), min(height, y + h + reach)
            left, right = max(0, x - reach), min(width, x + w + reach)
            near = labels[top:bottom, left:right]
            background = (near > 0) & ~enclosed[near]
            if background.sum() >= 400 or reach > max(height, width):
                break
            reach *= 2
        colours = picture[top:bottom, left:right].cpu().numpy().astype(np.int16)
        hole = near == i
        middle = np.median(colours[hole], axis=0)
        alike = np.abs(colours[background] - middle).max(axis=1) <= _SAME_COLOUR
        if boxes[i][4] < 12 or not len(alike) or alike.mean() < 0.05:
            grown = cv2.dilate(hole.astype(np.uint8), np.ones((5, 5), np.uint8)) > 0
            matte[top:bottom, left:right][grown] = 255
    return matte


class FastFrames(base.FrameSource):
    """The kept frames only, decoded ahead on one thread and preprocessed on the GPU."""

    def __init__(self, path: str, device):
        super().__init__(path)
        self.total = self.count
        self.kept = keptFrames(path, self.count)
        self.count = len(self.kept)
        self._device = device
        self._raw = {}
        self._thread = ThreadPoolExecutor(1)
        self._ahead = None
        self._mean = torch.tensor(base._IMAGE_MEAN, device=device).view(1, 3, 1, 1)
        self._std = torch.tensor(base._IMAGE_STD, device=device).view(1, 3, 1, 1)

    def place(self, frame: int) -> int:
        """The kept frame that video frame ``frame`` shows."""
        return bisect.bisect_right(self.kept, frame) - 1

    @torch.inference_mode()
    def _load(self, start: int, end: int):
        # A drawing can be held for minutes: never decode such a gap into memory.
        parts, at = [], start
        while at < end:
            first, stop = self.kept[at], at + 1
            while stop < end and self.kept[stop] - first < _SPAN:
                stop += 1
            run = self._readRange(first, self.kept[stop - 1] + 1)
            parts.append(run[[self.kept[i] - first for i in range(at, stop)]])
            at = stop
        batch = torch.cat(parts)
        if batch.dtype == torch.uint16:
            batch = (batch.to(torch.int32) >> 8).to(torch.uint8)
        raw = batch.to(self._device)
        images = F.interpolate(
            raw.permute(0, 3, 1, 2).float().div_(255.0),
            size=(base._IMAGE_SIZE, base._IMAGE_SIZE),
            mode="bicubic",
            antialias=True,
            align_corners=False,
        ).clamp_(0.0, 1.0)
        return start, end, raw, (images - self._mean) / self._std

    def _store(self, loaded) -> None:
        start, _, raw, images = loaded
        for offset in range(len(raw)):
            self._cache[start + offset] = images[offset].clone()
            self._cache.move_to_end(start + offset)
            self._raw[start + offset] = raw[offset].clone()
        while len(self._cache) > base._FRAME_CACHE:
            self._raw.pop(self._cache.popitem(last=False)[0], None)

    def _fetch(self, start: int, end: int) -> None:
        if self._ahead is not None:
            a, b, job = self._ahead
            self._ahead = None
            loaded = job.result()
            if a <= start and end <= b:
                return self._store(loaded)
        self._store(self._thread.submit(self._load, start, end).result())

    def __getitem__(self, index: int):
        step = 0 if self._last is None else index - self._last
        if index not in self._cache:
            ahead = self._ahead
            if ahead is not None and ahead[0] <= index < ahead[1]:
                self._fetch(ahead[0], ahead[1])
            elif step == 1:
                self._fetch(index, min(self.count, index + _CHUNK))
            elif step == -1:
                self._fetch(max(0, index - _CHUNK + 1), index + 1)
            else:
                self._fetch(index, index + 1)
        self._cache.move_to_end(index)
        if step in (1, -1) and self._ahead is None:
            nxt = index + step
            while nxt in self._cache:
                nxt += step
            if 0 <= nxt < self.count and abs(nxt - index) <= _CHUNK:
                a, b = (nxt, min(self.count, nxt + _CHUNK)) if step > 0 else (max(0, nxt - _CHUNK + 1), nxt + 1)
                self._ahead = (a, b, self._thread.submit(self._load, a, b))
        self._last = index
        return self._cache[index]

    def raw(self, index: int):
        """Frame ``index`` as an [H, W, 3] uint8 tensor on the GPU."""
        if index not in self._raw:
            return self._thread.submit(self._load, index, index + 1).result()[2][0]
        return self._raw[index]

    def picture(self, index: int) -> np.ndarray:
        frame = self._thread.submit(self._readRange, self.kept[index], self.kept[index] + 1).result()[0]
        image = frame.numpy()
        if image.dtype != np.uint8:
            image = (image >> 8).astype(np.uint8)
        return cv2.cvtColor(image, cv2.COLOR_RGB2BGR)

    def close(self) -> None:
        self._thread.shutdown(wait=False, cancel_futures=True)


class FastSession(base.SamSession):
    """The same requests and answers in the video's own frame numbers."""

    def __init__(self, emit, cancelEvent):
        super().__init__(emit, cancelEvent)
        self._writer = ThreadPoolExecutor(3)
        self._writing = []
        self._clicks = {}

    def frameSource(self, video: str):
        return FastFrames(video, self.device)

    def open(self, request: dict) -> dict:
        old = self.frames
        reply = super().open(request)
        if isinstance(old, FastFrames):
            old.close()
        self._clicks = {}
        return {**reply, "frames": self.frames.total, "drawings": len(self.frames.kept)}

    def _place(self, request: dict) -> int:
        self._require()
        frame = int(request["frame"])
        if not 0 <= frame < self.frames.total:
            raise ValueError(f"Frame {frame} is outside the video.")
        return self.frames.place(frame)

    def prompt(self, request: dict) -> dict:
        # Clicks on two frames of one held drawing belong together.
        place = self._place(request)
        key = (int(request["object"]), place)
        before = self._clicks.get(key, {})
        byFrame = {**before, int(request["frame"]): request.get("points") or []}
        points = [p for f in byFrame for p in byFrame[f]]
        reply = super().prompt({**request, "frame": place, "points": points})
        self._clicks[key] = byFrame
        return reply

    def frame(self, request: dict) -> dict:
        return super().frame({**request, "frame": self._place(request)})

    def remove(self, request: dict) -> dict:
        reply = super().remove(request)
        for key in [k for k in self._clicks if k[0] == int(request["object"])]:
            del self._clicks[key]
        return reply

    def _writeMask(self, output: str, frame: int, ids, masks) -> None:
        picture = self.frames.raw(frame)
        matte = torch.stack([zoomed(self.predictor, m[0].float(), picture) for m in masks])
        matte = matte.max(dim=0).values
        matte = (matte * 255.0).round_().to(torch.uint8)
        path = os.path.join(output, base.maskFileName(frame))
        write = lambda: base._writePng(path, fillHoles(matte.cpu().numpy(), picture))
        self._writing.append(self._writer.submit(write))
        if len(self._writing) > 12:
            self._writing.pop(0).result()

    def track(self, request: dict) -> dict:
        self._require()
        frames, output = self.frames, request["output"]
        start = max(0, int(request["start"]))
        end = min(frames.total - 1, int(request["end"]))
        first, last = frames.place(start), frames.place(end)
        if start > end or output is None:
            return super().track(request)
        drawings = os.path.join(output, "drawings")
        emit, total = self.emit, end - start + 1

        def spread(message):
            if message.get("event") == "progress":
                done = max(1, round(message["done"] / message["total"] * total))
                message = {**message, "done": done, "total": total}
            emit(message)

        self.emit = spread
        try:
            reply = super().track({**request, "start": first, "end": last, "output": drawings})
        finally:
            self.emit = emit
            jobs, self._writing = self._writing, []
            for job in jobs:
                job.result()
        if reply.get("cancelled"):
            return reply
        for frame in range(start, end + 1):
            source = os.path.join(drawings, base.maskFileName(frames.place(frame)))
            target = os.path.join(output, base.maskFileName(frame))
            if not os.path.exists(source):
                continue
            try:
                os.link(source, target)
            except OSError:
                shutil.copyfile(source, target)
        logging.info(f"Tracked {last - first + 1} drawings for {total} frames")
        return {**reply, "start": start, "end": end, "output": output, "drawings": last - first + 1}
