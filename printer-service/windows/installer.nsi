Unicode true
RequestExecutionLevel admin
!include "MUI2.nsh"
!include "nsDialogs.nsh"
!include "LogicLib.nsh"
!include "StrFunc.nsh"
${StrStr}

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
!define MUI_WELCOMEPAGE_TEXT "Der EInvoify-Drucker nimmt PDF-Druckaufträge entgegen und reicht sie sicher bei EInvoify ein. Für die Einrichtung werden dein Drucker-Token und die Tenant-ID benötigt."
!define MUI_FINISHPAGE_TEXT "Der EInvoify-Druckdienst wurde installiert und der Drucker eingerichtet."
!insertmacro MUI_PAGE_WELCOME
Page custom TokenPageCreate TokenPageLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "German"

Var Dialog
Var TokenInput
Var TenantInput
Var DeviceToken
Var TenantID
Var TokenLink
Var CharIndex
Var CurrentChar
Var Match

Function OpenTokenPage
  ExecShell "open" "https://app.einvoify.de/app/settings/printer"
FunctionEnd

Function TokenPageCreate
  ; Use >> instead of Unicode arrow U+2192 to avoid garbled text with older makensis versions
  !insertmacro MUI_HEADER_TEXT "Drucker-Token eingeben" "Token und Tenant-ID findest du unter Einstellungen >> Drucker-Tokens."
  nsDialogs::Create 1018
  Pop $Dialog
  ${If} $Dialog == error
    Abort
  ${EndIf}
  ${NSD_CreateLabel} 0 0 100% 12u "Drucker-Token"
  Pop $0
  ${NSD_CreateText} 0 14u 100% 12u ""
  Pop $TokenInput
  ${NSD_CreateLabel} 0 34u 100% 12u "Tenant-ID"
  Pop $0
  ${NSD_CreateText} 0 48u 100% 12u ""
  Pop $TenantInput
  ${NSD_CreateLink} 0 72u 100% 12u "Token und Tenant-ID in den Drucker-Einstellungen öffnen"
  Pop $TokenLink
  nsDialogs::OnClick $TokenLink OpenTokenPage
  nsDialogs::Show
FunctionEnd

Function TokenPageLeave
  ${NSD_GetText} $TokenInput $DeviceToken
  ${NSD_GetText} $TenantInput $TenantID

  StrLen $0 $DeviceToken
  IntCmp $0 69 token_length_ok invalid_token invalid_token
  token_length_ok:
  StrCpy $1 $DeviceToken 5
  StrCmp $1 "einv_" 0 invalid_token
  StrCpy $CharIndex 5
  token_hex_loop:
    IntCmp $CharIndex 69 token_valid check_token_char check_token_char
  check_token_char:
    StrCpy $CurrentChar $DeviceToken 1 $CharIndex
    ${StrStr} $Match "0123456789abcdefABCDEF" "$CurrentChar"
    StrCmp $Match "" invalid_token
    IntOp $CharIndex $CharIndex + 1
    Goto token_hex_loop
  token_valid:

  StrLen $0 $TenantID
  IntCmp $0 0 invalid_tenant tenant_nonempty tenant_nonempty
  tenant_nonempty:
  IntCmp $0 128 tenant_chars_start tenant_chars_start invalid_tenant
  tenant_chars_start:
  StrCpy $CharIndex 0
  tenant_chars_loop:
    IntCmp $CharIndex $0 install_values check_tenant_char check_tenant_char
  check_tenant_char:
    StrCpy $CurrentChar $TenantID 1 $CharIndex
    ${StrStr} $Match "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_-" "$CurrentChar"
    StrCmp $Match "" invalid_tenant
    IntOp $CharIndex $CharIndex + 1
    Goto tenant_chars_loop
  install_values:
  Return

  invalid_token:
    MessageBox MB_OK|MB_ICONEXCLAMATION "Bitte gib einen gültigen Drucker-Token ein: einv_ gefolgt von 64 Hex-Zeichen."
    Abort
  invalid_tenant:
    MessageBox MB_OK|MB_ICONEXCLAMATION "Bitte gib eine gültige Tenant-ID ein. Erlaubt sind Buchstaben, Ziffern, Bindestrich und Unterstrich."
    Abort
FunctionEnd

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

  File /oname=einvoify-printer.exe "dist\einvoify-printer.exe"
  IfSilent silent_install interactive_install
  interactive_install:
    ; Write config.json via a temp PowerShell script.
    ; IMPORTANT: NSIS FileWrite in Unicode mode produces UTF-16 LE with BOM.
    ; Go's json.Unmarshal only accepts UTF-8, so we use PowerShell's
    ; UTF8Encoding($false) to write UTF-8 without BOM.
    CreateDirectory "$APPDATA\EInvoify"
    FileOpen $0 "$TEMP\einvoify-write-config.ps1" w
    FileWrite $0 "New-Item -Force -ItemType Directory '$APPDATA\EInvoify' | Out-Null$\n"
    FileWrite $0 "$$t = '$DeviceToken'$\n"
    FileWrite $0 "$$n = '$TenantID'$\n"
    FileWrite $0 "$$j = '{$\"apiUrl$\":$\"https://app.einvoify.de$\",$\"deviceToken$\":$\"' + $$t + '$\",$\"tenantId$\":$\"' + $$n + '$\",$\"port$\":63100}'$\n"
    FileWrite $0 "[System.IO.File]::WriteAllText('$APPDATA\EInvoify\config.json', $$j, (New-Object System.Text.UTF8Encoding $$false))$\n"
    FileClose $0
    ExecWait '"$WINDIR\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$TEMP\einvoify-write-config.ps1"' $1
    Delete "$TEMP\einvoify-write-config.ps1"
    ${If} $1 != 0
      MessageBox MB_ICONSTOP "Die Konfiguration konnte nicht gespeichert werden (Code: $1)."
      Abort
    ${EndIf}
    Goto config_ready
  silent_install:
    IfFileExists "$APPDATA\EInvoify\config.json" config_ready silent_config_missing
  silent_config_missing:
    MessageBox MB_ICONSTOP "Die stille Installation benötigt eine vorhandene Konfiguration unter %APPDATA%\EInvoify\config.json."
    Abort
  config_ready:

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
    MessageBox MB_ICONSTOP "Der Dienst oder Drucker konnte nicht installiert werden (Code: $0). Prüfe Token, Tenant-ID und Administratorrechte."
    Abort
  install_done:
SectionEnd

Section "Uninstall"
  ExecWait '"$INSTDIR\einvoify-printer.exe" --uninstall'
  ExecWait 'sc.exe stop "EInvoifyPrinter"'
  ExecWait 'sc.exe delete "EInvoifyPrinter"'
  Sleep 1500
  Delete "$APPDATA\EInvoify\config.json"
  RMDir "$APPDATA\EInvoify"
  DeleteRegKey HKLM "${PRODUCT_KEY}"
  DeleteRegKey HKLM "Software\EInvoify\Printer"
  RMDir /r "$INSTDIR"
SectionEnd
