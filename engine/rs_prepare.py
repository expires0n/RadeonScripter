"""Downloads every model the panel offers, by running each one once on a tiny clip.

Usage: python rs_prepare.py <RadeonScripter folder> <methods.js> [name filter ...]

The engine fetches a model when a method first loads it, and some methods need several
files, so one real run is the only list of files that is always right. It also compiles
the graphics kernels. What is done is written to ready.json, so a stopped download goes on
where it was. Prints "@@RS-SETUP done/total name" for the panel. Standard library only.
"""

import json
import os
import subprocess
import sys

MARK = "@@RS-SETUP"
# What a run needs besides the method. Tools the panel does not offer are left out.
ARGS = {
    "upscale": lambda m: ["--upscale", m],
    "restore": lambda m: ["--restore", m],
    "interpolate": lambda m: ["--interpolate", m, "2x"],
    "depth": lambda m: ["--depth", "--depth_method", m, "--depth_quality", "low"],
    "moblur": lambda m: ["--moblur", "--moblur_method", m, "--moblur_factor", "2"],
    "obj_detect": lambda m: ["--obj_detect", "--obj_detect_method", m],
    "stabilize": lambda m: ["--stabilize", "--stabilize_method", m],
    "dedup": lambda m: ["--dedup", "--dedup_frames", "--dedup_method", m],
    "autoclip": lambda m: ["--autoclip", "--autoclip_method", m],
}
EXTENSION = {"dedup": ".json", "autoclip": ".txt"}
NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
NCNN_EXIT = 0xC0000409  # the Vulkan runtime dies after the file is finished


def jobs(home: str, methods: dict) -> list[tuple[str, str, str]]:
    """(key, capability, method) for every backend that is installed."""
    found = []
    for capability in ARGS:
        for backend, names in methods[capability].items():
            engine = "engine-rocm" if backend == "rocm" else "engine"
            if os.path.exists(os.path.join(home, engine, "python.exe")):
                found += [(f"{capability}/{name}", capability, name) for name in names]
    if os.path.exists(os.path.join(home, "engine-rocm", "python.exe")):
        found += [(f"background remover/{m}", "sam", m) for m in ("anime", "base")]
    return found


def run(home: str, capability: str, method: str, clip: str, work: str) -> bool:
    rocm = capability == "sam" or method.endswith("-rocm")
    engine = os.path.join(home, "engine-rocm" if rocm else "engine")
    env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUNBUFFERED": "1", "OPENCV_OPENCL_RUNTIME": "disabled"}
    if rocm:
        env["TORCHDYNAMO_DISABLE"] = "1"
    out = os.path.join(work, "prepare_out" + EXTENSION.get(capability, ".mp4"))
    if os.path.exists(out):
        os.remove(out)
    command = [os.path.join(engine, "python.exe"), "main.py"]
    request = None
    if capability == "sam":
        command.append("--sam_session")
        request = json.dumps({"id": 1, "cmd": "open", "video": clip, "model": method}) + "\n" + '{"cmd":"quit"}\n'
    else:
        command += ["--input", clip, "--output", out, *ARGS[capability](method)]
    result = subprocess.run(command, cwd=engine, env=env, input=request, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        stdin=None if request else subprocess.DEVNULL, text=True, encoding="utf-8", errors="replace", creationflags=NO_WINDOW)
    if capability == "sam":
        ok = '"id": 1, "ok": true' in result.stdout
    else:
        finished = result.returncode == 0 or (method.endswith("-ncnn") and result.returncode & 0xFFFFFFFF == NCNN_EXIT)
        ok = finished and os.path.exists(out) and (os.path.getsize(out) > 0 or capability == "autoclip")
    if not ok:
        print("\n".join(result.stdout.splitlines()[-6:]), flush=True)
    return ok


def main() -> int:
    home, listing, *wanted = sys.argv[1:]
    with open(listing, encoding="utf-8") as handle:
        text = handle.read()
    methods = json.loads(text[text.index("{") : text.rindex("};") + 1])
    state = os.path.join(home, "ready.json")
    try:
        with open(state, encoding="utf-8") as handle:
            ready = set(json.load(handle))
    except (OSError, ValueError):
        ready = set()
    todo = [j for j in jobs(home, methods) if not wanted or any(w in j[0] for w in wanted)]
    clip = os.path.join(home, "prepare.mp4")
    ffmpeg = os.path.join(home, "engine", "ffmpeg_shared", "ffmpeg.exe")
    subprocess.run([ffmpeg, "-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=640x360:r=24", "-frames:v", "12", "-pix_fmt", "yuv420p", clip],
        check=True, creationflags=NO_WINDOW)
    failed = []
    for n, (key, capability, method) in enumerate(todo):
        print(f"{MARK} {n}/{len(todo)} {key}", flush=True)
        if key in ready:
            continue
        if run(home, capability, method, clip, home):
            ready.add(key)
            with open(state + ".tmp", "w", encoding="utf-8") as handle:
                json.dump(sorted(ready), handle)
            os.replace(state + ".tmp", state)
        else:
            failed.append(key)
    for name in ("prepare.mp4", "prepare_out.mp4", "prepare_out.json", "prepare_out.txt"):
        if os.path.exists(os.path.join(home, name)):
            os.remove(os.path.join(home, name))
    print(f"{MARK} {len(todo)}/{len(todo)} done", flush=True)
    if failed:
        print("Not ready (they will be tried again on first use): " + ", ".join(failed), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
