[CmdletBinding()]
param(
  [string]$NodeVersion = '24.23.0',
  [string]$Version = '1.0.0',
  [string]$Makensis = 'makensis.exe'
)
$ErrorActionPreference = 'Stop'
$serviceRoot = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dist = Join-Path $PSScriptRoot 'dist'
$nodeZip = Join-Path $env:TEMP "node-v$NodeVersion-win-x64.zip"
$nodeExtract = Join-Path $env:TEMP "einvoify-node-$NodeVersion"
$nodeUrl = "https://nodejs.org/dist/v$NodeVersion/node-v$NodeVersion-win-x64.zip"

if (Test-Path $dist) { Remove-Item $dist -Recurse -Force }
New-Item $dist -ItemType Directory | Out-Null
Write-Host "Downloading Node.js $NodeVersion runtime..."
Invoke-WebRequest -Uri $nodeUrl -OutFile $nodeZip
if (Test-Path $nodeExtract) { Remove-Item $nodeExtract -Recurse -Force }
Expand-Archive -Path $nodeZip -DestinationPath $nodeExtract -Force
$nodeExe = Join-Path $nodeExtract "node-v$NodeVersion-win-x64\node.exe"
Copy-Item $nodeExe (Join-Path $dist 'node.exe')

Write-Host 'Installing production dependencies...'
Push-Location $serviceRoot
try {
  npm ci --omit=dev
  if ($LASTEXITCODE -ne 0) { throw 'npm ci failed.' }
  foreach ($file in @('service.js', 'install-service.js', 'uninstall-service.js', 'package.json', 'package-lock.json')) {
    Copy-Item (Join-Path $serviceRoot $file) $dist
  }
  Copy-Item (Join-Path $serviceRoot 'node_modules') $dist -Recurse
  Copy-Item (Join-Path $serviceRoot 'scripts') $dist -Recurse
  Copy-Item (Join-Path $PSScriptRoot 'config.empty.json') $dist
} finally {
  Pop-Location
}

Push-Location $PSScriptRoot
try {
  & $Makensis "/DPRODUCT_VERSION=$Version" 'installer.nsi'
  if ($LASTEXITCODE -ne 0) { throw 'NSIS compilation failed.' }
} finally {
  Pop-Location
}
$installer = Join-Path $PSScriptRoot 'EInvoify-Printer-Setup.exe'
if (-not (Test-Path $installer)) { throw 'NSIS did not create the installer.' }
if ((Get-Item $installer).Length -ge 50MB) { throw 'Installer is at least 50 MB; reduce package size before release.' }
Write-Host "Created $installer ($([math]::Round((Get-Item $installer).Length / 1MB, 1)) MB)"
