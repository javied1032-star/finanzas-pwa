@echo off
echo Iniciando MisFinanzas PWA...
start http://localhost:3000
node "%~dp0server.js"
pause
