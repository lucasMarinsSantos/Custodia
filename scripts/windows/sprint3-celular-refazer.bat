@echo off
chcp 65001 >nul
setlocal
rem Celular fisico: refaz so as cenas da Sprint 3 que falharam (usa demo-celular-s3\retomar.json). Antes, deixa o bloqueio por inatividade em 30 min.
cd /d "%~dp0..\.."
if not exist logs mkdir logs
call "%~dp0_ambiente.bat"
set "CUSTODIA_NO_PAUSE=1"
rem bloqueio de 30 min ja ajustado no aparelho
set "LOG=%CD%\logs\sprint3-celular-refazer.log"
echo INICIO %date% %time% > "%LOG%"
node scripts\demo\gravar-demo.js --retomar --aparelho-real --out demo-celular-s3 >> "%LOG%" 2>&1
echo E2E_RC=%ERRORLEVEL% >> "%LOG%"
echo FIM %date% %time% >> "%LOG%"
