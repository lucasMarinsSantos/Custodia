@echo off
chcp 65001 >nul
rem Fase 5 (Sprint 3): roteiro E2E completo no emulador (cenas 01 a 56), registrado em logs\fase5-e2e.log
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
call "%~dp0_ambiente.bat"
set "LOG=%CD%\logs\fase5-e2e.log"
echo INICIO %date% %time% > "%LOG%"
pushd backend
if not exist node_modules call npm ci --no-audit --no-fund >> "%LOG%" 2>&1
call npm run build >> "%LOG%" 2>&1
echo BACKEND_BUILD_RC=%ERRORLEVEL% >> "%LOG%"
popd
node scripts\demo\gravar-demo.js --out demo-s3 >> "%LOG%" 2>&1
echo E2E_RC=%ERRORLEVEL% >> "%LOG%"
echo FIM %date% %time% >> "%LOG%"
