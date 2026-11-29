@echo off
chcp 65001 >nul
setlocal
rem Espelha a tela do celular no PC (scrcpy, por cabo USB). Uso: espelhar-celular.bat [--gravar]
cd /d "%~dp0..\.."
call "%~dp0_ambiente.bat"
where scrcpy >nul 2>&1
if errorlevel 1 (
  echo scrcpy nao encontrado. Instale com: winget install --id Genymobile.scrcpy
  pause
  exit /b 1
)
if "%~1"=="--gravar" (
  if not exist "%USERPROFILE%\Videos" mkdir "%USERPROFILE%\Videos"
  scrcpy --window-title Custodia --stay-awake --max-size 1280 --record "%USERPROFILE%\Videos\custodia-%RANDOM%.mp4"
) else (
  scrcpy --window-title Custodia --stay-awake --max-size 1280
)
