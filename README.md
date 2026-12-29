<p align="center"><img src="docs/images/banner.png" alt="Radeon Scripter: AI video tools for After Effects on AMD Radeon graphics cards" width="100%"></p>

# Radeon Scripter: AI upscale, RIFE interpolation, depth and background removal for After Effects on AMD GPUs

[![License: AGPL-3.0](https://img.shields.io/badge/license-AGPL--3.0-red.svg)](LICENSE)
![Platform: Windows](https://img.shields.io/badge/platform-Windows-blue)
![After Effects 2025](https://img.shields.io/badge/After%20Effects-tested%20on%202025-9999ff)

Radeon Scripter is a free After Effects extension that runs AI video tools on **AMD Radeon** graphics cards, with no NVIDIA card and no CUDA. It upscales anime and video, makes smooth slow motion with RIFE (Flowframes style), cuts out characters, makes depth maps, adds motion blur and removes duplicate frames. Select a layer, press a button, and the result comes back into your composition.

It uses a patched copy of [TheAnimeScripter](https://github.com/NevermindNilas/TheAnimeScripter) (TAS) 3.2.0 as its engine, with three AMD paths: **ROCm**, **DirectML** and **Vulkan**.

<p align="center"><img src="docs/images/background-remover.webp" alt="Anime character cut out of a moving background in After Effects with SAM 2 on an AMD GPU" width="966"></p>
<p align="center"><em>Background Remover: three clicks on the first frame, 100 frames tracked. Left: source. Right: result.</em></p>

**Contents:** [Features](#features) · [Upscale comparison](#with-and-without-ai-upscale) · [More examples](#more-examples) · [Benchmarks](#benchmarks-on-an-rx-6700-xt) · [Graphics cards](#supported-amd-graphics-cards) · [Install](#install) · [How to use](#how-to-use) · [Troubleshooting](#troubleshooting) · [FAQ](#faq) · [Development](#development)

## Features

| Tool | What it does | Use it for |
|---|---|---|
| **Upscale** | Enlarges video 2x with an AI model, or with your own `.pth`, `.safetensors` or `.onnx` model | 540p to 1080p, 1080p to 4K |
| **Interpolate** | Makes new in-between frames with RIFE, at the same length or as slow motion | Smooth edits, slow motion, Flowframes-style work |
| **Restore** | Denoise, deband, dehalo, deblur, line darkening and thinning | Old or badly compressed sources |
| **Resize** | Exact or relative output size | The last step of a chain |
| **Background Remover** | Click what to keep, SAM 2 follows it, the rest becomes transparent (ProRes 4444) | Character edits, compositing |
| **Depth** | Depth map as a hidden layer | Blur maps, fog, parallax, depth of field |
| **Motion Blur** | Real blur from computed in-between frames | Fast movement that looks choppy |
| **Object Detection** | Boxes and labels on objects (YOLOv9) | HUD and scan effects |
| **Stabilize** | Removes camera shake | Handheld video |
| **Dead Frame Remover** | Drops repeated frames with Time Remap keys, renders nothing | Preparing anime for Twixtor |
| **Dedup** | The same goal with AI and metric detectors | Clips where the simple check is not enough |
| **Auto Clip** | Splits a layer at scene cuts | Cutting up an episode |
| **Quick Render** | Renders the composition and encodes it with AMD AMF | Fast H.264 and HEVC previews and exports |

Upscale, Interpolate, Restore and Resize can run as one **chain** in any order. Precomps work too: the panel pre-renders them by itself when it has to.

<table>
<tr>
<td width="33%"><img src="docs/images/panel-chain.png" alt="Radeon Scripter panel: chain of restore, upscale and RIFE interpolation"></td>
<td width="33%"><img src="docs/images/panel-background-remover.png" alt="Radeon Scripter panel: Background Remover with SAM 2 clicks"></td>
<td width="33%"><img src="docs/images/panel-tools.png" alt="Radeon Scripter panel: depth, motion blur, stabilize and other tools"></td>
</tr>
<tr><td align="center">Chain</td><td align="center">Background Remover</td><td align="center">Tools</td></tr>
</table>

## With and without AI upscale

A 1080p shot was reduced to 540p and enlarged again, so the original shows what the result should look like. The crops are 200 x 130 pixels.

![AI upscale comparison: 540p enlarged without AI, shufflecugan, fallin_soft, aniscale2, artcnn and the 1080p original](docs/images/upscale.png)

![AI upscale comparison on fine line art: without upscale, four AI models and the 1080p original](docs/images/upscale-detail.png)

The models differ in taste. `shufflecugan` sharpens the most and can add halos and small colour changes. `aniscale2` and `artcnn` stay closest to the original.

**An honest note on numbers:** on our softly drawn test clip, plain bicubic enlargement scores a *higher* PSNR (41.3 dB) than every AI model. PSNR punishes sharpening, even when it looks better. Read the PSNR column below as "how far the model moves away from the source", not as a quality ranking, and judge by eye.

## More examples

### RIFE frame interpolation on AMD

Every second frame was removed and generated again. The frame on the right is the real one, which the model never saw.

![RIFE 4.25 frame interpolation compared with frame blending and the real frame](docs/images/interpolation.jpg)

Average PSNR against the removed frames: repeating the frame 20.4 dB, blending two frames 22.2 dB, **RIFE 4.25 26.8 dB**.

### Background Remover (SAM 2)

![Source, tracked matte and transparent result of the SAM 2 background remover](docs/images/background-remover.jpg)

### Depth maps

![Depth map comparison: source, small_v2 at low and high quality, limbo_v3 trained on anime](docs/images/depth.jpg)

### Motion blur

![Motion blur made from RIFE in-between frames](docs/images/motion-blur.jpg)

<details>
<summary><b>Restore and Object Detection</b></summary>

![Restore models: source, anime1080fixer, fastlinedarken, scunet](docs/images/restore.png)

This source is already clean, so the differences are small.

![YOLOv9 object detection on a drawn car](docs/images/detection.jpg)

</details>

## Benchmarks on an RX 6700 XT

| | |
|---|---|
| Graphics card | AMD Radeon RX 6700 XT, 12 GB (RDNA 2) |
| Driver | 32.0.21045.35002 |
| Processor, memory | AMD Ryzen 5 3600, 16 GB |
| System | Windows 11, After Effects 2025 open in the background |
| Clip | 100 frames (4 s, 25 fps) with a moving background; Auto Clip: 750 frames (30 s) |
| Settings | fp16, H.264 AMF, QP 16 |

**Total** is what you wait for: starting the engine, loading the model, processing and encoding. Each run was a new process. The table shows the second of two runs, because the first one may download a model or compile kernels. **Speed** counts source frames per second without the start-up. These are single measurements on one PC, so treat differences of about a second as noise.

### Upscale, 960x540 to 1920x1080

| Model | Backend | Total | Speed | PSNR to the original |
|---|---|---:|---:|---:|
| `cyte` | DirectML | 4.6 s | 52 fps | 35.3 dB |
| `cyte` | ROCm | 4.8 s | 99 fps | 35.4 dB |
| `shufflecugan` | DirectML | 6.0 s | 31 fps | 33.0 dB |
| `rtmosr` | ROCm | 6.3 s | 81 fps | 35.9 dB |
| `open-proteus` | ROCm | 6.8 s | 26 fps | 35.7 dB |
| `aniscale2` | ROCm | 6.8 s | 26 fps | 37.1 dB |
| `saryn` | ROCm | 6.8 s | 33 fps | 33.3 dB |
| `span` | DirectML | 7.0 s | 23 fps | 30.0 dB |
| `adore` | DirectML | 7.1 s | 29 fps | 33.3 dB |
| `fallin_soft` | ROCm | 7.3 s | 36 fps | 35.0 dB |
| `fallin_strong` | ROCm | 7.3 s | 36 fps | 31.8 dB |
| `shufflecugan` | ROCm | 7.4 s | 36 fps | 33.1 dB |
| `artcnn_c4f16` | DirectML | 7.9 s | 18 fps | 37.7 dB |
| `span` | ROCm | 8.0 s | 24 fps | 30.1 dB |
| `smosr` | ROCm | 8.1 s | 23 fps | 36.0 dB |
| `artcnn_c4f32` | DirectML | 9.1 s | 16 fps | 37.4 dB |
| `shufflecugan` | Vulkan | 11.0 s | 12 fps | 33.0 dB |
| `artcnn_r8f64` | DirectML | 15.2 s | 9 fps | 37.6 dB |
| `span` | Vulkan | 16.8 s | 7 fps | 32.5 dB |

### Upscale, 1920x1080 to 3840x2160

| Model | Backend | Total | Speed |
|---|---|---:|---:|
| `cyte` | ROCm | 6.2 s | 31 fps |
| `shufflecugan` | ROCm | 14.2 s | 9.7 fps |
| `shufflecugan` | DirectML | 16.1 s | 7.6 fps |
| `span` | ROCm | 22.0 s | 5.7 fps |

### Interpolation, 1080p, 25 to 50 fps

| Model | Backend | Total | Speed |
|---|---|---:|---:|
| `rife4.22-lite` | ROCm | 6.0 s | 36 fps |
| `rife4.25-lite` | ROCm | 6.8 s | 37 fps |
| `rife4.25` | ROCm | 7.1 s | 35 fps |
| `rife4.6` | ROCm | 7.2 s | 40 fps |
| `rife4.25-heavy` | ROCm | 7.8 s | 28 fps |
| `rife4.6` | Vulkan | 8.2 s | 21 fps |
| `rife_elexor` | ROCm | 8.6 s | 28 fps |
| `rife4.6` | DirectML | 8.8 s | 17 fps |
| `rife4.22-lite` | Vulkan | 9.6 s | 15 fps |
| `rife4.25` | DirectML | 9.8 s | 15 fps |
| `rife4.22-lite` | DirectML | 10.1 s | 16 fps |

### Restore, 1080p

| Model | Backend | Total | Speed |
|---|---|---:|---:|
| `linethinner-lite` | ROCm | 5.5 s | 55 fps |
| `fastlinedarken` | ROCm | 5.8 s | 55 fps |
| `anime1080fixer` | ROCm | 6.6 s | 35 fps |
| `hurrdeblur` | ROCm | 6.6 s | 36 fps |
| `anime1080fixer` | DirectML | 7.6 s | 20 fps |
| `dehalo` | ROCm | 19.0 s | 6.6 fps |
| `deh264_span` | ROCm | 23.3 s | 5.2 fps |
| `autocas` | CPU | 27.0 s | 4.3 fps |
| `scunet` | ROCm | 257.5 s | 0.4 fps |

`scunet` is a heavy denoiser: plan minutes, not seconds.

### Depth, 1080p

| Model | Quality | Backend | Total |
|---|---|---|---:|
| `small_v2` | low | ROCm | 13.8 s |
| `small_v2` | low | DirectML | 14.0 s |
| `small_v3` | low | ROCm | 16.6 s |
| `limbo_v3` | low | ROCm | 16.8 s |
| `limbo_v3` | medium | ROCm | 20.6 s |
| `base_v3` | low | ROCm | 22.4 s |
| `video_small_v2` | low | ROCm | 22.9 s |
| `small_v2` | medium | ROCm | 23.6 s |
| `video_limbo_v3` | low | ROCm | 33.7 s |
| `small_v2` | high | ROCm | 81.3 s |
| `limbo_v3` | high | ROCm | 231.5 s |

### Other tools, 1080p

| Tool | Model | Backend | Total |
|---|---|---|---:|
| Motion Blur, 8 samples | `rife4.6` | ROCm | 29.7 s |
| Motion Blur, 8 samples | `rife4.25` | ROCm | 29.4 s |
| Motion Blur, 8 samples | `rife4.25` | DirectML | 55.5 s |
| Object Detection | `yolov9_small` | DirectML | 7.9 s |
| Object Detection | `yolov9_medium` | DirectML | 8.0 s |
| Object Detection | `yolov9_large` | DirectML | 8.2 s |
| Stabilize | `classic` | CPU | 11.1 s |
| Stabilize | `dut` | ROCm | 36.7 s |
| Dedup | `block` | CPU | 9.0 s |
| Dedup | `ssim` | CPU | 5.6 s |
| Dedup | `ssim` | ROCm | 8.3 s |
| Dedup | `flownets` | ROCm | 8.9 s |
| Dedup | `vmaf` | CPU | 5.3 s |
| Dedup | `dedupnet` | CPU | 12.4 s |
| Auto Clip, 750 frames | `maxxvit` | DirectML | 18.8 s |
| Auto Clip, 750 frames | `transnetv2` | ROCm | 9.3 s |
| Auto Clip, 750 frames | `omnishotcut` | ROCm | 8.3 s |
| Auto Clip, 750 frames | `pyscenedetect` | CPU | 5.9 s |

### Chain: upscale 540p to 1080p, then interpolate to 50 fps

| Models | Backend | Total |
|---|---|---:|
| `shufflecugan` + `rife4.25` | ROCm | 13.1 s |

### Background Remover, 1080p, 100 different frames

| Step | Time |
|---|---:|
| Prepare the clip | 0.6 s |
| Start and load SAM 2 | 6.0 s |
| Clicks | 0.4 s |
| Track the character | 19.6 s |
| Write transparent ProRes 4444 | 2.7 s |

### Anime is faster

Anime holds each drawing for two or three frames. Background Remover and Depth (`small_v2`, `limbo`) process each drawing once. On a 97-frame film scene with 34 drawings:

| | Without this | With it |
|---|---|---|
| Background Remover, tracking | 25.1 s | **11.3 s** |
| Background Remover, writing the result | 7.2 s | **2.7 s** |
| Depth `small_v2`, high | 44.8 s | **19.2 s** |
| Depth `small_v2`, low | 9.5 s | **6.8 s** |

The faster writing comes from a faster ProRes encoder and helps every clip. Clips where every frame moves, like the one in the tables above, gain nothing from held drawings.

Run the same measurements on your own card with [`tests/bench.js`](#benchmarks-on-your-own-card).

## Supported AMD graphics cards

| Series | ROCm (fastest) | DirectML | Vulkan | Status |
|---|---|---|---|---|
| **RX 6700 XT** | yes | yes | yes | **Tested, all numbers above** |
| Other RX 6000 (RDNA 2) | expected | expected | expected | Not tested yet |
| RX 5000 (RDNA 1) | expected | expected | expected | Not tested yet |
| RX 7000 (RDNA 3) | expected | expected | expected | Not tested yet |
| RX 9000 (RDNA 4) | expected | expected | expected | Not tested yet |
| Older than RX 5000 | no | may work | may work | Not tested |

"Expected" for ROCm means that the engine's installer lists AMD packages for that chip family. Only the RX 6700 XT has really been tried. **Do you have another card?** Please send a [graphics card report](https://github.com/expires0n/RadeonScripter/issues/new?template=card_report.md), and it will be added here.

- 12 GB of VRAM was enough for everything on this page. Smaller cards should start with low depth quality and lighter models.
- AV1 export appears only on cards with an AV1 encoder.
- NVIDIA-only methods of TAS (TensorRT, Maxine, GMFSS) are not listed in the panel.

## Install

You need:

- Windows 10 or 11 and an AMD graphics card with a current driver
- After Effects. Tested on 2025 (25.6); the panel also allows older versions from 17.0, which are untested
- [TheAnimeScripter **3.2.0**](https://github.com/NevermindNilas/TheAnimeScripter/releases/tag/v3.2.0) installed in `%APPDATA%\TheAnimeScripter`. The engine patches are made for this version; newer ones, such as 3.3.0, have not been tested. Your TAS installation is only read, never changed
- Disk space: about 2 GB for the engine, about 5 GB more for ROCm, and about 9 GB for all models if you want every one

Then:

1. Download this repository (**Code > Download ZIP**) and unpack it, or run `git clone https://github.com/expires0n/RadeonScripter.git`.
2. Open PowerShell in that folder and run:

   ```powershell
   powershell -ExecutionPolicy Bypass -File install.ps1
   ```

3. Answer the question about downloading everything (see below).
4. Restart After Effects and open **Window > Extensions > Radeon Scripter**.

### Download everything now, or on first use?

<img src="docs/images/panel-first-start.png" alt="First start question: download all engines and models now or on first use" width="380" align="right">

The installer asks this once. If it could not ask, the panel does when you first open it.

- **Download all**: ROCm and every model are downloaded now. A stopped download continues where it was.
- **Not now**: nothing is downloaded. **The engine or model of each feature is then installed the first time you use it**, so that first run takes longer.

You can change your mind later with **Settings > Download all engines and models**.

<br clear="right">

| Option | Effect |
|---|---|
| `-All` | Download everything, do not ask |
| `-OnDemand` | Download nothing now, do not ask |
| `-PanelOnly` | Update only the panel |

The panel is not signed, so the installer turns on Adobe's CEP debug mode (`PlayerDebugMode`) for your user account.

**Uninstall:** delete `%APPDATA%\RadeonScripter` and `%APPDATA%\Adobe\CEP\extensions\com.radeonscripter`.

## How to use

1. Select a layer in After Effects.
2. In **Chain**, turn on the steps you want and put them in order. In **Tools**, pick one tool.
3. Press **Apply to selected layer**. The result is added above the layer. **Choose files** works on video files instead, without a composition.

**Background Remover:** press **Open clip**, click the character (left click keeps, right click drops), then press **Remove background**. If the selection drifts, go to that frame, fix it with a click and run it again.

**Good models to start with**

| Goal | Model |
|---|---|
| Fast upscale | `cyte` |
| Upscale close to the source | `aniscale2`, `artcnn_c4f16` |
| Strong sharpening | `shufflecugan` |
| Smooth motion | `rife4.25` |
| Depth map | `small_v2`, quality low, then high for the final version |

If your layer has effects that must be part of the result, turn on **Settings > Include effects**.

## Troubleshooting

| Problem | What to do |
|---|---|
| The panel is not in the menu | Run `install.ps1` again and restart After Effects completely |
| `TheAnimeScripter was not found` | Install TAS 3.2.0 first |
| `Patch does not apply` | Your TAS version is not 3.2.0. Install [that version](https://github.com/NevermindNilas/TheAnimeScripter/releases/tag/v3.2.0) |
| The first run is slow | A model is being downloaded or ROCm is compiling kernels. The next run is faster |
| Out of memory | Lower the quality, pick a smaller model or use a smaller clip |
| ROCm does not install | Choose **DirectML** in Settings. Background Remover needs ROCm |
| Long wait at the start of a clip | The engine cannot seek. Clips from deep inside a video are copied out first, but clips over 2 minutes and `.ts`/`.m2ts` files are read from the beginning |
| Something else | Open **Log** in the panel and send a [bug report](https://github.com/expires0n/RadeonScripter/issues/new?template=bug_report.md) |

**Known limits**

- `adore` gave blocky pictures in our test, in fp16 and in fp32.
- Blurry characters in the background get less clean edges in Background Remover.
- Background Remover fills small holes, such as the white of an eye, when their colour does not match the background nearby. A real gap with an unusual colour may be filled too; right click it to drop it.

## FAQ

**Does it work without an NVIDIA card or CUDA?**
Yes. It is made for AMD Radeon cards and uses ROCm, DirectML and Vulkan.

**Is it an alternative to Flowframes or Topaz Video AI for AMD?**
It covers RIFE interpolation and AI upscaling inside After Effects, and it is free. No comparison with those programs has been made.

**Which backend should I choose?**
ROCm was usually the fastest in our tests for interpolation and heavier work. DirectML starts quickly and needs no extra engine, so it can win on short clips.

**Does it send my video anywhere?**
No. Everything runs on your PC. The internet is used only to download engines and models.

**Can I use my own upscale model?**
Yes: `.pth` or `.safetensors` with ROCm, `.onnx` with DirectML.

## Development

```
panel/    the After Effects panel (HTML, JavaScript, ExtendScript)
engine/   patches for the TAS engine, applied by patch-engine.ps1
tests/    tests and the benchmark
docs/     pictures
```

### What is changed in the engine

- SAM 2 runs in fp16, tracks each drawing once, takes a second close-up look at outlines (about half the edge error on clips with known mattes) and has light spots such as eyes filled (`rs_sam.py`).
- Attention is computed in slices, because ROCm on Windows lacks a memory-efficient version (`rs_sdpa.py`). Depth `high` no longer asks for 40 GB of VRAM on 4K clips, and its model input stops at 1920 pixels on the long side.
- Depth reuses the map of held drawings, and `small_v2` flickers about half as much on still areas (`rs_depth.py`).
- RIFE on DirectML no longer crashes above 1080p, and its export for a new resolution is much faster (`rs_onnx16.py`).
- The panel works around an OpenCV hang on the AMD driver and a Vulkan crash after a finished file, and turns off `torch.compile` on ROCm, which cost about 4 seconds per run.

### Tests

```powershell
node tests/core.test.js          # arguments; add --run to run the engine too
node tests/host.test.js          # After Effects script against a fake AE
node tests/isolate.test.js       # clips deep inside a long video
node tests/deadframes.test.js
node tests/cutout.test.js        # Background Remover, needs the GPU
node tests/held.test.js          # held drawings, needs the GPU
node tests/ae.test.js            # real After Effects, in a separate empty instance
pwsh -File tests/smoke.ps1 -Names up_dml,int_dml
```

The first two need only Node.js. All of them except `smoke.ps1` passed on the PC above before this version was published.

### Benchmarks on your own card

```powershell
node tests/bench.js <1080p clip> <540p clip> <clip with cuts> <work folder> [group ...]
```

Groups: `upscale`, `upscale4k`, `interpolate`, `restore`, `depth`, `tools`, `autoclip`, `chain`, `cutout`. The full run took about 50 minutes here and wrote `bench.json`. The results behind this page are in [`docs/bench-rx6700xt.json`](docs/bench-rx6700xt.json).

## Credits and license

- **Engine:** [TheAnimeScripter](https://github.com/NevermindNilas/TheAnimeScripter) by NevermindNilas, AGPL-3.0. It bundles or downloads models by many authors; their licenses apply to them.
- **Selection model:** [SAM 2](https://github.com/facebookresearch/sam2) by Meta and the [SAM2Anime](https://huggingface.co/Zarxrax/SAM2Anime) weights by Zarxrax.
- **Icons:** [Mynaui Icons](https://github.com/praveenjuge/mynaui-icons), MIT.
- **Pictures on this page:** made from *Morevna* [Episode 3](https://archive.org/details/morevna-ep3) (CC BY-SA 3.0) and [Episode 4](https://archive.org/details/morevna-ep4) (CC BY-SA 4.0) by the [Morevna Project](https://morevnaproject.org). The frames were cropped, scaled and processed with the tools named under them. The pictures in `docs/images` that show these frames are shared under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/).

The code is licensed under the [GNU AGPL-3.0](LICENSE). If you share a changed version, you must share its source under the same license.

This is an independent project. It is not made or endorsed by AMD, Adobe or the TheAnimeScripter team. AMD, Radeon and ROCm are trademarks of Advanced Micro Devices, Inc. After Effects is a trademark of Adobe.
