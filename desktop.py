"""Gerrard's Cross-Platform Desktop Launcher (macOS Cocoa/WKWebView & Windows Edge WebView2).

Runs the embedded Starlette/Uvicorn backend + built React frontend on a free localhost port
and opens a native dark-obsidian desktop window with persistent localStorage & SQLite data.
"""

from __future__ import annotations

import multiprocessing
import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser

# Ensure bundled CA certificates work reliably inside frozen macOS/Windows executables
try:
    import certifi

    if getattr(sys, "frozen", False) or not os.environ.get("SSL_CERT_FILE"):
        os.environ["SSL_CERT_FILE"] = certifi.where()
except ImportError:
    pass


def _setup_sys_path() -> None:
    if getattr(sys, "frozen", False):
        base = getattr(sys, "_MEIPASS", os.path.dirname(sys.executable))
        backend_dir = os.path.join(base, "backend")
    else:
        base = os.path.dirname(os.path.abspath(__file__))
        backend_dir = os.path.join(base, "backend")
    for p in (backend_dir, base):
        if p not in sys.path:
            sys.path.insert(0, p)


def _find_free_port(preferred: int = 18720) -> int:
    for port in (preferred, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind(("127.0.0.1", port))
                return int(s.getsockname()[1])
            except OSError:
                continue
    return 18720


def _wait_until_ready(url: str, timeout: float = 15.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.1)
    return False


def main() -> None:
    multiprocessing.freeze_support()
    _setup_sys_path()

    import uvicorn
    import main as backend_main
    import trading

    trading.init_db()
    port = _find_free_port()
    base_url = f"http://127.0.0.1:{port}"

    # Disable Uvicorn default TTY formatter when launched without a console (--windowed / --noconsole)
    config = uvicorn.Config(
        backend_main.app,
        host="127.0.0.1",
        port=port,
        log_level="warning",
        log_config=None if sys.stdout is None else uvicorn.config.LOGGING_CONFIG,
    )
    server = uvicorn.Server(config)
    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    _wait_until_ready(f"{base_url}/api/health", timeout=15.0)

    try:
        import webview

        webview.create_window(
            title="Gerrard's — Multi-Asset Trading Terminal",
            url=base_url,
            width=1440,
            height=900,
            min_size=(1120, 720),
            resizable=True,
            background_color="#040507",
            text_select=False,
        )
        # private_mode=False keeps user Watchlist & Language preferences in localStorage across restarts
        webview.start(private_mode=False)
    except ImportError:
        print(f"pywebview not installed — opening Gerrard's in default browser: {base_url}")
        webbrowser.open(base_url)
        try:
            while server_thread.is_alive():
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
    finally:
        server.should_exit = True
        server_thread.join(timeout=3.0)


if __name__ == "__main__":
    main()
