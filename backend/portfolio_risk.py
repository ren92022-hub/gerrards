"""Institutional Portfolio Risk, VaR/CVaR, Net Greeks & Stress-Testing Engine for Gerrard's."""

from __future__ import annotations

import math
import time
from typing import Any, Dict, List, Optional

import options_engine

Z_95 = 1.6448536269514722
Z_99 = 2.3263478740408408
PHI_Z95 = math.exp(-0.5 * Z_95 * Z_95) / math.sqrt(2.0 * math.pi)
PHI_Z99 = math.exp(-0.5 * Z_99 * Z_99) / math.sqrt(2.0 * math.pi)

STRESS_SCENARIOS: List[Dict[str, Any]] = [
    {"id": "crash_20", "label": "Market Crash (-20%)", "label_zh": "极端股灾 (-20%)", "spot_shock": -0.20, "vol_shock": 0.35},
    {"id": "corr_10", "label": "Correction (-10%)", "label_zh": "深度回调 (-10%)", "spot_shock": -0.10, "vol_shock": 0.15},
    {"id": "pullback_5", "label": "Pullback (-5%)", "label_zh": "常规回撤 (-5%)", "spot_shock": -0.05, "vol_shock": 0.05},
    {"id": "rally_5", "label": "Rally (+5%)", "label_zh": "温和上涨 (+5%)", "spot_shock": 0.05, "vol_shock": -0.05},
    {"id": "surge_10", "label": "Bull Surge (+10%)", "label_zh": "强势拉升 (+10%)", "spot_shock": 0.10, "vol_shock": -0.10},
    {"id": "meltup_20", "label": "Melt-Up (+20%)", "label_zh": "逼空暴涨 (+20%)", "spot_shock": 0.20, "vol_shock": 0.10},
    {"id": "vol_spike", "label": "IV Spike (+25% Vol)", "label_zh": "波动率飙升 (+25% IV)", "spot_shock": 0.0, "vol_shock": 0.25},
    {"id": "vol_crush", "label": "IV Crush (-25% Vol)", "label_zh": "波动率塌陷 (-25% IV)", "spot_shock": 0.0, "vol_shock": -0.25},
]


def _default_annual_vol(symbol: str, asset_type: str) -> float:
    return options_engine.get_base_iv(symbol, asset_type)


def _historical_daily_returns(candles: List[Dict[str, Any]], max_days: int = 252) -> List[float]:
    closes = [float(c["close"]) for c in candles if float(c.get("close", 0)) > 0]
    if len(closes) < 5:
        return []
    tail = closes[-(max_days + 1) :]
    rets = []
    for i in range(1, len(tail)):
        if tail[i - 1] > 0:
            rets.append((tail[i] - tail[i - 1]) / tail[i - 1])
    return rets


def _compute_equity_attribution(equity_history: List[Dict[str, Any]], account: Dict[str, Any]) -> Dict[str, Any]:
    equities = [float(pt["equity"]) for pt in equity_history if float(pt.get("equity", 0)) > 0]
    if len(equities) < 2:
        return {
            "equity_sharpe": 0.0,
            "equity_sortino": 0.0,
            "equity_max_drawdown_pct": 0.0,
            "equity_volatility_pct": 0.0,
            "return_since_inception_pct": round(float(account.get("total_return_pct", 0.0)), 2),
        }

    rets = [(equities[i] - equities[i - 1]) / equities[i - 1] for i in range(1, len(equities)) if equities[i - 1] > 0]
    peak = equities[0]
    max_dd = 0.0
    for eq in equities:
        if eq > peak:
            peak = eq
        elif peak > 0:
            max_dd = min(max_dd, (eq - peak) / peak * 100.0)

    n = len(rets)
    mean_r = sum(rets) / n if n > 0 else 0.0
    if n > 1:
        var_r = sum((r - mean_r) ** 2 for r in rets) / (n - 1)
        std_r = math.sqrt(max(0.0, var_r))
        down_std = math.sqrt(sum(min(0.0, r) ** 2 for r in rets) / n)
    else:
        std_r = 0.0
        down_std = 0.0

    # Estimate sampling cadence from timestamps (default 6 points/day = 4h spacing)
    ts_list = [int(pt.get("time") or pt.get("timestamp") or 0) for pt in equity_history if (pt.get("time") or pt.get("timestamp"))]
    if len(ts_list) >= 2 and ts_list[-1] > ts_list[0]:
        avg_dt = max(60.0, (ts_list[-1] - ts_list[0]) / (len(ts_list) - 1))
        ppy = min(365.0 * 24.0, (365.25 * 86400.0) / avg_dt)
    else:
        ppy = 252.0

    sharpe = (mean_r / std_r * math.sqrt(ppy)) if std_r > 1e-12 else 0.0
    sortino = (mean_r / down_std * math.sqrt(ppy)) if down_std > 1e-12 else 0.0
    ann_vol = std_r * math.sqrt(ppy) * 100.0

    return {
        "equity_sharpe": round(sharpe, 3),
        "equity_sortino": round(sortino, 3),
        "equity_max_drawdown_pct": round(max_dd, 2),
        "equity_volatility_pct": round(ann_vol, 2),
        "return_since_inception_pct": round(float(account.get("total_return_pct", 0.0)), 2),
    }


def analyze_portfolio_risk(
    portfolio: Dict[str, Any],
    historical_candles_by_symbol: Optional[Dict[str, List[Dict[str, Any]]]] = None,
) -> Dict[str, Any]:
    """Compute institutional portfolio exposure, Net Greeks, Historical/Parametric VaR & CVaR, and Stress Tests."""
    t0 = time.perf_counter()
    hist_map = historical_candles_by_symbol or {}

    account = portfolio.get("account") or portfolio
    equity = max(float(account.get("total_equity") if account.get("total_equity") is not None else account.get("equity", 0.0)), 0.0)
    cash = float(account.get("cash", 0.0))

    spot_positions = portfolio.get("spot_positions") or []
    perp_positions = portfolio.get("positions") or []
    option_positions = portfolio.get("option_positions") or []

    # 1. Exposure & Signed Dollar-Delta aggregation per symbol
    symbol_exposure: Dict[str, Dict[str, Any]] = {}
    asset_class_gross: Dict[str, float] = {"stock": 0.0, "crypto": 0.0, "commodity": 0.0}
    long_exp = 0.0
    short_exp = 0.0

    def _ensure_sym(sym: str, asset_type: str, spot_px: float) -> Dict[str, Any]:
        s = sym.upper()
        if s not in symbol_exposure:
            symbol_exposure[s] = {
                "symbol": s,
                "asset_type": asset_type or "stock",
                "spot_price": spot_px,
                "dollar_delta": 0.0,
                "gross_notional": 0.0,
                "option_delta": 0.0,
                "option_gamma": 0.0,
                "option_vega": 0.0,
                "option_theta": 0.0,
            }
        elif spot_px > 0:
            symbol_exposure[s]["spot_price"] = spot_px
        return symbol_exposure[s]

    for sp in spot_positions:
        mv = float(sp.get("market_value", 0.0))
        px = float(sp.get("last_price", 0.0))
        at = str(sp.get("asset_type", "stock"))
        rec = _ensure_sym(sp["symbol"], at, px)
        rec["dollar_delta"] += mv
        rec["gross_notional"] += abs(mv)
        long_exp += abs(mv)
        asset_class_gross[at] = asset_class_gross.get(at, 0.0) + abs(mv)

    for pos in perp_positions:
        notional = abs(float(pos.get("notional", 0.0)))
        px = float(pos.get("last_price", 0.0))
        at = str(pos.get("asset_type", "stock"))
        side = str(pos.get("side", "LONG")).upper()
        signed = notional if side == "LONG" else -notional
        rec = _ensure_sym(pos["symbol"], at, px)
        rec["dollar_delta"] += signed
        rec["gross_notional"] += notional
        if signed >= 0:
            long_exp += notional
        else:
            short_exp += notional
        asset_class_gross[at] = asset_class_gross.get(at, 0.0) + notional

    net_opt_delta = 0.0
    net_opt_gamma = 0.0
    net_opt_vega = 0.0
    net_opt_theta = 0.0

    for op in option_positions:
        und = str(op.get("underlying", "")).upper()
        at = str(op.get("asset_type", "stock"))
        spot_px = float(op.get("spot_price", 0.0))
        contracts = float(op.get("contracts", 0.0))
        mult = float(op.get("multiplier", options_engine.get_contract_multiplier(at)))
        # trading.py already signs option_positions Greeks by +1 (LONG) / -1 (SHORT).
        # Support optional unsigned raw inputs via explicit `greeks_signed=False`.
        side_str = str(op.get("side", "LONG")).upper()
        side_sign = 1.0 if side_str in ("LONG", "BUY") else -1.0
        greek_mult = (1.0 if op.get("greeks_signed", True) else side_sign) * contracts * mult

        d = float(op.get("delta", 0.0)) * greek_mult
        g = float(op.get("gamma", 0.0)) * greek_mult
        v = float(op.get("vega", 0.0)) * greek_mult
        th = float(op.get("theta", 0.0)) * greek_mult
        dollar_delta = d * spot_px

        net_opt_delta += d
        net_opt_gamma += g
        net_opt_vega += v
        net_opt_theta += th

        rec = _ensure_sym(und, at, spot_px)
        rec["dollar_delta"] += dollar_delta
        rec["gross_notional"] += abs(dollar_delta)
        rec["option_delta"] += d
        rec["option_gamma"] += g
        rec["option_vega"] += v
        rec["option_theta"] += th

        if dollar_delta >= 0:
            long_exp += abs(dollar_delta)
        else:
            short_exp += abs(dollar_delta)
        asset_class_gross[at] = asset_class_gross.get(at, 0.0) + abs(dollar_delta)

    gross_exposure = long_exp + short_exp
    net_exposure = long_exp - short_exp
    leverage_ratio = (gross_exposure / equity) if equity > 0 else 0.0
    cash_ratio_pct = (cash / equity * 100.0) if equity > 0 else 100.0

    # Concentration (Herfindahl-Hirschman Index on gross exposures)
    exposures_list = sorted(symbol_exposure.values(), key=lambda x: x["gross_notional"], reverse=True)
    hhi = 0.0
    if gross_exposure > 1e-9:
        for rec in exposures_list:
            w = rec["gross_notional"] / gross_exposure
            rec["weight_pct"] = round(w * 100.0, 2)
            hhi += w * w
    else:
        for rec in exposures_list:
            rec["weight_pct"] = 0.0

    # 2. Historical & Parametric VaR / CVaR (1-Day & 10-Day)
    hist_series: Dict[str, List[float]] = {}
    for sym, rec in symbol_exposure.items():
        if abs(rec["dollar_delta"]) <= 1e-6:
            continue
        rets = _historical_daily_returns(hist_map.get(sym, []))
        if len(rets) >= 20:
            hist_series[sym] = rets

    # Align portfolio PnL distribution on common historical length when available
    pnl_samples: List[float] = []
    var_method = "parametric"
    if hist_series and len(hist_series) == sum(1 for r in symbol_exposure.values() if abs(r["dollar_delta"]) > 1e-6):
        min_len = min(len(v) for v in hist_series.values())
        if min_len >= 20:
            var_method = "historical"
            for idx in range(min_len):
                day_pnl = 0.0
                for sym, rets in hist_series.items():
                    rec = symbol_exposure[sym]
                    r = rets[-min_len + idx]
                    # Delta + 0.5 * Gamma * (dS)^2 second-order approximation for options
                    dS = rec["spot_price"] * r
                    day_pnl += rec["dollar_delta"] * r + 0.5 * rec["option_gamma"] * (dS * dS)
                pnl_samples.append(day_pnl)

    if var_method == "historical" and pnl_samples:
        # Losses are negative PnL -> sort ascending (worst losses first)
        losses = sorted(-p for p in pnl_samples)
        n_s = len(losses)
        idx_95 = min(n_s - 1, max(0, int(math.ceil(0.95 * n_s)) - 1))
        idx_99 = min(n_s - 1, max(0, int(math.ceil(0.99 * n_s)) - 1))
        var_95_1d = max(0.0, losses[idx_95])
        var_99_1d = max(var_95_1d, losses[idx_99])

        tail_95 = losses[idx_95:]
        tail_99 = losses[idx_99:]
        cvar_95_1d = max(var_95_1d, sum(tail_95) / len(tail_95)) if tail_95 else var_95_1d
        cvar_99_1d = max(var_99_1d, sum(tail_99) / len(tail_99)) if tail_99 else var_99_1d

        mean_p = sum(pnl_samples) / n_s
        std_p = math.sqrt(sum((p - mean_p) ** 2 for p in pnl_samples) / max(1, n_s - 1))
        port_ann_vol_pct = (std_p / equity * math.sqrt(252.0) * 100.0) if equity > 0 else 0.0
    else:
        # Parametric variance-covariance with conservative 0.45 inter-asset correlation
        sigma_terms: List[float] = []
        for sym, rec in symbol_exposure.items():
            dd = rec["dollar_delta"]
            if abs(dd) <= 1e-6:
                continue
            ann_vol = _default_annual_vol(sym, rec["asset_type"])
            daily_vol = ann_vol / math.sqrt(252.0)
            sigma_terms.append(dd * daily_vol)

        var_sum = 0.0
        rho = 0.45
        for i in range(len(sigma_terms)):
            for j in range(len(sigma_terms)):
                corr = 1.0 if i == j else rho
                var_sum += corr * sigma_terms[i] * sigma_terms[j]
        daily_dollar_std = math.sqrt(max(0.0, var_sum))
        var_95_1d = daily_dollar_std * Z_95
        var_99_1d = daily_dollar_std * Z_99
        # Closed-form Normal Expected Shortfall: sigma * phi(z) / (1 - alpha)
        cvar_95_1d = daily_dollar_std * (PHI_Z95 / 0.05)
        cvar_99_1d = daily_dollar_std * (PHI_Z99 / 0.01)
        port_ann_vol_pct = (daily_dollar_std / equity * math.sqrt(252.0) * 100.0) if equity > 0 else 0.0

    var_95_10d = var_95_1d * math.sqrt(10.0)
    var_99_10d = var_99_1d * math.sqrt(10.0)

    # 3. Full Non-Linear Stress Testing Matrix (reprices Options via Black-Scholes!)
    stress_results: List[Dict[str, Any]] = []
    for sc in STRESS_SCENARIOS:
        spot_shock = float(sc["spot_shock"])
        vol_shock = float(sc["vol_shock"])
        scenario_pnl = 0.0
        liquidations = 0

        for sp in spot_positions:
            mv = float(sp.get("market_value", 0.0))
            scenario_pnl += mv * spot_shock

        for pos in perp_positions:
            qty = float(pos.get("quantity", 0.0))
            px = float(pos.get("last_price", 0.0))
            side = str(pos.get("side", "LONG")).upper()
            liq_px = float(pos.get("liquidation_price", 0.0))
            new_px = max(1e-9, px * (1.0 + spot_shock))
            delta_px = (new_px - px) if side == "LONG" else (px - new_px)
            pnl_i = delta_px * qty
            if liq_px > 0 and ((side == "LONG" and new_px <= liq_px) or (side == "SHORT" and new_px >= liq_px)):
                liquidations += 1
                if str(pos.get("margin_mode", "ISOLATED")).upper() == "ISOLATED":
                    # Isolated loss capped at remaining position equity
                    max_loss = -(float(pos.get("margin", 0.0)) + float(pos.get("unrealized_pnl", 0.0)))
                    pnl_i = max(pnl_i, max_loss)
            scenario_pnl += pnl_i

        for op in option_positions:
            spot_px = float(op.get("spot_price", 0.0))
            strike = float(op.get("strike", 0.0))
            dte = float(op.get("dte_days") if op.get("dte_days") is not None else op.get("days_to_expiry", 7.0))
            t_years = max(dte / 365.0, 1.0 / 365.0)
            raw_iv = float(op.get("iv", 0.40))
            cur_iv = max(0.05, raw_iv / 100.0 if raw_iv > 3.0 else raw_iv)
            cur_mark = float(op.get("mark_price", 0.0))
            opt_type = str(op.get("option_type", "CALL")).upper()
            contracts = float(op.get("contracts", 0.0))
            mult = float(op.get("multiplier", options_engine.get_contract_multiplier(str(op.get("asset_type", "stock")))))
            side_sign = 1.0 if str(op.get("side", "LONG")).upper() in ("LONG", "BUY") else -1.0

            shocked_spot = max(1e-9, spot_px * (1.0 + spot_shock))
            shocked_iv = max(0.05, min(3.0, cur_iv * (1.0 + vol_shock)))
            shocked_res = options_engine.black_scholes_price_and_greeks(
                shocked_spot, strike, t_years, shocked_iv, opt_type, options_engine.RISK_FREE_RATE
            )
            shocked_mark = float(shocked_res["price"])
            scenario_pnl += side_sign * (shocked_mark - cur_mark) * contracts * mult

        post_equity = max(0.0, equity + scenario_pnl)
        pnl_pct = (scenario_pnl / equity * 100.0) if equity > 0 else 0.0
        stress_results.append(
            {
                "id": sc["id"],
                "label": sc["label"],
                "label_zh": sc["label_zh"],
                "spot_shock_pct": round(spot_shock * 100.0, 1),
                "vol_shock_pct": round(vol_shock * 100.0, 1),
                "pnl": round(scenario_pnl, 2),
                "pnl_pct": round(pnl_pct, 2),
                "post_shock_equity": round(post_equity, 2),
                "estimated_liquidations": liquidations,
            }
        )

    attribution = _compute_equity_attribution(portfolio.get("equity_history") or [], account)
    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "computed_at": int(time.time()),
        "execution_ms": elapsed_ms,
        "account_equity": round(equity, 2),
        "cash": round(cash, 2),
        "exposure": {
            "gross_exposure": round(gross_exposure, 2),
            "net_exposure": round(net_exposure, 2),
            "long_exposure": round(long_exp, 2),
            "short_exposure": round(short_exp, 2),
            "leverage_ratio": round(leverage_ratio, 3),
            "cash_ratio_pct": round(cash_ratio_pct, 2),
            "concentration_hhi": round(hhi, 4),
            "by_asset_class": {k: round(v, 2) for k, v in asset_class_gross.items()},
            "by_symbol": [
                {
                    "symbol": r["symbol"],
                    "asset_type": r["asset_type"],
                    "dollar_delta": round(r["dollar_delta"], 2),
                    "gross_notional": round(r["gross_notional"], 2),
                    "weight_pct": r["weight_pct"],
                    "option_delta": round(r["option_delta"], 4),
                    "option_gamma": round(r["option_gamma"], 6),
                    "option_vega": round(r["option_vega"], 2),
                    "option_theta": round(r["option_theta"], 2),
                }
                for r in exposures_list[:20]
            ],
        },
        "greeks": {
            "total_dollar_delta": round(sum(r["dollar_delta"] for r in exposures_list), 2),
            "net_option_delta": round(net_opt_delta, 4),
            "net_option_gamma": round(net_opt_gamma, 6),
            "net_option_vega": round(net_opt_vega, 2),
            "net_option_theta": round(net_opt_theta, 2),
            "open_option_contracts": len(option_positions),
        },
        "var": {
            "method": var_method,
            "sample_days": len(pnl_samples),
            "var_95_1d": round(var_95_1d, 2),
            "var_95_1d_pct": round((var_95_1d / equity * 100.0) if equity > 0 else 0.0, 2),
            "cvar_95_1d": round(cvar_95_1d, 2),
            "cvar_95_1d_pct": round((cvar_95_1d / equity * 100.0) if equity > 0 else 0.0, 2),
            "var_99_1d": round(var_99_1d, 2),
            "var_99_1d_pct": round((var_99_1d / equity * 100.0) if equity > 0 else 0.0, 2),
            "cvar_99_1d": round(cvar_99_1d, 2),
            "cvar_99_1d_pct": round((cvar_99_1d / equity * 100.0) if equity > 0 else 0.0, 2),
            "var_95_10d": round(var_95_10d, 2),
            "var_99_10d": round(var_99_10d, 2),
            "portfolio_annual_vol_pct": round(port_ann_vol_pct, 2),
        },
        "attribution": attribution,
        "stress_tests": stress_results,
    }
