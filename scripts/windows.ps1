# UNTESTED on Windows. Run in PowerShell from the project folder: powershell -ExecutionPolicy Bypass -File scripts\windows.ps1
# Starts Boomerang at logon and opens the kiosk in Chrome. Needs Python 3.12 with uv, and a finished setup.
$root = Split-Path -Parent $PSScriptRoot
$py = Join-Path $root 'backend\.venv\Scripts\python.exe'
if (-not (Test-Path $py)) { Write-Host 'Run setup first (see README).'; exit 1 }
$a = New-ScheduledTaskAction -Execute $py -Argument '-m uvicorn scoopos.main:create_app --factory --host 127.0.0.1 --port 8000 --log-level warning' -WorkingDirectory (Join-Path $root 'backend')
Register-ScheduledTask -TaskName 'Boomerang' -Action $a -Trigger (New-ScheduledTaskTrigger -AtLogOn) -Force | Out-Null
Start-ScheduledTask -TaskName 'Boomerang'
Write-Host 'Boomerang will start at every logon. Kiosk: chrome --kiosk --use-fake-ui-for-media-stream http://localhost:8000/kiosk'
