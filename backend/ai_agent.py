"""BYOK Multi-Provider AI Quant Copilot & Deterministic Tool-Calling Agent for Gerrard's.

Supports OpenAI, DeepSeek, Anthropic Claude, Google Gemini, OpenRouter, local Ollama,
and any custom OpenAI-compatible endpoint via pure `httpx` (zero heavy LLM SDK bloat).
All quantitative calculations, backtests, Greeks, VaR/CVaR, and order executions run
deterministically inside Gerrard's local backend engines.
"""

from __future__ import annotations

import asyncio
import json
import time
from typing import Any, Dict, List, Optional, Tuple

import httpx

import broker_adapter
import market_analysis
import market_data
import news_service
import options_engine
import portfolio_risk
import quant_backtest
import skills_runtime
import trading

TOOL_SPECS: List[Dict[str, Any]] = [
    {
        "name": "get_live_quote",
        "description": "Fetch live quote (price, 24h change %, high/low, volume, trading hours) for any US stock/ETF, crypto pair (e.g. BTCUSDT), futures (e.g. XAUUSD), or index.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string", "description": "Ticker symbol, e.g. NVDA, AAPL, BTCUSDT, XAUUSD"},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_klines_summary",
        "description": "Fetch historical OHLCV K-line coverage and summary statistics (bar count, date range, min/max, cumulative return) for a symbol and interval.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "interval": {
                    "type": "string",
                    "enum": ["15m", "60m", "4h", "12h", "24h", "ALL"],
                    "description": "Candle interval (default 24h for full daily history)",
                },
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "run_quant_backtest",
        "description": "Run a zero-lookahead historical strategy backtest on full K-lines and return institutional KPIs (CAGR, Sharpe, Sortino, Calmar, Max Drawdown, Win Rate, Profit Factor, Buy & Hold comparison, recent trades).",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string", "description": "Underlying symbol, e.g. NVDA, BTCUSDT, SPY, XAUUSD"},
                "strategy": {
                    "type": "string",
                    "enum": [
                        "sma_cross",
                        "rsi_mean_reversion",
                        "bollinger_breakout",
                        "macd_momentum",
                        "donchian_trend",
                        "dca_periodic",
                    ],
                },
                "interval": {
                    "type": "string",
                    "enum": ["60m", "4h", "24h", "ALL"],
                    "description": "Bar interval (default 24h daily)",
                },
                "params": {
                    "type": "object",
                    "description": "Optional strategy parameters (e.g. {fast_period: 20, slow_period: 60})",
                },
                "initial_capital": {"type": "number", "description": "Starting capital in USD (default 100000)"},
                "commission_bps": {"type": "number", "description": "Commission in basis points (default 5)"},
                "slippage_bps": {"type": "number", "description": "Slippage in basis points (default 2)"},
            },
            "required": ["symbol", "strategy"],
        },
    },
    {
        "name": "compare_quant_strategies",
        "description": "Run all 6 built-in quantitative strategies on the same symbol and historical bars, ranked by Sharpe ratio with structured KPI diffs against the best strategy.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "interval": {"type": "string", "enum": ["60m", "4h", "24h", "ALL"]},
                "initial_capital": {"type": "number"},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_options_chain_summary",
        "description": "Compute Black-Scholes-Merton options chain around ATM strikes (Calls & Puts with mark price, IV, Delta, Gamma, Vega, Theta) for a stock, crypto, or futures symbol.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "expiry": {"type": "string", "description": "Optional expiry bucket label (1D, 3D, 7D, 14D, 30D, 90D) or YYYY-MM-DD"},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_portfolio_summary",
        "description": "Inspect the user's current simulated paper account equity, cash, spot holdings, leveraged perpetual positions, open option contracts, active bots, and open orders.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "run_portfolio_risk_audit",
        "description": "Run an institutional risk audit on the user's live simulated portfolio: gross/net exposure, HHI concentration, aggregated Net Greeks, Historical/Parametric 1D & 10D VaR & CVaR (95%/99%), equity Sharpe, and non-linear stress tests (-20% to +20% + IV shocks).",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "place_paper_order",
        "description": "Submit a paper trade order (Spot or Perpetual) ONLY when explicitly instructed by the user and enabled by the user's AI Trading safety toggle.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "market_type": {"type": "string", "enum": ["SPOT", "PERP"]},
                "side": {"type": "string", "enum": ["BUY", "SELL", "LONG", "SHORT"]},
                "quantity": {"type": "number"},
                "order_type": {"type": "string", "enum": ["MARKET", "LIMIT"]},
                "limit_price": {"type": "number"},
                "leverage": {"type": "integer", "description": "Perp leverage (1-150, default 1)"},
                "take_profit": {"type": "number"},
                "stop_loss": {"type": "number"},
            },
            "required": ["symbol", "market_type", "side", "quantity"],
        },
    },
    {
        "name": "get_asset_profile",
        "description": "Retrieve full profile for any stock, ETF/index fund, crypto, or future. For stocks returns business description, sector, market cap, P/E, dividend; for ETFs (QQQ, SPY, VOO, SMH, GLD, TLT, IBIT, etc.) returns issuer, benchmark, expense ratio, and Top Holdings weights.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string", "description": "Ticker symbol, e.g. NVDA, QQQ, SPY, BTCUSDT, XAUUSD"},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_technical_analysis",
        "description": "Compute deterministic multi-indicator technical analysis from historical K-lines: MA5/20/50/200, Golden/Death Cross, RSI(14), MACD, Bollinger Bands %B, ATR(14), 30D annualized realized vol, 52W High/Low distance, support/resistance, and trailing returns.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "interval": {"type": "string", "enum": ["60m", "4h", "24h", "ALL"]},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_asset_news",
        "description": "Fetch live public RSS news headlines (metadata only: title, publisher, timestamp, original URL) plus direct links to Yahoo Finance, Google News, Reuters, Bloomberg, CNBC, SEC EDGAR, or CoinDesk.",
        "parameters": {
            "type": "object",
            "properties": {
                "symbol": {"type": "string"},
                "limit": {"type": "integer", "description": "Max headlines (default 8)"},
            },
            "required": ["symbol"],
        },
    },
    {
        "name": "get_market_overview",
        "description": "Fetch live global macro & cross-market overview: 12 global benchmark indices (S&P 500, NASDAQ, DOW, FTSE, HSI, SSE, Nikkei, KOSPI, DAX, CAC 40, STOXX 50, NDX) plus top gainers/losers across US Equities, Crypto, and Futures.",
        "parameters": {"type": "object", "properties": {}},
    },
    {
        "name": "read_skill_manual",
        "description": "Read the full SKILL.md instructions for a specific loaded skill by ID.",
        "parameters": {
            "type": "object",
            "properties": {"skill_id": {"type": "string"}},
            "required": ["skill_id"],
        },
    },
]


async def _fetch_live_portfolio_snapshot() -> Dict[str, Any]:
    tracked = trading.get_tracked_symbols()
    price_map: Dict[str, float] = {}
    if tracked:
        quotes = await market_data.get_batch_quotes(tracked, include_sparkline=False)
        for q in quotes:
            if q.get("price"):
                price_map[q["symbol"]] = float(q["price"])
    return trading.get_portfolio_snapshot(price_map)


async def compute_live_portfolio_risk() -> Dict[str, Any]:
    pf = await _fetch_live_portfolio_snapshot()
    held_syms: List[str] = []
    for sp in pf.get("spot_positions") or []:
        held_syms.append(sp["symbol"])
    for p in pf.get("positions") or []:
        held_syms.append(p["symbol"])
    for op in pf.get("option_positions") or []:
        held_syms.append(op["underlying"])
    unique_syms = sorted(set(held_syms))[:10]

    hist_map: Dict[str, List[Dict[str, Any]]] = {}
    if unique_syms:
        tasks = [market_data.get_klines(sym, "24h") for sym in unique_syms]
        results = await asyncio.gather(*tasks, return_exceptions=True)
        for sym, res in zip(unique_syms, results):
            if isinstance(res, dict) and res.get("candles"):
                hist_map[sym] = res["candles"]

    return portfolio_risk.analyze_portfolio_risk(pf, hist_map)


async def execute_tool(name: str, args: Dict[str, Any]) -> Dict[str, Any]:
    """Execute one deterministic local Gerrard's quant/trading tool."""
    args = args or {}
    if name == "get_live_quote":
        sym = str(args.get("symbol", "")).strip()
        q = await market_data.get_quote(sym, include_sparkline=False)
        return {
            "symbol": q["symbol"],
            "name": q.get("name", q["symbol"]),
            "asset_type": q.get("asset_type"),
            "price": q["price"],
            "change_pct": q.get("change_pct"),
            "high_24h": q.get("high_24h"),
            "low_24h": q.get("low_24h"),
            "volume_24h": q.get("volume_24h"),
            "source": q.get("source"),
        }

    if name == "get_klines_summary":
        sym = str(args.get("symbol", "")).strip()
        interval = str(args.get("interval") or "24h")
        data = await market_data.get_klines(sym, interval)
        candles = data.get("candles") or []
        if not candles:
            return {"symbol": sym.upper(), "interval": interval, "bars": 0}
        closes = [float(c["close"]) for c in candles]
        ret = (closes[-1] / closes[0] - 1.0) * 100.0 if closes[0] > 0 else 0.0
        return {
            "symbol": data["symbol"],
            "interval": interval,
            "asset_type": data.get("asset_type"),
            "bars": len(candles),
            "earliest_time": candles[0]["time"],
            "latest_time": candles[-1]["time"],
            "first_close": round(closes[0], 6),
            "last_close": round(closes[-1], 6),
            "period_high": round(max(float(c["high"]) for c in candles), 6),
            "period_low": round(min(float(c["low"]) for c in candles), 6),
            "cumulative_return_pct": round(ret, 2),
        }

    if name == "run_quant_backtest":
        sym = str(args.get("symbol", "NVDA")).strip()
        strategy = str(args.get("strategy", "sma_cross")).strip()
        interval = str(args.get("interval") or "24h")
        kdata = await market_data.get_klines(sym, interval)
        res = quant_backtest.run_backtest(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            strategy=strategy,
            params=args.get("params") or {},
            initial_capital=float(args.get("initial_capital") or 100000.0),
            commission_bps=float(args.get("commission_bps") if args.get("commission_bps") is not None else 5.0),
            slippage_bps=float(args.get("slippage_bps") if args.get("slippage_bps") is not None else 2.0),
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
        )
        # Keep tool return compact for LLM token efficiency while keeping recent trades & summary curve
        return {
            "symbol": res["symbol"],
            "interval": res["interval"],
            "strategy": res["strategy"],
            "params": res["params"],
            "bars_analyzed": res["bars_analyzed"],
            "start_time": res["start_time"],
            "end_time": res["end_time"],
            "execution_ms": res["execution_ms"],
            "metrics": res["metrics"],
            "recent_trades": res["trades"][-8:],
        }

    if name == "compare_quant_strategies":
        sym = str(args.get("symbol", "NVDA")).strip()
        interval = str(args.get("interval") or "24h")
        kdata = await market_data.get_klines(sym, interval)
        return quant_backtest.compare_strategies(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            initial_capital=float(args.get("initial_capital") or 100000.0),
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
        )

    if name == "get_options_chain_summary":
        sym = str(args.get("symbol", "NVDA")).strip()
        quote = await market_data.get_quote(sym, include_sparkline=False)
        if quote.get("asset_type") == "index":
            raise ValueError("Indices are view-only and do not support options trading. Use an ETF like SPY or QQQ.")
        exp_req = str(args.get("expiry") or "").strip().upper()
        exp_date: Optional[str] = None
        if exp_req:
            exps = options_engine.generate_expirations()
            match = next((e for e in exps if e["code"].upper() == exp_req or e["expiry_date"] == exp_req), None)
            exp_date = match["expiry_date"] if match else exp_req
        chain = options_engine.build_options_chain(
            symbol=quote["symbol"],
            asset_type=quote["asset_type"],
            spot=float(quote["price"]),
            expiry_date=exp_date,
        )
        rows = chain.get("chain") or []
        atm = float(chain.get("atm_strike") or quote["price"])
        rows_sorted = sorted(rows, key=lambda r: abs(float(r["strike"]) - atm))[:5]
        rows_sorted.sort(key=lambda r: float(r["strike"]))
        sel_exp = chain.get("selected_expiry") or {}
        return {
            "symbol": chain["symbol"],
            "asset_type": chain["asset_type"],
            "spot": chain["spot_price"],
            "multiplier": chain["multiplier"],
            "selected_expiry": sel_exp.get("expiry_date", ""),
            "days_to_expiry": sel_exp.get("dte_days", 7.0),
            "base_iv_pct": float(chain.get("base_iv", 0.0)),
            "near_atm_strikes": [
                {
                    "strike": r["strike"],
                    "call": {
                        "mark": r["call"]["mark_price"],
                        "iv_pct": r["call"]["iv"],
                        "delta": r["call"]["delta"],
                        "gamma": r["call"]["gamma"],
                        "vega": r["call"]["vega"],
                        "theta": r["call"]["theta"],
                    },
                    "put": {
                        "mark": r["put"]["mark_price"],
                        "iv_pct": r["put"]["iv"],
                        "delta": r["put"]["delta"],
                        "gamma": r["put"]["gamma"],
                        "vega": r["put"]["vega"],
                        "theta": r["put"]["theta"],
                    },
                }
                for r in rows_sorted
            ],
        }

    if name == "get_portfolio_summary":
        pf = await _fetch_live_portfolio_snapshot()
        return {
            "account": {
                "total_equity": pf.get("total_equity", 0.0),
                "cash": pf.get("cash", 0.0),
                "reserved_cash": pf.get("reserved_cash", 0.0),
                "used_margin": pf.get("used_margin", 0.0),
                "unrealized_pnl": pf.get("unrealized_pnl", 0.0),
                "realized_pnl": pf.get("realized_pnl", 0.0),
                "total_return_pct": pf.get("total_return_pct", 0.0),
            },
            "spot_positions": (pf.get("spot_positions") or [])[:15],
            "perp_positions": (pf.get("positions") or [])[:15],
            "option_positions": (pf.get("option_positions") or [])[:15],
            "open_orders_count": len(pf.get("open_orders") or []),
            "active_bots_count": len(pf.get("bots") or []),
        }

    if name == "run_portfolio_risk_audit":
        return await compute_live_portfolio_risk()

    if name == "place_paper_order":
        ai_cfg = broker_adapter.get_ai_settings_raw()
        if not ai_cfg.get("allow_ai_trading", False):
            return {
                "blocked": True,
                "reason": "AI Order Execution is disabled by safety switch. Enable 'Allow AI Paper Trading' in the Settings tab to authorize order execution.",
            }
        sym = str(args.get("symbol", "")).strip()
        market_type = str(args.get("market_type", "SPOT")).upper()
        side = str(args.get("side", "BUY")).upper()
        qty = float(args.get("quantity", 0))
        order_type = str(args.get("order_type", "MARKET")).upper()
        limit_px = float(args["limit_price"]) if args.get("limit_price") is not None else None
        leverage = int(args.get("leverage") or 1)

        quote = await market_data.get_quote(sym, include_sparkline=False)
        px = limit_px if (order_type == "LIMIT" and limit_px) else float(quote["price"])
        notional = abs(qty * px)
        cap = float(ai_cfg.get("max_order_notional", 10000.0))
        if notional > cap:
            return {
                "blocked": True,
                "reason": f"Order notional (${notional:,.2f}) exceeds configured AI single-order cap (${cap:,.2f}).",
            }

        broker_cfg = broker_adapter.get_broker_settings_raw()
        if (
            broker_cfg.get("mode") == "alpaca_paper"
            and market_type == "SPOT"
            and quote.get("asset_type") == "stock"
            and broker_cfg.get("alpaca_key_id")
            and broker_cfg.get("alpaca_secret_key")
        ):
            alpaca = broker_adapter.AlpacaPaperBroker(
                broker_cfg["alpaca_key_id"], broker_cfg["alpaca_secret_key"]
            )
            return await alpaca.place_order(
                symbol=quote["symbol"],
                side=side,
                quantity=qty,
                order_type=order_type,
                limit_price=limit_px,
            )

        res = trading.place_order(
            symbol=quote["symbol"],
            asset_type=quote["asset_type"],
            market_type=market_type,
            side=side,
            order_type=order_type,
            quantity=qty,
            market_price=float(quote["price"]),
            margin_mode="ISOLATED",
            leverage=leverage,
            limit_price=limit_px,
            take_profit=float(args["take_profit"]) if args.get("take_profit") is not None else None,
            stop_loss=float(args["stop_loss"]) if args.get("stop_loss") is not None else None,
        )
        return {"broker": "local_paper", **res}

    if name == "get_asset_profile":
        sym = str(args.get("symbol", "NVDA")).strip()
        prof = await market_data.get_company_profile(sym)
        if prof.get("is_etf"):
            return {
                "symbol": prof["symbol"],
                "name": prof.get("name"),
                "cn_name": prof.get("cn_name"),
                "is_etf": True,
                "fund_issuer": prof.get("fund_issuer"),
                "benchmark_index": prof.get("benchmark_index"),
                "expense_ratio": prof.get("expense_ratio"),
                "aum": prof.get("aum"),
                "holdings_count": prof.get("holdings_count"),
                "dividend_yield": prof.get("dividend_yield"),
                "price": prof.get("price"),
                "change_pct": prof.get("change_pct"),
                "description": prof.get("description_en") or prof.get("description"),
                "top_holdings": prof.get("top_holdings") or [],
            }
        return {
            "symbol": prof["symbol"],
            "name": prof.get("name"),
            "cn_name": prof.get("cn_name"),
            "is_etf": False,
            "asset_type": prof.get("asset_type"),
            "exchange": prof.get("exchange"),
            "sector": prof.get("sector_en") or prof.get("sector"),
            "industry": prof.get("industry_en") or prof.get("industry"),
            "market_cap": prof.get("market_cap"),
            "pe_ratio": prof.get("pe_ratio"),
            "dividend_yield": prof.get("dividend_yield"),
            "price": prof.get("price"),
            "change_pct": prof.get("change_pct"),
            "description": prof.get("description_en") or prof.get("description"),
            "highlights": prof.get("highlights_en") or prof.get("highlights"),
        }

    if name == "get_technical_analysis":
        sym = str(args.get("symbol", "NVDA")).strip()
        interval = str(args.get("interval") or "24h")
        kdata = await market_data.get_klines(sym, interval)
        return market_analysis.compute_technical_snapshot(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
        )

    if name == "get_asset_news":
        sym = str(args.get("symbol", "NVDA")).strip()
        limit = min(15, max(1, int(args.get("limit") or 8)))
        try:
            q = await market_data.get_quote(sym, include_sparkline=False)
            atype = str(q.get("asset_type") or "stock")
            dname = str(q.get("name") or "")
            canon = q["symbol"]
        except Exception:
            canon = sym.upper()
            atype = "stock"
            dname = ""
        return await news_service.fetch_symbol_news(canon, asset_type=atype, display_name=dname, limit=limit)

    if name == "get_market_overview":
        portal = await market_data.get_portal_data()
        return {
            "indices": [
                {"symbol": i["symbol"], "name": i.get("display") or i["name"], "price": i["price"], "change_pct": i["change_pct"]}
                for i in (portal.get("indices") or [])
            ],
            "stocks_top_gainers": [
                {"symbol": q["symbol"], "price": q["price"], "change_pct": q["change_pct"]}
                for q in ((portal.get("stocks") or {}).get("gainers") or [])[:5]
            ],
            "stocks_top_losers": [
                {"symbol": q["symbol"], "price": q["price"], "change_pct": q["change_pct"]}
                for q in ((portal.get("stocks") or {}).get("losers") or [])[:5]
            ],
            "crypto_top_gainers": [
                {"symbol": q["symbol"], "price": q["price"], "change_pct": q["change_pct"]}
                for q in ((portal.get("crypto") or {}).get("gainers") or [])[:5]
            ],
            "futures_popular": [
                {"symbol": q["symbol"], "name": q["name"], "price": q["price"], "change_pct": q["change_pct"]}
                for q in ((portal.get("commodities") or {}).get("popular") or [])[:6]
            ],
        }

    if name == "read_skill_manual":
        sk = skills_runtime.get_skill(str(args.get("skill_id", "")))
        if not sk:
            return {"error": f"Skill '{args.get('skill_id')}' not found"}
        return {"id": sk["id"], "name": sk["name"], "markdown": sk["raw_markdown"]}

    raise ValueError(f"Unknown tool '{name}'")


async def try_local_slash_command(message: str, context: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Allow zero-API-key execution of deterministic Quant Skills via slash commands in the Copilot pane."""
    raw = message.strip()
    if not raw.startswith("/"):
        return None
    parts = raw.split()
    cmd = parts[0].lower()
    default_sym = str(context.get("symbol") or "NVDA").upper()

    t0 = time.perf_counter()
    if cmd == "/backtest":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        strat = parts[2].lower() if len(parts) > 2 else "sma_cross"
        interval = parts[3] if len(parts) > 3 else "24h"
        res = await execute_tool("run_quant_backtest", {"symbol": sym, "strategy": strat, "interval": interval})
        m = res["metrics"]
        reply = (
            f"**Local Quant Backtest — {res['symbol']} (`{res['strategy']}`, `{res['interval']}`, {res['bars_analyzed']} bars)**\n"
            f"- **Return / Buy & Hold**: `{m['total_return_pct']:+.2f}%` vs `{m['benchmark_return_pct']:+.2f}%` (Excess `{m['excess_return_pct']:+.2f}%`)\n"
            f"- **CAGR**: `{m['cagr_pct']:+.2f}%` | **Sharpe**: `{m['sharpe_ratio']}` | **Sortino**: `{m['sortino_ratio']}` | **Calmar**: `{m['calmar_ratio']}`\n"
            f"- **Max Drawdown**: `{m['max_drawdown_pct']:.2f}%` | **Win Rate**: `{m['win_rate_pct']:.1f}%` | **Profit Factor**: `{m['profit_factor']}` | **Trades**: `{m['total_trades']}`"
        )
        return {
            "reply": reply,
            "tool_events": [{"tool": "run_quant_backtest", "args": {"symbol": sym, "strategy": strat, "interval": interval}, "result": res}],
            "active_skills": ["quant-backtest"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/compare":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        interval = parts[2] if len(parts) > 2 else "24h"
        res = await execute_tool("compare_quant_strategies", {"symbol": sym, "interval": interval})
        lines = [f"**Strategy Comparison — {res['symbol']} (`{res['interval']}`, {res['bars_analyzed']} bars)**"]
        for row in res["comparisons"]:
            m = row["metrics"]
            lines.append(
                f"- `{row['strategy']}`: Return `{m['total_return_pct']:+.2f}%` | CAGR `{m['cagr_pct']:+.2f}%` | Sharpe `{m['sharpe_ratio']}` | MaxDD `{m['max_drawdown_pct']:.2f}%`"
            )
        return {
            "reply": "\n".join(lines),
            "tool_events": [{"tool": "compare_quant_strategies", "args": {"symbol": sym, "interval": interval}, "result": res}],
            "active_skills": ["quant-backtest"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/risk":
        res = await execute_tool("run_portfolio_risk_audit", {})
        v = res["var"]
        ex = res["exposure"]
        gr = res["greeks"]
        worst = min(res["stress_tests"], key=lambda s: s["pnl"]) if res["stress_tests"] else None
        reply = (
            f"**Portfolio Risk Audit** (Method: `{v['method']}`, Equity: `${res['account_equity']:,.2f}`)\n"
            f"- **Exposure**: Gross `${ex['gross_exposure']:,.2f}` | Net `${ex['net_exposure']:,.2f}` | Leverage `{ex['leverage_ratio']:.2f}x` | HHI `{ex['concentration_hhi']:.3f}`\n"
            f"- **1D Risk**: VaR(95%) `${v['var_95_1d']:,.2f}` (`{v['var_95_1d_pct']:.2f}%`) | CVaR(95%) `${v['cvar_95_1d']:,.2f}` | VaR(99%) `${v['var_99_1d']:,.2f}`\n"
            f"- **Net Greeks**: Dollar Δ `${gr['total_dollar_delta']:,.2f}` | Opt Δ `{gr['net_option_delta']:.3f}` | Γ `{gr['net_option_gamma']:.5f}` | ν `{gr['net_option_vega']:.2f}` | Θ `{gr['net_option_theta']:.2f}`"
        )
        if worst:
            reply += f"\n- **Worst Stress Case**: `{worst['label']}` → PnL `${worst['pnl']:+,.2f}` (`{worst['pnl_pct']:+.2f}%`)"
        return {
            "reply": reply,
            "tool_events": [{"tool": "run_portfolio_risk_audit", "args": {}, "result": res}],
            "active_skills": ["portfolio-risk"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/quote":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        res = await execute_tool("get_live_quote", {"symbol": sym})
        reply = f"**{res['symbol']}** ({res['name']}): `${res['price']}` (`{res.get('change_pct', 0):+.2f}%`) | 24h Range `${res.get('low_24h')}` – `${res.get('high_24h')}`"
        return {
            "reply": reply,
            "tool_events": [{"tool": "get_live_quote", "args": {"symbol": sym}, "result": res}],
            "active_skills": ["options-analytics"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/analyze":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        prof, tech, news = await asyncio.gather(
            execute_tool("get_asset_profile", {"symbol": sym}),
            execute_tool("get_technical_analysis", {"symbol": sym, "interval": "24h"}),
            execute_tool("get_asset_news", {"symbol": sym, "limit": 4}),
        )
        ma = tech["moving_averages"]
        mom = tech["momentum"]
        vol = tech["volatility"]
        lvl = tech["levels_and_returns"]
        lines = [f"**Full Asset Analysis — {prof['symbol']} ({prof.get('name', '')})**"]
        if prof.get("is_etf"):
            top_h = ", ".join(f"{h['symbol']} {h['weight_pct']}%" for h in (prof.get("top_holdings") or [])[:6])
            lines.append(
                f"- **ETF Fund**: Issuer `{prof.get('fund_issuer')}` | Benchmark `{prof.get('benchmark_index')}` | Fee `{prof.get('expense_ratio')}`"
            )
            if top_h:
                lines.append(f"- **Top Holdings**: {top_h}")
        else:
            lines.append(
                f"- **Fundamentals**: {prof.get('sector')} · MCap `{prof.get('market_cap')}` | P/E `{prof.get('pe_ratio')}` | Div `{prof.get('dividend_yield')}`"
            )
        lines.append(
            f"- **Technicals ({tech['bars_analyzed']}d)**: `{tech['trend_regime']}` | RSI(14) `{mom['rsi_14']}` ({mom['rsi_state']}) | MACD Hist `{mom['macd_histogram']}`"
        )
        lines.append(
            f"- **Levels & Vol**: Last `${tech['last_close']}` | MA50 `{ma['ma50']}` / MA200 `{ma['ma200']}` | 52W High `{lvl['pct_from_52w_high']}%` | 30D AnnVol `{vol['realized_vol_30d_ann_pct']}%`"
        )
        if news.get("headlines"):
            lines.append("- **Latest Public RSS Headlines**:")
            for h in news["headlines"][:3]:
                lines.append(f"  - [{h['publisher']}] {h['title']}")
        return {
            "reply": "\n".join(lines),
            "tool_events": [
                {"tool": "get_asset_profile", "args": {"symbol": sym}, "result": prof},
                {"tool": "get_technical_analysis", "args": {"symbol": sym, "interval": "24h"}, "result": tech},
                {"tool": "get_asset_news", "args": {"symbol": sym, "limit": 4}, "result": news},
            ],
            "active_skills": ["market-equity-analyst"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/news":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        res = await execute_tool("get_asset_news", {"symbol": sym, "limit": 6})
        lines = [f"**Latest Public RSS News — {res['symbol']}**"]
        if res.get("headlines"):
            for h in res["headlines"]:
                lines.append(f"- [{h['publisher']}] {h['title']}")
        else:
            lines.append("- No live RSS headlines returned right now; use the News tab or direct platform links below.")
        platforms = " · ".join(p["name"] for p in (res.get("platform_links") or []))
        lines.append(f"- **Direct News Hubs**: {platforms}")
        return {
            "reply": "\n".join(lines),
            "tool_events": [{"tool": "get_asset_news", "args": {"symbol": sym, "limit": 6}, "result": res}],
            "active_skills": ["market-equity-analyst"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/market":
        res = await execute_tool("get_market_overview", {})
        idx_str = " | ".join(f"{i['name']} {i['change_pct']:+.2f}%" for i in (res.get("indices") or [])[:6])
        gainers = ", ".join(f"{g['symbol']} ({g['change_pct']:+.2f}%)" for g in (res.get("stocks_top_gainers") or [])[:4])
        reply = f"**Global Market Pulse**\n- **Benchmark Indices**: {idx_str}\n- **Top US Movers**: {gainers}"
        return {
            "reply": reply,
            "tool_events": [{"tool": "get_market_overview", "args": {}, "result": res}],
            "active_skills": ["market-equity-analyst"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    if cmd == "/options":
        sym = parts[1].upper() if len(parts) > 1 else default_sym
        expiry = parts[2].upper() if len(parts) > 2 else None
        res = await execute_tool("get_options_chain_summary", {"symbol": sym, "expiry": expiry})
        lines = [
            f"**Options Chain — {res['symbol']}** (Spot `${res['spot']}`, Expiry `{res['selected_expiry']}`, Base IV `{res['base_iv_pct']}%`, Mult `{res['multiplier']}x`)"
        ]
        for r in res["near_atm_strikes"]:
            c = r["call"]
            p = r["put"]
            lines.append(
                f"- Strike `{r['strike']}` | Call `${c['mark']}` (Δ `{c['delta']}`, IV `{c['iv_pct']}%`) | Put `${p['mark']}` (Δ `{p['delta']}`, IV `{p['iv_pct']}%`)"
            )
        return {
            "reply": "\n".join(lines),
            "tool_events": [{"tool": "get_options_chain_summary", "args": {"symbol": sym, "expiry": expiry}, "result": res}],
            "active_skills": ["options-analytics"],
            "provider": "local-engine",
            "model": "deterministic-skill",
            "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        }

    return None


def _build_system_prompt(context: Dict[str, Any]) -> Tuple[str, List[str]]:
    skills_block, active_skill_ids = skills_runtime.build_active_skills_prompt()
    ctx_sym = context.get("symbol") or "None"
    ctx_page = context.get("page") or "portal"
    ctx_lang = context.get("lang") or "en"
    paper_mode = bool(context.get("paper_trading_mode", False))

    base = (
        "You are the built-in Multi-Asset Research & Quantitative Trading AI embedded inside **Gerrard's Desktop Terminal**.\n"
        "You are pre-trained on the full Gerrard's platform architecture and can analyze ANY stock, ETF/index fund, cryptocurrency, future, global macro market, options chain, backtest strategy, or live simulated portfolio.\n"
        f"Current Terminal Context: page={ctx_page}, active_symbol={ctx_sym}, paper_trading_mode={paper_mode}, preferred_language={ctx_lang}.\n\n"
        "## Platform Playbook (Automatically Loaded on Connect)\n"
        "- **Full Stock / ETF / Market Research**: Use `get_market_overview`, `get_asset_profile` (handles both corporate equities and ETF Top-Holdings breakdowns like QQQ/SPY/SMH/GLD/IBIT), `get_technical_analysis` (MA5/20/50/200, RSI, MACD, Bollinger, ATR, 52W Range), and `get_asset_news` (public RSS headlines + Reuters/Bloomberg/CNBC/SEC EDGAR links).\n"
        "- **Quantitative Research & Derivatives**: Use `run_quant_backtest`, `compare_quant_strategies`, `get_options_chain_summary`, and `run_portfolio_risk_audit` (VaR/CVaR, Net Greeks, Stress Matrix).\n"
        "- **Execution Discipline**: Never fabricate prices, holdings, metrics, or news — always call tools first. Respect `allow_ai_trading` safety gating before calling `place_paper_order`. Respond naturally in the user's language (Chinese or English).\n\n"
    )
    return base + skills_block, active_skill_ids


def _openai_tools_schema() -> List[Dict[str, Any]]:
    return [
        {
            "type": "function",
            "function": {
                "name": t["name"],
                "description": t["description"],
                "parameters": t["parameters"],
            },
        }
        for t in TOOL_SPECS
    ]


def _anthropic_tools_schema() -> List[Dict[str, Any]]:
    return [
        {
            "name": t["name"],
            "description": t["description"],
            "input_schema": t["parameters"],
        }
        for t in TOOL_SPECS
    ]


def _gemini_tools_schema() -> List[Dict[str, Any]]:
    return [
        {
            "functionDeclarations": [
                {
                    "name": t["name"],
                    "description": t["description"],
                    "parameters": t["parameters"],
                }
                for t in TOOL_SPECS
            ]
        }
    ]


async def _run_openai_compatible(
    cfg: Dict[str, Any],
    system_prompt: str,
    history: List[Dict[str, str]],
    tool_events: List[Dict[str, Any]],
) -> str:
    base_url = str(cfg.get("base_url") or "https://api.openai.com/v1").rstrip("/")
    model = str(cfg.get("model") or "gpt-4o-mini")
    api_key = str(cfg.get("api_key") or "").strip()
    provider = str(cfg.get("provider") or "openai")

    if provider != "ollama" and not api_key:
        raise ValueError("Please enter your AI API Key in the Copilot Settings tab (or use local Ollama / slash commands like /backtest NVDA).")

    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    messages: List[Dict[str, Any]] = [{"role": "system", "content": system_prompt}]
    for msg in history[-16:]:
        role = msg.get("role", "user")
        if role in ("user", "assistant"):
            messages.append({"role": role, "content": str(msg.get("content", ""))})

    tools_schema = _openai_tools_schema()
    url = f"{base_url}/chat/completions"

    async with httpx.AsyncClient(timeout=60.0) as client:
        for _ in range(6):
            payload: Dict[str, Any] = {
                "model": model,
                "messages": messages,
                "tools": tools_schema,
                "tool_choice": "auto",
                "temperature": 0.2,
            }
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise ValueError(f"AI Provider error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            choice = (data.get("choices") or [{}])[0]
            assistant_msg = choice.get("message") or {}
            tool_calls = assistant_msg.get("tool_calls") or []

            if not tool_calls:
                return str(assistant_msg.get("content") or "").strip()

            messages.append(assistant_msg)
            for tc in tool_calls:
                fn = tc.get("function") or {}
                fn_name = str(fn.get("name") or "")
                raw_args = fn.get("arguments") or "{}"
                try:
                    parsed_args = json.loads(raw_args) if isinstance(raw_args, str) else dict(raw_args)
                except Exception:
                    parsed_args = {}
                try:
                    result = await execute_tool(fn_name, parsed_args)
                except Exception as exc:
                    result = {"error": str(exc)}
                tool_events.append({"tool": fn_name, "args": parsed_args, "result": result})
                messages.append(
                    {
                        "role": "tool",
                        "tool_call_id": tc.get("id") or fn_name,
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )

    return "Reached maximum tool-calling iterations. Please refine your request."


async def _run_anthropic(
    cfg: Dict[str, Any],
    system_prompt: str,
    history: List[Dict[str, str]],
    tool_events: List[Dict[str, Any]],
) -> str:
    base_url = str(cfg.get("base_url") or "https://api.anthropic.com").rstrip("/")
    model = str(cfg.get("model") or "claude-sonnet-4-20250514")
    api_key = str(cfg.get("api_key") or "").strip()
    if not api_key:
        raise ValueError("Please enter your Anthropic API Key in Copilot Settings.")

    headers = {
        "x-api-key": api_key,
        "anthropic-version": "2023-06-01",
        "Content-Type": "application/json",
    }
    messages: List[Dict[str, Any]] = [
        {"role": m["role"], "content": str(m.get("content", ""))}
        for m in history[-16:]
        if m.get("role") in ("user", "assistant")
    ]
    tools_schema = _anthropic_tools_schema()
    url = f"{base_url}/v1/messages"

    async with httpx.AsyncClient(timeout=60.0) as client:
        for _ in range(6):
            payload = {
                "model": model,
                "max_tokens": 2048,
                "system": system_prompt,
                "messages": messages,
                "tools": tools_schema,
            }
            resp = await client.post(url, headers=headers, json=payload)
            if resp.status_code >= 400:
                raise ValueError(f"Anthropic API error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            blocks = data.get("content") or []
            tool_uses = [b for b in blocks if b.get("type") == "tool_use"]
            text_parts = [str(b.get("text") or "") for b in blocks if b.get("type") == "text"]

            if not tool_uses:
                return "\n".join(text_parts).strip()

            messages.append({"role": "assistant", "content": blocks})
            tool_results = []
            for tu in tool_uses:
                fn_name = str(tu.get("name") or "")
                parsed_args = tu.get("input") or {}
                try:
                    result = await execute_tool(fn_name, parsed_args)
                except Exception as exc:
                    result = {"error": str(exc)}
                tool_events.append({"tool": fn_name, "args": parsed_args, "result": result})
                tool_results.append(
                    {
                        "type": "tool_result",
                        "tool_use_id": tu.get("id"),
                        "content": json.dumps(result, ensure_ascii=False),
                    }
                )
            messages.append({"role": "user", "content": tool_results})

    return "Reached maximum tool-calling iterations."


async def _run_gemini(
    cfg: Dict[str, Any],
    system_prompt: str,
    history: List[Dict[str, str]],
    tool_events: List[Dict[str, Any]],
) -> str:
    base_url = str(cfg.get("base_url") or "https://generativelanguage.googleapis.com/v1beta").rstrip("/")
    model = str(cfg.get("model") or "gemini-2.5-flash")
    api_key = str(cfg.get("api_key") or "").strip()
    if not api_key:
        raise ValueError("Please enter your Google Gemini API Key in Copilot Settings.")

    contents: List[Dict[str, Any]] = []
    for m in history[-16:]:
        role = "model" if m.get("role") == "assistant" else "user"
        contents.append({"role": role, "parts": [{"text": str(m.get("content", ""))}]})

    tools_schema = _gemini_tools_schema()
    url = f"{base_url}/models/{model}:generateContent?key={api_key}"

    async with httpx.AsyncClient(timeout=60.0) as client:
        for _ in range(6):
            payload = {
                "systemInstruction": {"parts": [{"text": system_prompt}]},
                "contents": contents,
                "tools": tools_schema,
            }
            resp = await client.post(url, json=payload)
            if resp.status_code >= 400:
                raise ValueError(f"Gemini API error ({resp.status_code}): {resp.text[:300]}")
            data = resp.json()
            cand = (data.get("candidates") or [{}])[0]
            content = cand.get("content") or {}
            parts = content.get("parts") or []
            fn_calls = [p["functionCall"] for p in parts if "functionCall" in p]
            text_parts = [str(p.get("text") or "") for p in parts if "text" in p]

            if not fn_calls:
                return "\n".join(text_parts).strip()

            contents.append({"role": "model", "parts": parts})
            resp_parts = []
            for fc in fn_calls:
                fn_name = str(fc.get("name") or "")
                parsed_args = fc.get("args") or {}
                try:
                    result = await execute_tool(fn_name, parsed_args)
                except Exception as exc:
                    result = {"error": str(exc)}
                tool_events.append({"tool": fn_name, "args": parsed_args, "result": result})
                resp_parts.append(
                    {
                        "functionResponse": {
                            "name": fn_name,
                            "response": {"result": result},
                        }
                    }
                )
            contents.append({"role": "user", "parts": resp_parts})

    return "Reached maximum tool-calling iterations."


async def run_copilot_chat(
    messages: List[Dict[str, str]],
    context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Entrypoint for the right-side AI Quant Copilot chat & skill execution loop."""
    if not messages:
        raise ValueError("messages must be non-empty")
    ctx = context or {}
    last_user_msg = str(messages[-1].get("content") or "")

    # 1. Deterministic zero-API-key slash commands (/backtest, /compare, /risk, /quote, /options)
    slash_res = await try_local_slash_command(last_user_msg, ctx)
    if slash_res is not None:
        return slash_res

    # 2. BYOK LLM Agent Loop with loaded Skills & deterministic tool calling
    t0 = time.perf_counter()
    cfg = broker_adapter.get_ai_settings_raw()
    provider = str(cfg.get("provider") or "openai").lower()
    system_prompt, active_skill_ids = _build_system_prompt(ctx)
    tool_events: List[Dict[str, Any]] = []

    if provider == "anthropic":
        reply = await _run_anthropic(cfg, system_prompt, messages, tool_events)
    elif provider == "gemini":
        reply = await _run_gemini(cfg, system_prompt, messages, tool_events)
    else:
        reply = await _run_openai_compatible(cfg, system_prompt, messages, tool_events)

    return {
        "reply": reply,
        "tool_events": tool_events,
        "active_skills": active_skill_ids,
        "provider": provider,
        "model": str(cfg.get("model") or ""),
        "latency_ms": round((time.perf_counter() - t0) * 1000.0, 2),
    }
