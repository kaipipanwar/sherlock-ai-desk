# Sherlock voice setup (Claude Code, 2026-12-05). Run once; safe to run again (it skips what is already there).
# Makes voice\.venv with the three packages Sherlock's voice needs, downloads the Kokoro voice model (350 MB)
# and the Whisper "base" speech-to-text model (150 MB). Everything stays on this PC after that.
# Versions are the ones tested on the owner's PC. kokoro-onnx 0.6.1 needs Python 3.10 to 3.13 (not 3.14).
$ErrorActionPreference = 'Stop'
$here = $PSScriptRoot
Set-Location $here
Write-Host "`nSherlock voice setup`n" -ForegroundColor Cyan

# 1. Find a Python that kokoro-onnx accepts.
$py = $null
foreach ($v in '3.12', '3.13', '3.11', '3.10') {
  try { $out = & py "-$v" -c "import sys; print(sys.executable)" 2>$null; if ($LASTEXITCODE -eq 0 -and $out) { $py = $out.Trim(); break } } catch {}
}
if (-not $py) {
  try { $out = & python -c "import sys; print(sys.executable if (3,10) <= sys.version_info[:2] <= (3,13) else '')" 2>$null; if ($out) { $py = $out.Trim() } } catch {}
}
# 2. The voice's own Python folder. With no fitting Python, uv (astral.sh) fetches a private Python 3.12 for it.
$venvPy = Join-Path $here '.venv\Scripts\python.exe'
if (-not (Test-Path $venvPy)) {
  if ($py) {
    Write-Host "Python: $py"
    & $py -m venv (Join-Path $here '.venv')
  } else {
    Write-Host "No Python 3.10 to 3.13 here (3.14 is too new for the voice). uv will fetch Python 3.12 just for the voice."
    $uv = (Get-Command uv -ErrorAction SilentlyContinue).Source
    if (-not $uv) { $uv = Join-Path $env:USERPROFILE '.local\bin\uv.exe' }
    if (-not (Test-Path $uv)) {
      Write-Host "Installing uv ..."
      powershell -NoProfile -ExecutionPolicy ByPass -c "irm https://astral.sh/uv/install.ps1 | iex"
      if (-not (Test-Path $uv)) { throw 'Could not install uv. Install Python 3.12 from https://www.python.org/downloads/windows/ and run this again.' }
    }
    & $uv venv --seed --python 3.12 (Join-Path $here '.venv')   # --seed adds pip
  }
  if ($LASTEXITCODE -or -not (Test-Path $venvPy)) { throw 'Could not make the .venv folder.' }
}
& $venvPy -m pip install --disable-pip-version-check kokoro-onnx==0.6.1 soundfile==0.14.0 faster-whisper==1.2.1
if ($LASTEXITCODE) { throw 'pip could not install the voice packages.' }

# 3. The Kokoro voice model (official release files of kokoro-onnx).
$base = 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0'
foreach ($f in @(@{ name = 'kokoro-v1.0.onnx'; min = 300MB }, @{ name = 'voices-v1.0.bin'; min = 25MB })) {
  $file = Join-Path $here $f.name
  if ((Test-Path $file) -and (Get-Item $file).Length -ge $f.min) { Write-Host "$($f.name) is already here."; continue }
  Write-Host "Downloading $($f.name) ..."
  & curl.exe -L --fail --retry 3 -o "$file.part" "$base/$($f.name)"
  if ($LASTEXITCODE -or (Get-Item "$file.part").Length -lt $f.min) { Remove-Item "$file.part" -ErrorAction SilentlyContinue; throw "Download of $($f.name) failed." }
  Move-Item "$file.part" $file -Force
}

# 4. The Whisper "base" model (the voice server itself never downloads; it works offline).
Write-Host "Getting the Whisper speech-to-text model ..."
& $venvPy -c "from faster_whisper import WhisperModel; WhisperModel('base', device='cpu', compute_type='int8'); print('Whisper ready.')"
if ($LASTEXITCODE) { throw 'Could not get the Whisper model.' }

Write-Host "`nDone. Sherlock's voice is ready: close this tab and press the speaker button in Sherlock." -ForegroundColor Green
