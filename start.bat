@echo off
setlocal
cd /d "%~dp0"

where python >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Python 3.10+ is required. Please install Python from https://www.python.org/downloads/
  pause
  exit /b 1
)

if not exist "frontend\dist\index.html" (
  where npm >nul 2>nul
  if not errorlevel 1 (
    echo Building Gerrard's frontend...
    pushd frontend
    if not exist "node_modules" call npm install
    call npm run build
    popd
  )
)

echo Launching Gerrard's Multi-Asset Trading Terminal...
python desktop.py
if errorlevel 1 (
  echo.
  echo Falling back to standalone web server on http://127.0.0.1:8000 ...
  start "" http://127.0.0.1:8000
  python backend\main.py
)
endlocal
