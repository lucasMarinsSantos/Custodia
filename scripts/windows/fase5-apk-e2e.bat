@echo off
chcp 65001 >nul
rem Fase 5 (Sprint 3): gera o APK de novo e, se der certo, roda o E2E completo no emulador.
rem Um clique faz os dois passos. Registros: logs\fase5-apk.log e logs\fase5-e2e.log
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
set "ALOG=%CD%\logs\fase5-apk.log"
echo INICIO %date% %time% > "%ALOG%"
call scripts\windows\gerar-apk.bat >> "%ALOG%" 2>&1
set "APK_RC=%ERRORLEVEL%"
echo APK_RC=%APK_RC% >> "%ALOG%"
echo FIM %date% %time% >> "%ALOG%"
if not "%APK_RC%"=="0" exit /b %APK_RC%
call "%~dp0fase5-emulador.bat"
