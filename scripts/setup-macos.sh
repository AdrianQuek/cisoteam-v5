#!/usr/bin/env bash
set -euo pipefail

# CISOTeam v4.0 — Apple Silicon macOS Setup Script
ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT_DIR"

echo "[CISOTeam] Checking Apple Silicon / Node / pnpm toolchain..."
if ! command -v node >/dev/null 2>&1; then
  if command -v brew >/dev/null 2>&1; then
    echo "[CISOTeam] Installing Node 22 via Homebrew..."
    brew install node@22
  else
    echo "[CISOTeam] Please install Homebrew and Node.js >= 22."
    exit 1
  fi
fi

if ! command -v pnpm >/dev/null 2>&1; then
  corepack enable || npm install -g pnpm
fi

if [ ! -f .env ]; then
  cp .env.example .env
  echo "[CISOTeam] Created .env from .env.example"
elif grep -q '^OMLX_DISPLAY_NAME=Qwen 3.8 Flash Next$' .env; then
  sed -i.bak 's/^OMLX_DISPLAY_NAME=Qwen 3.8 Flash Next$/OMLX_DISPLAY_NAME="Qwen 3.8 Flash Next"/' .env && rm -f .env.bak
fi

echo "[CISOTeam] Installing workspace dependencies..."
pnpm install

echo "[CISOTeam] Building shared, API, and web packages..."
pnpm build

echo "[CISOTeam] Running SQLite migrations and clean-install synthetic seed..."
pnpm db:migrate
pnpm db:seed

echo "[CISOTeam] Setup complete. Run ./scripts/dev-macos.sh or ./scripts/start-macos.sh"
