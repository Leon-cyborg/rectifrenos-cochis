@echo off
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo Se necesita Node.js para abrir la aplicacion.
  pause
  exit /b 1
)
node server.cjs --open
if errorlevel 1 pause
