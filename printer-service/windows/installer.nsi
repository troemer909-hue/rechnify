; This file must be saved as UTF-8. The Unicode directive tells makensis to read it as UTF-8.
Unicode true
RequestExecutionLevel admin

!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"

!define PRODUCT_NAME "EInvoify Drucker"
!ifndef PRODUCT_VERSION
!define PRODUCT_VERSION "1.0.0"
!endif
!define PRODUCT_PUBLISHER "EInvoify"
!define PRODUCT_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\EInvoify Printer"
!define API_URL "https://app.einvoify.de"

Name "${PRODUCT_NAME}"
Caption "${PRODUCT_NAME} Setup"
OutFile "EInvoify-Printer-Setup.exe"
InstallDir "$PROGRAMFILES64\EInvoify Printer"
InstallDirRegKey HKLM "Software\EInvoify\Printer" "InstallDir"
ShowInstDetails show
ShowUnInstDetails show
SetCompressor /SOLID lzma

Var deviceToken
Var tenantId
Var hwndToken
Var hwndTenant

!define MUI_ABORTWARNING
!insertmacro MUI_PAGE_WELCOME
Page custom TokenPage TokenPageLeave
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

Function TokenPage
  nsDialogs::Create 1018
  Pop $0
  ${If} $0 == error
    Abort
  ${EndIf}

  ${NSD_CreateLabel} 0 0 100% 24u "Token und Tenant-ID findest du unter Einstellungen >> Drucker-Tokens."
  Pop $0

  ${NSD_CreateLabel} 0 32u 30% 12u "Drucker-Token:"
  Pop $0
  ${NSD_CreateText} 31% 30u 69% 12u "$deviceToken"
  Pop $hwndToken

  ${NSD_CreateLabel} 0 50u 30% 12u "Tenant-ID:"
  Pop $0
  ${NSD_CreateText} 31% 48u 69% 12u "$tenantId"
  Pop $hwndTenant

  nsDialogs::Show
FunctionEnd

Function TokenPageLeave
  ${NSD_GetText} $hwndToken $deviceToken
  ${NSD_GetText} $hwndTenant $tenantId

  ${If} $deviceToken == ""
    MessageBox MB_ICONEXCLAMATION "Bitte gib einen Drucker-Token ein."
    Abort
  ${EndIf}
  ${If} $tenantId == ""
    MessageBox MB_ICONEXCLAMATION "Bitte gib eine Tenant-ID ein."
    Abort
  ${EndIf}
FunctionEnd

Section "EInvoify Druckdienst" MainSection
  SectionIn RO
  SetOutPath "$INSTDIR"
  File "dist\einvoify-printer.exe"

  ; Write config.json via a temp PowerShell script (UTF-8, no BOM)
  CreateDirectory "$APPDATA\EInvoify"
  FileOpen $9 "$TEMP\einvoify-write-config.ps1" w
  FileWrite $9 "New-Item -Force -ItemType Directory '$APPDATA\EInvoify' | Out-Null$\n"
  FileWrite $9 "$$t = '$deviceToken'$\n"
  FileWrite $9 "$$n = '$tenantId'$\n"
  FileWrite $9 "$$j = '{$\"apiUrl$\":$\"${API_URL}$\",$\"deviceToken$\":$\"' + $$t + '$\",$\"tenantId$\":$\"' + $$n + '$\",$\"port$\":63100}'$\n"
  FileWrite $9 "[System.IO.File]::WriteAllText('$APPDATA\EInvoify\config.json', $$j, (New-Object System.Text.UTF8Encoding $$false))$\n"
  FileClose $9
  ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$TEMP\einvoify-write-config.ps1"' $0
  Delete "$TEMP\einvoify-write-config.ps1"
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Konfigurationsdatei konnte nicht gespeichert werden (Code: $0)."
    Abort
  ${EndIf}

  ; Remove any existing installation (exit code ignored - OK if not installed)
  ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'

  ; Install the Windows service and IPP printer
  ExecWait '"$INSTDIR\einvoify-printer.exe" --install' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP "Der Dienst oder Drucker konnte nicht installiert werden (Code: $0). Pruefe Token, Tenant-ID und Administratorrechte."
    Abort
  ${EndIf}

  WriteRegStr HKLM "Software\EInvoify\Printer" "InstallDir" "$INSTDIR"
  WriteRegStr HKLM "${PRODUCT_KEY}" "DisplayName" "${PRODUCT_NAME}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "DisplayVersion" "${PRODUCT_VERSION}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "Publisher" "${PRODUCT_PUBLISHER}"
  WriteRegStr HKLM "${PRODUCT_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKLM "${PRODUCT_KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegDWORD HKLM "${PRODUCT_KEY}" "NoModify" 1
  WriteRegDWORD HKLM "${PRODUCT_KEY}" "NoRepair" 1
  WriteUninstaller "$INSTDIR\Uninstall.exe"
SectionEnd

Section "Uninstall"
  ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'
  Sleep 2500
  DeleteRegKey HKLM "${PRODUCT_KEY}"
  DeleteRegKey HKLM "Software\EInvoify\Printer"
  RMDir /r "$INSTDIR"
SectionEnd
