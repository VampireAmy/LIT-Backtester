@echo off
cd /d "%~dp0"
if not exist node_modules\fflate call npm install
node build-data.js
if errorlevel 1 (pause & exit /b 1)
node server.js
pause
