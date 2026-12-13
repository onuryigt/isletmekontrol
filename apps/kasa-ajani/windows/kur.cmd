@echo off
rem Yerel kasa ajanini Windows'ta zamanlanmis gorev olarak kurar.
rem Kullanim: kasa-ajani klasorunde "windows\kur.cmd" (kasa-ajani.json ayni klasorde olmali).
setlocal
set "AJAN=%~dp0.."
for %%I in ("%AJAN%") do set "AJAN=%%~fI"
set "YAPILANDIRMA=%AJAN%\kasa-ajani.json"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js bulunamadi. https://nodejs.org adresinden Node.js 20 ya da ustunu kurun ve yeniden deneyin.
  exit /b 1
)
for /f "delims=" %%N in ('where node') do (
  set "NODE=%%N"
  goto :bulundu
)
:bulundu

if not exist "%YAPILANDIRMA%" (
  echo kasa-ajani.json bulunamadi: %YAPILANDIRMA%
  echo Panelde Kasa baglanti merkezi ^> Yerel ajan ^> Kur ile indirdiginiz dosyayi bu klasore koyun.
  exit /b 1
)

echo Baglanti deneniyor...
"%NODE%" "%AJAN%\bin\kasa-ajani.js" --yapilandirma "%YAPILANDIRMA%" --sina
if errorlevel 1 (
  echo Baglanti kurulamadi; gorev olusturulmadi. Yukaridaki hatayi kontrol edin.
  exit /b 1
)

schtasks /Create /TN "KasaAjani" /TR "\"%NODE%\" \"%AJAN%\bin\kasa-ajani.js\" --yapilandirma \"%YAPILANDIRMA%\"" /SC ONLOGON /RL LIMITED /F
if errorlevel 1 (
  echo Zamanlanmis gorev olusturulamadi.
  exit /b 1
)
schtasks /Run /TN "KasaAjani"
echo Kasa ajani kuruldu ve calisiyor. Bilgisayar her acildiginda (oturum acilinca) kendiliginden baslar.
endlocal
