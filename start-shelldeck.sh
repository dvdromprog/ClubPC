#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

echo "=================================================="
echo "  ShellDeck — Запуск панели управления клубом"
echo "=================================================="

if ! command -v node >/dev/null 2>&1; then
  echo "[ОШИБКА] Не найден Node.js 20+. Установите Node.js с https://nodejs.org/"
  exit 1
fi

if [ ! -d "node_modules" ]; then
  echo "[1/3] Установка зависимостей..."
  npm install
fi

if [ ! -f "dist/index.html" ] || [ "${1:-}" = "--rebuild" ]; then
  echo "[2/3] Сборка веб-интерфейса..."
  npm run build
fi

export PORT="${PORT:-3000}"
export NODE_ENV=production

LAN_IP=""
if command -v hostname >/dev/null 2>&1; then
  LAN_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
fi

echo "[3/3] Сервер запускается:"
echo "  - Локально:   http://localhost:${PORT}"
if [ -n "${LAN_IP}" ]; then
  echo "  - В сети:     http://${LAN_IP}:${PORT}"
fi

(
  sleep 2
  if command -v xdg-open >/dev/null 2>&1; then
    xdg-open "http://localhost:${PORT}" >/dev/null 2>&1 || true
  elif command -v open >/dev/null 2>&1; then
    open "http://localhost:${PORT}" >/dev/null 2>&1 || true
  fi
) &

exec npx tsx server.ts
