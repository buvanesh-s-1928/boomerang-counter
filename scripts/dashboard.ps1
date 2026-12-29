# Opens the till, the day and the settings on this laptop. The shop itself runs on the Raspberry Pi, over an encrypted link.
#   scripts\dashboard.ps1                      or, when the Pi's address has changed:  scripts\dashboard.ps1 user@address
param([string]$Pi)
$note = Join-Path $env:USERPROFILE '.boomerang-pi'
if (-not $Pi -and (Test-Path $note)) { $Pi = (Get-Content $note -TotalCount 1).Trim() }
if (-not $Pi) { Write-Host 'Say where the Pi is once:  scripts\dashboard.ps1 user@address'; exit 1 }
Set-Content $note $Pi
if (Get-NetTCPConnection -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue) { Write-Host 'Something on this laptop already uses port 8000. Close the old shop window first, then run this again.'; exit 1 }
$opened = $false
while ($true) {
  $link = Start-Process ssh -ArgumentList '-N','-o','BatchMode=yes','-o','ExitOnForwardFailure=yes','-o','ConnectTimeout=6','-o','ServerAliveInterval=5','-o','ServerAliveCountMax=3','-L','8000:127.0.0.1:8000',$Pi -NoNewWindow -PassThru
  try {
    while (-not $link.HasExited) {
      if (-not $opened) { try { Invoke-RestMethod http://localhost:8000/api/health -TimeoutSec 2 | Out-Null; Write-Host 'Connected. Dashboard: http://localhost:8000    Keep this window open.'; Start-Process http://localhost:8000; $opened = $true } catch { } }
      Start-Sleep -Milliseconds 700
    }
  } finally { if (-not $link.HasExited) { $link.Kill() } }
  Write-Host 'The Pi is not answering. Trying again.'; Start-Sleep 2
}
