@echo off
setlocal

rem ---------------------------------------------------------------------------
rem Pagekin - development launcher
rem
rem Runs vite directly through node. pnpm is not installed on this machine and
rem npx would fetch it from the network on every launch.
rem vite-plugin-electron opens the Electron window once the dev server is up.
rem
rem Closing this window quits the app. Keep it open to see errors.
rem ---------------------------------------------------------------------------

cd /d "%~dp0"

title Pagekin (dev)

where node >nul 2>nul
if errorlevel 1 goto no_node

if not exist "node_modules\vite\bin\vite.js" goto no_deps

rem First launch compiles the Windows safe-file-system helper. It is skipped
rem when the .exe is already newer than the .cs source.
node "scripts\build-windows-safe-file-system.mjs"
if errorlevel 1 goto build_failed

echo.
echo   Starting Pagekin (dev)...
echo   Hot reload is on. Close this window to quit.
echo.

node "node_modules\vite\bin\vite.js"

if errorlevel 1 goto crashed
goto end

:no_node
echo [ERROR] node was not found on PATH.
pause
exit /b 1

:no_deps
echo [ERROR] Dependencies are missing. Run npm install or pnpm install here first.
pause
exit /b 1

:build_failed
echo [ERROR] Building the safe-file-system helper failed. See the output above.
pause
exit /b 1

:crashed
echo.
echo [Crashed] The app exited with an error. See the output above.
pause
exit /b 1

:end
endlocal
