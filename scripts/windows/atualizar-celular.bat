@echo off
cd /d "%~dp0..\.."
if not exist logs mkdir logs
set "CUSTODIA_NO_PAUSE=1"
set "LOG=%CD%\logs\atualizar-celular.log"
echo INICIO %date% %time% > "%LOG%"
echo [1/4] Verificando (tsc, ESLint, testes)...
call "%~dp0verificar.bat" >> "%LOG%" 2>&1
echo VERIFICAR_RC=%ERRORLEVEL% >> "%LOG%"
if errorlevel 1 (echo Verificacao falhou: veja logs\atualizar-celular.log & pause & exit /b 1)
echo [2/4] Gerando o APK...
call "%~dp0gerar-apk.bat" >> "%LOG%" 2>&1
echo GERAR_APK_RC=%ERRORLEVEL% >> "%LOG%"
if errorlevel 1 (echo Falha ao gerar o APK: veja logs\atualizar-celular.log & pause & exit /b 1)
echo [3/4] Instalando no celular...
call "%~dp0instalar-no-celular.bat" >> "%LOG%" 2>&1
echo INSTALAR_RC=%ERRORLEVEL% >> "%LOG%"
echo.
echo [4/4] No celular: abra o app, digite a senha mestra e deixe em "Meus acessos".
echo Depois aperte uma tecla aqui para rodar as cenas 34 a 56 que ainda faltam.
pause >nul
call "%~dp0sprint3-celular-refazer.bat"
echo FIM %date% %time% >> "%LOG%"
