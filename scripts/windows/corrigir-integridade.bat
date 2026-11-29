@echo off
chcp 65001 >nul
setlocal
rem Corrige o falso alerta de integridade: testes, APK e instalação no celular (log em corrigir-integridade.log)
cd /d "%~dp0..\.."
set "CUSTODIA_NO_PAUSE=1"
set "LOG=%CD%\corrigir-integridade.log"
echo == verificar (tsc, eslint, jest) == > "%LOG%"
call scripts\windows\verificar.bat >> "%LOG%" 2>&1
if errorlevel 1 (echo VERIFICAR_FALHOU >> "%LOG%" & goto :fim)
echo VERIFICAR_OK >> "%LOG%"
echo == gerar-apk == >> "%LOG%"
call scripts\windows\gerar-apk.bat >> "%LOG%" 2>&1
if errorlevel 1 (echo APK_FALHOU >> "%LOG%" & goto :fim)
echo APK_OK >> "%LOG%"
echo == instalar-no-celular == >> "%LOG%"
call scripts\windows\instalar-no-celular.bat >> "%LOG%" 2>&1
if errorlevel 1 (echo INSTALAR_FALHOU >> "%LOG%" & goto :fim)
echo TUDO_OK >> "%LOG%"
:fim
echo Terminado. Veja %LOG%
