@echo off
chcp 65001 >nul
REM Kamand - Windows build script
REM 1) fetch runtime binaries (only when the vendor check fails)  2) install deps  3) build the installer
REM Installer only - there is no portable target, by design.
cd /d "%~dp0"
node scripts/check-vendor.js >nul 2>&1
if errorlevel 1 call node scripts/fetch-binaries.js
if errorlevel 1 goto :fail
call npm install
if errorlevel 1 goto :fail
call npm run dist
if errorlevel 1 goto :fail
echo.
echo Build finished. Output in the folder set as build.directories.output in package.json
pause
exit /b 0
:fail
echo.
echo BUILD FAILED - see the output above.
pause
exit /b 1
