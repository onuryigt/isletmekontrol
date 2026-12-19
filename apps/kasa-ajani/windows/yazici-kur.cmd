@echo off
rem Kasa bilgisayarini yazdirma koprusu olarak kurar: yazicilari bulur, panele esler,
rem deneme fisi basar ve acilista calisan gorevi olusturur.
rem Kullanim: kasa-ajani klasorunde "windows\yazici-kur.cmd" (sorulari yanitlayin).
setlocal
set "AJAN=%~dp0.."
for %%I in ("%AJAN%") do set "AJAN=%%~fI"
set "YAPILANDIRMA=%AJAN%\kasa-ajani.json"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi. Bu program Node.js 20 ya da ustunu ister.
  where winget >nul 2>nul
  if errorlevel 1 (
    echo https://nodejs.org adresinden kurup bu dosyayi yeniden calistirin.
    exit /b 1
  )
  choice /M "Node.js simdi winget ile kurulsun mu"
  if errorlevel 2 exit /b 1
  winget install -e --id OpenJS.NodeJS.LTS
  echo Kurulum bittiyse bu pencereyi kapatip yazici-kur.cmd dosyasini yeniden calistirin.
  exit /b 1
)
for /f "delims=" %%N in ('where node') do (
  set "NODE=%%N"
  goto :bulundu
)
:bulundu

if not exist "%YAPILANDIRMA%" (
  set /p "SUNUCU=Sunucu adresi (https://...): "
  call "%NODE%" "%AJAN%\bin\kasa-ajani.js" --yapilandirma "%YAPILANDIRMA%" --yazici-hazirla "%%SUNUCU%%"
  if errorlevel 1 exit /b 1
)

echo.
echo Panelde Satis ekrani ^> Terminaller altinda "Yazdirma koprusu" rolunde terminal acin.
set /p "KOD=Esleme kodu (8 karakter, zaten eslendiyse bos birakin): "
if not "%KOD%"=="" (
  "%NODE%" "%AJAN%\bin\kasa-ajani.js" --yapilandirma "%YAPILANDIRMA%" --kopru-esle "%KOD%"
  if errorlevel 1 exit /b 1
)

"%NODE%" "%AJAN%\bin\kasa-ajani.js" --yapilandirma "%YAPILANDIRMA%" --kopru --sina
if errorlevel 1 (
  echo Kopru baglantisi kurulamadi; gorev olusturulmadi.
  exit /b 1
)

set /p "DENE=Deneme fisi basilacak yazicinin adi (atlamak icin bos birakin): "
if not "%DENE%"=="" "%NODE%" "%AJAN%\bin\kasa-ajani.js" --yapilandirma "%YAPILANDIRMA%" --yazici-dene "%DENE%"

schtasks /Create /TN "KasaAjani" /TR "\"%NODE%\" \"%AJAN%\bin\kasa-ajani.js\" --yapilandirma \"%YAPILANDIRMA%\" --kopru" /SC ONLOGON /RL LIMITED /F
if errorlevel 1 (
  echo Zamanlanmis gorev olusturulamadi.
  exit /b 1
)
schtasks /Run /TN "KasaAjani"
echo Yazdirma koprusu kuruldu. Oturum acilinca kendiliginden baslar.
endlocal
