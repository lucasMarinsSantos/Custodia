@echo off
chcp 65001 >nul
rem Fase 5 (Sprint 3): refaz só o que falhou no E2E (e, se a execução parou no meio, continua de onde parou).
rem Usa demo-s3\retomar.json da execução anterior. Registro em logs\fase5-retomar.log
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
call "%~dp0_ambiente.bat"
set "LOG=%CD%\logs\fase5-retomar.log"
echo INICIO %date% %time% > "%LOG%"
pushd backend
if not exist dist call npm run build >> "%LOG%" 2>&1
popd
node scripts\demo\gravar-demo.js --out demo-s3 --retomar >> "%LOG%" 2>&1
echo E2E_RC=%ERRORLEVEL% >> "%LOG%"
echo FIM %date% %time% >> "%LOG%"
