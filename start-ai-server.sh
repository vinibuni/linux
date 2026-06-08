#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PORT="${PORT:-8787}"
HOST="${HOST:-0.0.0.0}"
GEMINI_MODEL="${GEMINI_MODEL:-gemini-2.5-flash-lite}"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is required. Install Node.js 18 or newer, then run this script again." >&2
  exit 1
fi

if [ -z "${GEMINI_API_KEY:-}" ]; then
  printf "Gemini API Key: "
  IFS= read -r GEMINI_API_KEY
  export GEMINI_API_KEY
fi

export PORT
export HOST
export GEMINI_MODEL

echo "Study Grader AI server"
echo "Local:   http://localhost:${PORT}"
echo "Network: http://<this-linux-pc-ip>:${PORT}"
echo "Model:   ${GEMINI_MODEL}"

node server.js
