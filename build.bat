@echo off
chcp 65001 >nul
REM Kamand - Windows build script
REM 1) fetch runtime binaries (only when the vendor check fails)  2) install deps  3) build the installer
REM Installer only - there is no portable target, by design.
REM Output folder: %KAMAND_BUILD_OUTPUT% if set, else E:\Kamand-build\dist_out
REM when drive E: exists, else dist_out in this folder (package.json default).
cd /d "%~dp0"
node scripts/check-vendor.js >nul 2>&1
if errorlevel 1 call node scripts/fetch-binaries.js
if errorlevel 1 goto :fail
call npm install
if errorlevel 1 goto :fail
if not defined KAMAND_BUILD_OUTPUT if exist E:\ set "KAMAND_BUILD_OUTPUT=E:\Kamand-build\dist_out"
if defined KAMAND_BUILD_OUTPUT (
  call npm run dist -- -c.directories.output="%KAMAND_BUILD_OUTPUT%"
) else (
  call npm run dist
)
if errorlevel 1 goto :fail
echo.
if defined KAMAND_BUILD_OUTPUT (
  echo Build finished. Output in %KAMAND_BUILD_OUTPUT%
) else (
  echo Build finished. Output in dist_out
)
pause
exit /b 0
:fail
echo.
echo BUILD FAILED - see the output above.
pause
exit /b 1
