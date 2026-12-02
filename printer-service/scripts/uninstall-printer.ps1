$printerName = 'EInvoify – Rechnung einreichen'
$existing = Get-Printer -Name $printerName -ErrorAction SilentlyContinue
if ($existing) {
  Remove-Printer -Name $printerName
  Write-Host "Drucker '$printerName' wurde entfernt."
} else {
  Write-Host "Drucker '$printerName' war nicht installiert."
}
