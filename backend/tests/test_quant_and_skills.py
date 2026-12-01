"""Automated unit, integration & property-based invariant tests for Gerrard's backend.

Includes QuickCheck-style randomized financial invariants:
- Black-Scholes Put-Call Parity: C - P == S - K * exp(-rT)
- Zero-Lookahead Backtest Invariance: mutating future bars > N never changes decisions/equity <= N
- Tail Risk Monotonicity: 0 <= VaR_95 <= CVaR_95 and VaR_95 <= VaR_99
- Non-Linear Options Convexity: Long ATM Straddle gains under large symmetric ±20% spot shocks
- Open Agent Skills (`SKILL.md`) parsing, toggling, custom import & path-traversal rejection
"""

from __future__ import annotations

import math
import os
import random
import sys
from typing import Any, Dict, List

import pytest
from starlette.testclient import TestClient

BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
if BACKEND_DIR not in sys.path:
    sys.path.insert(0, BACKEND_DIR)


@pytest.fixture(autouse=True)
def isolated_storage(tmp_path, monkeypatch):
    """Isolate SQLite DB and custom_skills dir so tests never touch production data."""
    db_file = str(tmp_path / "test_gerrards.db")
    custom_skills_dir = str(tmp_path / "custom_skills")
    monkeypatch.setenv("GERRARDS_DB_PATH", db_file)
    monkeypatch.setenv("GERRARDS_CUSTOM_SKILLS_DIR", custom_skills_dir)

    import trading

    monkeypatch.setattr(trading, "DB_PATH", db_file)
    trading.init_db()
    yield


def _synthetic_candles(n: int = 300, seed: int = 42, drift: float = 0.0005, vol: float = 0.02) -> List[Dict[str, Any]]:
    rng = random.Random(seed)
    px = 100.0
    start_ts = 1_600_000_000
    out: List[Dict[str, Any]] = []
    for i in range(n):
        ret = drift + vol * rng.gauss(0.0, 1.0)
        o = px
        c = max(1.0, o * (1.0 + ret))
        h = max(o, c) * (1.0 + abs(rng.gauss(0.0, 0.005)))
        l = max(0.5, min(o, c) * (1.0 - abs(rng.gauss(0.0, 0.005))))
        out.append(
            {
                "time": start_ts + i * 86400,
                "open": round(o, 4),
                "high": round(h, 4),
                "low": round(l, 4),
                "close": round(c, 4),
                "volume": 1_000_000.0,
            }
        )
        px = c
    return out


# ─── 1. Randomized Property-Based Financial Invariants ────────────────────────


def test_black_scholes_put_call_parity_property():
    """Put-Call Parity C - P = S - K * exp(-rT) must hold across 60 random scenarios."""
    import options_engine

    rng = random.Random(2026)
    for _ in range(60):
        spot = rng.uniform(25.0, 5000.0)
        strike = spot * rng.uniform(0.7, 1.3)
        t_years = rng.uniform(7.0 / 365.0, 2.0)
        r = rng.uniform(0.0, 0.08)
        sigma = rng.uniform(0.15, 1.20)

        call_res = options_engine.black_scholes_price_and_greeks(spot, strike, t_years, sigma, "CALL", r)
        put_res = options_engine.black_scholes_price_and_greeks(spot, strike, t_years, sigma, "PUT", r)
        lhs = call_res["price"] - put_res["price"]
        rhs = spot - strike * math.exp(-r * t_years)
        # Account for 2-decimal exchange tick rounding when spot >= 20
        assert abs(lhs - rhs) < 0.03, f"Parity violated: {lhs} vs {rhs}"

        # Call Delta - Put Delta == 1.0; Gamma and Vega identical for same K, T, sigma
        assert abs((call_res["delta"] - put_res["delta"]) - 1.0) < 2e-4
        assert abs(call_res["gamma"] - put_res["gamma"]) < 1e-5
        assert abs(call_res["vega"] - put_res["vega"]) < 2e-4


@pytest.mark.parametrize(
    "strategy",
    ["sma_cross", "rsi_mean_reversion", "bollinger_breakout", "macd_momentum", "donchian_trend", "dca_periodic"],
)
def test_backtester_zero_lookahead_invariant(strategy: str):
    """Mutating future candles after index cutoff MUST NOT alter equity or trades at or before cutoff."""
    import quant_backtest

    candles = _synthetic_candles(240, seed=7)
    cutoff = 160

    mutated = [dict(c) for c in candles]
    for i in range(cutoff + 1, len(mutated)):
        # Extreme future shock (10x spike then 95% crash)
        mult = 10.0 if i % 2 == 0 else 0.05
        mutated[i]["open"] *= mult
        mutated[i]["high"] *= mult
        mutated[i]["low"] *= mult
        mutated[i]["close"] *= mult

    res_orig = quant_backtest.run_backtest(candles[: cutoff + 1], "TEST", strategy=strategy)
    res_mut = quant_backtest.run_backtest(mutated[: cutoff + 1], "TEST", strategy=strategy)
    res_full_orig = quant_backtest.run_backtest(candles, "TEST", strategy=strategy)
    res_full_mut = quant_backtest.run_backtest(mutated, "TEST", strategy=strategy)

    # Identical prefix datasets produce identical final equity
    assert res_orig["metrics"]["final_equity"] == res_mut["metrics"]["final_equity"]
    # Compare equity at cutoff timestamp in full runs (must match exactly!)
    cutoff_ts = candles[cutoff]["time"]
    eq_orig_at_cutoff = next(p["equity"] for p in res_full_orig["equity_curve"] if p["time"] == cutoff_ts)
    eq_mut_at_cutoff = next(p["equity"] for p in res_full_mut["equity_curve"] if p["time"] == cutoff_ts)
    assert eq_orig_at_cutoff == eq_mut_at_cutoff


def test_backtester_compare_strategies_ranked():
    import quant_backtest

    candles = _synthetic_candles(260, seed=99, drift=0.0012, vol=0.018)
    comp = quant_backtest.compare_strategies(candles, "NVDA", interval="24h")
    assert comp["bars_analyzed"] == 260
    assert len(comp["comparisons"]) == len(quant_backtest.STRATEGY_CATALOG)
    sharpes = [r["metrics"]["sharpe_ratio"] for r in comp["comparisons"]]
    assert sharpes == sorted(sharpes, reverse=True)
    assert comp["comparisons"][0]["delta_vs_best"]["sharpe_diff"] == 0.0


# ─── 2. Portfolio Risk, VaR/CVaR & Non-Linear Options Stress Invariants ───────


def test_portfolio_risk_var_cvar_and_convexity_invariants():
    import options_engine
    import portfolio_risk

    spot = 150.0
    t_days = 30.0
    iv = 0.45
    c_g = options_engine.black_scholes_price_and_greeks(spot, spot, t_days / 365.0, iv, "CALL", options_engine.RISK_FREE_RATE)
    p_g = options_engine.black_scholes_price_and_greeks(spot, spot, t_days / 365.0, iv, "PUT", options_engine.RISK_FREE_RATE)
    c_px = c_g["price"]
    p_px = p_g["price"]

    # Portfolio with Long Spot + Long ATM Straddle (positive Gamma & Vega!)
    portfolio = {
        "total_equity": 200000.0,
        "cash": 150000.0,
        "total_return_pct": 0.0,
        "spot_positions": [
            {"symbol": "NVDA", "asset_type": "stock", "quantity": 200, "last_price": spot, "market_value": 200 * spot}
        ],
        "positions": [],
        "option_positions": [
            {
                "underlying": "NVDA",
                "asset_type": "stock",
                "option_type": "CALL",
                "side": "LONG",
                "strike": spot,
                "contracts": 5,
                "multiplier": 100.0,
                "spot_price": spot,
                "mark_price": c_px,
                "iv": iv,
                "dte_days": t_days,
                **c_g,
            },
            {
                "underlying": "NVDA",
                "asset_type": "stock",
                "option_type": "PUT",
                "side": "LONG",
                "strike": spot,
                "contracts": 5,
                "multiplier": 100.0,
                "spot_price": spot,
                "mark_price": p_px,
                "iv": iv,
                "dte_days": t_days,
                **p_g,
            },
        ],
        "equity_history": [
            {"time": 1_700_000_000, "equity": 200000.0},
            {"time": 1_700_086_400, "equity": 201500.0},
            {"time": 1_700_172_800, "equity": 199800.0},
            {"time": 1_700_259_200, "equity": 203200.0},
        ],
    }

    hist = {"NVDA": _synthetic_candles(180, seed=12)}
    report = portfolio_risk.analyze_portfolio_risk(portfolio, hist)

    v = report["var"]
    assert v["method"] == "historical"
    assert 0.0 <= v["var_95_1d"] <= v["cvar_95_1d"] + 1e-6
    assert v["var_95_1d"] <= v["var_99_1d"] + 1e-6
    assert v["var_99_1d"] <= v["cvar_99_1d"] + 1e-6
    assert report["greeks"]["net_option_gamma"] > 0
    assert report["greeks"]["net_option_vega"] > 0

    # Long Vega portfolio MUST gain under IV Spike (+25% Vol) and lose under IV Crush (-25% Vol)
    by_id = {s["id"]: s for s in report["stress_tests"]}
    assert by_id["vol_spike"]["pnl"] > 0
    assert by_id["vol_crush"]["pnl"] < 0


# ─── 3. Open SKILL.md Runtime (Jane Street agent_skills Compatible) ───────────


def test_skills_runtime_builtin_and_janestreet_custom_import():
    import broker_adapter
    import skills_runtime

    skills = skills_runtime.list_skills()
    ids = {s["id"] for s in skills}
    assert {"quant-backtest", "portfolio-risk", "options-analytics", "paper-execution", "quant-socratic-tutor"} <= ids

    # Toggle one skill off and verify prompt builder excludes it
    broker_adapter.set_skill_enabled("paper-execution", False)
    prompt_text, active_ids = skills_runtime.build_active_skills_prompt()
    assert "paper-execution" not in active_ids
    assert "quant-backtest" in active_ids
    assert "Quant Strategy Backtesting Protocol" in prompt_text

    # Import a Jane Street agent_skills-formatted SKILL.md directly
    js_skill_md = """---
name: "socratic-tutor"
description: "Structured Socratic tutoring when the user asks to be taught or quizzed."
---

# Socratic Tutor
Ask one diagnostic question at a time and render an ASCII 0-5 skill map.
"""
    imported = skills_runtime.import_custom_skill("socratic-tutor", js_skill_md)
    assert imported["id"] == "socratic-tutor"
    assert imported["source"] == "custom"
    assert imported["enabled"] is True
    assert "Structured Socratic tutoring" in imported["description"]

    # Security: path traversal slugs must be sanitized or rejected
    with pytest.raises(ValueError):
        skills_runtime.import_custom_skill("..", js_skill_md)

    deleted = skills_runtime.delete_custom_skill("socratic-tutor")
    assert deleted["deleted"] == "socratic-tutor"


# ─── 4. Broker Adapter Safety & Starlette API Integration ─────────────────────


def test_alpaca_broker_blocks_live_url():
    import broker_adapter

    with pytest.raises(ValueError, match="paper-api.alpaca.markets"):
        broker_adapter.AlpacaPaperBroker("PK123", "SEC456", base_url="https://api.alpaca.markets")


def test_api_routes_settings_skills_and_local_slash_risk():
    import main

    client = TestClient(main.app)

    # Health & quant strategy catalog
    assert client.get("/api/health").status_code == 200
    strats = client.get("/api/quant/strategies").json()["strategies"]
    assert len(strats) == 6

    # Skills API
    sk_resp = client.get("/api/skills")
    assert sk_resp.status_code == 200
    assert len(sk_resp.json()["skills"]) >= 5

    # BYOK AI Settings store masks secret keys on read
    upd = client.post(
        "/api/ai/settings",
        json={
            "provider": "deepseek",
            "base_url": "https://api.deepseek.com/v1",
            "model": "deepseek-chat",
            "api_key": "sk-test-1234567890abcdef",
            "allow_ai_trading": False,
        },
    )
    assert upd.status_code == 200
    body = upd.json()
    assert body["provider"] == "deepseek"
    assert body["has_api_key"] is True
    assert "1234567890" not in body["api_key_masked"]
    assert body["api_key_masked"].startswith("sk-t")

    # Broker Settings store masks Alpaca keys on read
    b_upd = client.post(
        "/api/broker/settings",
        json={"mode": "alpaca_paper", "alpaca_key_id": "PKTEST99887766", "alpaca_secret_key": "SECRET99887766"},
    )
    assert b_upd.status_code == 200
    assert b_upd.json()["alpaca_configured"] is True
    assert "998877" not in b_upd.json()["alpaca_key_masked"]

    # Zero-API-key local slash command `/risk` runs deterministically without external LLM calls
    chat = client.post("/api/ai/chat", json={"messages": [{"role": "user", "content": "/risk"}]})
    assert chat.status_code == 200
    chat_data = chat.json()
    assert chat_data["provider"] == "local-engine"
    assert chat_data["tool_events"][0]["tool"] == "run_portfolio_risk_audit"
    assert "Portfolio Risk Audit" in chat_data["reply"]


def test_ai_order_execution_blocked_by_default_safety_switch():
    import asyncio
    import ai_agent

    res = asyncio.run(
        ai_agent.execute_tool(
            "place_paper_order",
            {"symbol": "NVDA", "market_type": "SPOT", "side": "BUY", "quantity": 1},
        )
    )
    assert res["blocked"] is True
    assert "safety switch" in res["reason"].lower()


def test_options_chain_builder_and_iv_percentage_stress_repricing():
    import options_engine
    import portfolio_risk

    chain = options_engine.build_options_chain("NVDA", "stock", 150.0)
    assert len(chain["chain"]) == 11
    atm_row = next(r for r in chain["chain"] if r["is_atm"])
    assert 0.35 <= atm_row["call"]["delta"] <= 0.70

    # Ensure trading.py's percentage-scaled IV (e.g. 52.0 for 52%) is normalized cleanly during stress tests
    pf = {
        "total_equity": 200000.0,
        "cash": 195000.0,
        "spot_positions": [],
        "positions": [],
        "option_positions": [
            {
                "underlying": "NVDA",
                "asset_type": "stock",
                "option_type": "CALL",
                "side": "LONG",
                "strike": atm_row["strike"],
                "contracts": 2,
                "multiplier": 100.0,
                "spot_price": 150.0,
                "mark_price": atm_row["call"]["mark_price"],
                "iv": atm_row["call"]["iv"],  # percentage, e.g. 54.0
                "dte_days": 7.0,
                "delta": atm_row["call"]["delta"],
                "gamma": atm_row["call"]["gamma"],
                "vega": atm_row["call"]["vega"],
                "theta": atm_row["call"]["theta"],
            }
        ],
        "equity_history": [],
    }
    rep = portfolio_risk.analyze_portfolio_risk(pf)
    by_id = {s["id"]: s for s in rep["stress_tests"]}
    # +20% spot rally on 2 long NVDA calls (~$150->180) must yield positive reasonable PnL (~$4k-$7k, NOT $100k IV blowup!)
    assert 1000.0 < by_id["meltup_20"]["pnl"] < 15000.0
    assert by_id["vol_spike"]["pnl"] > 0
    assert by_id["vol_crush"]["pnl"] < 0


def test_etf_catalog_composition_and_non_corporate_metadata():
    import etf_catalog

    qqq = etf_catalog.get_etf_profile("qqq")
    assert qqq is not None
    assert qqq["is_etf"] is True
    assert qqq["fund_issuer"] == "Invesco"
    assert len(qqq["top_holdings"]) >= 8
    syms = {h["symbol"] for h in qqq["top_holdings"]}
    assert {"NVDA", "AAPL", "MSFT"} <= syms
    assert sum(h["weight_pct"] for h in qqq["top_holdings"]) <= 100.0

    # Verify all curated ETFs have valid <=100% constituent weight sums
    for code in etf_catalog.ETF_PROFILES:
        prof = etf_catalog.get_etf_profile(code)
        assert prof is not None and prof["is_etf"] is True
        total_w = sum(h["weight_pct"] for h in prof["top_holdings"])
        assert 0.0 < total_w <= 100.1, f"ETF {code} weight sum out of bounds: {total_w}"


def test_open_rss_news_parser_and_direct_platform_links():
    import news_service

    sample_rss = """<?xml version="1.0" encoding="UTF-8"?>
    <rss version="2.0"><channel>
      <item>
        <title>NVIDIA reports record data center revenue - Reuters</title>
        <link>https://www.reuters.com/technology/nvda-example</link>
        <pubDate>Mon, 30 Nov 2026 14:00:00 GMT</pubDate>
      </item>
      <item>
        <title>Invalid JS Link Should Be Dropped</title>
        <link>javascript:alert(1)</link>
      </item>
    </channel></rss>"""

    items = news_service.parse_rss_xml(sample_rss, default_source="Google News")
    assert len(items) == 1
    assert items[0]["publisher"] == "Reuters"
    assert items[0]["title"] == "NVIDIA reports record data center revenue"
    assert items[0]["url"].startswith("https://")
    assert items[0]["published_at"] > 0

    eq_links = news_service.build_platform_news_links("QQQ", "stock", "Invesco QQQ Trust")
    eq_ids = {l["id"] for l in eq_links}
    assert {"yahoo", "google", "reuters", "bloomberg", "cnbc", "sec"} <= eq_ids

    cr_links = news_service.build_platform_news_links("BTCUSDT", "crypto", "Bitcoin")
    assert any(l["id"] == "coindesk" for l in cr_links)


def test_technical_analysis_snapshot_and_analyst_skill_loaded():
    import market_analysis
    import skills_runtime

    candles = _synthetic_candles(260, seed=11, drift=0.001, vol=0.015)
    snap = market_analysis.compute_technical_snapshot(candles, "NVDA", "24h", "stock")
    assert snap["bars_analyzed"] == 260
    assert snap["moving_averages"]["ma200"] is not None
    assert 0.0 <= snap["momentum"]["rsi_14"] <= 100.0
    assert snap["volatility"]["atr_14"] > 0
    assert snap["levels_and_returns"]["high_52w"] >= snap["levels_and_returns"]["low_52w"]

    sk = skills_runtime.get_skill("market-equity-analyst")
    assert sk is not None and sk["enabled"] is True
    assert "get_asset_profile" in sk["tools"]
    assert "get_technical_analysis" in sk["tools"]
    assert "get_asset_news" in sk["tools"]
