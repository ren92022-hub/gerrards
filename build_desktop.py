"""Cross-platform desktop packager for Gerrard's (macOS .app/.dmg & Windows .exe).

Used both locally and inside GitHub Actions (.github/workflows/release.yml).
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import subprocess
import sys

ROOT = os.path.dirname(os.path.abspath(__file__))
FRONTEND_DIR = os.path.join(ROOT, "frontend")
FRONTEND_DIST = os.path.join(FRONTEND_DIR, "dist")
BACKEND_DIR = os.path.join(ROOT, "backend")
SKILLS_DIR = os.path.join(ROOT, "skills")
ASSETS_DIR = os.path.join(ROOT, "assets")


def run(cmd: list[str], cwd: str | None = None) -> None:
    print(f">>> {' '.join(cmd)}")
    subprocess.run(cmd, cwd=cwd or ROOT, check=True)


def build_frontend() -> None:
    npm = "npm.cmd" if sys.platform == "win32" else "npm"
    if not os.path.isdir(os.path.join(FRONTEND_DIR, "node_modules")):
        run([npm, "ci"], cwd=FRONTEND_DIR)
    run([npm, "run", "build"], cwd=FRONTEND_DIR)
    if not os.path.isfile(os.path.join(FRONTEND_DIST, "index.html")):
        raise RuntimeError("frontend/dist/index.html missing after build")


def build_desktop(skip_frontend: bool = False, create_dmg: bool = True) -> None:
    if not skip_frontend:
        build_frontend()

    sep = ";" if sys.platform == "win32" else ":"
    is_mac = sys.platform == "darwin"
    is_win = sys.platform == "win32"

    cmd = [
        sys.executable,
        "-m",
        "PyInstaller",
        "--noconfirm",
        "--clean",
        "--windowed",
        "--name",
        "Gerrards",
        "--paths",
        BACKEND_DIR,
        "--add-data",
        f"{FRONTEND_DIST}{sep}frontend_dist",
        "--add-data",
        f"{SKILLS_DIR}{sep}skills",
        "--add-data",
        f"{os.path.join(ROOT, 'LICENSE')}{sep}.",
        "--add-data",
        f"{os.path.join(ROOT, 'THIRD_PARTY_NOTICES.md')}{sep}.",
        "--collect-data",
        "certifi",
        "--hidden-import",
        "main",
        "--hidden-import",
        "market_data",
        "--hidden-import",
        "trading",
        "--hidden-import",
        "options_engine",
        "--hidden-import",
        "profiles",
        "--hidden-import",
        "etf_catalog",
        "--hidden-import",
        "news_service",
        "--hidden-import",
        "market_analysis",
        "--hidden-import",
        "quant_backtest",
        "--hidden-import",
        "portfolio_risk",
        "--hidden-import",
        "broker_adapter",
        "--hidden-import",
        "skills_runtime",
        "--hidden-import",
        "ai_agent",
        "--hidden-import",
        "uvicorn.logging",
        "--hidden-import",
        "uvicorn.loops",
        "--hidden-import",
        "uvicorn.loops.auto",
        "--hidden-import",
        "uvicorn.protocols",
        "--hidden-import",
        "uvicorn.protocols.http",
        "--hidden-import",
        "uvicorn.protocols.http.auto",
        "--hidden-import",
        "uvicorn.protocols.websockets",
        "--hidden-import",
        "uvicorn.protocols.websockets.auto",
        "--hidden-import",
        "uvicorn.lifespan",
        "--hidden-import",
        "uvicorn.lifespan.on",
        "--hidden-import",
        "starlette.staticfiles",
        "--hidden-import",
        "httpx",
        "--hidden-import",
        "httpcore",
        "--hidden-import",
        "anyio",
        "--hidden-import",
        "certifi",
        "--hidden-import",
        "webview",
    ]

    if is_mac:
        icon_icns = os.path.join(ASSETS_DIR, "icon.icns")
        if os.path.isfile(icon_icns):
            cmd.extend(["--icon", icon_icns])
        cmd.extend(["--osx-bundle-identifier", "com.gerrards.terminal"])
        # macOS .app bundles work best with --onedir (instant launch, standard .app structure)
        cmd.append("--onedir")
    elif is_win:
        icon_ico = os.path.join(ASSETS_DIR, "icon.ico")
        if os.path.isfile(icon_ico):
            cmd.extend(["--icon", icon_ico])
        # Windows portable single-file executable
        cmd.append("--onefile")
    else:
        cmd.append("--onefile")

    cmd.append(os.path.join(ROOT, "desktop.py"))
    run(cmd)

    # Package macOS .app into a clean drag-to-Applications .dmg image
    if is_mac and create_dmg:
        app_path = os.path.join(ROOT, "dist", "Gerrards.app")
        arch = "arm64" if platform.machine().lower() in ("arm64", "aarch64") else "x64"
        dmg_name = f"Gerrards-macOS-{arch}.dmg"
        dmg_path = os.path.join(ROOT, "dist", dmg_name)
        staging = os.path.join(ROOT, "build", "dmg_staging")
        if os.path.exists(staging):
            shutil.rmtree(staging)
        os.makedirs(staging, exist_ok=True)
        shutil.copytree(app_path, os.path.join(staging, "Gerrards.app"), symlinks=True)
        os.symlink("/Applications", os.path.join(staging, "Applications"))
        if os.path.exists(dmg_path):
            os.remove(dmg_path)
        run(
            [
                "hdiutil",
                "create",
                "-volname",
                "Gerrard's Terminal",
                "-srcfolder",
                staging,
                "-ov",
                "-format",
                "UDZO",
                dmg_path,
            ]
        )
        print(f"Created macOS installer: {dmg_path}")
    elif is_win:
        src_exe = os.path.join(ROOT, "dist", "Gerrards.exe")
        dst_exe = os.path.join(ROOT, "dist", "Gerrards-Windows-x64.exe")
        if os.path.isfile(src_exe):
            shutil.copy2(src_exe, dst_exe)
            print(f"Created Windows executable: {dst_exe}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Build Gerrard's Desktop Application")
    parser.add_argument("--skip-frontend", action="store_true", help="Skip npm run build")
    parser.add_argument("--no-dmg", action="store_true", help="Skip creating macOS .dmg")
    args = parser.parse_args()
    build_desktop(skip_frontend=args.skip_frontend, create_dmg=not args.no_dmg)
