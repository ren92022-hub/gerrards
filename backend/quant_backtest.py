"""Zero-lookahead event-driven quantitative strategy backtesting engine for Gerrard's.

Execution semantics:
- Indicators and entry/exit signals are computed strictly from bars [0..i] (inclusive).
- Orders generated at bar i close are executed at bar i+1 open with realistic
  commission (bps) and adverse slippage (bps), preventing lookahead bias.
- Produces equity & underwater drawdown series, Buy & Hold benchmark, full trade
  trace, institutional risk-adjusted ratios (CAGR, Sharpe, Sortino, Calmar,
  Max Drawdown, Win Rate, Profit Factor), and structured multi-strategy diffing.
"""

from __future__ import annotations

import math
import time
from typing import Any, Dict, List, Optional, Tuple


STRATEGY_CATALOG: List[Dict[str, Any]] = [
    {
        "id": "sma_cross",
        "name": "Dual SMA Crossover",
        "name_zh": "双均线趋势跟踪",
        "category": "trend",
        "description": "Long when Fast SMA crosses above Slow SMA; exit to cash on bearish cross.",
        "description_zh": "快线上穿慢线开多，下穿慢线平仓离场（经典趋势跟踪策略）。",
        "params": [
            {"key": "fast_period", "label": "Fast SMA", "type": "int", "default": 20, "min": 2, "max": 200},
            {"key": "slow_period", "label": "Slow SMA", "type": "int", "default": 60, "min": 5, "max": 400},
        ],
    },
    {
        "id": "rsi_mean_reversion",
        "name": "RSI Mean Reversion",
        "name_zh": "RSI 超卖均值回归",
        "category": "mean_reversion",
        "description": "Enter long when Wilder RSI drops below oversold threshold; exit above overbought.",
        "description_zh": "Wilder RSI 跌破超卖阈值买入，反弹突破超买阈值止盈离场。",
        "params": [
            {"key": "period", "label": "RSI Period", "type": "int", "default": 14, "min": 2, "max": 60},
            {"key": "oversold", "label": "Oversold", "type": "float", "default": 30, "min": 5, "max": 49},
            {"key": "overbought", "label": "Overbought", "type": "float", "default": 70, "min": 51, "max": 95},
        ],
    },
    {
        "id": "bollinger_breakout",
        "name": "Bollinger Bands",
        "name_zh": "布林带通道策略",
        "category": "volatility",
        "description": "Mean-reversion (buy lower band, sell upper band) or breakout (buy upper, exit mid).",
        "description_zh": "支持均值回归（触下轨买、触上轨卖）或动量突破（破上轨追多、回中轨离场）。",
        "params": [
            {"key": "period", "label": "BB Period", "type": "int", "default": 20, "min": 5, "max": 120},
            {"key": "std_dev", "label": "Std Dev", "type": "float", "default": 2.0, "min": 0.5, "max": 4.0},
            {"key": "mode", "label": "Mode (mean_reversion|breakout)", "type": "str", "default": "mean_reversion"},
        ],
    },
    {
        "id": "macd_momentum",
        "name": "MACD Momentum",
        "name_zh": "MACD 动量交叉",
        "category": "momentum",
        "description": "Long when MACD line is above signal line; exit to cash when below.",
        "description_zh": "MACD 快线上穿信号线持多，下穿信号线平仓。",
        "params": [
            {"key": "fast_period", "label": "Fast EMA", "type": "int", "default": 12, "min": 2, "max": 50},
            {"key": "slow_period", "label": "Slow EMA", "type": "int", "default": 26, "min": 5, "max": 120},
            {"key": "signal_period", "label": "Signal EMA", "type": "int", "default": 9, "min": 2, "max": 40},
        ],
    },
    {
        "id": "donchian_trend",
        "name": "Donchian Turtle Breakout",
        "name_zh": "唐奇安海龟通道突破",
        "category": "trend",
        "description": "Classic Turtle rule: enter on N-bar high breakout, exit on M-bar low breakdown.",
        "description_zh": "经典海龟交易法则：突破近 N 根高点开多，跌破近 M 根低点止损/止盈。",
        "params": [
            {"key": "entry_period", "label": "Entry High Bars", "type": "int", "default": 20, "min": 5, "max": 200},
            {"key": "exit_period", "label": "Exit Low Bars", "type": "int", "default": 10, "min": 2, "max": 120},
        ],
    },
    {
        "id": "dca_periodic",
        "name": "Systematic DCA",
        "name_zh": "周期定投策略",
        "category": "allocation",
        "description": "Invest a fixed slice of initial capital every N bars until fully deployed.",
        "description_zh": "每隔 N 根 K 线投入固定比例初始资金，适合与择时策略做基准对比。",
        "params": [
            {"key": "cadence_bars", "label": "Cadence (bars)", "type": "int", "default": 20, "min": 1, "max": 250},
            {"key": "tranches", "label": "Total Tranches", "type": "int", "default": 12, "min": 2, "max": 100},
        ],
    },
]


def _periods_per_year(interval: str, asset_type: str) -> float:
    is_crypto = asset_type == "crypto"
    trading_days = 365.0 if is_crypto else 252.0
    hours_per_day = 24.0 if is_crypto else 6.5
    mapping = {
        "1m": trading_days * hours_per_day * 60.0,
        "2m": trading_days * hours_per_day * 30.0,
        "5m": trading_days * hours_per_day * 12.0,
        "10m": trading_days * hours_per_day * 6.0,
        "15m": trading_days * hours_per_day * 4.0,
        "30m": trading_days * hours_per_day * 2.0,
        "60m": trading_days * hours_per_day,
        "4h": trading_days * (6.0 if is_crypto else 2.0),
        "12h": trading_days * (2.0 if is_crypto else 1.0),
        "24h": trading_days,
        "5D": trading_days / 5.0,
        "ALL": 52.0,
    }
    return mapping.get(interval, trading_days)


def _sma(values: List[float], period: int) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    window = sum(values[:period])
    out[period - 1] = window / period
    for i in range(period, len(values)):
        window += values[i] - values[i - period]
        out[i] = window / period
    return out


def _ema(values: List[float], period: int) -> List[Optional[float]]:
    out: List[Optional[float]] = [None] * len(values)
    if period <= 0 or len(values) < period:
        return out
    alpha = 2.0 / (period + 1.0)
    seed = sum(values[:period]) / period
    out[period - 1] = seed
    prev = seed
    for i in range(period, len(values)):
        prev = alpha * values[i] + (1.0 - alpha) * prev
        out[i] = prev
    return out


def _rsi(values: List[float], period: int) -> List[Optional[float]]:
    n = len(values)
    out: List[Optional[float]] = [None] * n
    if period <= 0 or n <= period:
        return out
    gains = 0.0
    losses = 0.0
    for i in range(1, period + 1):
        diff = values[i] - values[i - 1]
        if diff >= 0:
            gains += diff
        else:
            losses -= diff
    avg_gain = gains / period
    avg_loss = losses / period
    out[period] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    for i in range(period + 1, n):
        diff = values[i] - values[i - 1]
        g = diff if diff > 0 else 0.0
        l = -diff if diff < 0 else 0.0
        avg_gain = (avg_gain * (period - 1) + g) / period
        avg_loss = (avg_loss * (period - 1) + l) / period
        out[i] = 100.0 if avg_loss == 0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss)
    return out


def _bollinger(values: List[float], period: int, std_mult: float) -> Tuple[List[Optional[float]], List[Optional[float]], List[Optional[float]]]:
    n = len(values)
    mid: List[Optional[float]] = [None] * n
    upper: List[Optional[float]] = [None] * n
    lower: List[Optional[float]] = [None] * n
    if period <= 1 or n < period:
        return mid, upper, lower
    s1 = sum(values[:period])
    s2 = sum(x * x for x in values[:period])
    for i in range(period - 1, n):
        if i >= period:
            old = values[i - period]
            new = values[i]
            s1 += new - old
            s2 += new * new - old * old
        mean = s1 / period
        var = max(0.0, s2 / period - mean * mean)
        sd = math.sqrt(var)
        mid[i] = mean
        upper[i] = mean + std_mult * sd
        lower[i] = mean - std_mult * sd
    return mid, upper, lower


def _compute_signals(
    candles: List[Dict[str, Any]],
    strategy: str,
    params: Dict[str, Any],
) -> Tuple[List[Optional[float]], Dict[str, Any]]:
    """Return target position weight in [0.0, 1.0] decided at bar i close (applied at i+1 open).

    A value of None means 'hold current position without changing target weight'.
    """
    n = len(candles)
    closes = [float(c["close"]) for c in candles]
    highs = [float(c["high"]) for c in candles]
    lows = [float(c["low"]) for c in candles]
    targets: List[Optional[float]] = [None] * n
    resolved: Dict[str, Any] = {}

    if strategy == "sma_cross":
        fast = max(2, int(params.get("fast_period", 20)))
        slow = max(fast + 1, int(params.get("slow_period", 60)))
        resolved = {"fast_period": fast, "slow_period": slow}
        f_ma = _sma(closes, fast)
        s_ma = _sma(closes, slow)
        for i in range(n):
            if f_ma[i] is not None and s_ma[i] is not None:
                targets[i] = 1.0 if f_ma[i] > s_ma[i] else 0.0

    elif strategy == "rsi_mean_reversion":
        period = max(2, int(params.get("period", 14)))
        oversold = float(params.get("oversold", 30.0))
        overbought = float(params.get("overbought", 70.0))
        if oversold >= overbought:
            oversold, overbought = 30.0, 70.0
        resolved = {"period": period, "oversold": oversold, "overbought": overbought}
        rsi_vals = _rsi(closes, period)
        for i in range(n):
            r = rsi_vals[i]
            if r is None:
                continue
            if r <= oversold:
                targets[i] = 1.0
            elif r >= overbought:
                targets[i] = 0.0

    elif strategy == "bollinger_breakout":
        period = max(5, int(params.get("period", 20)))
        std_dev = max(0.5, float(params.get("std_dev", 2.0)))
        mode = str(params.get("mode", "mean_reversion")).strip().lower()
        if mode not in ("mean_reversion", "breakout"):
            mode = "mean_reversion"
        resolved = {"period": period, "std_dev": std_dev, "mode": mode}
        mid, upper, lower = _bollinger(closes, period, std_dev)
        for i in range(n):
            if mid[i] is None or upper[i] is None or lower[i] is None:
                continue
            px = closes[i]
            if mode == "mean_reversion":
                if px <= lower[i]:
                    targets[i] = 1.0
                elif px >= upper[i]:
                    targets[i] = 0.0
            else:
                if px >= upper[i]:
                    targets[i] = 1.0
                elif px <= mid[i]:
                    targets[i] = 0.0

    elif strategy == "macd_momentum":
        fast = max(2, int(params.get("fast_period", 12)))
        slow = max(fast + 1, int(params.get("slow_period", 26)))
        sig = max(2, int(params.get("signal_period", 9)))
        resolved = {"fast_period": fast, "slow_period": slow, "signal_period": sig}
        e_fast = _ema(closes, fast)
        e_slow = _ema(closes, slow)
        macd_series: List[float] = []
        macd_indices: List[int] = []
        for i in range(n):
            if e_fast[i] is not None and e_slow[i] is not None:
                macd_series.append(e_fast[i] - e_slow[i])
                macd_indices.append(i)
        sig_vals = _ema(macd_series, sig)
        for k, idx in enumerate(macd_indices):
            if sig_vals[k] is not None:
                targets[idx] = 1.0 if macd_series[k] > sig_vals[k] else 0.0

    elif strategy == "donchian_trend":
        entry_p = max(5, int(params.get("entry_period", 20)))
        exit_p = max(2, int(params.get("exit_period", 10)))
        resolved = {"entry_period": entry_p, "exit_period": exit_p}
        for i in range(max(entry_p, exit_p), n):
            # Strictly previous bars [i-entry_p .. i-1] so bar i close breaking prior N-bar high triggers entry
            prev_high = max(highs[i - entry_p : i])
            prev_low = min(lows[i - exit_p : i])
            if closes[i] > prev_high:
                targets[i] = 1.0
            elif closes[i] < prev_low:
                targets[i] = 0.0

    elif strategy == "dca_periodic":
        cadence = max(1, int(params.get("cadence_bars", 20)))
        tranches = max(2, int(params.get("tranches", 12)))
        resolved = {"cadence_bars": cadence, "tranches": tranches}
        deployed = 0
        for i in range(n):
            if i % cadence == 0 and deployed < tranches:
                deployed += 1
                targets[i] = min(1.0, deployed / tranches)
    else:
        raise ValueError(f"Unsupported strategy '{strategy}'. Choose from: {', '.join(s['id'] for s in STRATEGY_CATALOG)}")

    return targets, resolved


def run_backtest(
    candles: List[Dict[str, Any]],
    symbol: str,
    strategy: str = "sma_cross",
    params: Optional[Dict[str, Any]] = None,
    initial_capital: float = 100000.0,
    commission_bps: float = 5.0,
    slippage_bps: float = 2.0,
    interval: str = "24h",
    asset_type: str = "stock",
    start_time: Optional[int] = None,
    end_time: Optional[int] = None,
) -> Dict[str, Any]:
    """Run a zero-lookahead long/cash backtest over historical OHLCV candles."""
    t0 = time.perf_counter()
    params = params or {}

    if not math.isfinite(initial_capital) or initial_capital <= 0:
        raise ValueError("initial_capital must be a positive finite number")
    if not math.isfinite(commission_bps) or commission_bps < 0 or commission_bps > 500:
        raise ValueError("commission_bps must be between 0 and 500")
    if not math.isfinite(slippage_bps) or slippage_bps < 0 or slippage_bps > 500:
        raise ValueError("slippage_bps must be between 0 and 500")

    # Sort & filter candles chronologically
    clean = [
        {
            "time": int(c["time"]),
            "open": float(c["open"]),
            "high": float(c["high"]),
            "low": float(c["low"]),
            "close": float(c["close"]),
            "volume": float(c.get("volume", 0.0)),
        }
        for c in candles
        if float(c.get("open", 0)) > 0 and float(c.get("close", 0)) > 0
    ]
    clean.sort(key=lambda x: x["time"])
    if start_time is not None:
        clean = [c for c in clean if c["time"] >= int(start_time)]
    if end_time is not None:
        clean = [c for c in clean if c["time"] <= int(end_time)]

    if len(clean) < 15:
        raise ValueError(f"Insufficient historical bars ({len(clean)}) for backtest; need at least 15 bars.")

    targets, resolved_params = _compute_signals(clean, strategy, params)

    fee_rate = commission_bps / 10000.0
    slip_rate = slippage_bps / 10000.0

    cash = float(initial_capital)
    shares = 0.0
    avg_entry_price = 0.0
    entry_time: Optional[int] = None
    entry_fees_acc = 0.0
    total_fees = 0.0
    bars_in_market = 0

    first_close = clean[0]["close"]
    bm_shares = (initial_capital / (1.0 + fee_rate)) / first_close

    equities: List[float] = []
    bm_equities: List[float] = []
    drawdowns: List[float] = []
    bar_returns: List[float] = []
    trades: List[Dict[str, Any]] = []

    peak_equity = initial_capital
    max_dd = 0.0
    cur_dd_bars = 0
    max_dd_bars = 0

    # Pending order from bar i-1 close executes at bar i open (zero lookahead!)
    pending_target: Optional[float] = None

    for i, bar in enumerate(clean):
        open_px = bar["open"]
        close_px = bar["close"]
        ts = bar["time"]

        # 1. Execute pending signal at bar i open
        if pending_target is not None:
            cur_eq_at_open = cash + shares * open_px
            desired_notional = max(0.0, min(1.0, pending_target)) * cur_eq_at_open
            current_notional = shares * open_px
            delta_notional = desired_notional - current_notional

            if delta_notional > 1e-6 and cash > 1e-6:
                # Buy fill with adverse upward slippage
                fill_px = open_px * (1.0 + slip_rate)
                spend_budget = min(cash, delta_notional)
                gross_cost = spend_budget / (1.0 + fee_rate)
                fee = spend_budget - gross_cost
                bought_qty = gross_cost / fill_px
                if bought_qty > 0:
                    prev_cost = shares * avg_entry_price
                    shares += bought_qty
                    avg_entry_price = (prev_cost + bought_qty * fill_px) / shares
                    cash = max(0.0, cash - spend_budget)
                    total_fees += fee
                    entry_fees_acc += fee
                    if entry_time is None:
                        entry_time = ts
            elif delta_notional < -1e-6 and shares > 1e-12:
                # Sell fill with adverse downward slippage
                fill_px = open_px * (1.0 - slip_rate)
                sell_qty = shares if pending_target <= 1e-9 else min(shares, (-delta_notional) / open_px)
                gross_proceeds = sell_qty * fill_px
                fee = gross_proceeds * fee_rate
                net_proceeds = gross_proceeds - fee
                frac = sell_qty / shares if shares > 0 else 1.0
                alloc_entry_fee = entry_fees_acc * frac
                cost_basis = sell_qty * avg_entry_price
                realized = (net_proceeds - cost_basis) - alloc_entry_fee
                pnl_pct = (realized / cost_basis * 100.0) if cost_basis > 0 else 0.0

                trades.append(
                    {
                        "entry_time": entry_time or ts,
                        "exit_time": ts,
                        "entry_price": round(avg_entry_price, 6),
                        "exit_price": round(fill_px, 6),
                        "quantity": round(sell_qty, 6),
                        "pnl": round(realized, 2),
                        "pnl_pct": round(pnl_pct, 2),
                        "fees": round(fee + alloc_entry_fee, 2),
                        "status": "CLOSED",
                    }
                )

                cash += net_proceeds
                total_fees += fee
                entry_fees_acc = max(0.0, entry_fees_acc - alloc_entry_fee)
                shares = max(0.0, shares - sell_qty)
                if shares <= 1e-12:
                    shares = 0.0
                    avg_entry_price = 0.0
                    entry_time = None
                    entry_fees_acc = 0.0

        # 2. Mark-to-market at bar i close
        eq = cash + shares * close_px
        bm_eq = bm_shares * close_px
        if shares > 1e-12:
            bars_in_market += 1

        if equities:
            prev_eq = equities[-1]
            bar_returns.append((eq - prev_eq) / prev_eq if prev_eq > 0 else 0.0)
        equities.append(eq)
        bm_equities.append(bm_eq)

        if eq > peak_equity:
            peak_equity = eq
            cur_dd_bars = 0
            dd_pct = 0.0
        else:
            cur_dd_bars += 1
            max_dd_bars = max(max_dd_bars, cur_dd_bars)
            dd_pct = ((eq - peak_equity) / peak_equity * 100.0) if peak_equity > 0 else 0.0
            max_dd = min(max_dd, dd_pct)
        drawdowns.append(dd_pct)

        # 3. Record signal generated at bar i close for execution on bar i+1 open
        pending_target = targets[i]

    # Mark open position at end of period (informational mark-to-market entry in trade trace)
    if shares > 1e-12:
        last_bar = clean[-1]
        mtm_val = shares * last_bar["close"]
        cost_basis = shares * avg_entry_price
        unreal = mtm_val - cost_basis - entry_fees_acc
        trades.append(
            {
                "entry_time": entry_time or last_bar["time"],
                "exit_time": last_bar["time"],
                "entry_price": round(avg_entry_price, 6),
                "exit_price": round(last_bar["close"], 6),
                "quantity": round(shares, 6),
                "pnl": round(unreal, 2),
                "pnl_pct": round((unreal / cost_basis * 100.0) if cost_basis > 0 else 0.0, 2),
                "fees": round(entry_fees_acc, 2),
                "status": "OPEN_MTM",
            }
        )

    final_eq = equities[-1]
    final_bm = bm_equities[-1]
    total_ret_pct = (final_eq / initial_capital - 1.0) * 100.0
    bm_ret_pct = (final_bm / initial_capital - 1.0) * 100.0
    excess_ret_pct = total_ret_pct - bm_ret_pct

    # Annualization using actual calendar span (guarded against short intraday windows)
    span_years = max((clean[-1]["time"] - clean[0]["time"]) / (365.25 * 86400.0), 1.0 / 252.0)
    if final_eq > 0 and span_years >= 0.05:
        cagr_pct = ((final_eq / initial_capital) ** (1.0 / span_years) - 1.0) * 100.0
        bm_cagr_pct = ((final_bm / initial_capital) ** (1.0 / span_years) - 1.0) * 100.0
    else:
        cagr_pct = total_ret_pct
        bm_cagr_pct = bm_ret_pct

    ppy = _periods_per_year(interval, asset_type)
    n_ret = len(bar_returns)
    mean_r = sum(bar_returns) / n_ret if n_ret > 0 else 0.0
    if n_ret > 1:
        var_r = sum((r - mean_r) ** 2 for r in bar_returns) / (n_ret - 1)
        std_r = math.sqrt(max(0.0, var_r))
        downside_sq = [min(0.0, r) ** 2 for r in bar_returns]
        down_std = math.sqrt(sum(downside_sq) / n_ret)
    else:
        std_r = 0.0
        down_std = 0.0

    ann_vol_pct = std_r * math.sqrt(ppy) * 100.0
    rf_per_bar = 0.0425 / ppy
    sharpe = ((mean_r - rf_per_bar) / std_r * math.sqrt(ppy)) if std_r > 1e-12 else 0.0
    sortino = ((mean_r - rf_per_bar) / down_std * math.sqrt(ppy)) if down_std > 1e-12 else 0.0
    max_dd_abs = abs(max_dd)
    calmar = (cagr_pct / max_dd_abs) if max_dd_abs > 1e-6 else 0.0

    closed_trades = [tr for tr in trades if tr["status"] == "CLOSED"]
    wins = [tr for tr in closed_trades if tr["pnl"] > 0]
    losses = [tr for tr in closed_trades if tr["pnl"] < 0]
    gross_profit = sum(tr["pnl"] for tr in wins)
    gross_loss = abs(sum(tr["pnl"] for tr in losses))
    win_rate = (len(wins) / len(closed_trades) * 100.0) if closed_trades else 0.0
    profit_factor = (gross_profit / gross_loss) if gross_loss > 1e-9 else (99.99 if gross_profit > 0 else 0.0)
    avg_trade_ret = (
        sum(tr["pnl_pct"] for tr in closed_trades) / len(closed_trades) if closed_trades else 0.0
    )
    exposure_pct = (bars_in_market / len(clean)) * 100.0

    # Downsample chart curve cleanly to <= 500 points while always preserving first & last bars
    max_pts = 500
    step = max(1, len(clean) // max_pts)
    curve_indices = list(range(0, len(clean), step))
    if curve_indices[-1] != len(clean) - 1:
        curve_indices.append(len(clean) - 1)
    equity_curve = [
        {
            "time": clean[idx]["time"],
            "equity": round(equities[idx], 2),
            "benchmark_equity": round(bm_equities[idx], 2),
            "drawdown_pct": round(drawdowns[idx], 2),
        }
        for idx in curve_indices
    ]

    elapsed_ms = round((time.perf_counter() - t0) * 1000.0, 2)

    return {
        "symbol": symbol.upper(),
        "asset_type": asset_type,
        "interval": interval,
        "strategy": strategy,
        "params": resolved_params,
        "bars_analyzed": len(clean),
        "start_time": clean[0]["time"],
        "end_time": clean[-1]["time"],
        "initial_capital": round(initial_capital, 2),
        "commission_bps": commission_bps,
        "slippage_bps": slippage_bps,
        "execution_ms": elapsed_ms,
        "metrics": {
            "final_equity": round(final_eq, 2),
            "benchmark_final_equity": round(final_bm, 2),
            "total_return_pct": round(total_ret_pct, 2),
            "benchmark_return_pct": round(bm_ret_pct, 2),
            "excess_return_pct": round(excess_ret_pct, 2),
            "cagr_pct": round(cagr_pct, 2),
            "benchmark_cagr_pct": round(bm_cagr_pct, 2),
            "annualized_volatility_pct": round(ann_vol_pct, 2),
            "sharpe_ratio": round(sharpe, 3),
            "sortino_ratio": round(sortino, 3),
            "calmar_ratio": round(calmar, 3),
            "max_drawdown_pct": round(max_dd, 2),
            "max_drawdown_duration_bars": max_dd_bars,
            "win_rate_pct": round(win_rate, 2),
            "profit_factor": round(min(profit_factor, 99.99), 2),
            "total_trades": len(closed_trades),
            "avg_trade_return_pct": round(avg_trade_ret, 2),
            "exposure_pct": round(exposure_pct, 2),
            "total_fees_paid": round(total_fees, 2),
        },
        "equity_curve": equity_curve,
        "trades": trades[-200:],
    }


def compare_strategies(
    candles: List[Dict[str, Any]],
    symbol: str,
    runs: Optional[List[Dict[str, Any]]] = None,
    initial_capital: float = 100000.0,
    commission_bps: float = 5.0,
    slippage_bps: float = 2.0,
    interval: str = "24h",
    asset_type: str = "stock",
) -> Dict[str, Any]:
    """Run multiple strategies/parameter sets on the exact same bars and compute structured KPI diffs."""
    t0 = time.perf_counter()
    if not runs:
        runs = [{"strategy": s["id"], "params": {}} for s in STRATEGY_CATALOG]

    results: List[Dict[str, Any]] = []
    for spec in runs[:8]:
        strat = str(spec.get("strategy", "sma_cross"))
        p = spec.get("params") or {}
        res = run_backtest(
            candles=candles,
            symbol=symbol,
            strategy=strat,
            params=p,
            initial_capital=initial_capital,
            commission_bps=commission_bps,
            slippage_bps=slippage_bps,
            interval=interval,
            asset_type=asset_type,
        )
        results.append(
            {
                "strategy": res["strategy"],
                "params": res["params"],
                "metrics": res["metrics"],
                "execution_ms": res["execution_ms"],
            }
        )

    ranked = sorted(results, key=lambda r: r["metrics"]["sharpe_ratio"], reverse=True)
    leader = ranked[0] if ranked else None

    # Structured diff relative to top Sharpe strategy (inspired by diffable state comparisons)
    diffs = []
    for r in ranked:
        m = r["metrics"]
        lm = leader["metrics"] if leader else m
        diffs.append(
            {
                **r,
                "delta_vs_best": {
                    "sharpe_diff": round(m["sharpe_ratio"] - lm["sharpe_ratio"], 3),
                    "cagr_diff_pct": round(m["cagr_pct"] - lm["cagr_pct"], 2),
                    "max_dd_diff_pct": round(m["max_drawdown_pct"] - lm["max_drawdown_pct"], 2),
                    "return_diff_pct": round(m["total_return_pct"] - lm["total_return_pct"], 2),
                },
            }
        )

    return {
        "symbol": symbol.upper(),
        "interval": interval,
        "bars_analyzed": len(candles),
        "best_by_sharpe": leader["strategy"] if leader else None,
        "total_execution_ms": round((time.perf_counter() - t0) * 1000.0, 2),
        "comparisons": diffs,
    }
