@echo off
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
call "%~dp0verificar.bat" > "%CD%\logs\verificar.log" 2>&1
echo VERIFICAR_RC=%ERRORLEVEL% >> "%CD%\logs\verificar.log"
