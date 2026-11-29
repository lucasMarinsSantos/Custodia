@echo off
chcp 65001 >nul
rem C-01: regera o APK da Sprint 2 (com a correcao 83047c3) em C:\DM\Sprint02\dist\custodia.apk
rem Registro em C:\DM\Sprint03\logs\sprint02-apk.log
set "CUSTODIA_NO_PAUSE=1"
set "LOG=%~dp0..\..\logs\sprint02-apk.log"
echo INICIO %date% %time% > "%LOG%"
call "%~dp0..\..\..\Sprint02\scripts\windows\gerar-apk.bat" >> "%LOG%" 2>&1
echo APK_RC=%ERRORLEVEL% >> "%LOG%"
echo FIM %date% %time% >> "%LOG%"
