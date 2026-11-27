@echo off
cd /d "%~dp0"
powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\share.ps1"
if errorlevel 1 (
    echo.
    echo Le partage n'a pas pu demarrer. Lisez le message affiche ci-dessus.
    pause
)
