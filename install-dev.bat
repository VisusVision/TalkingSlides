@echo off
setlocal DisableDelayedExpansion
if /i "%~1"=="/?" goto usage
if /i "%~1"=="-Help" goto usage
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\windows-dev-setup.ps1" %*
exit /b %ERRORLEVEL%

:usage
echo VISUS VidLab developer dependency setup for this checkout
echo Usage: install-dev.bat [-CheckOnly] [-SkipPythonInstall] [-SkipNpmInstall]
exit /b 0
