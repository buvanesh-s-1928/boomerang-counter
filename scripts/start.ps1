# Starts Boomerang on a Windows laptop and opens the staff screen. The first run installs everything (needs internet, Python 3.12+ and Node).
#   powershell -ExecutionPolicy Bypass -File scripts\start.ps1
param([switch]$NoBrowser)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
function Stop-IfFailed([string]$What) { if ($LASTEXITCODE) { Write-Host "$What failed. The reason is above." -ForegroundColor Red; exit 1 } }
$py = '.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Write-Host 'Preparing Python'; python -m venv .venv; Stop-IfFailed 'Preparing Python' }
& $py -c "import fastapi, uvicorn, websockets"
if ($LASTEXITCODE) { Write-Host 'Installing the server'; & $py -m pip install -q -e server; Stop-IfFailed 'Installing the server' }
Push-Location web
if (-not (Test-Path node_modules)) { Write-Host 'Installing the screens'; npm install; Stop-IfFailed 'Installing the screens' }
if (-not (Test-Path public\clip\vision.onnx)) { Write-Host 'Fetching the flavour model, 89 MB'; npm run models; Stop-IfFailed 'Fetching the model' }
$built = Get-Item dist\index.html -ErrorAction SilentlyContinue
$newest = Get-ChildItem src, public, index.html -Recurse -File | Sort-Object LastWriteTime | Select-Object -Last 1
if (-not $built -or $newest.LastWriteTime -gt $built.LastWriteTime) { npm run build; Stop-IfFailed 'Building the screens' }
Pop-Location
$port = if ($env:PORT) { $env:PORT } else { '8000' }
$link = $null
if ((Get-Command cloudflared -ErrorAction SilentlyContinue) -or (Test-Path bin\cloudflared.exe) -or (Test-Path "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe")) { $link = Start-Process -PassThru -NoNewWindow $py 'scripts\link.py' }
else { Write-Host 'Phones must be on this Wi-Fi to open bills. For a public link, install cloudflared (see README).' }
Write-Host "Staff:    http://localhost:$port"
Write-Host "Customer: http://localhost:$port/customer"
Write-Host 'Press Ctrl+C to stop.'
if (-not $NoBrowser) { Start-Job { Start-Sleep 3; Start-Process "http://localhost:$using:port" } | Out-Null }
try { & $py -m boomerang } finally { if ($link -and -not $link.HasExited) { Stop-Process -Id $link.Id -Confirm:$false } }
