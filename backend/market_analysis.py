"""Deterministic multi-indicator technical & statistical analysis snapshot for AI & terminal research."""

from __future__ import annotations

import math
from typing import Any, Dict, List, Optional

import quant_backtest


def _latest(series: List[Optional[float]]) -> Optional[float]:
    for v in reversed(series):
        if v is not None and math.isfinite(v):
            return v
    return None


def compute_technical_snapshot(
    candles: List[Dict[str, Any]],
    symbol: str,
    interval: str = "24h",
    asset_type: str = "stock",
) -> Dict[str, Any]:
    """Compute trend, momentum, volatility, volume, and key support/resistance metrics from K-lines."""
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
        if float(c.get("close", 0)) > 0
    ]
    clean.sort(key=lambda x: x["time"])
    if len(clean) < 10:
        raise ValueError(f"Insufficient candles ({len(clean)}) for technical analysis.")

    closes = [c["close"] for c in clean]
    highs = [c["high"] for c in clean]
    lows = [c["low"] for c in clean]
    vols = [c["volume"] for c in clean]
    last = closes[-1]

    ma5 = _latest(quant_backtest._sma(closes, 5))
    ma20 = _latest(quant_backtest._sma(closes, 20))
    ma50 = _latest(quant_backtest._sma(closes, 50))
    ma200 = _latest(quant_backtest._sma(closes, 200))
    rsi14 = _latest(quant_backtest._rsi(closes, 14))
    bb_mid, bb_up, bb_low = quant_backtest._bollinger(closes, 20, 2.0)
    b_mid, b_up, b_low = _latest(bb_mid), _latest(bb_up), _latest(bb_low)

    # MACD (12, 26, 9)
    e12 = quant_backtest._ema(closes, 12)
    e26 = quant_backtest._ema(closes, 26)
    macd_vals = [e12[i] - e26[i] for i in range(len(closes)) if e12[i] is not None and e26[i] is not None]
    sig_vals = quant_backtest._ema(macd_vals, 9) if len(macd_vals) >= 9 else []
    macd_line = macd_vals[-1] if macd_vals else None
    macd_sig = _latest(sig_vals) if sig_vals else None
    macd_hist = (macd_line - macd_sig) if (macd_line is not None and macd_sig is not None) else None

    # ATR(14)
    trs: List[float] = []
    for i in range(1, len(clean)):
        tr = max(
            highs[i] - lows[i],
            abs(highs[i] - closes[i - 1]),
            abs(lows[i] - closes[i - 1]),
        )
        trs.append(tr)
    atr14 = sum(trs[-14:]) / min(14, len(trs)) if trs else 0.0
    atr_pct = (atr14 / last * 100.0) if last > 0 else 0.0

    # Annualized realized volatility over trailing 30 bars
    tail_rets = [
        (closes[i] - closes[i - 1]) / closes[i - 1]
        for i in range(max(1, len(closes) - 30), len(closes))
        if closes[i - 1] > 0
    ]
    if len(tail_rets) > 1:
        mean_r = sum(tail_rets) / len(tail_rets)
        std_r = math.sqrt(sum((r - mean_r) ** 2 for r in tail_rets) / (len(tail_rets) - 1))
        ann_vol_30 = std_r * math.sqrt(365.0 if asset_type == "crypto" else 252.0) * 100.0
    else:
        ann_vol_30 = 0.0

    # Trailing multi-horizon returns (daily bars default)
    def _ret_back(bars: int) -> Optional[float]:
        if len(closes) <= bars or closes[-1 - bars] <= 0:
            return None
        return round((last / closes[-1 - bars] - 1.0) * 100.0, 2)

    lookback_52w = min(len(clean), 365 if asset_type == "crypto" else 252)
    high_52w = max(highs[-lookback_52w:])
    low_52w = min(lows[-lookback_52w:])
    pct_from_52w_high = round((last / high_52w - 1.0) * 100.0, 2) if high_52w > 0 else 0.0
    pct_from_52w_low = round((last / low_52w - 1.0) * 100.0, 2) if low_52w > 0 else 0.0

    # Recent 20-bar support/resistance & volume surge
    sup_20 = min(lows[-20:])
    res_20 = max(highs[-20:])
    avg_vol_20 = sum(vols[-20:]) / min(20, len(vols)) if vols else 0.0
    vol_ratio = round(vols[-1] / avg_vol_20, 2) if avg_vol_20 > 0 else 1.0

    # Trend regime classification
    if ma50 is not None and ma200 is not None:
        if last > ma50 > ma200:
            regime = "STRONG_UPTREND (Price > MA50 > MA200)"
        elif last < ma50 < ma200:
            regime = "STRONG_DOWNTREND (Price < MA50 < MA200)"
        elif last > ma200:
            regime = "BULLISH_CONSOLIDATION (Price > MA200)"
        else:
            regime = "BEARISH_RECOVERY_OR_RANGE (Price < MA200)"
    elif ma20 is not None:
        regime = "ABOVE_MA20" if last > ma20 else "BELOW_MA20"
    else:
        regime = "INSUFFICIENT_TREND_HISTORY"

    bb_pct_b = None
    if b_up is not None and b_low is not None and (b_up - b_low) > 1e-9:
        bb_pct_b = round((last - b_low) / (b_up - b_low), 3)

    return {
        "symbol": symbol.upper(),
        "interval": interval,
        "asset_type": asset_type,
        "bars_analyzed": len(clean),
        "last_close": round(last, 6),
        "trend_regime": regime,
        "moving_averages": {
            "ma5": round(ma5, 4) if ma5 is not None else None,
            "ma20": round(ma20, 4) if ma20 is not None else None,
            "ma50": round(ma50, 4) if ma50 is not None else None,
            "ma200": round(ma200, 4) if ma200 is not None else None,
            "golden_cross": bool(ma50 > ma200) if (ma50 is not None and ma200 is not None) else None,
        },
        "momentum": {
            "rsi_14": round(rsi14, 2) if rsi14 is not None else None,
            "rsi_state": (
                "OVERBOUGHT"
                if (rsi14 is not None and rsi14 >= 70)
                else ("OVERSOLD" if (rsi14 is not None and rsi14 <= 30) else "NEUTRAL")
            ),
            "macd": round(macd_line, 4) if macd_line is not None else None,
            "macd_signal": round(macd_sig, 4) if macd_sig is not None else None,
            "macd_histogram": round(macd_hist, 4) if macd_hist is not None else None,
        },
        "volatility": {
            "atr_14": round(atr14, 4),
            "atr_pct": round(atr_pct, 2),
            "realized_vol_30d_ann_pct": round(ann_vol_30, 2),
            "bollinger_upper": round(b_up, 4) if b_up is not None else None,
            "bollinger_mid": round(b_mid, 4) if b_mid is not None else None,
            "bollinger_lower": round(b_low, 4) if b_low is not None else None,
            "bollinger_pct_b": bb_pct_b,
        },
        "levels_and_returns": {
            "high_52w": round(high_52w, 4),
            "low_52w": round(low_52w, 4),
            "pct_from_52w_high": pct_from_52w_high,
            "pct_from_52w_low": pct_from_52w_low,
            "support_20bar": round(sup_20, 4),
            "resistance_20bar": round(res_20, 4),
            "volume_vs_20bar_avg": vol_ratio,
            "ret_5bar_pct": _ret_back(5),
            "ret_20bar_pct": _ret_back(20),
            "ret_60bar_pct": _ret_back(60),
            "ret_252bar_pct": _ret_back(252),
        },
    }
