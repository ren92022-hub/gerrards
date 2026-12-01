"""Institutional Black-Scholes-Merton Options Pricing, Volatility Smile & Greeks Engine.

Supports live synthetic option chains (Calls & Puts) across US Equities, Cryptocurrencies,
and Global Commodities using real-time underlying spot prices from Gerrard's market data service.
"""

from __future__ import annotations

import math
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Tuple

RISK_FREE_RATE = 0.0425  # 4.25% annualized USD risk-free benchmark

# Standard expiration buckets (days from now)
EXPIRY_BUCKETS: List[Tuple[str, int]] = [
    ("1D", 1),
    ("3D", 3),
    ("7D", 7),
    ("14D", 14),
    ("30D", 30),
    ("90D", 90),
]

# Calibrated base ATM implied volatility (annualized) by ticker / asset class
BASE_IV_MAP: Dict[str, float] = {
    # Crypto
    "BTCUSDT": 0.54,
    "ETHUSDT": 0.66,
    "SOLUSDT": 0.84,
    "BNBUSDT": 0.58,
    "XRPUSDT": 0.78,
    "DOGEUSDT": 0.92,
    "ADAUSDT": 0.80,
    "AVAXUSDT": 0.85,
    "LINKUSDT": 0.82,
    "SUIUSDT": 0.90,
    # Mega-cap & High-beta US Equities
    "NVDA": 0.52,
    "MU": 0.56,
    "TSLA": 0.64,
    "GOOGL": 0.30,
    "AAPL": 0.25,
    "MSFT": 0.24,
    "AMZN": 0.32,
    "META": 0.38,
    "AVGO": 0.44,
    "TSM": 0.40,
    "DXYZ": 0.88,
    "RKLB": 0.76,
    "AMD": 0.50,
    "BRK-B": 0.18,
    "LLY": 0.34,
    "JPM": 0.24,
    "WMT": 0.21,
    "V": 0.22,
    "PLTR": 0.66,
    "COST": 0.23,
    "NFLX": 0.38,
    "ORCL": 0.36,
    "GS": 0.28,
    "COIN": 0.74,
    # Commodities
    "XAUUSD": 0.17,
    "XBRUSD": 0.36,
    "XTIUSD": 0.38,
    "XAGUSD": 0.29,
    "XNGUSD": 0.62,
    "XCUUSD": 0.26,
    "XPTUSD": 0.25,
    "XPDUSD": 0.38,
    "SOYUSD": 0.22,
    "WHTUSD": 0.28,
    "CRNUSD": 0.24,
    "COFUSD": 0.34,
}


def _norm_cdf(x: float) -> float:
    return 0.5 * (1.0 + math.erf(x / math.sqrt(2.0)))


def _norm_pdf(x: float) -> float:
    return math.exp(-0.5 * x * x) / math.sqrt(2.0 * math.pi)


def get_contract_multiplier(asset_type: str) -> float:
    """US equity options represent 100 shares per contract; Crypto & Commodity options represent 1 unit per contract."""
    return 100.0 if asset_type == "stock" else 1.0


def get_base_iv(symbol: str, asset_type: str) -> float:
    s = symbol.upper().strip()
    if s in BASE_IV_MAP:
        return BASE_IV_MAP[s]
    if asset_type == "crypto":
        return 0.78
    if asset_type == "commodity":
        return 0.30
    return 0.36


def compute_skewed_iv(
    spot: float,
    strike: float,
    t_years: float,
    base_iv: float,
    option_type: str = "CALL",
) -> float:
    """Realistic volatility smile + downside put skew + short-term term structure uplift."""
    if spot <= 0 or strike <= 0:
        return base_iv
    moneyness = math.log(strike / spot)
    # Smile curvature (wings more expensive) + negative equity/crypto skew (downside puts higher IV)
    smile = 0.42 * (moneyness * moneyness)
    skew = -0.14 * moneyness
    # Slight put-call skew difference
    type_adj = 0.012 if option_type == "PUT" and strike < spot else 0.0
    # Short-dated term structure lift
    days = max(0.25, t_years * 365.0)
    term_adj = 0.06 / math.sqrt(days)
    iv = base_iv * (1.0 + smile + skew) + type_adj + term_adj
    return round(max(0.08, min(2.50, iv)), 4)


def black_scholes_price_and_greeks(
    spot: float,
    strike: float,
    t_years: float,
    iv: float,
    option_type: str,
    r: float = RISK_FREE_RATE,
) -> Dict[str, float]:
    """Compute exact Black-Scholes-Merton price and Greeks (Delta, Gamma, Theta/day, Vega/1%IV)."""
    opt = option_type.upper()
    if spot <= 0 or strike <= 0:
        return {
            "price": 0.0,
            "intrinsic": 0.0,
            "time_value": 0.0,
            "delta": 0.0,
            "gamma": 0.0,
            "theta": 0.0,
            "vega": 0.0,
        }

    intrinsic = max(0.0, spot - strike) if opt == "CALL" else max(0.0, strike - spot)

    # At or past expiration -> exact intrinsic settlement
    if t_years <= 1e-6 or iv <= 1e-6:
        if opt == "CALL":
            delta = 1.0 if spot > strike else (0.5 if spot == strike else 0.0)
        else:
            delta = -1.0 if spot < strike else (-0.5 if spot == strike else 0.0)
        return {
            "price": round(intrinsic, 6),
            "intrinsic": round(intrinsic, 6),
            "time_value": 0.0,
            "delta": delta,
            "gamma": 0.0,
            "theta": 0.0,
            "vega": 0.0,
        }

    sqrt_t = math.sqrt(t_years)
    d1 = (math.log(spot / strike) + (r + 0.5 * iv * iv) * t_years) / (iv * sqrt_t)
    d2 = d1 - iv * sqrt_t
    pdf_d1 = _norm_pdf(d1)
    disc = math.exp(-r * t_years)

    if opt == "CALL":
        cdf_d1 = _norm_cdf(d1)
        cdf_d2 = _norm_cdf(d2)
        price = max(0.0, spot * cdf_d1 - strike * disc * cdf_d2)
        delta = cdf_d1
        theta_annual = -(spot * pdf_d1 * iv) / (2.0 * sqrt_t) - r * strike * disc * cdf_d2
    else:
        cdf_neg_d1 = _norm_cdf(-d1)
        cdf_neg_d2 = _norm_cdf(-d2)
        price = max(0.0, strike * disc * cdf_neg_d2 - spot * cdf_neg_d1)
        delta = _norm_cdf(d1) - 1.0
        theta_annual = -(spot * pdf_d1 * iv) / (2.0 * sqrt_t) + r * strike * disc * cdf_neg_d2

    gamma = pdf_d1 / (spot * iv * sqrt_t)
    theta_daily = theta_annual / 365.0
    vega_per_1pct = (spot * pdf_d1 * sqrt_t) / 100.0

    # Round cleanly relative to price scale (supports sub-penny crypto like PEPEUSDT/SHIBUSDT)
    dec = 8 if spot < 0.01 else (6 if spot < 1 else (4 if spot < 20 else 2))
    min_tick = 10 ** (-dec)
    if price < min_tick and t_years > 1e-4:
        price = min_tick

    time_val = max(0.0, price - intrinsic)
    return {
        "price": round(price, dec),
        "intrinsic": round(intrinsic, dec),
        "time_value": round(time_val, dec),
        "delta": round(delta, 4),
        "gamma": round(gamma, 6),
        "theta": round(theta_daily, dec if dec >= 4 else 4),
        "vega": round(vega_per_1pct, dec if dec >= 4 else 4),
    }


def _strike_step(spot: float) -> float:
    """Select clean institutional strike intervals matching exchange conventions (~1.5%-3% step)."""
    if spot >= 25000:
        return 1000.0
    if spot >= 5000:
        return 250.0
    if spot >= 2000:
        return 50.0
    if spot >= 900:
        return 25.0
    if spot >= 350:
        return 10.0
    if spot >= 150:
        return 5.0
    if spot >= 75:
        return 2.5
    if spot >= 25:
        return 1.0
    if spot >= 8:
        return 0.5
    if spot >= 2:
        return 0.25
    if spot >= 0.5:
        return 0.05
    if spot >= 0.05:
        return 0.005
    if spot >= 0.005:
        return 0.0005
    return round(max(1e-8, spot * 0.05), 8)


def generate_expirations(now_ts: int | None = None) -> List[Dict[str, Any]]:
    """Generate 6 clean upcoming option expiration dates anchored to UTC 16:00."""
    now = now_ts or int(time.time())
    base_dt = datetime.fromtimestamp(now, tz=timezone.utc)
    exps: List[Dict[str, Any]] = []
    seen_dates = set()

    for code, days in EXPIRY_BUCKETS:
        target = (base_dt + timedelta(days=days)).replace(hour=20, minute=0, second=0, microsecond=0)
        date_str = target.strftime("%Y-%m-%d")
        if date_str in seen_dates:
            continue
        seen_dates.add(date_str)
        exp_ts = int(target.timestamp())
        dte = max(0.1, (exp_ts - now) / 86400.0)
        exps.append(
            {
                "code": code,
                "expiry_date": date_str,
                "expiry_ts": exp_ts,
                "dte_days": round(dte, 1),
            }
        )
    return exps


def parse_expiry_ts(expiry_date: str) -> int:
    """Convert YYYY-MM-DD expiry date string into deterministic UTC 20:00 expiry timestamp."""
    dt = datetime.strptime(expiry_date.strip(), "%Y-%m-%d").replace(
        hour=20, minute=0, second=0, microsecond=0, tzinfo=timezone.utc
    )
    return int(dt.timestamp())


def format_contract_code(symbol: str, expiry_date: str, strike: float, option_type: str) -> str:
    """Institutional contract symbol e.g. BTC-20261206-60000-C or NVDA-20261206-150-P."""
    base = symbol.upper().replace("USDT", "")
    ymd = expiry_date.replace("-", "")
    k_str = f"{strike:g}"
    cp = "C" if option_type.upper() == "CALL" else "P"
    return f"{base}-{ymd}-{k_str}-{cp}"


def price_single_option(
    symbol: str,
    asset_type: str,
    spot: float,
    strike: float,
    expiry_date: str,
    option_type: str,
    now_ts: int | None = None,
) -> Dict[str, Any]:
    """Price any specific option contract live given current underlying spot price."""
    now = now_ts or int(time.time())
    exp_ts = parse_expiry_ts(expiry_date)
    t_years = max(0.0, (exp_ts - now) / (365.0 * 86400.0))
    dte_days = max(0.0, (exp_ts - now) / 86400.0)
    base_iv = get_base_iv(symbol, asset_type)
    iv = compute_skewed_iv(spot, strike, max(t_years, 1e-4), base_iv, option_type.upper())
    bs = black_scholes_price_and_greeks(spot, strike, t_years, iv, option_type.upper())

    mark = bs["price"]
    # Realistic tight bid-ask spread (~0.8%–2.5% of mark, wider on deep OTM)
    half_spread_pct = 0.008 + min(0.025, abs(spot - strike) / max(spot, 1e-9) * 0.08)
    dec = 8 if spot < 0.01 else (6 if spot < 1 else (4 if spot < 20 else 2))
    tick = 10 ** (-dec)
    bid = round(max(tick, mark * (1.0 - half_spread_pct)), dec) if mark > tick else tick
    ask = round(max(bid + tick, mark * (1.0 + half_spread_pct)), dec)

    mult = get_contract_multiplier(asset_type)
    in_the_money = (spot > strike) if option_type.upper() == "CALL" else (spot < strike)
    breakeven = round(strike + mark if option_type.upper() == "CALL" else strike - mark, dec)
    leverage_eff = round(abs(bs["delta"]) * spot / max(mark, 1e-9), 2) if mark > 0 else 0.0

    return {
        "contract_symbol": format_contract_code(symbol, expiry_date, strike, option_type),
        "underlying": symbol.upper(),
        "asset_type": asset_type,
        "option_type": option_type.upper(),
        "strike": strike,
        "expiry_date": expiry_date,
        "expiry_ts": exp_ts,
        "dte_days": round(dte_days, 1),
        "multiplier": mult,
        "mark_price": mark,
        "bid": bid,
        "ask": ask,
        "iv": round(iv * 100.0, 1),  # Percentage e.g. 54.2 (%)
        "delta": bs["delta"],
        "gamma": bs["gamma"],
        "theta": bs["theta"],
        "vega": bs["vega"],
        "intrinsic": bs["intrinsic"],
        "time_value": bs["time_value"],
        "itm": in_the_money,
        "breakeven": breakeven,
        "effective_leverage": leverage_eff,
    }


def build_options_chain(
    symbol: str,
    asset_type: str,
    spot: float,
    expiry_date: str | None = None,
    num_strikes_each_side: int = 5,
) -> Dict[str, Any]:
    """Build a complete institutional T-Quote Options Chain (Calls + Puts across 11 strikes)."""
    now = int(time.time())
    expirations = generate_expirations(now)
    selected_exp = expirations[2] if len(expirations) > 2 else expirations[0]  # Default 7D Weekly
    if expiry_date:
        match = next((e for e in expirations if e["expiry_date"] == expiry_date), None)
        if match:
            selected_exp = match
        else:
            exp_ts = parse_expiry_ts(expiry_date)
            selected_exp = {
                "code": "CUSTOM",
                "expiry_date": expiry_date,
                "expiry_ts": exp_ts,
                "dte_days": round(max(0.0, (exp_ts - now) / 86400.0), 1),
            }

    step = _strike_step(spot)
    strike_dec = 8 if spot < 0.01 else 6
    atm_strike = round(round(spot / step) * step, strike_dec)
    if atm_strike <= 0:
        atm_strike = round(spot, strike_dec)

    strikes: List[float] = []
    for k_idx in range(-num_strikes_each_side, num_strikes_each_side + 1):
        val = round(atm_strike + k_idx * step, strike_dec)
        if val > 0:
            strikes.append(val)

    rows: List[Dict[str, Any]] = []
    for k in strikes:
        call_data = price_single_option(symbol, asset_type, spot, k, selected_exp["expiry_date"], "CALL", now)
        put_data = price_single_option(symbol, asset_type, spot, k, selected_exp["expiry_date"], "PUT", now)
        rows.append(
            {
                "strike": k,
                "is_atm": abs(k - atm_strike) < (step * 0.25),
                "call": call_data,
                "put": put_data,
            }
        )

    return {
        "symbol": symbol.upper(),
        "asset_type": asset_type,
        "spot_price": spot,
        "multiplier": get_contract_multiplier(asset_type),
        "atm_strike": atm_strike,
        "base_iv": round(get_base_iv(symbol, asset_type) * 100.0, 1),
        "expirations": expirations,
        "selected_expiry": selected_exp,
        "chain": rows,
        "updated_at": now,
    }


def calc_short_option_margin(
    spot: float,
    strike: float,
    option_type: str,
    premium: float,
    multiplier: float,
    contracts: float,
) -> float:
    """Standard Reg-T / exchange-style initial collateral margin for writing (selling) Calls or Puts."""
    opt = option_type.upper()
    otm_amount = max(0.0, strike - spot) if opt == "CALL" else max(0.0, spot - strike)
    # Margin per unit = premium + max(20% * spot - OTM, 10% * spot)
    unit_margin = premium + max(0.20 * spot - otm_amount, 0.10 * spot)
    # For Short Put, cap max loss margin at strike price itself (cash-secured put)
    if opt == "PUT":
        unit_margin = min(unit_margin, strike)
    return round(max(premium, unit_margin) * multiplier * contracts, 6)


def calc_option_fee(spot: float, premium: float, asset_type: str, multiplier: float, contracts: float) -> float:
    """Institutional option fee: $0.65/contract for US Equities, or 0.03% of underlying (capped at 12.5% of premium)."""
    if asset_type == "stock":
        return round(max(0.01, 0.65 * contracts), 4)
    raw_fee = spot * multiplier * contracts * 0.0003
    cap_fee = premium * multiplier * contracts * 0.125
    return round(min(raw_fee, cap_fee), 4)
