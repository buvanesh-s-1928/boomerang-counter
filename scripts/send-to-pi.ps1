# Builds the screens on this laptop and copies everything to the Raspberry Pi. Bills on the Pi are never touched.
#   scripts\send-to-pi.ps1 user@address
param([Parameter(Mandatory)][string]$Pi)
$ErrorActionPreference = 'Stop'
Set-Location "$PSScriptRoot\.."
Push-Location web
npm install; if ($LASTEXITCODE) { exit 1 }
npm run models -- camera; if ($LASTEXITCODE) { exit 1 }
npm run build; if ($LASTEXITCODE) { exit 1 }
Pop-Location
$pack = Join-Path $env:TEMP 'boomerang.tgz'
tar -czf $pack --exclude=__pycache__ --exclude=.pytest_cache --exclude=*.egg-info --exclude=weight_config.json server scale scripts display web/dist web/public/tubs
if ($LASTEXITCODE) { exit 1 }
scp $pack "${Pi}:boomerang.tgz"; if ($LASTEXITCODE) { exit 1 }
ssh $Pi 'mkdir -p boomerang && tar -xzf boomerang.tgz -C boomerang && rm boomerang.tgz && echo Copied to ~/boomerang'
