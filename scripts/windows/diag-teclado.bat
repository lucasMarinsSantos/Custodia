@echo off
chcp 65001 >nul
rem Diagnóstico do teclado seguro no emulador: captura a tela e a árvore antes e depois de tocar no campo
cd /d "%~dp0..\.."
call "%~dp0_ambiente.bat"
if not exist logs\diag mkdir logs\diag
set "D=logs\diag"
adb -s emulator-5554 exec-out screencap -p > %D%\a.png
adb -s emulator-5554 exec-out uiautomator dump /dev/tty > %D%\a.xml
adb -s emulator-5554 shell input tap 540 1528
timeout /t 4 /nobreak >nul
adb -s emulator-5554 exec-out screencap -p > %D%\b.png
adb -s emulator-5554 exec-out uiautomator dump /dev/tty > %D%\b.xml
adb -s emulator-5554 shell input tap 540 1528
timeout /t 4 /nobreak >nul
adb -s emulator-5554 exec-out screencap -p > %D%\c.png
adb -s emulator-5554 exec-out uiautomator dump /dev/tty > %D%\c.xml
adb -s emulator-5554 logcat -d -v time *:W > %D%\logcat.txt
echo FIM > %D%\fim.txt
