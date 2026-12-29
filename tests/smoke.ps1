# Radeon Scripter engine smoke tests.
#   pwsh tests\smoke.ps1 -Names up_ncnn,moblur      (run a group; groups are independent)
#   pwsh tests\smoke.ps1                            (run everything, one after another)
param([string[]]$Names, [string]$Engine = "$env:APPDATA\RadeonScripter\engine",
      [string]$Work = "$env:TEMP\RadeonScripterTests")
$tests = [ordered]@{
  up_dml    = @('mp4','--upscale','shufflecugan-directml','--encode_method','h264_amf')
  int_dml   = @('mp4','--interpolate','rife4.6-directml','2x','--encode_method','hevc_amf')
  depth     = @('mp4','--depth','--depth_method','small_v2-directml')
  up_ncnn   = @('mp4','--upscale','span-ncnn','--encode_method','h264_amf')
  int_ncnn  = @('mp4','--interpolate','rife4.22-lite-ncnn','2x','--encode_method','h264_amf')
  restore   = @('mp4','--restore','anime1080fixer-directml','--encode_method','hevc_amf_10bit')
  segment   = @('mov','--segment','--segment_method','anime-directml')
  objdet    = @('mp4','--obj_detect','--obj_detect_method','yolov9_small-directml')
  moblur    = @('mp4','--moblur','--moblur_method','rife4.6-directml','--encode_method','h264_amf')
  stab      = @('mp4','--stabilize','--stabilize_method','classic')
  sdedup    = @('mp4','--smooth_dedup','rife4.6-directml','2x','block','35%','--scenechange','maxxvit-directml','--encode_method','h264_amf')
  dedupf    = @('json','--dedup','--dedup_frames','--dedup_method','block')
  autoclip  = @('txt','--autoclip','--autoclip_method','maxxvit-directml')
  chain     = @('mp4','--restore','dehalo-directml','--upscale','span-directml','--interpolate','rife4.6-directml','2x','--resize','1080p','--encode_method','hevc_amf')
  r_up      = @('mp4','--upscale','shufflecugan-rocm','--encode_method','h264_amf')
  r_int     = @('mp4','--interpolate','rife4.25-rocm','2x','--encode_method','h264_amf')
  r_depth   = @('mp4','--depth','--depth_method','video_small_v2-rocm')
  r_limbo   = @('mp4','--depth','--depth_method','limbo_v3-rocm')
  r_restore = @('mp4','--restore','scunet-rocm','--encode_method','hevc_amf')
  r_seg     = @('mov','--segment','--segment_method','anime-rocm')
  r_moblur  = @('mp4','--moblur','--moblur_method','rife4.25-rocm','--encode_method','h264_amf')
  r_dedup   = @('mp4','--dedup','--dedup_method','ssim-rocm')
  r_dut     = @('mp4','--stabilize','--stabilize_method','dut-rocm')
  av1       = @('mp4','--upscale','cyte-directml','--custom_encoder','av1_amf')
}
if (-not $Names) { $Names = @($tests.Keys) }
$Names = $Names | ForEach-Object { $_ -split ',' }
New-Item -ItemType Directory -Force $Work | Out-Null
$ff = "$Engine\ffmpeg_shared\ffmpeg.exe"; $probe = "$Engine\ffmpeg_shared\ffprobe.exe"
$in = "$Work\in_$PID.mp4"
& $ff -y -v error -f lavfi -i "testsrc2=s=1280x720:r=24:d=1" -f lavfi -i "sine=440:d=1" -c:v libx264 -crf 14 -pix_fmt yuv420p -c:a aac $in
$env:OPENCV_OPENCL_RUNTIME = 'disabled' # hangs at exit on the AMD driver
$failed = 0
Set-Location $Engine
foreach ($n in $Names) {
  $t = $tests[$n]; $out = "$Work\$n.$($t[0])"; $a = $t[1..($t.Count - 1)]
  if (Test-Path $out) { Remove-Item $out }
  $sw = [Diagnostics.Stopwatch]::StartNew()
  $log = & .\python.exe main.py --input $in --output $out @a 2>&1 | ForEach-Object { "$_" }
  $code = $LASTEXITCODE; $f = Get-Item $out -ErrorAction Ignore
  $ok = $code -eq 0 -and $f -and ($f.Length -gt 0 -or $t[0] -eq 'txt')
  $info = if ($ok -and $t[0] -in 'mp4','mov') { & $probe -v error -select_streams v -count_frames -show_entries stream=codec_name,pix_fmt,width,height,r_frame_rate,nb_read_frames -of csv=p=0 $out }
  "{0} {1} exit={2} {3:n1}s {4}" -f ($ok ? 'PASS' : 'FAIL'), $n, $code, $sw.Elapsed.TotalSeconds, $info
  $log | Select-String 'Order:|fps,|fall|warn|not available|not supported|Error' | Select-Object -Last 4 | ForEach-Object { "     $_" }
  if (-not $ok) { $failed++; $log | Select-Object -Last 15 | ForEach-Object { "     | $_" } }
}
Remove-Item $in
exit $failed
