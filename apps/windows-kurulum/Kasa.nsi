Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "LogicLib.nsh"
!include "WordFunc.nsh"
!define App "İşletme Kontrol Kasa"
!define Unkey "Software\Microsoft\Windows\CurrentVersion\Uninstall\IsletmeKontrolKasa"
!define Runtime "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Name "${App}"
OutFile "${OUTFILE}"
RequestExecutionLevel user
InstallDir "$LOCALAPPDATA\Programs\IsletmeKontrol\Kasa"
SetCompressor /SOLID lzma
ManifestDPIAware true
VIProductVersion "${KVERSION}"
VIAddVersionKey "ProductName" "${App}"
VIAddVersionKey "FileDescription" "Kasa kurulumu"
VIAddVersionKey "FileVersion" "${KVERSION}"
VIAddVersionKey "LegalCopyright" "The Roof"
BrandingText "İşletme Kontrol    /    Windows x64    /    ${KVERSION}"
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TITLE "Kasayı bu bilgisayara kurun"
!define MUI_WELCOMEPAGE_TEXT "Yeni terminal kasa.justgida.com adresine bağlanır. Kayıtlı sunucu ve eşleşmeler korunur.$\r$\n$\r$\nİlk açılışta panelden aldığınız eşleme kodunu girin. Canlı işlemler işletmenin kayıtlarına yansır.$\r$\n$\r$\nYeni imzalı sürümler kasayı kapattığınızda kurulur. Açık bir kasa varsa ödemeyi ve eşitlemeyi bitirip kapatın."
!define MUI_WELCOMEPAGE_BUTTON "Kur"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\app\KasaSube.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Kasayı aç"
!define MUI_FINISHPAGE_TEXT "Kasa masaüstüne ve Başlat menüsüne eklendi.$\r$\n$\r$\nEşleme kodu için işletme panelinde Satış ekranı → Terminaller → Terminal ekle seçeneğini kullanın."
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Turkish"

!macro StopWith msg
  MessageBox MB_OK|MB_ICONSTOP "${msg}" /SD IDOK
  SetErrorLevel 1
  Quit
!macroend

Function .onInit
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\IsletmeKontrol\Kasa"
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\IsletmeKontrolKasaSetup") p .r0 ?e'
  Pop $1
  ${If} $1 = 183
    !insertmacro StopWith "Başka bir kasa kurulumu zaten açık."
  ${EndIf}
  ${IfNot} ${RunningX64}
  ${OrIfNot} ${AtLeastWin10}
    !insertmacro StopWith "Windows 10 veya 11 x64 gerekiyor."
  ${EndIf}
  UserInfo::GetAccountType
  Pop $0
  ${If} $0 == "Admin"
    !insertmacro StopWith "Kurulumu yönetici olarak değil, kasayı kullanacak standart kullanıcıyla açın."
  ${EndIf}
  ReadRegDWORD $0 HKLM "SOFTWARE\Microsoft\NET Framework Setup\NDP\v4\Full" "Release"
  ${If} $0 < 528040
    !insertmacro StopWith "Önce Microsoft .NET Framework 4.8 yükleyin."
  ${EndIf}
  ReadRegStr $0 HKLM "${Runtime}" "pv"
  ${If} $0 == ""
  ${OrIf} $0 == "0.0.0.0"
    ReadRegStr $0 HKCU "${Runtime}" "pv"
    ${If} $0 == ""
    ${OrIf} $0 == "0.0.0.0"
      IfSilent +3
      MessageBox MB_YESNO|MB_ICONQUESTION "Microsoft Edge WebView2 Runtime gerekiyor. Microsoft indirme sayfası açılsın mı? Kurduktan sonra tekrar deneyin." IDNO +2
      ExecShell "open" "https://developer.microsoft.com/microsoft-edge/webview2/#download"
      SetErrorLevel 1
      Quit
    ${EndIf}
  ${EndIf}
  ReadRegStr $1 HKCU "${Unkey}" "DisplayVersion"
  ${If} $1 != ""
    ${VersionCompare} "$1" "${KVERSION}" $2
    ${If} $2 == 1
      !insertmacro StopWith "Daha yeni bir kasa sürümü yüklü."
    ${EndIf}
  ${EndIf}
FunctionEnd

; Only files we shipped. Never touch the origin-scoped WebView2 data or print queues.
!macro ClearApp dir
  Delete "${dir}\KasaSube.exe"
  Delete "${dir}\Microsoft.Web.WebView2.Core.dll"
  Delete "${dir}\Microsoft.Web.WebView2.WinForms.dll"
  Delete "${dir}\WebView2Loader.dll"
  Delete "${dir}\BASLA.txt"
  Delete "${dir}\WebView2-LICENSE.txt"
  Delete "${dir}\WebView2-NOTICE.txt"
  RMDir "${dir}"
!macroend

Section "Kasa"
  SetShellVarContext current
  CreateDirectory "$INSTDIR"
  IfFileExists "$INSTDIR\app\KasaSube.exe" recovered
  IfFileExists "$INSTDIR\previous\KasaSube.exe" 0 recovered
    Rename "$INSTDIR\previous" "$INSTDIR\app"
    IfErrors locked
  recovered:
  !insertmacro ClearApp "$INSTDIR\next"
  ClearErrors
  SetOutPath "$INSTDIR\next"
  File "${PAYLOAD}\*"
  IfErrors locked
  SetOutPath "$INSTDIR"
  !insertmacro ClearApp "$INSTDIR\previous"
  ClearErrors
  IfFileExists "$INSTDIR\app\KasaSube.exe" 0 activate
    StrCpy $3 0
  waitForClose:
    ClearErrors
    FileOpen $0 "$INSTDIR\app\KasaSube.exe" a
    IfErrors 0 unlocked
    IntOp $3 $3 + 1
    Sleep 500
    IntCmp $3 20 locked waitForClose locked
  unlocked:
    FileClose $0
    Rename "$INSTDIR\app" "$INSTDIR\previous"
    IfErrors locked
  activate:
  Rename "$INSTDIR\next" "$INSTDIR\app"
  IfErrors 0 success
    Rename "$INSTDIR\previous" "$INSTDIR\app"
  locked:
    !insertmacro StopWith "Dosyalar güncellenemedi. Kasayı kapatıp disk alanını ve klasör izinlerini kontrol edin."
  success:
  WriteUninstaller "$INSTDIR\Kaldir.exe"
  CreateShortcut "$DESKTOP\${App}.lnk" "$INSTDIR\app\KasaSube.exe"
  CreateShortcut "$SMPROGRAMS\${App}.lnk" "$INSTDIR\app\KasaSube.exe"
  WriteRegStr HKCU "${Unkey}" "DisplayName" "${App}"
  WriteRegStr HKCU "${Unkey}" "DisplayVersion" "${KVERSION}"
  WriteRegStr HKCU "${Unkey}" "DisplayIcon" "$INSTDIR\app\KasaSube.exe"
  WriteRegStr HKCU "${Unkey}" "UninstallString" '"$INSTDIR\Kaldir.exe"'
  WriteRegDWORD HKCU "${Unkey}" "NoModify" 1
  WriteRegDWORD HKCU "${Unkey}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  ClearErrors
  Delete "$INSTDIR\app\KasaSube.exe"
  IfErrors 0 +4
    MessageBox MB_OK "Önce kasayı kapatın." /SD IDOK
    SetErrorLevel 1
    Quit
  !insertmacro ClearApp "$INSTDIR\app"
  !insertmacro ClearApp "$INSTDIR\previous"
  !insertmacro ClearApp "$INSTDIR\next"
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IsletmeKontrolKasa"
  ${If} $0 == '"$INSTDIR\app\KasaSube.exe"'
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "IsletmeKontrolKasa"
  ${EndIf}
  Delete "$DESKTOP\${App}.lnk"
  Delete "$SMPROGRAMS\${App}.lnk"
  DeleteRegKey HKCU "${Unkey}"
  Delete "$INSTDIR\Kaldir.exe"
  RMDir "$INSTDIR"
SectionEnd
