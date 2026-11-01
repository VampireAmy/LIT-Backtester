@echo off
cd /d "%~dp0"
if not exist node_modules\fflate call npm install
if not exist data\bin node build-data.js
node server.js
pause
