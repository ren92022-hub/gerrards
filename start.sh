#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
PYTHON_BIN="${PYTHON_BIN:-$(command -v python3 || command -v python)}"

if [ -z "${PYTHON_BIN:-}" ]; then
  echo "Error: Python 3 is required. Please install Python 3.10+ first." >&2
  exit 1
fi

echo "Starting Gerrard's Backend API on http://127.0.0.1:8000 ..."
"$PYTHON_BIN" "$ROOT_DIR/backend/main.py" &
BACKEND_PID=$!

cleanup() {
  echo "Shutting down Gerrard's services..."
  kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

if command -v npm >/dev/null 2>&1 && [ -d "$ROOT_DIR/frontend/node_modules" ]; then
  echo "Starting Gerrard's Dev Frontend on http://127.0.0.1:5173 ..."
  cd "$ROOT_DIR/frontend"
  npm run dev
else
  echo "Running Gerrard's standalone on http://127.0.0.1:8000 (press Ctrl+C to stop)..."
  wait "$BACKEND_PID"
fi
