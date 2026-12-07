$ErrorActionPreference = 'Stop'
$printerName = 'EInvoify – Rechnung einreichen'
$ippUrl = 'http://localhost:63100/printers/einvoify'
$existing = Get-Printer -Name $printerName -ErrorAction SilentlyContinue
if ($existing) {
  Remove-Printer -Name $printerName
}
Add-Printer -Name $printerName -IppURL $ippUrl
Write-Host "Drucker '$printerName' wurde registriert: $ippUrl"
