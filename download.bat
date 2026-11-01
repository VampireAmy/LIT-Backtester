@echo off
rem Optional: use an installed browser instead of downloading Chromium, e.g.
rem   set CHROME_PATH=C:\Program Files\BraveSoftware\Brave-Browser\Application\brave.exe
cd /d "%~dp0"
where node >nul 2>nul || (echo Install Node.js first from nodejs.org & pause & exit /b 1)
if not exist node_modules call npm install
if "%CHROME_PATH%"=="" (call npx dukascopy-node --install-browser) else (echo Using browser: %CHROME_PATH%)
node download.js %*
pause
