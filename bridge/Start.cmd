@echo off
setlocal
cd /d "%~dp0.."
node -e "process.exit(Math.sign(Number(process.versions.node.split('.')[0])-20)===-1 ? 1 : 0)" >nul 2>nul
if errorlevel 1 goto missing
echo.
echo Oncilla Agent Desk
echo 1. Desk only, no Ollama (default)
echo 2. Enable local Ollama (only after disabling Ollama cloud features)
echo.
choice /C 12 /N /T 10 /D 1 /M "Choose 1 or 2: "
if errorlevel 3 goto done
if errorlevel 2 goto ollama
if errorlevel 1 goto offline
goto done
:offline
node bridge\server.mjs
goto ended
:ollama
echo Use only a trusted Ollama process at 127.0.0.1:11434.
echo Verify that its log says "Ollama cloud disabled: true".
echo If cloud is not disabled, close this window and use option 1.
node bridge\server.mjs --ollama
goto ended
:missing
echo Node.js 20 or newer must be installed separately.
pause
goto done
:ended
if errorlevel 1 pause
:done
endlocal
