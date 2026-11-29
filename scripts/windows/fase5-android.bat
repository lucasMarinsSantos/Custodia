@echo off
chcp 65001 >nul
rem Fase 5 (Sprint 3): instala, gera o APK e roda o Android Lint, tudo registrado em logs\fase5-android.log
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
set "LOG=logs\fase5-android.log"
echo INICIO %date% %time% > "%LOG%"
if not exist node_modules call scripts\windows\instalar.bat >> "%LOG%" 2>&1
echo INSTALAR_RC=%ERRORLEVEL% >> "%LOG%"
call scripts\windows\gerar-apk.bat >> "%LOG%" 2>&1
echo APK_RC=%ERRORLEVEL% >> "%LOG%"
call "%~dp0_ambiente.bat"
pushd android
call gradlew.bat :app:lintRelease --no-daemon >> "..\%LOG%" 2>&1
echo LINT_RC=%ERRORLEVEL% >> "..\%LOG%"
popd
echo FIM %date% %time% >> "%LOG%"
