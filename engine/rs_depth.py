"""Depth for anime: one map per drawing, and a steady range (Radeon Scripter patch).

Anime holds each drawing for two or three frames. A held frame gets the map its drawing
already has, which skips the model and keeps grain from making the depth shimmer.
small_v2 also stretched every frame to its own nearest and farthest point, so the whole
map changed brightness when one thing moved. The stretch now follows the shot slowly and
starts over at a cut.
"""

import torch
import torch.nn.functional as F

_GRID = (90, 160)
# Largest change of a grid cell (0..1) that still counts as the same drawing.
_HELD = 5.0 / 255.0
# Mean change of the grid that starts a new range.
_CUT = 0.08
# Weight of a new drawing in the running range.
_FOLLOW = 0.25


def _held(self, frame) -> bool:
    small = F.interpolate(frame.float(), _GRID, mode="area")
    last = getattr(self, "_rsSmall", None)
    if last is not None:
        change = (small - last).abs()
        if change.max().item() <= _HELD:
            return True
        self._rsCut = change.mean().item() > _CUT
    self._rsSmall = small
    return False


def _steadyRange(self, depth):
    low, high = depth.min().float(), depth.max().float()
    last = getattr(self, "_rsRange", None)
    if last is not None and not getattr(self, "_rsCut", False):
        low = last[0] + (low - last[0]) * _FOLLOW
        high = last[1] + (high - last[1]) * _FOLLOW
    self._rsRange = (low, high)
    span = (high - low).clamp_min(1e-6)
    return ((depth.float() - low) / span).clamp(0.0, 1.0).to(depth.dtype)


def install(depthClass, limboClass) -> None:
    from src.infra.cudaStreams import waitForCaller

    def steady(self, depth):
        waitForCaller(self.outputNormStream)
        with torch.cuda.stream(self.outputNormStream):
            depth = _steadyRange(self, depth)
        self.outputNormStream.synchronize()
        self._rsMap = depth
        return depth

    depthClass._normalizeDepth = torch.inference_mode()(steady)

    toGray = limboClass._toGray

    def keep(self, depth):
        self._rsMap = toGray(self, depth)
        return self._rsMap

    limboClass._toGray = keep

    for cls in (depthClass, limboClass):
        run = cls.processBatch

        def processBatch(self, frames, run=run):
            if len(frames) == 1 and frames[0].shape[0] == 1:
                with torch.inference_mode():
                    held = _held(self, frames[0])
                if held and getattr(self, "_rsMap", None) is not None:
                    self.writeBuffer.write(self._rsMap)
                    return
            run(self, frames)

        cls.processBatch = processBatch
