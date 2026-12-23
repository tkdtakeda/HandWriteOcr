@echo off
rem Start HandWriteOcr. Builds it first when it has not been built yet.
setlocal
cd /d "%~dp0"
if not exist "dist\HandWriteOcr\HandWriteOcr.exe" call build.bat --no-pause
if not exist "dist\HandWriteOcr\HandWriteOcr.exe" (
  echo [ERROR] Build failed. See the messages above.
  pause
  exit /b 1
)
start "" "dist\HandWriteOcr\HandWriteOcr.exe"
