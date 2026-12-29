# Radeon Scripter installer. Works in Windows PowerShell and PowerShell 7:
#   powershell -ExecutionPolicy Bypass -File install.ps1
# It copies the TheAnimeScripter engine to %APPDATA%\RadeonScripter (the original is not
# changed), applies the AMD fixes and installs the After Effects panel. Then it asks whether
# to download every engine and model now, or each one on first use.
#   -All        download everything, do not ask
#   -OnDemand   download nothing now, do not ask
#   -PanelOnly  update only the panel
#   -Rocm       install only the ROCm engine (the panel uses this)
#   -Models     download only the models (the panel uses this with -Rocm)
param([switch]$All, [switch]$OnDemand, [switch]$PanelOnly, [switch]$Rocm, [switch]$Models)
$ErrorActionPreference = 'Stop'
$source = "$env:APPDATA\TheAnimeScripter"
$target = "$env:APPDATA\RadeonScripter"
$setup = "$target\setup"

function Copy-Engine([string]$To) {
  # An engine that already has ROCm is complete; copying again would mix package versions.
  $complete = (Test-Path "$To\.rs-copied") -or (Test-Path "$To\Lib\site-packages\amd_torch_device*")
  if (-not $complete) {
    if (-not (Test-Path "$source\main.py")) { throw "TheAnimeScripter was not found in $source. Install it first: https://github.com/NevermindNilas/TheAnimeScripter" }
    "Copying the engine to $To ..."
    # Files that are already there and newer (patched ones, ROCm) stay.
    robocopy $source $To /E /XC /XO /XD tas-log /MT:16 /NFL /NDL /NJH /NJS /NP | Out-Null
    if ($LASTEXITCODE -ge 8) { throw "Copying failed ($LASTEXITCODE)" }
    Set-Content "$To\.rs-copied" 'ok'
  }
  & "$PSScriptRoot\engine\patch-engine.ps1" -Engine $To
}

function Install-Rocm {
  Copy-Engine "$target\engine-rocm"
  if (Get-ChildItem "$target\engine-rocm\Lib\site-packages" -Filter 'amd_torch_device*' -ErrorAction SilentlyContinue) { return }
  "Downloading the ROCm engine (several GB) ..."
  Push-Location "$target\engine-rocm"
  try { & .\python.exe main.py --download_requirements windows-rocm; if ($LASTEXITCODE) { throw "The ROCm engine could not be installed. DirectML and Vulkan still work." } }
  finally { Pop-Location }
}

function Get-Models {
  & "$target\engine\python.exe" "$PSScriptRoot\engine\rs_prepare.py" $target "$PSScriptRoot\panel\methods.js"
  if ($LASTEXITCODE) { throw "The models could not be downloaded ($LASTEXITCODE)" }
}

function Save-Choice([string]$Choice) { Set-Content "$target\setup.json" "{`"choice`":`"$Choice`"}" -Encoding ascii }

if ($Rocm -or $Models) {
  Copy-Engine "$target\engine"
  if ($Rocm) { Install-Rocm }
  if ($Models) { Get-Models }
  exit 0
}

if (-not $PanelOnly) { Copy-Engine "$target\engine" }

# The panel runs this same script to install an engine on first use.
if ($PSScriptRoot -ne $setup) {
  New-Item -ItemType Directory -Force $setup, "$setup\panel" | Out-Null
  robocopy "$PSScriptRoot\engine" "$setup\engine" /MIR /XD __pycache__ /NFL /NDL /NJH /NJS /NP | Out-Null
  if ($LASTEXITCODE -ge 8) { throw "The setup files could not be copied ($LASTEXITCODE)" }
  Copy-Item "$PSScriptRoot\install.ps1" $setup -Force
  Copy-Item "$PSScriptRoot\panel\methods.js" "$setup\panel" -Force
}

$panel = "$env:APPDATA\Adobe\CEP\extensions\com.radeonscripter"
New-Item -ItemType Directory -Force $panel | Out-Null
robocopy "$PSScriptRoot\panel" $panel /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "The panel could not be copied ($LASTEXITCODE)" }

# Unsigned panels load only with CEP debug mode on.
foreach ($v in 9..13) {
  $key = "HKCU:\Software\Adobe\CSXS.$v"
  if (-not (Test-Path $key)) { New-Item $key -Force | Out-Null }
  if ((Get-ItemProperty $key).PlayerDebugMode -ne '1') { New-ItemProperty $key -Name PlayerDebugMode -Value '1' -PropertyType String -Force | Out-Null }
}

if (-not $PanelOnly) {
  # Without a console to ask in, the panel asks when it is first opened.
  if (-not $All -and -not $OnDemand -and -not [Console]::IsInputRedirected) {
    ''
    'Download all engines and models now? (about 9 GB of models plus the ROCm engine, several GB)'
    Write-Host 'WARNING: if you answer no, the engine or model of each feature is downloaded and' -ForegroundColor Yellow
    Write-Host 'installed the first time you use it, so that first run takes longer.' -ForegroundColor Yellow
    if ((Read-Host 'Download everything now? [y/N]') -match '^\s*y') { $All = $true } else { $OnDemand = $true }
  }
  if ($All) { Install-Rocm; Get-Models; Save-Choice 'all' }
  elseif ($OnDemand) { Save-Choice 'later' }
}
"Installed. Restart After Effects: Window > Extensions > Radeon Scripter"
exit 0
