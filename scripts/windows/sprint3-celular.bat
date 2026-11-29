@echo off
chcp 65001 >nul
setlocal
rem Celular fisico: prepara o cofre (cofre completo) e roda SO as cenas 34 a 56 (Sprint 3).
cd /d "%~dp0..\.."
if not exist logs mkdir logs
call "%~dp0_ambiente.bat"
set "CUSTODIA_NO_PAUSE=1"
set "LOG=%CD%\logs\sprint3-celular.log"
echo INICIO %date% %time% > "%LOG%"
if not exist demo-celular-s3 mkdir demo-celular-s3
echo {"falhas":[],"parouEm":"34","master":"Cofre#Seguro2026"}> demo-celular-s3\retomar.json
set "CUSTODIA_POPULAR=1"
node scripts\demo\gravar-demo.js --retomar --aparelho-real --out demo-celular-s3 >> "%LOG%" 2>&1
echo E2E_RC=%ERRORLEVEL% >> "%LOG%"
echo FIM %date% %time% >> "%LOG%"
