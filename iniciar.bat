@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title Vagnora ERP / MRP

set "NODE_BIN="
if exist "%~dp0runtime\node.exe" set "NODE_BIN=%~dp0runtime\node.exe"
if not defined NODE_BIN if exist "%~dp0node.exe" set "NODE_BIN=%~dp0node.exe"
if not defined NODE_BIN (
  where node >nul 2>nul
  if !errorlevel!==0 set "NODE_BIN=node"
)

if not defined NODE_BIN (
  echo [ERROR] No se encontro Node.js 22+ ni un binario portable en .\runtime\node.exe
  echo Descarga Node.js 22+ LTS desde https://nodejs.org/ o coloca node.exe junto a este script.
  pause
  exit /b 1
)

if not defined PORT set "PORT=3000"
set "APP_URL=http://localhost:%PORT%"

echo Iniciando Vagnora ERP en %APP_URL% ...
start "" cmd /c "timeout /t 2 /nobreak >nul & start "" "%APP_URL%""
"%NODE_BIN%" "%~dp0server.js"

if errorlevel 1 (
  echo.
  echo [ERROR] El servidor se detuvo con codigo %errorlevel%.
  pause
)
endlocal
