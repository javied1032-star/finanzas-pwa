@echo off
echo Iniciando MisFinanzas en este computador...
start http://localhost:3000
node "%~dp0server.js"
pause
