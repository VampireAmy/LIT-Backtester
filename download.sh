#!/usr/bin/env bash
# Optional: use Brave instead of downloading Chromium:  CHROME_PATH=$(which brave) bash download.sh
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js first (nodejs.org, or: sudo pacman -S nodejs npm)"; exit 1; }
[ -d node_modules ] || npm install
if [ -z "$CHROME_PATH" ]; then npx dukascopy-node --install-browser || true; else echo "Using browser: $CHROME_PATH"; fi
node download.js "$@"
