@echo off
chcp 65001 >nul
setlocal
rem Roda so as cenas 34 a 56 da Sprint 3 que ainda nao passaram, a partir da tela "Meus acessos" ja aberta no celular
cd /d "%~dp0..\.."
if not exist logs mkdir logs
call "%~dp0_ambiente.bat"
set "CUSTODIA_NO_PAUSE=1"
set "CUSTODIA_SEM_ANIMACAO=1"
set "LOG=%CD%\logs\sprint3-celular-pendentes.log"
echo INICIO %date% %time% > "%LOG%"
> demo-celular-s3\retomar.json echo {"falhas":["37","38","40","41","42","43","44","45","46","47","48","49","50","51","52","53","55","56"],"parouEm":null,"master":"Cofre#Seguro2026","totpSecret":""}
node scripts\demo\gravar-demo.js --retomar --aparelho-real --out demo-celular-s3 >> "%LOG%" 2>&1
echo E2E_RC=%ERRORLEVEL% >> "%LOG%"
for %%K in (window_animation_scale transition_animation_scale animator_duration_scale) do adb -s 490068f4 shell settings put global %%K 1 >nul 2>&1
echo FIM %date% %time% >> "%LOG%"
