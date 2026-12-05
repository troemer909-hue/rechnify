[CmdletBinding()]
param(
  [string]$Version = '1.0.0',
  [string]$Go = 'go',
  [string]$Makensis = 'makensis.exe'
)
$ErrorActionPreference = 'Stop'
$serviceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$moduleDir = Join-Path $serviceRoot 'go'
$dist = Join-Path $PSScriptRoot 'dist'
if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item $dist -ItemType Directory | Out-Null

Write-Host 'Building the self-contained Windows service...'
Push-Location $moduleDir
try {
  $env:GOOS = 'windows'
  $env:GOARCH = 'amd64'
  $env:CGO_ENABLED = '0'
  & $Go build -trimpath -buildvcs=false -ldflags '-s -w -buildid=' -o (Join-Path $dist 'einvoify-printer.exe') .
  if ($LASTEXITCODE -ne 0) { throw 'Go build failed.' }
} finally {
  Pop-Location
  Remove-Item Env:GOOS, Env:GOARCH, Env:CGO_ENABLED -ErrorAction SilentlyContinue
}
Copy-Item (Join-Path $PSScriptRoot 'config.empty.json') $dist
$binary = Join-Path $dist 'einvoify-printer.exe'
if ((Get-Item $binary).Length -ge 10000000) { throw 'Service binary is at least 10 MB.' }

Push-Location $PSScriptRoot
try {
  & $Makensis "/DPRODUCT_VERSION=$Version" 'installer.nsi'
  if ($LASTEXITCODE -ne 0) { throw 'NSIS compilation failed.' }
} finally {
  Pop-Location
}
$installer = Join-Path $PSScriptRoot 'EInvoify-Printer-Setup.exe'
if (-not (Test-Path $installer)) { throw 'NSIS did not create the installer.' }
Write-Host "Created $installer ($([math]::Round((Get-Item $installer).Length / 1MB, 1)) MB)"
