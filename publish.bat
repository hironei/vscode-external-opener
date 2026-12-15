@echo off
rem Build the release ZIP (VSIX + install.bat + README.md + LICENSE).
rem   publish.bat        : package into artifact\ (source folder in publish\)
rem   publish.bat clean  : remove leftovers of an interrupted build
rem No Git or GitHub operations are performed.
setlocal EnableExtensions DisableDelayedExpansion

if not "%~2"=="" goto :usage
if "%~1"=="" (
  set "MODE=build"
) else if /i "%~1"=="clean" (
  set "MODE=clean"
) else (
  goto :usage
)

set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" (
  echo ERROR: Windows PowerShell not found. 1>&2
  exit /b 1
)
"%PS%" -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0tools\publish.ps1" -Mode %MODE%
exit /b %ERRORLEVEL%

:usage
echo Usage: publish.bat [clean] 1>&2
exit /b 2
