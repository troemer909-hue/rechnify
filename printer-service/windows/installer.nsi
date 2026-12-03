Unicode true
RequestExecutionLevel admin

!include "MUI2.nsh"
!include "x64.nsh"

!define PRODUCT_NAME "EInvoify Drucker"
!ifndef PRODUCT_VERSION
!define PRODUCT_VERSION "1.0.0"
!endif
!define PRODUCT_PUBLISHER "EInvoify"
!define PRODUCT_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\EInvoify Printer"

Name "${PRODUCT_NAME}"
Caption "${PRODUCT_NAME} Setup"
OutFile "EInvoify-Printer-Setup.exe"
InstallDir "$PROGRAMFILES64\EInvoify Printer"
InstallDirRegKey HKLM "Software\EInvoify\Printer" "InstallDir"
ShowInstDetails show
ShowUnInstDetails show
SetCompressor /SOLID lzma

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

Section "EInvoify Druckdienst" MainSection
  SectionIn RO
  SetOutPath "$INSTDIR"
  ExecWait 'sc.exe stop "EInvoify Local IPP Printer"'
  ExecWait 'sc.exe delete "EInvoify Local IPP Printer"'
  ExecWait 'sc.exe stop "EInvoify Printer Service"'
  ExecWait 'sc.exe delete "EInvoify Printer Service"'
  Sleep 1500
  File /r "dist\*.*"

  CreateDirectory "$APPDATA\EInvoify"
  IfFileExists "$APPDATA\EInvoify\config.json" config_exists
    CopyFiles /SILENT "$INSTDIR\config.empty.json" "$APPDATA\EInvoify\config.json"
  config_exists:
  ; The service reads the token config and writes its local spool separately.
  CreateDirectory "$APPDATA\EInvoify\spool"
  ExecWait 'icacls "$APPDATA\EInvoify\config.json" /grant "NT AUTHORITY\LOCAL SERVICE:R" /C' $0
  IntCmp $0 0 0 config_error config_error
  ExecWait 'icacls "$APPDATA\EInvoify\spool" /grant "NT AUTHORITY\LOCAL SERVICE:(OI)(CI)M" /T /C' $0
  IntCmp $0 0 0 config_error config_error
  IfFileExists "$APPDATA\EInvoify\config.json" 0 config_error
  Goto config_ready
  config_error:
    MessageBox MB_ICONSTOP "Die Drucker-Konfiguration konnte nicht angelegt werden."
    Abort
  config_ready:
  IfSilent config_silent
  ExecWait '"$WINDIR\System32\notepad.exe" "$APPDATA\EInvoify\config.json"'
  config_silent:

  ExecWait '"$INSTDIR\node.exe" "$INSTDIR\install-service.js"' $0
  IntCmp $0 0 service_ready service_error service_error
  service_ready:
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\scripts\install-printer.ps1"' $0
  IntCmp $0 0 printer_ready printer_error printer_error
  printer_ready:
  WriteRegStr HKLM "Software\EInvoify\Printer" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${PRODUCT_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "Publisher" "${PRODUCT_PUBLISHER}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${PRODUCT_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${PRODUCT_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${PRODUCT_KEY}" "NoRepair" 1
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  Goto install_done

  service_error:
    MessageBox MB_ICONSTOP "Der Windows-Dienst konnte nicht installiert werden. Prüfe die Installationsrechte und versuche es erneut."
    Abort
  printer_error:
    ExecWait 'sc.exe stop "EInvoify Printer Service"'
    ExecWait '"$INSTDIR\node.exe" "$INSTDIR\uninstall-service.js"'
    ExecWait 'sc.exe delete "EInvoify Printer Service"'
    MessageBox MB_ICONSTOP "Der Dienst wurde installiert, aber der IPP-Drucker konnte nicht registriert werden. Starte die Installation erneut oder installiere den Drucker in den Windows-Einstellungen."
    Abort
  install_done:
SectionEnd

Section "Uninstall"
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$INSTDIR\scripts\uninstall-printer.ps1"'
  ExecWait 'sc.exe stop "EInvoify Printer Service"'
  ExecWait '"$INSTDIR\node.exe" "$INSTDIR\uninstall-service.js"'
  ExecWait 'sc.exe delete "EInvoify Printer Service"'
  Sleep 2500
  DeleteRegKey HKLM "${PRODUCT_KEY}"
  DeleteRegKey HKLM "Software\EInvoify\Printer"
  RMDir /r "$INSTDIR"
SectionEnd
