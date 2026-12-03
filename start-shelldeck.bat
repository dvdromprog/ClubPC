@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo ==================================================
echo   ShellDeck — Запуск панели управления клубом
echo ==================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ОШИБКА] Не найден Node.js.
  echo Скачайте и установите Node.js 20+ с https://nodejs.org/
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo [1/3] Установка зависимостей...
  call npm install
  if errorlevel 1 (
    echo [ОШИБКА] Не удалось выполнить npm install.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo [2/3] Сборка веб-интерфейса...
  call npm run build
  if errorlevel 1 (
    echo [ОШИБКА] Ошибка сборки приложения.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
set NODE_ENV=production

for /f "usebackq delims=" %%i in (`powershell -NoProfile -Command "(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike '127.*' -and $_.IPAddress -notlike '169.254.*' -and $_.PrefixOrigin -ne 'WellKnown' } | Select-Object -First 1 -ExpandProperty IPAddress)"`) do set LAN_IP=%%i

echo [3/3] Запуск сервера на порту %PORT%...
echo   - Локально: http://localhost:%PORT%
if not "%LAN_IP%"=="" echo   - В сети клуба: http://%LAN_IP%:%PORT%
echo.
echo Окно браузера откроется автоматически. Не закрывайте это окно, пока работает панель.
echo.

start "" /b powershell -NoProfile -Command "for ($i=0; $i -lt 30; $i++) { try { $r = Invoke-WebRequest -UseBasicParsing -Uri 'http://127.0.0.1:%PORT%' -TimeoutSec 1; Start-Process 'http://localhost:%PORT%'; break } catch { Start-Sleep -Milliseconds 500 } }"

call npx tsx server.ts
pause
