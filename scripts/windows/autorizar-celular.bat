@echo off
chcp 65001 >nul
rem Reinicia o adb para o celular pedir de novo a autorizacao da depuracao USB e espera ate autorizar (3 min).
cd /d "%~dp0..\.."
if not exist logs mkdir logs
call "%~dp0_ambiente.bat"
set "LOG=%CD%\logs\autorizar-celular.log"
echo INICIO %date% %time% > "%LOG%"
adb kill-server >> "%LOG%" 2>&1
adb start-server >> "%LOG%" 2>&1
for /l %%i in (1,1,36) do (
  adb devices -l > "%CD%\logs\autorizar-estado.txt" 2>&1
  findstr /r /c:"[0-9a-f] *device " "%CD%\logs\autorizar-estado.txt" >nul && (echo AUTORIZADO >> "%LOG%" & type "%CD%\logs\autorizar-estado.txt" >> "%LOG%" & goto :fim)
  timeout /t 5 /nobreak >nul
)
echo NAO_AUTORIZOU >> "%LOG%"
type "%CD%\logs\autorizar-estado.txt" >> "%LOG%"
:fim
echo FIM %date% %time% >> "%LOG%"
