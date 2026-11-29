@echo off
chcp 65001 >nul
rem Regera o APK, atualiza o app no emulador mantendo o cofre e testa só o teclado seguro (logs\diag\resultado.txt)
cd /d "%~dp0..\.."
if not exist logs\diag mkdir logs\diag
del /q logs\diag\resultado.txt 2>nul
set "CUSTODIA_NO_PAUSE=1"
call scripts\windows\gerar-apk.bat > logs\diag\apk.log 2>&1
if errorlevel 1 (echo ERRO APK > logs\diag\resultado.txt & exit /b 1)
call "%~dp0_ambiente.bat"
adb -s emulator-5554 install -r dist\custodia.apk >> logs\diag\apk.log 2>&1
node scripts\demo\diag-teclado.js >> logs\diag\apk.log 2>&1
