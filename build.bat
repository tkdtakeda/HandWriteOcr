@echo off
rem Build HandWriteOcr. Messages in Japanese are printed by scripts\build.mjs.
rem This file is kept in ASCII because cmd.exe misreads UTF-8 batch files.
rem Usage: build.bat [--test] [--clean] [--no-pause]
setlocal
cd /d "%~dp0"
set "PAUSE_AT_END=1"
for %%A in (%*) do if /i "%%~A"=="--no-pause" set "PAUSE_AT_END="

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js was not found. Install Node.js 20 or later: https://nodejs.org/
  set "CODE=1"
  goto :end
)
node scripts\build.mjs %*
set "CODE=%ERRORLEVEL%"

:end
if defined PAUSE_AT_END pause
exit /b %CODE%
