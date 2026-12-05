Unicode true
RequestExecutionLevel admin
!include "MUI2.nsh"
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
  IfFileExists "$INSTDIR\einvoify-printer.exe" 0 legacy_services
    ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'
    Sleep 1500
  legacy_services:
  ExecWait 'sc.exe stop "EInvoify Local IPP Printer"'
  ExecWait 'sc.exe delete "EInvoify Local IPP Printer"'
  ExecWait 'sc.exe stop "EInvoify Printer Service"'
  ExecWait 'sc.exe delete "EInvoify Printer Service"'
  Sleep 1000
  File /r "dist\*.*"
  CreateDirectory "$APPDATA\EInvoify"
  IfFileExists "$APPDATA\EInvoify\config.json" config_exists
    CopyFiles /SILENT "$INSTDIR\config.empty.json" "$APPDATA\EInvoify\config.json"
  config_exists:
  IfSilent config_silent
    ExecWait '"$WINDIR\System32\notepad.exe" "$APPDATA\EInvoify\config.json"'
  config_silent:
  ExecWait '"$INSTDIR\einvoify-printer.exe" --install --config "$APPDATA\EInvoify\config.json"' $0
  IntCmp $0 0 install_ready install_error install_error
  install_ready:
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
  install_error:
    ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'
    MessageBox MB_ICONSTOP "Der EInvoify-Dienst oder der IPP-Drucker konnte nicht installiert werden. Prüfe Token, Tenant-ID und Administratorrechte."
    Abort
  install_done:
SectionEnd

Section "Uninstall"
  ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'
  ExecWait 'sc.exe stop "EInvoifyPrinter"'
  ExecWait 'sc.exe delete "EInvoifyPrinter"'
  Sleep 1500
  DeleteRegKey HKLM "${PRODUCT_KEY}"
  DeleteRegKey HKLM "Software\EInvoify\Printer"
  RMDir /r "$INSTDIR"
SectionEnd
