@echo off
rem Yerel kasa ajaninin zamanlanmis gorevini durdurur ve siler. Kuyruktaki veri silinmez.
schtasks /End /TN "KasaAjani" >nul 2>nul
schtasks /Delete /TN "KasaAjani" /F
if errorlevel 1 (
  echo Gorev bulunamadi ya da silinemedi.
  exit /b 1
)
echo Kasa ajani gorevi kaldirildi. Panelde Yerel ajan sekmesinden ajani da kaldirabilirsiniz.
