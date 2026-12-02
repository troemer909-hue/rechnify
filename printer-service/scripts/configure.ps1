$ErrorActionPreference = 'Stop'
$targetDir = Join-Path $env:APPDATA 'EInvoify'
$target = Join-Path $targetDir 'config.json'
New-Item -ItemType Directory -Force -Path $targetDir | Out-Null
if (-not (Test-Path $target)) {
  Copy-Item (Join-Path $PSScriptRoot '..\config.example.json') $target
}
Write-Host "Trage Device-Token und Tenant-ID aus den Rechnify-Druckereinstellungen in $target ein."
Start-Process notepad.exe -ArgumentList $target -Wait
