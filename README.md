# Gerrard's — Multi-Asset Market Terminal, Quant Lab & AI Skills Platform

<p align="center">
  <img src="assets/icon.png" alt="Gerrard's Gs Monogram" width="96" />
</p>

<p align="center">
  <strong>Zero-API-Key, Cross-Platform (macOS & Windows) Financial Terminal, Quant Backtester, Portfolio Risk Engine & Open Agent Skills Workbench</strong><br/>
  US Equities & ETFs · 24/7 Crypto (100ms Live WS) · Global Futures · 12 Global Indices · Spot & 150x Perpetuals · Black-Scholes Options · Zero-Lookahead Backtesting · VaR/CVaR Stress Tests · BYOK AI Copilot (`SKILL.md`) · Optional Alpaca Paper Broker
</p>

<p align="center">
  <a href="#download-desktop-app-macos--windows">Download Desktop App</a> ·
  <a href="#core-features">Core Features</a> ·
  <a href="#open-skills-byok-ai-copilot">AI Skills & BYOK</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#testing--verification">Testing</a> ·
  <a href="#中文简介">中文简介</a>
</p>

---

## Download Desktop App (macOS & Windows)

Prebuilt native desktop apps are automatically compiled via GitHub Actions on every release — **no Python, Node.js, or mandatory API keys required**. Each user's `$200,000` paper-trading ledger, custom skills, and optional local keys stay private on their own device:

| Platform | Architecture | Installer (GitHub Releases) | Local Data Directory |
| :--- | :--- | :--- | :--- |
| **macOS** | Apple Silicon (M1/M2/M3/M4) | `Gerrards-macOS-arm64.dmg` | `~/Library/Application Support/Gerrards/` |
| **macOS** | Intel (x86_64) | `Gerrards-macOS-x64.dmg` | `~/Library/Application Support/Gerrards/` |
| **Windows** | Windows 10 / 11 (64-bit) | `Gerrards-Windows-x64.exe` | `%APPDATA%\Gerrards\` |

> **First-Launch Note (Unsigned Open-Source Builds):**
> - **macOS**: Drag `Gerrards.app` into `Applications`, then right-click → **Open** once (or approve in *System Settings → Privacy & Security*).
> - **Windows**: Uses native Microsoft Edge WebView2 (pre-installed on Windows 10/11). If SmartScreen prompts, click **More info → Run anyway**.

---

## Core Features

### 1. Multi-Asset Market Terminal & Full Historical K-Lines
- **12 Paginated Global Indices** (`S&P 500`, `NASDAQ`, `DOW 30`, `FTSE 100`, `HANG SENG`, `SSE`, `Nikkei 225`, `KOSPI`, `DAX`, `CAC 40`, `EURO STOXX 50`, `NASDAQ 100`) with intraday sparklines and `←` / `→` paging.
- **Full-History K-Lines from IPO / Listing**: Daily (`24h`) & Weekly (`ALL`) load 100% of historical bars (e.g., `AAPL` since 1980, `NVDA` since 1999, `XAUUSD` since 2000, `^GSPC` since 1970, `BTCUSDT` since 2017) with seamless left-drag backward pagination on intraday crypto bars and 100ms live WebSocket streaming (`data-stream.binance.vision`).
- **Dedicated ETF / Index Fund Composition View**: Major ETFs (`QQQ`, `SPY`, `VOO`, `IVV`, `DIA`, `VTI`, `IWM`, `SMH`, `SOXX`, `XLK`, `ARKK`, `SCHD`, `GLD`, `SLV`, `TLT`, `IBIT`) display issuer, tracked benchmark, expense ratio, and clickable Top Holdings breakdown bars instead of corporate company fields.
- **Metadata-Only Public RSS News & Direct Platform Links (`N`)**: Live headlines from public RSS feeds (title, publisher, timestamp, and canonical outbound URL only — zero article scraping) plus one-click direct links to Yahoo Finance, Google News, Reuters, Bloomberg, CNBC, SEC EDGAR filings, CoinDesk, and CoinMarketCap.
- **Multi-Chart Comparison**: Compare up to 8 assets simultaneously with synchronized crosshairs, `0%`-based Normalized Return Overlay, and a live Pearson Correlation Matrix.
- **5-Language Internationalization**: English, 简体中文, Español, 日本語, and Ελληνικά.

### 2. Derivatives Paper Trading Hub & Pluggable Broker Adapter
- **Spot (1x)**, **Perpetual Futures (1x–150x)** (Long/Short Hedge Mode, Isolated/Cross margin, Market / Limit / Trigger / Trailing Stop, TP/SL, auto-liquidation), **Grid & DCA Bots**, and **Simulated DeFi Yield Models**.
- **Full-Market Black-Scholes-Merton Options Chain**: Live pricing, volatility smile/skew, exact European Put-Call Parity, 6 expirations (`1D`–`90D`), Greeks (Δ, Γ, Θ, ν), expiration payoff diagram, Buy & Write (Reg-T collateral margin), and full-market underlying search.
- **Pluggable Broker Adapter (`Local Paper` + Optional `Alpaca Paper`)**: Zero-config local SQLite execution by default, with an optional Settings toggle to plug in a free **Alpaca Paper API** key (`paper-api.alpaca.markets` only — hard-blocked from live trading URLs) for sandbox US equities execution.

### 3. Quant Backtest Lab & Portfolio Risk Engine (`Q`)
- **Zero-Lookahead Event-Driven Backtester**: Signals evaluated at bar $t$ close execute strictly at bar $t+1$ open with configurable commission & slippage bps.
- **6 Parameterized Strategies + Multi-Strategy Diffing**: `sma_cross`, `rsi_mean_reversion`, `bollinger_breakout`, `macd_momentum`, `donchian_trend`, and `dca_periodic`, with interactive Equity vs Buy & Hold + Underwater Drawdown charts, trade trace ledger, and one-click Sharpe-ranked comparison diffs.
- **Institutional Portfolio Risk & Attribution**: Live Gross/Net Exposure, Leverage Ratio, HHI Concentration, aggregated **Net Greeks** (`Total Dollar Δ`, `Opt Δ/Γ/ν/Θ`), **Historical & Parametric 1D/10D VaR & CVaR (95%/99%)**, equity Sharpe/Sortino, and an **8-scenario Non-Linear Stress-Testing Matrix** (`-20%` to `+20%` spot shocks + `±25%` IV shocks with full Black-Scholes option repricing).

---

## Open Skills & BYOK AI Copilot (`A` / `⌘J`)

Press **`A`** or **`⌘J` / `Ctrl+J`** (or click **AI** in the header) from any page to open the collapsible **Right-Side AI Quant Copilot Drawer**:

- **Bring Your Own Key (BYOK) — Stored Strictly Locally**: Plug in your own API key for **OpenAI**, **DeepSeek**, **Anthropic Claude**, **Google Gemini**, **OpenRouter**, **Ollama (Local Free)**, or any custom OpenAI-compatible endpoint. Keys are saved solely in your local SQLite database and masked when returned to the UI.
- **Zero-Key Local Slash Commands**: Even without an AI API key, run deterministic local skills directly inside the drawer: `/analyze QQQ`, `/news NVDA`, `/market`, `/backtest NVDA sma_cross`, `/compare BTCUSDT`, `/risk`, `/options NVDA`.
- **Portable Open `SKILL.md` Runtime**: Quant engines and full-platform research workflows are exposed as standardized `skills/*/SKILL.md` packages (YAML frontmatter + strict operational guards & deterministic tool bindings), compatible with open `SKILL.md` conventions such as [`janestreet/agent_skills`](https://github.com/janestreet/agent_skills):
  - `skills/market-equity-analyst/SKILL.md` — Platform-wide orientation + 6-pillar Stock / ETF / Crypto / Macro research (profile/holdings, multi-indicator technicals, public RSS news, IV)
  - `skills/quant-backtest/SKILL.md` — Zero-lookahead backtesting & multi-strategy evaluation
  - `skills/portfolio-risk/SKILL.md` — VaR/CVaR audit, Net Greeks & stress-test hedging
  - `skills/options-analytics/SKILL.md` — Options chain decomposition & IV skew analysis
  - `skills/paper-execution/SKILL.md` — Risk-gated execution (disabled by default via safety switch + notional cap)
  - `skills/quant-socratic-tutor/SKILL.md` — Socratic quantitative finance drill coach with ASCII 0–5 mastery map and live market drills
- **Custom Skill Import**: Toggle any skill on/off, inspect its `SKILL.md` protocol, or import third-party `SKILL.md` files straight from the **Skills** tab.

---

## Architecture

```mermaid
flowchart LR
  subgraph UI["React + TypeScript Desktop UI (pywebview / Web)"]
    Terminal["Market Portal / K-Line / Options / Sim Hub"]
    QuantUI["Quant Backtest & Risk Lab (Q)"]
    Copilot["Right-Side BYOK AI Copilot & Skills Drawer (A / ⌘J)"]
  end

  subgraph Core["Local Python ASGI Backend (Starlette + Uvicorn)"]
    MD["Market Data Aggregator\n(Yahoo Finance + Binance Vision WS/REST)"]
    BT["quant_backtest.py\n(Zero-Lookahead Engine)"]
    RISK["portfolio_risk.py\n(VaR/CVaR + BS Stress Tests)"]
    OPT["options_engine.py\n(Black-Scholes-Merton)"]
    BROKER["broker_adapter.py\n(Local SQLite | Alpaca Paper)"]
    SKILLS["skills_runtime.py + ai_agent.py\n(SKILL.md Loader + Multi-Provider Tool Loop)"]
  end

  UI --> Core
  SKILLS --> BT
  SKILLS --> RISK
  SKILLS --> OPT
  SKILLS --> BROKER
  BT --> MD
  RISK --> OPT
  RISK --> BROKER
```

---

## Keyboard Shortcuts

Press **`?`** anywhere to view the interactive shortcuts cheatsheet:

| Shortcut | Scope | Action |
| :--- | :--- | :--- |
| `Esc` | Global | Close drawer / popover / modal, blur input, or exit current view |
| `/` or `⌘K` / `Ctrl+K` | Global | Focus global symbol search |
| `A` or `⌘J` / `Ctrl+J` | Global | Toggle Right-Side AI Quant Copilot & Skills drawer |
| `Q` | Global | Open Quant Backtest & Portfolio Risk Lab |
| `M` / `P` | Global | Open Multi-Chart Comparison / Toggle Paper Trading Mode |
| `1` – `6` / `F` / `W` / `I` / `O` | Trading Page | Timeframes / Fit All / Watchlist ★ / Profile / Options Chain |
| `←` / `→` | Portal | Flip Global Indices Page 1 ↔ Page 2 |

---

## Quick Start & Testing

### Run Desktop App from Source
```bash
cd frontend && npm ci && npm run build && cd ..
pip install -r requirements-desktop.txt
python desktop.py
```

### Build Native Installer Locally
```bash
# macOS -> dist/Gerrards-macOS-<arch>.dmg | Windows -> dist/Gerrards-Windows-x64.exe
python build_desktop.py
```

### Testing & Verification
Automated tests run via GitHub Actions across Ubuntu, macOS, and Windows and include randomized property-based financial invariants (Black-Scholes Put-Call Parity, zero-lookahead backtest invariance, VaR ≤ CVaR monotonicity, non-linear option convexity, `SKILL.md` runtime security, and safety-switch enforcement):

```bash
pip install -r backend/requirements.txt pytest
python -m pytest backend/tests -v
```

---

## 中文简介

**Gerrard's** 是一款开源、跨平台（同时支持 **macOS Apple Silicon / Intel** 与 **Windows 64 位**）的暗黑风格多资产行情终端、本地量化实验室与开放 AI Skills 工作台：

- **全资产实时行情与全历史 K 线**：美股 & ETF、加密货币（Binance 100ms 实时 WebSocket）、全球期货、12 大全球指数，全历史 K 线直达上市首日并支持左滑无限加载。
- **全衍生品模拟盘 & 可选 Alpaca Paper 适配器**：1x 现货、1x–150x 永续合约、全市场搜索 Black-Scholes 期权链、网格/定投机器人、DeFi 金库；默认零配置本地 SQLite 模拟盘（初始 \$200,000），也可在设置页选填免费 **Alpaca Paper API Key** 切换至美股官方沙盒撮合。
- **本地量化回测实验室 & 组合风控引擎（`Q`）**：零未来函数事件驱动回测（6 大经典策略 + 一键多策略对比 Diff + 净值/回撤图 + 交易轨迹）、组合净 Greeks、Historical/Parametric VaR & CVaR、8 情景非线性压力测试。
- **右侧自带密钥（BYOK）AI 助手 & 开放 `SKILL.md` 技能系统（`A` / `⌘J`）**：本地量化与风控引擎全部封装为标准 `SKILL.md` 技能（兼容 `janestreet/agent_skills` 等开放规范，支持自定义导入与开关）；填入自己的 OpenAI / DeepSeek / Claude / Gemini / Ollama API Key 即可让 AI 自动调用本地量化工具，不填 Key 也能通过 `/backtest`、`/compare`、`/risk`、`/options` 零成本直跑。

## Data Sources, Attribution & Legal Disclaimer

- **Non-Commercial & Educational Use**: Gerrard's is released under the [MIT License](LICENSE) strictly for personal research, software engineering, and educational paper-trading simulation. Nothing in this application constitutes financial, legal, or investment advice.
- **Third-Party Open-Source Attribution**: Full open-source library licenses and copyright notices — including Apache-2.0 attribution for TradingView `lightweight-charts`, BSD-3, MPL-2.0, ISC, and MIT components — are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and bundled inside packaged releases.
- **Public Market Data & RSS News Compliance**: Quotes and historical K-lines are fetched locally by each user's own client from public endpoints (`data-api.binance.vision` / `data-stream.binance.vision` and Yahoo Finance public chart endpoints) with zero centralized data resale. Public RSS news displays headline metadata, publisher attribution, and canonical outbound URLs only — no full-text scraping or paywall bypassing. Users are responsible for complying with the Terms of Service of any third-party market data, RSS, broker sandbox (e.g., Alpaca Paper API), or AI API provider they configure.
- **No Affiliation**: Gerrard's is an independent open-source project and is not affiliated with, endorsed by, or sponsored by any exchange, broker, ETF issuer, news publisher, financial firm, or AI provider. All trademarks belong to their respective owners.

## License
[MIT License](LICENSE) · See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for third-party open-source attributions.
