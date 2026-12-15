@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Installs or updates the External Opener VSIX that sits next to this file.
rem Exit codes: 0 success, 1 VSIX missing or ambiguous, 2 VS Code CLI not found, 3 install failed.
rem No admin rights needed. Does not change PATH or any settings. Does not use the network.

set "RC=0"
set "CODE_CMD="
set "VSIX="
set "COUNT=0"

rem Pause at the end only when started by double-click (cmd /c "...install.bat").
set "INTERACTIVE=0"
setlocal EnableDelayedExpansion
set "CL=!cmdcmdline!"
if /i not "!CL:/c=!"=="!CL!" if /i not "!CL:install.bat=!"=="!CL!" set "INTERACTIVE=1"
for %%I in (!INTERACTIVE!) do endlocal & set "INTERACTIVE=%%I"

for %%F in ("%~dp0external-opener-*.vsix") do set /a COUNT+=1 & set "VSIX=%%~fF"
if "%COUNT%"=="0" goto :no_vsix
if not "%COUNT%"=="1" goto :many_vsix

rem CLI search order: per-user install, system install, then PATH (never the current directory).
set "CAND=%LOCALAPPDATA%\Programs\Microsoft VS Code\bin\code.cmd"
call :check_candidate
if defined CODE_CMD goto :have_cli
set "CAND=%ProgramFiles%\Microsoft VS Code\bin\code.cmd"
call :check_candidate
if defined CODE_CMD goto :have_cli
rem PATH search: where.exe by absolute path; skipped if SystemRoot looks unusual.
if not "%SystemRoot:~1,2%"==":\" goto :no_cli
if not "%SystemRoot:&=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:(=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:)=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:^=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:!=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:<=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:>=%"=="%SystemRoot%" goto :no_cli
if not "%SystemRoot:|=%"=="%SystemRoot%" goto :no_cli
if not exist "%SystemRoot%\System32\where.exe" goto :no_cli
for /f "delims=" %%C in ('call "%SystemRoot%\System32\where.exe" "$PATH:code.cmd" 2^>nul') do if not defined CODE_CMD set "CAND=%%C" & call :check_candidate
if defined CODE_CMD goto :have_cli
goto :no_cli

:have_cli
echo Installing: "%VSIX%"
echo Using VS Code CLI: "%CODE_CMD%"
call "%%CODE_CMD%%" --install-extension "%%VSIX%%" --force
if errorlevel 1 goto :install_failed
echo.
echo Done. Reload or restart open VS Code windows to activate the extension.
set "RC=0"
goto :finish

:no_vsix
echo ERROR: VSIX not found. Place external-opener-*.vsix in the same folder as this file.
set "RC=1"
goto :finish

:many_vsix
echo ERROR: multiple VSIX files found next to this file. Keep exactly one external-opener-*.vsix.
set "RC=1"
goto :finish

:no_cli
echo ERROR: VS Code CLI (code.cmd) not found. Install VS Code or add its bin folder to PATH.
set "RC=2"
goto :finish

:install_failed
echo ERROR: install failed. Close VS Code and retry, or run: code --install-extension "<vsix>"
set "RC=3"
goto :finish

:finish
if "%INTERACTIVE%"=="1" pause
exit /b %RC%

rem Accepts %CAND% only if it is a drive-absolute file named code.cmd inside a folder
rem named bin, the bin folder is not the current directory, and Code.exe sits in bin's parent.
:check_candidate
if not "%CAND:~1,2%"==":\" exit /b 0
if not exist "%CAND%" exit /b 0
for %%P in ("%CAND%") do set "C_NAME=%%~nxP" & set "C_DIR=%%~dpP"
if /i not "%C_NAME%"=="code.cmd" exit /b 0
set "C_BIN=%C_DIR:~0,-1%"
for %%P in ("%C_BIN%") do set "C_BINNAME=%%~nxP" & set "C_ROOT=%%~dpP"
if /i not "%C_BINNAME%"=="bin" exit /b 0
if /i "%C_BIN%"=="%CD%" exit /b 0
if not exist "%C_ROOT%Code.exe" exit /b 0
set "CODE_CMD=%CAND%"
exit /b 0
