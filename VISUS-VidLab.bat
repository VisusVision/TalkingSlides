@echo off
setlocal DisableDelayedExpansion
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\visus-launcher.ps1" %*
set "VISUS_EXIT=%ERRORLEVEL%"
if not "%VISUS_EXIT%"=="0" (
    echo.
    echo TalkingSlides Setup Assistant compatibility launcher exited with code %VISUS_EXIT%.
)
exit /b %VISUS_EXIT%
