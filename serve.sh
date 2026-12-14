#!/usr/bin/env bash
# Launch a local static server for the VirtualStage 3D venue.
set -euo pipefail

cd "$(dirname "$0")"
PORT="${1:-8080}"

echo "VirtualStage · 3D Venue"
echo "→ http://localhost:${PORT}/"
echo "按 Ctrl+C 停止服务"

if command -v python3 >/dev/null 2>&1; then
  exec python3 -m http.server "${PORT}"
elif command -v npx >/dev/null 2>&1; then
  exec npx --yes serve -l "${PORT}" .
else
  echo "未找到 python3 或 npx，请自行使用任意静态文件服务器托管本目录。" >&2
  exit 1
fi
