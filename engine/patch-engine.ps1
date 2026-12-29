# AMD fixes for a TheAnimeScripter 3.2.0 engine copy. Safe to run twice.
param([Parameter(Mandatory)][string]$Engine)
$ErrorActionPreference = 'Stop'

function Edit-Source([string]$File, [string]$Pattern, [string]$Replacement, [string]$Done, [string]$Name) {
  $path = Join-Path $Engine $File
  $text = [IO.File]::ReadAllText($path)
  if ($text.Contains($Done)) { "ok (already)  $Name"; return }
  $new = [regex]::Replace($text, $Pattern, $Replacement)
  if ($new -eq $text) { throw "Patch does not apply: $Name ($File). Engine version changed?" }
  [IO.File]::WriteAllText($path, $new)
  "ok (patched)  $Name"
}

# RIFE on DirectML above 1920x1080 runs at scale 0.5. The driver pads the frame to
# mul/scale, but these architectures padded their warp grid to mul/1.0, so every
# 1440p frame (upscale, then interpolate) stopped with a tensor size mismatch.
Edit-Source 'src\rifearches\Rife_directml.py' 'int\((32|128) / 1\.0\)' 'int($1 / scale)' 'int(32 / scale)' 'RIFE DirectML padding above 1080p'

# The panel reads the plain progress lines: let it ask for them more often.
Edit-Source 'src\infra\progressBarLogic.py' '(?m)^_PLAIN_INTERVAL_S\s*=\s*([\d.]+)' '_PLAIN_INTERVAL_S = float(__import__("os").environ.get("RS_PROGRESS_INTERVAL", "$1"))' 'RS_PROGRESS_INTERVAL' 'progress line interval'

# RIFE on DirectML is exported again for every frame size, and tracing it in fp16 on
# the CPU takes minutes. Trace in fp32 and convert (see rs_onnx16.py).
Copy-Item (Join-Path $PSScriptRoot 'rs_onnx16.py') (Join-Path $Engine 'src\infra\rs_onnx16.py') -Force
Edit-Source 'src\interpolate\rife_directml.py' '(?s)( +)torch\.onnx\.export\(\s*self\.model,\s*tuple\(inputList\),\s*self\.modelPath,(.*?)\n\1\)' ('$1from src.infra.rs_onnx16 import exportHalf' + "`n`n" + '$1export = (' + "`n" + '$1    (lambda m, i, p, **o: exportHalf(torch, m, i, p, **o))' + "`n" + '$1    if self.half' + "`n" + '$1    else torch.onnx.export' + "`n" + '$1)' + "`n" + '$1export(' + "`n" + '$1    self.model,' + "`n" + '$1    tuple(inputList),' + "`n" + '$1    self.modelPath,$2' + "`n" + '$1)') 'rs_onnx16' 'fast RIFE DirectML export'

# SAM 2 tracks a quarter faster in fp16 than in bf16 on RDNA2, with the same mattes.
Edit-Source 'src\sam\session.py' 'torch\.autocast\(device, dtype=torch\.bfloat16\)' 'torch.autocast(device, dtype=torch.float16)' 'dtype=torch.float16)' 'SAM 2 in fp16'

# Depth at "high" fed the model the full source size: 40 GB of attention scores for a 4K
# clip. rs_sdpa.py does attention in slices, and "high" stops at 1920 pixels on the long
# side; the depth map is still written at the source size.
Copy-Item (Join-Path $PSScriptRoot 'rs_sdpa.py') (Join-Path $Engine 'src\infra\rs_sdpa.py') -Force
$shared = 'src\depth\backends\_shared.py'
Edit-Source $shared '(?m)^checker = CudaChecker\(\)' @'
from src.infra.rs_sdpa import install as installSdpa

checker = CudaChecker()
installSdpa()


def capHigh(width, height, longest=1920):
    """The source size, shrunk to at most ``longest`` on its long side."""
    scale = min(1.0, longest / max(width, height))
    return max(14, round(width * scale)), max(14, round(height * scale))
'@ 'installSdpa()' 'depth attention'
Edit-Source $shared '(def calculateAspectRatio\([^\n]*\n)' @'
$1    if depthQuality == "high":
        width, height = capHigh(width, height)  # images

'@ 'capHigh(width, height)  # images' 'depth high capped at 1920'
Edit-Source $shared '(    if depthQuality == "high":\r?\n)(        size = \(\(min)' @'
$1        width, height = capHigh(width, height)  # video
$2
'@.TrimEnd() 'capHigh(width, height)  # video' 'video depth high capped at 1920'

# The Background Remover's model uses the same attention.
Edit-Source 'src\sam\build.py' '(?m)^import torch\r?$' @'
import torch

from src.infra.rs_sdpa import install as installSdpa

installSdpa()
'@ 'installSdpa()' 'SAM 2 attention'

# Track only the frames where something changes, and redraw outlines close up.
Copy-Item (Join-Path $PSScriptRoot 'rs_sam.py') (Join-Path $Engine 'src\sam\rs_sam.py') -Force
Edit-Source 'src\sam\session.py' '(?m)^( +)frames = FrameSource\(video\)' '$1frames = getattr(self, "frameSource", FrameSource)(video)' '"frameSource"' 'SAM 2 frame source'
Edit-Source 'src\sam\session.py' '(?m)^    session = SamSession\(emit, cancelEvent\)' ('    from src.sam.rs_sam import FastSession' + "`n`n" + '    session = FastSession(emit, cancelEvent)') 'FastSession(emit' 'SAM 2 fast session'

# Held drawings get the depth map they already have, and the range stops flickering.
Copy-Item (Join-Path $PSScriptRoot 'rs_depth.py') (Join-Path $Engine 'src\infra\rs_depth.py') -Force
Edit-Source 'src\depth\backends\cuda.py' '\z' @"

from src.infra.rs_depth import install as installHeldFrames

installHeldFrames(DepthCuda, LimboCuda)
"@ 'installHeldFrames' 'depth of held drawings'
