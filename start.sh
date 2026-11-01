#!/usr/bin/env bash
cd "$(dirname "$0")"
[ -d node_modules/fflate ] || npm install
[ -d data/bin ] || node build-data.js || exit 1
node server.js
