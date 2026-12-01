"""Live market data service (Binance + Yahoo Finance) with resampling & graceful fallback."""

from __future__ import annotations

import asyncio
import hashlib
import math
import time
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

import httpx

import etf_catalog
from profiles import (
    COMMODITY_PROFILES,
    CRYPTO_PROFILES,
    DEFAULT_COMMODITY_UNIVERSE,
    DEFAULT_CRYPTO_UNIVERSE,
    DEFAULT_STOCK_UNIVERSE,
    INDICES_CATALOG,
    STOCK_PROFILES,
    YAHOO_TO_COMMODITY_MAP,
    canonicalize_symbol,
    get_static_profile,
    is_commodity_symbol,
    is_crypto_symbol,
    resolve_yahoo_symbol,
)

class SymbolNotFoundError(ValueError):
    """Raised when a requested stock or cryptocurrency symbol does not exist."""


BINANCE_BASE = "https://data-api.binance.vision"
YAHOO_CHART_HOSTS = [
    "https://query1.finance.yahoo.com/v8/finance/chart",
    "https://query2.finance.yahoo.com/v8/finance/chart",
]
YAHOO_SEARCH_URL = "https://query2.finance.yahoo.com/v1/finance/search"

HTTP_HEADERS = {
    "User-Agent": "Mozilla/5.0",
}

_YAHOO_SEM = asyncio.Semaphore(6)


async def _yahoo_get_chart(client: httpx.AsyncClient, symbol: str, params: Dict[str, str]) -> Optional[Dict[str, Any]]:
    async with _YAHOO_SEM:
        for base in YAHOO_CHART_HOSTS:
            try:
                r = await client.get(f"{base}/{symbol}", params=params)
                if r.status_code == 200:
                    data = r.json()
                    if data.get("chart", {}).get("error"):
                        raise SymbolNotFoundError(f"未找到标的代码「{symbol}」")
                    return data
                if r.status_code == 404:
                    raise SymbolNotFoundError(f"未找到标的代码「{symbol}」")
            except SymbolNotFoundError:
                raise
            except Exception:
                continue
    return None

# Lightweight in-memory TTL cache
_CACHE: Dict[str, Tuple[float, Any]] = {}


def _cache_get(key: str) -> Optional[Any]:
    entry = _CACHE.get(key)
    if entry and entry[0] > time.time():
        return entry[1]
    return None


def _cache_set(key: str, value: Any, ttl: float) -> Any:
    _CACHE[key] = (time.time() + ttl, value)
    return value


def _get_client() -> httpx.AsyncClient:
    return httpx.AsyncClient(headers=HTTP_HEADERS, timeout=httpx.Timeout(8.0, connect=4.0), follow_redirects=True)


def get_trading_hours_info(symbol: str, asset_type: str, exchange: str = "") -> Dict[str, Any]:
    """Compute exact real-time trading hours & market open status (bilingual CN + EN)."""
    if asset_type == "crypto":
        return {
            "status": "OPEN",
            "status_label": "交易中 · 24/7",
            "status_label_en": "LIVE · 24/7",
            "schedule": "全天候 00:00–24:00 (无休市)",
            "schedule_en": "24/7 Continuous Global Market",
            "session": "24/7 Continuous",
        }

    et_tz = ZoneInfo("America/New_York")
    now_et = datetime.now(et_tz)
    weekday = now_et.weekday()  # 0=Mon .. 6=Sun
    hhmm = now_et.hour * 60 + now_et.minute

    if asset_type == "commodity":
        # CME Globex / ICE Commodities: Sun 18:00 ET to Fri 17:00 ET (daily maintenance 17:00-18:00 ET)
        is_weekend_closed = (
            weekday == 5
            or (weekday == 4 and hhmm >= 17 * 60)
            or (weekday == 6 and hhmm < 18 * 60)
        )
        is_maint = not is_weekend_closed and (17 * 60 <= hhmm < 18 * 60)
        if is_weekend_closed:
            st, lbl, lbl_en = "CLOSED", "周末休市", "Weekend Closed"
        elif is_maint:
            st, lbl, lbl_en = "CLOSED", "日间结算维护", "Daily Settlement Break"
        else:
            st, lbl, lbl_en = "OPEN", "电子盘交易中 · 23h", "Electronic Trading · 23h"
        return {
            "status": st,
            "status_label": lbl,
            "status_label_en": lbl_en,
            "schedule": "CME/ICE 全球电子盘 · 周日 18:00–周五 17:00 ET (每日 23h)",
            "schedule_en": "CME/ICE Globex · Sun 18:00–Fri 17:00 ET (23h/day)",
            "session": "Globex 23h" if st == "OPEN" else "Closed",
        }

    if symbol == "000001.SS" or exchange == "SSE":
        cn_tz = ZoneInfo("Asia/Shanghai")
        now_cn = datetime.now(cn_tz)
        m = now_cn.hour * 60 + now_cn.minute
        is_open = now_cn.weekday() < 5 and ((9 * 60 + 30 <= m < 11 * 60 + 30) or (13 * 60 <= m < 15 * 60))
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "上海 09:30–11:30 / 13:00–15:00 (CST)",
            "schedule_en": "Shanghai 09:30–11:30 / 13:00–15:00 (CST)",
            "session": "SSE Regular" if is_open else "Closed",
        }

    if symbol == "^N225" or exchange == "TSE":
        jp_tz = ZoneInfo("Asia/Tokyo")
        now_jp = datetime.now(jp_tz)
        m = now_jp.hour * 60 + now_jp.minute
        is_open = now_jp.weekday() < 5 and ((9 * 60 <= m < 11 * 60 + 30) or (12 * 60 + 30 <= m < 15 * 60 + 30))
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "东京 09:00–11:30 / 12:30–15:30 (JST)",
            "schedule_en": "Tokyo 09:00–11:30 / 12:30–15:30 (JST)",
            "session": "TSE Regular" if is_open else "Closed",
        }

    if symbol == "^KS11" or exchange == "KRX":
        kr_tz = ZoneInfo("Asia/Seoul")
        now_kr = datetime.now(kr_tz)
        m = now_kr.hour * 60 + now_kr.minute
        is_open = now_kr.weekday() < 5 and (9 * 60 <= m < 15 * 60 + 30)
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "首尔 09:00–15:30 (KST)",
            "schedule_en": "Seoul 09:00–15:30 (KST)",
            "session": "KRX Regular" if is_open else "Closed",
        }

    if symbol in ("^GDAXI", "^FCHI", "^STOXX50E") or exchange in ("XETRA", "EURONEXT", "STOXX"):
        eu_tz = ZoneInfo("Europe/Berlin")
        now_eu = datetime.now(eu_tz)
        m = now_eu.hour * 60 + now_eu.minute
        is_open = now_eu.weekday() < 5 and (9 * 60 <= m < 17 * 60 + 30)
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "欧洲 09:00–17:30 (CET/CEST)",
            "schedule_en": "Europe 09:00–17:30 (CET/CEST)",
            "session": "Europe Regular" if is_open else "Closed",
        }

    if symbol == "^FTSE" or exchange == "LSE":
        lon_tz = ZoneInfo("Europe/London")
        now_lon = datetime.now(lon_tz)
        m = now_lon.hour * 60 + now_lon.minute
        is_open = now_lon.weekday() < 5 and (8 * 60 <= m < 16 * 60 + 30)
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "伦敦 08:00–16:30 (GMT/BST)",
            "schedule_en": "London 08:00–16:30 (GMT/BST)",
            "session": "LSE Regular" if is_open else "Closed",
        }

    if symbol == "^HSI" or exchange == "HKEX":
        hk_tz = ZoneInfo("Asia/Hong_Kong")
        now_hk = datetime.now(hk_tz)
        m = now_hk.hour * 60 + now_hk.minute
        is_open = now_hk.weekday() < 5 and ((9 * 60 + 30 <= m < 12 * 60) or (13 * 60 <= m < 16 * 60))
        return {
            "status": "OPEN" if is_open else "CLOSED",
            "status_label": "交易中" if is_open else "休市",
            "status_label_en": "Market Open" if is_open else "Market Closed",
            "schedule": "香港 09:30–12:00 / 13:00–16:00 (HKT)",
            "schedule_en": "Hong Kong 09:30–12:00 / 13:00–16:00 (HKT)",
            "session": "HKEX Regular" if is_open else "Closed",
        }

    # Default: US Equities (NYSE / NASDAQ)
    if weekday >= 5:
        status, label, label_en, session = "CLOSED", "周末休市", "Weekend Closed", "Weekend"
    elif 9 * 60 + 30 <= hhmm < 16 * 60:
        status, label, label_en, session = "OPEN", "盘中交易", "Market Open", "Regular Hours"
    elif 4 * 60 <= hhmm < 9 * 60 + 30:
        status, label, label_en, session = "PRE", "盘前交易", "Pre-Market", "Pre-Market"
    elif 16 * 60 <= hhmm < 20 * 60:
        status, label, label_en, session = "POST", "盘后交易", "After-Hours", "After-Hours"
    else:
        status, label, label_en, session = "CLOSED", "已休市", "Market Closed", "Closed"

    return {
        "status": status,
        "status_label": label,
        "status_label_en": label_en,
        "schedule": "美东 09:30–16:00 (盘前 04:00 / 盘后 20:00 ET)",
        "schedule_en": "US ET 09:30–16:00 (Pre 04:00 / Post 20:00 ET)",
        "session": session,
    }


def _resample_candles(candles: List[Dict[str, Any]], group_size: int) -> List[Dict[str, Any]]:
    if group_size <= 1 or len(candles) < group_size:
        return candles
    out: List[Dict[str, Any]] = []
    for i in range(0, len(candles), group_size):
        chunk = candles[i : i + group_size]
        if not chunk:
            continue
        out.append(
            {
                "time": chunk[0]["time"],
                "open": chunk[0]["open"],
                "high": max(c["high"] for c in chunk),
                "low": min(c["low"] for c in chunk),
                "close": chunk[-1]["close"],
                "volume": round(sum(c["volume"] for c in chunk), 4),
            }
        )
    return out


def _interval_seconds(interval: str) -> int:
    mapping = {
        "1m": 60,
        "2m": 120,
        "5m": 300,
        "10m": 600,
        "15m": 900,
        "30m": 1800,
        "60m": 3600,
        "4h": 14400,
        "12h": 43200,
        "24h": 86400,
        "5D": 1800,
        "ALL": 604800,
    }
    return mapping.get(interval, 900)


def _deterministic_seed(symbol: str) -> int:
    return int(hashlib.md5(symbol.encode("utf-8")).hexdigest()[:8], 16)


def _generate_fallback_candles(symbol: str, interval: str, count: int = 200) -> List[Dict[str, Any]]:
    """Realistic deterministic OHLCV generator used only if upstream network is unavailable."""
    prof = get_static_profile(symbol)
    base = float(prof["base_price"]) if prof and prof.get("base_price") else 120.0
    step = _interval_seconds(interval)
    now = int(time.time())
    end_ts = (now // step) * step
    seed = _deterministic_seed(symbol)

    # Volatility scaled by bar duration
    vol_scale = math.sqrt(step / 86400.0) * (0.032 if is_crypto_symbol(symbol) else 0.018)
    vol_scale = max(0.0012, min(vol_scale, 0.06))

    price = base * (0.88 + ((seed % 24) / 100.0))
    candles: List[Dict[str, Any]] = []

    for i in range(count):
        t = end_ts - (count - 1 - i) * step
        # Deterministic pseudo-random wave + drift toward base
        h = math.sin((seed + i * 1.37) * 0.71) * 0.55 + math.cos((seed * 0.13 + i * 0.43)) * 0.45
        noise = math.sin(seed + i * 7.919) * 0.35
        mean_revert = (base - price) / base * 0.04
        ret = (h * 0.65 + noise * 0.35) * vol_scale + mean_revert

        o = price
        c = max(base * 0.1, o * (1.0 + ret))
        wick_up = abs(math.sin(seed + i * 3.13)) * vol_scale * 0.7 * max(o, c)
        wick_dn = abs(math.cos(seed + i * 5.71)) * vol_scale * 0.7 * min(o, c)
        hi = max(o, c) + wick_up
        lo = max(0.0001, min(o, c) - wick_dn)
        vol = round((100000 + (seed % 500000)) * (0.5 + abs(ret) / max(vol_scale, 1e-5)) * (step / 900.0), 2)

        decimals = 4 if base < 2 else (2 if base < 5000 else 2)
        candles.append(
            {
                "time": t,
                "open": round(o, decimals),
                "high": round(hi, decimals),
                "low": round(lo, decimals),
                "close": round(c, decimals),
                "volume": vol,
            }
        )
        price = c

    return candles


def _generate_fallback_quote(symbol: str) -> Dict[str, Any]:
    s = symbol.upper().strip()
    prof = get_static_profile(s)
    asset_type = prof["asset_type"] if prof else ("crypto" if is_crypto_symbol(s) else "stock")
    exchange = prof["exchange"] if prof else ("BINANCE" if asset_type == "crypto" else "NASDAQ")
    name = prof["name"] if prof else s
    cn_name = prof["cn_name"] if prof else s
    candles = _generate_fallback_candles(s, "15m", count=96)
    last = candles[-1]["close"]
    prev = candles[0]["open"]
    change = last - prev
    change_pct = (change / prev * 100.0) if prev else 0.0
    high_24h = max(c["high"] for c in candles)
    low_24h = min(c["low"] for c in candles)
    vol_24h = sum(c["volume"] for c in candles)
    spark = [c["close"] for c in candles[-24:]]
    th = get_trading_hours_info(s, asset_type, exchange)

    return {
        "symbol": s,
        "name": name,
        "cn_name": cn_name,
        "asset_type": asset_type,
        "exchange": exchange,
        "price": last,
        "prev_close": prev,
        "change": round(change, 4),
        "change_pct": round(change_pct, 2),
        "high_24h": high_24h,
        "low_24h": low_24h,
        "volume_24h": round(vol_24h, 2),
        "quote_volume_24h": round(vol_24h * last, 2),
        "sparkline": spark,
        "trading_hours": th,
        "source": "simulated",
    }


async def _fetch_binance_ticker_24h(client: httpx.AsyncClient, symbol: str) -> Optional[Dict[str, Any]]:
    try:
        r = await client.get(f"{BINANCE_BASE}/api/v3/ticker/24hr", params={"symbol": symbol})
        if r.status_code == 400:
            raise SymbolNotFoundError(f"未找到加密货币交易对「{symbol}」")
        if r.status_code != 200:
            return None
        d = r.json()
        price = float(d["lastPrice"])
        prev = float(d["openPrice"])
        change = float(d["priceChange"])
        pct = float(d["priceChangePercent"])
        prof = get_static_profile(symbol)
        th = get_trading_hours_info(symbol, "crypto", "BINANCE")
        return {
            "symbol": symbol,
            "name": prof["name"] if prof else symbol.replace("USDT", ""),
            "cn_name": prof["cn_name"] if prof else symbol.replace("USDT", ""),
            "asset_type": "crypto",
            "exchange": "BINANCE",
            "price": price,
            "prev_close": prev,
            "change": change,
            "change_pct": round(pct, 2),
            "high_24h": float(d["highPrice"]),
            "low_24h": float(d["lowPrice"]),
            "volume_24h": float(d["volume"]),
            "quote_volume_24h": float(d["quoteVolume"]),
            "sparkline": [],
            "trading_hours": th,
            "source": "live",
        }
    except SymbolNotFoundError:
        raise
    except Exception:
        return None


async def _fetch_binance_sparkline(client: httpx.AsyncClient, symbol: str) -> List[float]:
    try:
        r = await client.get(
            f"{BINANCE_BASE}/api/v3/klines",
            params={"symbol": symbol, "interval": "1h", "limit": 24},
        )
        if r.status_code != 200:
            return []
        return [float(row[4]) for row in r.json()]
    except Exception:
        return []


async def _fetch_yahoo_quote_and_spark(client: httpx.AsyncClient, symbol: str) -> Optional[Dict[str, Any]]:
    canonical_sym = canonicalize_symbol(symbol)
    yahoo_sym = resolve_yahoo_symbol(canonical_sym)
    try:
        payload = await _yahoo_get_chart(
            client,
            yahoo_sym,
            {"interval": "5m", "range": "1d", "includePrePost": "true"},
        )
        if not payload:
            return None
        res_list = payload.get("chart", {}).get("result")
        if not res_list:
            return None
        res = res_list[0]
        meta = res.get("meta", {})
        quotes = (res.get("indicators", {}).get("quote") or [{}])[0]
        closes = [float(x) for x in (quotes.get("close") or []) if x is not None]
        highs = [float(x) for x in (quotes.get("high") or []) if x is not None]
        lows = [float(x) for x in (quotes.get("low") or []) if x is not None]
        vols = [float(x) for x in (quotes.get("volume") or []) if x is not None]

        # Prefer freshest live tick (extended hours post/pre-market or latest bar close when active)
        raw_price = meta.get("regularMarketPrice")
        if closes:
            raw_price = closes[-1]
        if raw_price is None:
            return None
        price = float(raw_price)
        prev = float(meta.get("chartPreviousClose") or meta.get("previousClose") or price)
        change = price - prev
        pct = (change / prev * 100.0) if prev else 0.0

        high_24h = float(meta.get("regularMarketDayHigh") or (max(highs) if highs else price))
        low_24h = float(meta.get("regularMarketDayLow") or (min(lows) if lows else price))
        vol_24h = float(meta.get("regularMarketVolume") or sum(vols))

        # Downsample sparkline to ~24-30 points
        spark = closes
        if len(spark) > 30:
            step = max(1, len(spark) // 28)
            spark = spark[::step]
            if spark[-1] != closes[-1]:
                spark.append(closes[-1])

        prof = get_static_profile(canonical_sym)
        asset_type = (
            prof["asset_type"]
            if prof
            else (
                "commodity"
                if is_commodity_symbol(canonical_sym)
                else ("index" if canonical_sym.startswith("^") else "stock")
            )
        )
        exchange = (
            prof["exchange"]
            if prof
            else str(meta.get("exchangeName") or meta.get("fullExchangeName") or "US").upper()
        )
        if exchange in ("NMS", "NGM", "NCM", "NAS"):
            exchange = "NASDAQ"
        elif exchange in ("NYQ", "NYS"):
            exchange = "NYSE"
        elif exchange in ("PCX", "ASE"):
            exchange = "NYSE ARCA"

        name = prof["name"] if prof else (meta.get("longName") or meta.get("shortName") or canonical_sym)
        cn_name = prof["cn_name"] if prof else (meta.get("shortName") or canonical_sym)
        th = get_trading_hours_info(canonical_sym, asset_type, exchange)

        out: Dict[str, Any] = {
            "symbol": canonical_sym,
            "name": name,
            "cn_name": cn_name,
            "asset_type": asset_type,
            "exchange": exchange,
            "price": round(price, 4),
            "prev_close": round(prev, 4),
            "change": round(change, 4),
            "change_pct": round(pct, 2),
            "high_24h": round(high_24h, 4),
            "low_24h": round(low_24h, 4),
            "volume_24h": round(vol_24h, 2),
            "quote_volume_24h": round(vol_24h * price, 2),
            "sparkline": spark,
            "trading_hours": th,
            "source": "live",
        }
        if prof and prof.get("en_sub"):
            out["en_sub"] = prof["en_sub"]
        return out
    except SymbolNotFoundError:
        raise
    except Exception:
        return None


async def get_quote(symbol: str, include_sparkline: bool = True) -> Dict[str, Any]:
    s = canonicalize_symbol(symbol)
    cache_key = f"quote:{s}:{int(include_sparkline)}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    async with _get_client() as client:
        if is_crypto_symbol(s):
            q = await _fetch_binance_ticker_24h(client, s)
            if q:
                if include_sparkline:
                    q["sparkline"] = await _fetch_binance_sparkline(client, s)
                return _cache_set(cache_key, q, 2.0)
        else:
            q = await _fetch_yahoo_quote_and_spark(client, s)
            if q:
                return _cache_set(cache_key, q, 2.0)

    if get_static_profile(s) is None:
        raise SymbolNotFoundError(f"Symbol '{s}' not found")

    return _cache_set(cache_key, _generate_fallback_quote(s), 8.0)


async def get_batch_quotes(symbols: List[str], include_sparkline: bool = True) -> List[Dict[str, Any]]:
    clean = []
    seen = set()
    for sym in symbols:
        s = sym.upper().strip()
        if s and s not in seen:
            seen.add(s)
            clean.append(s)
    if not clean:
        return []

    async def safe_quote(sym: str) -> Optional[Dict[str, Any]]:
        try:
            return await get_quote(sym, include_sparkline=include_sparkline)
        except SymbolNotFoundError:
            return None

    res = await asyncio.gather(*(safe_quote(s) for s in clean))
    return [q for q in res if q is not None]


def _parse_yahoo_candles(data: Optional[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Extract sorted, deduplicated OHLCV candles from a Yahoo Finance v8 chart payload."""
    if not data:
        return []
    res_list = data.get("chart", {}).get("result")
    if not res_list:
        return []
    res = res_list[0]
    timestamps = res.get("timestamp") or []
    q = (res.get("indicators", {}).get("quote") or [{}])[0]
    opens = q.get("open") or []
    highs = q.get("high") or []
    lows = q.get("low") or []
    closes = q.get("close") or []
    vols = q.get("volume") or []
    candles: List[Dict[str, Any]] = []
    seen_t = set()
    for i, ts in enumerate(timestamps):
        if ts is None or ts in seen_t:
            continue
        o = opens[i] if i < len(opens) else None
        h = highs[i] if i < len(highs) else None
        l = lows[i] if i < len(lows) else None
        c = closes[i] if i < len(closes) else None
        v = vols[i] if i < len(vols) else 0
        if None in (o, h, l, c):
            continue
        seen_t.add(ts)
        candles.append(
            {
                "time": int(ts),
                "open": round(float(o), 4),
                "high": round(float(h), 4),
                "low": round(float(l), 4),
                "close": round(float(c), 4),
                "volume": float(v or 0),
            }
        )
    candles.sort(key=lambda x: x["time"])
    return candles


async def _fetch_binance_paged_klines(
    client: httpx.AsyncClient,
    symbol: str,
    b_int: str,
    step_sec: int,
    pages: int,
    before_sec: Optional[int],
    load_until_genesis: bool,
) -> Tuple[List[Dict[str, Any]], bool]:
    """Fetch deep Binance historical klines via concurrent backward pagination.

    Returns (sorted_candles, has_more).
    """
    span_ms = 1000 * step_sec * 1000
    anchor_ms = (before_sec * 1000 - 1) if before_sec else int(time.time() * 1000)
    by_time: Dict[int, Dict[str, Any]] = {}
    reached_genesis = False
    total_pages_fetched = 0
    max_total_pages = 16 if load_until_genesis else pages
    batch_size = pages

    while total_pages_fetched < max_total_pages:
        remaining = max_total_pages - total_pages_fetched
        n_req = min(batch_size, remaining)
        tasks = []
        end_times = []
        for idx in range(n_req):
            et = anchor_ms - idx * span_ms
            if et <= 0:
                reached_genesis = True
                break
            end_times.append(et)
            tasks.append(
                client.get(
                    f"{BINANCE_BASE}/api/v3/klines",
                    params={"symbol": symbol, "interval": b_int, "limit": 1000, "endTime": et},
                )
            )
        if not tasks:
            reached_genesis = True
            break

        resps = await asyncio.gather(*tasks, return_exceptions=True)
        total_pages_fetched += len(tasks)

        oldest_batch_ms: Optional[int] = None
        any_short_page = False

        for resp in resps:
            if isinstance(resp, Exception):
                continue
            if resp.status_code == 400:
                raise SymbolNotFoundError(f"未找到加密货币交易对「{symbol}」")
            if resp.status_code != 200:
                continue
            rows = resp.json()
            if not isinstance(rows, list):
                continue
            if len(rows) < 1000:
                any_short_page = True
            if rows:
                first_ms = int(rows[0][0])
                if oldest_batch_ms is None or first_ms < oldest_batch_ms:
                    oldest_batch_ms = first_ms
                for row in rows:
                    t_sec = int(row[0] // 1000)
                    if before_sec is not None and t_sec >= before_sec:
                        continue
                    by_time[t_sec] = {
                        "time": t_sec,
                        "open": float(row[1]),
                        "high": float(row[2]),
                        "low": float(row[3]),
                        "close": float(row[4]),
                        "volume": float(row[5]),
                    }

        if any_short_page or oldest_batch_ms is None:
            reached_genesis = True
            break

        if not load_until_genesis:
            break

        # Continue paging backward toward exchange listing genesis
        anchor_ms = oldest_batch_ms - 1
        batch_size = 4

    candles = [by_time[t] for t in sorted(by_time.keys())]
    has_more = (not reached_genesis) and len(candles) > 0
    return candles, has_more


async def get_klines(
    symbol: str,
    interval: str = "24h",
    before: Optional[int] = None,
) -> Dict[str, Any]:
    """Fetch full historical OHLCV candles for any of the 12 intervals:
    1m, 2m, 5m, 10m, 15m, 30m, 60m, 4h, 12h, 24h, 5D, ALL.

    - Daily (24h) & Weekly (ALL): loads 100% of history since IPO / listing (e.g. 1980 AAPL, 1999 NVDA, 2017 BTC).
    - Intraday: loads maximum exchange/Yahoo depth immediately (3,000-18,000+ bars) + `before` backward pagination for Crypto.
    """
    s = canonicalize_symbol(symbol)
    yahoo_sym = resolve_yahoo_symbol(s)
    valid_intervals = {"1m", "2m", "5m", "10m", "15m", "30m", "60m", "4h", "12h", "24h", "5D", "ALL"}
    if interval not in valid_intervals:
        interval = "24h"

    before_clean = int(before) if (before is not None and int(before) > 0) else None
    cache_key = f"klines:{s}:{interval}:{before_clean or 'latest'}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    prof = get_static_profile(s)
    asset_type = (
        prof["asset_type"]
        if prof
        else (
            "crypto"
            if is_crypto_symbol(s)
            else ("commodity" if is_commodity_symbol(s) else ("index" if s.startswith("^") else "stock"))
        )
    )

    async with _get_client() as client:
        if asset_type == "crypto":
            # interval -> (binance_interval, step_sec, initial_pages, resample_group, load_until_genesis)
            binance_map: Dict[str, Tuple[str, int, int, int, bool]] = {
                "1m": ("1m", 60, 4, 1, False),
                "2m": ("1m", 60, 4, 2, False),
                "5m": ("5m", 300, 4, 1, False),
                "10m": ("5m", 300, 4, 2, False),
                "15m": ("15m", 900, 4, 1, False),
                "30m": ("30m", 1800, 4, 1, False),
                "60m": ("1h", 3600, 5, 1, False),
                "4h": ("4h", 14400, 6, 1, False),
                "12h": ("12h", 43200, 8, 1, True),
                "24h": ("1d", 86400, 5, 1, True),
                "5D": ("15m", 900, 1, 1, False),
                "ALL": ("1w", 604800, 2, 1, True),
            }
            b_int, step_sec, init_pages, group, load_all = binance_map[interval]
            try:
                if interval == "5D":
                    if before_clean is not None:
                        return {
                            "symbol": s,
                            "interval": interval,
                            "asset_type": asset_type,
                            "candles": [],
                            "source": "live",
                            "has_more": False,
                            "earliest_time": None,
                            "count": 0,
                        }
                    r = await client.get(
                        f"{BINANCE_BASE}/api/v3/klines",
                        params={"symbol": s, "interval": "15m", "limit": 480},
                    )
                    if r.status_code == 400:
                        raise SymbolNotFoundError(f"未找到加密货币交易对「{s}」")
                    if r.status_code == 200:
                        candles = [
                            {
                                "time": int(row[0] // 1000),
                                "open": float(row[1]),
                                "high": float(row[2]),
                                "low": float(row[3]),
                                "close": float(row[4]),
                                "volume": float(row[5]),
                            }
                            for row in r.json()
                        ]
                        result = {
                            "symbol": s,
                            "interval": interval,
                            "asset_type": asset_type,
                            "candles": candles,
                            "source": "live",
                            "has_more": False,
                            "earliest_time": candles[0]["time"] if candles else None,
                            "count": len(candles),
                        }
                        return _cache_set(cache_key, result, 15.0)
                else:
                    pages_to_fetch = 4 if before_clean is not None else init_pages
                    candles, has_more = await _fetch_binance_paged_klines(
                        client=client,
                        symbol=s,
                        b_int=b_int,
                        step_sec=step_sec,
                        pages=pages_to_fetch,
                        before_sec=before_clean,
                        load_until_genesis=(load_all and before_clean is None),
                    )
                    candles = _resample_candles(candles, group)
                    if candles or before_clean is not None:
                        result = {
                            "symbol": s,
                            "interval": interval,
                            "asset_type": asset_type,
                            "candles": candles,
                            "source": "live",
                            "has_more": has_more,
                            "earliest_time": candles[0]["time"] if candles else None,
                            "count": len(candles),
                        }
                        ttl = (
                            600.0
                            if before_clean is not None
                            else (45.0 if interval in ("ALL", "24h", "12h", "4h", "60m") else 15.0)
                        )
                        return _cache_set(cache_key, result, ttl)
            except SymbolNotFoundError:
                raise
            except Exception:
                pass
        else:
            # Yahoo Finance already returns 100% of its retained history on the initial call
            if before_clean is not None:
                return {
                    "symbol": s,
                    "interval": interval,
                    "asset_type": asset_type,
                    "candles": [],
                    "source": "live",
                    "has_more": False,
                    "earliest_time": None,
                    "count": 0,
                }

            try:
                candles: List[Dict[str, Any]] = []
                now_sec = int(time.time())

                if interval in ("24h", "ALL"):
                    # Use explicit period1=0&period2=now so Yahoo returns ALL TRUE daily/weekly bars
                    # instead of silently downgrading range=max to monthly bars!
                    y_int = "1d" if interval == "24h" else "1wk"
                    data = await _yahoo_get_chart(
                        client,
                        yahoo_sym,
                        {"interval": y_int, "period1": 0, "period2": now_sec, "includePrePost": "false"},
                    )
                    candles = _parse_yahoo_candles(data)
                elif interval == "1m":
                    # Yahoo caps single 1m requests at 7d, but retains 28-30d via 4 concurrent 7d windows (~17,000+ bars!)
                    chunk_tasks = []
                    for idx in range(4):
                        p2 = now_sec - idx * 7 * 86400
                        p1 = p2 - 7 * 86400
                        chunk_tasks.append(
                            _yahoo_get_chart(
                                client,
                                yahoo_sym,
                                {"interval": "1m", "period1": p1, "period2": p2, "includePrePost": "true"},
                            )
                        )
                    chunk_datas = await asyncio.gather(*chunk_tasks, return_exceptions=True)
                    merged: Dict[int, Dict[str, Any]] = {}
                    for cd in chunk_datas:
                        if isinstance(cd, dict):
                            for bar in _parse_yahoo_candles(cd):
                                merged[bar["time"]] = bar
                    candles = [merged[t] for t in sorted(merged.keys())]
                else:
                    yahoo_map: Dict[str, Tuple[str, str, int]] = {
                        # interval -> (yahoo_interval, yahoo_max_range, resample_group)
                        "2m": ("2m", "60d", 1),
                        "5m": ("5m", "60d", 1),
                        "10m": ("5m", "60d", 2),
                        "15m": ("15m", "60d", 1),
                        "30m": ("30m", "60d", 1),
                        "60m": ("60m", "730d", 1),
                        "4h": ("60m", "730d", 4),
                        "12h": ("60m", "730d", 7),
                        "5D": ("5m", "5d", 1),
                    }
                    y_int, y_range, group = yahoo_map[interval]
                    include_pre_post = "true" if interval in ("2m", "5m", "10m", "15m", "30m", "60m", "5D") else "false"
                    data = await _yahoo_get_chart(
                        client,
                        yahoo_sym,
                        {"interval": y_int, "range": y_range, "includePrePost": include_pre_post},
                    )
                    candles = _resample_candles(_parse_yahoo_candles(data), group)

                if candles:
                    result = {
                        "symbol": s,
                        "interval": interval,
                        "asset_type": asset_type,
                        "candles": candles,
                        "source": "live",
                        "has_more": False,
                        "earliest_time": candles[0]["time"],
                        "count": len(candles),
                    }
                    ttl = 60.0 if interval in ("ALL", "24h", "12h", "4h", "60m") else 15.0
                    return _cache_set(cache_key, result, ttl)
            except SymbolNotFoundError:
                raise
            except Exception:
                pass

    if get_static_profile(s) is None:
        raise SymbolNotFoundError(f"未找到标的代码「{s}」的 K 线行情数据")

    # Fallback candles (only for curated catalog symbols during transient network outage)
    fb_candles = _generate_fallback_candles(s, interval, count=500)
    fallback = {
        "symbol": s,
        "interval": interval,
        "asset_type": asset_type,
        "candles": fb_candles,
        "source": "simulated",
        "has_more": False,
        "earliest_time": fb_candles[0]["time"] if fb_candles else None,
        "count": len(fb_candles),
    }
    return _cache_set(cache_key, fallback, 15.0)


async def get_order_book(symbol: str, last_price: Optional[float] = None) -> Dict[str, Any]:
    s = canonicalize_symbol(symbol)
    cache_key = f"ob:{s}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    if is_crypto_symbol(s):
        try:
            async with _get_client() as client:
                r = await client.get(f"{BINANCE_BASE}/api/v3/depth", params={"symbol": s, "limit": 15})
                if r.status_code == 200:
                    d = r.json()
                    asks = [{"price": float(p), "qty": float(q)} for p, q in d.get("asks", [])[:12]]
                    bids = [{"price": float(p), "qty": float(q)} for p, q in d.get("bids", [])[:12]]
                    ask_vol = sum(a["qty"] for a in asks)
                    bid_vol = sum(b["qty"] for b in bids)
                    total = ask_vol + bid_vol or 1.0
                    spread = (asks[0]["price"] - bids[0]["price"]) if (asks and bids) else 0.0
                    spread_pct = (spread / asks[0]["price"] * 100.0) if (asks and asks[0]["price"] > 0) else 0.0
                    res = {
                        "symbol": s,
                        "source": "Binance Live L2",
                        "asks": asks,
                        "bids": bids,
                        "total_ask_vol": round(ask_vol, 4),
                        "total_bid_vol": round(bid_vol, 4),
                        "buy_ratio": round(bid_vol / total * 100.0, 1),
                        "sell_ratio": round(ask_vol / total * 100.0, 1),
                        "spread": round(spread, 6),
                        "spread_pct": round(spread_pct, 4),
                    }
                    return _cache_set(cache_key, res, 2.0)
        except Exception:
            pass

    # Realistic L2 orderbook model around real/current quote price for equities (or offline crypto)
    if last_price is None or last_price <= 0:
        q = await get_quote(s, include_sparkline=False)
        last_price = float(q["price"])

    tick = 0.01 if last_price >= 1 else 0.0005
    if last_price > 1000:
        tick = round(last_price * 0.00015, 2)
    seed = _deterministic_seed(s) + int(time.time() // 3)
    asks = []
    bids = []
    base_lot = 150.0 if not is_crypto_symbol(s) else (2.5 if last_price > 1000 else 180.0)

    for lvl in range(1, 13):
        a_px = round(last_price + lvl * tick, 4 if tick < 0.01 else 2)
        b_px = round(max(tick, last_price - lvl * tick), 4 if tick < 0.01 else 2)
        a_qty = round(base_lot * (0.45 + abs(math.sin(seed + lvl * 1.9)) * 2.2) * (1 + lvl * 0.12), 2)
        b_qty = round(base_lot * (0.45 + abs(math.cos(seed + lvl * 2.3)) * 2.2) * (1 + lvl * 0.12), 2)
        asks.append({"price": a_px, "qty": a_qty})
        bids.append({"price": b_px, "qty": b_qty})

    ask_vol = sum(a["qty"] for a in asks)
    bid_vol = sum(b["qty"] for b in bids)
    total = ask_vol + bid_vol or 1.0
    spread = asks[0]["price"] - bids[0]["price"]
    spread_pct = (spread / asks[0]["price"] * 100.0) if asks[0]["price"] > 0 else 0.0

    res = {
        "symbol": s,
        "source": "Simulated L2 Depth",
        "asks": asks,
        "bids": bids,
        "total_ask_vol": round(ask_vol, 2),
        "total_bid_vol": round(bid_vol, 2),
        "buy_ratio": round(bid_vol / total * 100.0, 1),
        "sell_ratio": round(ask_vol / total * 100.0, 1),
        "spread": round(spread, 4),
        "spread_pct": round(spread_pct, 4),
    }
    return _cache_set(cache_key, res, 2.5)


async def get_portal_data() -> Dict[str, Any]:
    """Return Bloomberg/FT-style portal payload: major indices + separated stock & crypto gainers/losers."""
    cached = _cache_get("portal:all")
    if cached is not None:
        return cached

    async with _get_client() as client:
        # 1. Indices (Page 1: 6 Primary Global Indices + Page 2: 6 Secondary/International Indices)
        async def load_index(item: Dict[str, Any]) -> Dict[str, Any]:
            sym = item["symbol"]
            if item["asset_type"] == "crypto":
                q = await _fetch_binance_ticker_24h(client, sym)
                if q:
                    q["sparkline"] = await _fetch_binance_sparkline(client, sym)
                    q["display"] = item["display"]
                    q["en_sub"] = item.get("en_sub", item["exchange"])
                    q["page"] = item.get("page", 1)
                    return q
            else:
                q = await _fetch_yahoo_quote_and_spark(client, sym)
                if q:
                    q["display"] = item["display"]
                    q["en_sub"] = item.get("en_sub", item["exchange"])
                    q["page"] = item.get("page", 1)
                    return q
            fb = _generate_fallback_quote(sym)
            fb["display"] = item["display"]
            fb["en_sub"] = item.get("en_sub", item["exchange"])
            fb["page"] = item.get("page", 1)
            return fb

        indices_task = asyncio.gather(*(load_index(i) for i in INDICES_CATALOG))

        # 2. Crypto 24h movers (single fast Binance batch call!)
        async def load_crypto_movers() -> List[Dict[str, Any]]:
            try:
                symbols_param = "[" + ",".join(f'"{s}"' for s in DEFAULT_CRYPTO_UNIVERSE) + "]"
                r = await client.get(f"{BINANCE_BASE}/api/v3/ticker/24hr", params={"symbols": symbols_param})
                if r.status_code == 200:
                    items = []
                    for d in r.json():
                        sym = d["symbol"]
                        prof = CRYPTO_PROFILES.get(sym, {})
                        items.append(
                            {
                                "rank": prof.get("rank", 999),
                                "market_cap": prof.get("market_cap", "—"),
                                "symbol": sym,
                                "name": prof.get("name", sym.replace("USDT", "")),
                                "cn_name": prof.get("cn_name", sym.replace("USDT", "")),
                                "asset_type": "crypto",
                                "exchange": "BINANCE",
                                "price": float(d["lastPrice"]),
                                "change": float(d["priceChange"]),
                                "change_pct": round(float(d["priceChangePercent"]), 2),
                                "high_24h": float(d["highPrice"]),
                                "low_24h": float(d["lowPrice"]),
                                "volume_24h": float(d["volume"]),
                                "quote_volume_24h": float(d["quoteVolume"]),
                                "source": "live",
                            }
                        )
                    if items:
                        return items
            except Exception:
                pass
            fb_list = []
            for s in DEFAULT_CRYPTO_UNIVERSE:
                fb = _generate_fallback_quote(s)
                prof = CRYPTO_PROFILES.get(s, {})
                fb["rank"] = prof.get("rank", 999)
                fb["market_cap"] = prof.get("market_cap", "—")
                fb_list.append(fb)
            return fb_list

        # 3. US Stock movers (concurrent Yahoo Finance v8 chart fetches)
        async def load_stock_one(sym: str) -> Dict[str, Any]:
            q = await _fetch_yahoo_quote_and_spark(client, sym)
            out = q if q else _generate_fallback_quote(sym)
            prof = STOCK_PROFILES.get(sym, {})
            out["rank"] = prof.get("rank", 999)
            out["market_cap"] = prof.get("market_cap", "—")
            return out

        # 4. Global Commodities (concurrent Yahoo Finance futures fetches)
        async def load_commodity_one(sym: str) -> Dict[str, Any]:
            q = await _fetch_yahoo_quote_and_spark(client, sym)
            out = q if q else _generate_fallback_quote(sym)
            prof = COMMODITY_PROFILES.get(sym, {})
            out["asset_type"] = "commodity"
            out["rank"] = prof.get("rank", 999)
            out["market_cap"] = prof.get("market_cap", "—")
            return out

        stocks_task = asyncio.gather(*(load_stock_one(s) for s in DEFAULT_STOCK_UNIVERSE))
        crypto_task = load_crypto_movers()
        commodities_task = asyncio.gather(*(load_commodity_one(s) for s in DEFAULT_COMMODITY_UNIVERSE))

        indices, stocks, cryptos, commodities = await asyncio.gather(
            indices_task, stocks_task, crypto_task, commodities_task
        )

    # Always rank by Market Cap & Trading Volume popularity for default views!
    stocks_by_cap = sorted(stocks, key=lambda x: (x.get("rank", 999), -x.get("quote_volume_24h", 0)))
    cryptos_by_cap = sorted(cryptos, key=lambda x: (x.get("rank", 999), -x.get("quote_volume_24h", 0)))
    commodities_by_cap = sorted(commodities, key=lambda x: (x.get("rank", 999), -x.get("quote_volume_24h", 0)))

    stocks_by_pct = sorted(stocks_by_cap, key=lambda x: x["change_pct"], reverse=True)
    cryptos_by_pct = sorted(cryptos_by_cap, key=lambda x: x["change_pct"], reverse=True)
    commodities_by_pct = sorted(commodities_by_cap, key=lambda x: x["change_pct"], reverse=True)

    payload = {
        "indices": list(indices),
        "stocks": {
            "popular": stocks_by_cap,
            "gainers": stocks_by_pct[:10],
            "losers": list(reversed(stocks_by_pct[-10:])),
            "all": stocks_by_cap,
        },
        "crypto": {
            "popular": cryptos_by_cap,
            "gainers": cryptos_by_pct[:10],
            "losers": list(reversed(cryptos_by_pct[-10:])),
            "all": cryptos_by_cap,
        },
        "commodities": {
            "popular": commodities_by_cap,
            "gainers": commodities_by_pct[:8],
            "losers": list(reversed(commodities_by_pct[-8:])),
            "all": commodities_by_cap,
        },
        "updated_at": int(time.time()),
    }
    return _cache_set("portal:all", payload, 25.0)


async def search_symbols(query: str) -> List[Dict[str, Any]]:
    q = query.strip()
    if not q:
        return []
    q_up = q.upper()
    q_low = q.lower()

    results: List[Dict[str, Any]] = []
    seen = set()

    # 1. Local curated mega-cap catalog matches first (Crypto, US Stocks, Commodities, Global Indices)
    curated_matches = []
    for catalog in (CRYPTO_PROFILES, STOCK_PROFILES, COMMODITY_PROFILES):
        for sym, prof in catalog.items():
            aliases = [str(a).lower() for a in prof.get("aliases", [])]
            alias_match = any(q_low in a or a == q_low for a in aliases)
            if (
                q_up in sym
                or alias_match
                or q_low in prof["name"].lower()
                or q_low in prof["cn_name"].lower()
                or q_low in prof["industry"].lower()
                or q_low in prof["sector"].lower()
            ):
                if sym not in seen:
                    seen.add(sym)
                    exact_bonus = (
                        0
                        if (
                            sym == q_up
                            or sym == f"{q_up}USDT"
                            or q_low in aliases
                        )
                        else 1
                    )
                    curated_matches.append(
                        (
                            exact_bonus,
                            prof.get("rank", 999),
                            {
                                "symbol": sym,
                                "name": prof["name"],
                                "cn_name": prof["cn_name"],
                                "asset_type": prof["asset_type"],
                                "exchange": prof["exchange"],
                            },
                        )
                    )
    for idx_pos, idx in enumerate(INDICES_CATALOG):
        sym = idx["symbol"]
        aliases = [str(a).lower() for a in idx.get("aliases", [])]
        if (
            q_up in sym.upper()
            or q_low in idx["display"].lower()
            or q_low in idx["cn_name"].lower()
            or q_low in str(idx.get("en_sub", "")).lower()
            or any(q_low in a or a == q_low for a in aliases)
        ):
            if sym not in seen:
                seen.add(sym)
                exact_bonus = 0 if (sym.upper() == q_up or q_low in aliases) else 1
                curated_matches.append(
                    (
                        exact_bonus,
                        200 + idx_pos,
                        {
                            "symbol": sym,
                            "name": idx["display"],
                            "cn_name": idx["cn_name"],
                            "asset_type": "index",
                            "exchange": idx["exchange"],
                        },
                    )
                )
    curated_matches.sort(key=lambda x: (x[0], x[1]))
    results.extend(item for _, _, item in curated_matches)

    # 2. Live Yahoo Finance symbol search + concurrent Binance USDT live pair verification
    allow_foreign_suffix = "." in q
    curated_count = len(results)
    yahoo_items: List[Dict[str, Any]] = []
    binance_match: Optional[Dict[str, Any]] = None

    binance_candidate: Optional[str] = None
    if q_up.isalnum() and 2 <= len(q_up) <= 12:
        cand = q_up if q_up.endswith("USDT") else f"{q_up}USDT"
        if cand not in seen and len(cand) >= 6:
            binance_candidate = cand

    async def _query_yahoo(client: httpx.AsyncClient) -> List[Dict[str, Any]]:
        found: List[Dict[str, Any]] = []
        try:
            r = await client.get(
                YAHOO_SEARCH_URL,
                params={"q": q, "quotesCount": 12, "newsCount": 0},
            )
            if r.status_code == 200:
                for item in r.json().get("quotes", []):
                    raw_sym = str(item.get("symbol") or "").upper()
                    sym = canonicalize_symbol(raw_sym)
                    qtype = str(item.get("quoteType") or "").upper()
                    if not sym or sym in seen or qtype not in ("EQUITY", "ETF", "INDEX", "FUTURE"):
                        continue
                    # Filter noisy foreign cross-listings (e.g., AAPL.VI, AAPL.MX) unless user explicitly typed '.'
                    if "." in sym and not allow_foreign_suffix and sym != "000001.SS":
                        continue
                    exch = str(item.get("exchDisp") or item.get("exchange") or "US").upper()
                    if exch in ("NMS", "NGM", "NAS"):
                        exch = "NASDAQ"
                    elif exch in ("NYQ", "NYS"):
                        exch = "NYSE"
                    atype = (
                        "commodity"
                        if (qtype == "FUTURE" or raw_sym.endswith("=F") or sym in COMMODITY_PROFILES)
                        else ("index" if qtype == "INDEX" else "stock")
                    )
                    prof = get_static_profile(sym)
                    found.append(
                        {
                            "symbol": sym,
                            "name": prof["name"] if prof else (item.get("longname") or item.get("shortname") or sym),
                            "cn_name": prof["cn_name"] if prof else (item.get("shortname") or sym),
                            "asset_type": atype,
                            "exchange": prof["exchange"] if prof else exch,
                        }
                    )
        except Exception:
            pass
        return found

    async def _query_binance(client: httpx.AsyncClient) -> Optional[Dict[str, Any]]:
        if not binance_candidate:
            return None
        try:
            chk = await client.get(f"{BINANCE_BASE}/api/v3/ticker/price", params={"symbol": binance_candidate})
            if chk.status_code == 200:
                base = binance_candidate.removesuffix("USDT")
                return {
                    "symbol": binance_candidate,
                    "name": f"{base} / USDT",
                    "cn_name": base,
                    "asset_type": "crypto",
                    "exchange": "BINANCE",
                }
        except Exception:
            pass
        return None

    async with _get_client() as client:
        yahoo_items, binance_match = await asyncio.gather(
            _query_yahoo(client),
            _query_binance(client),
        )

    for it in yahoo_items:
        if it["symbol"] not in seen:
            seen.add(it["symbol"])
            results.append(it)

    if binance_match and binance_match["symbol"] not in seen:
        seen.add(binance_match["symbol"])
        exact_stock_idx = next(
            (i for i, r in enumerate(results) if r["symbol"] == q_up and r["asset_type"] != "index"),
            None,
        )
        if q_up.endswith("USDT") or exact_stock_idx is None:
            results.insert(curated_count, binance_match)
        else:
            results.insert(exact_stock_idx + 1, binance_match)

    return results[:12]


async def get_company_profile(symbol: str) -> Dict[str, Any]:
    s = canonicalize_symbol(symbol)
    cache_key = f"profile:{s}"
    cached = _cache_get(cache_key)
    if cached is not None:
        return cached

    etf_prof = etf_catalog.get_etf_profile(s)
    if etf_prof is not None:
        quote = await get_quote(s, include_sparkline=False)
        etf_prof["trading_hours"] = quote["trading_hours"]
        etf_prof["price"] = quote["price"]
        etf_prof["change_pct"] = quote["change_pct"]
        etf_prof["high_24h"] = quote["high_24h"]
        etf_prof["low_24h"] = quote["low_24h"]
        etf_prof["volume_24h"] = quote["volume_24h"]
        return _cache_set(cache_key, etf_prof, 60.0)

    static = get_static_profile(s)
    if static is not None:
        quote = await get_quote(s, include_sparkline=False)
        static["trading_hours"] = quote["trading_hours"]
        static["price"] = quote["price"]
        static["change_pct"] = quote["change_pct"]
        static["high_24h"] = quote["high_24h"]
        static["low_24h"] = quote["low_24h"]
        static["volume_24h"] = quote["volume_24h"]
        return _cache_set(cache_key, static, 60.0)

    # Dynamic lookup for any custom stock or crypto ticker searched by user
    quote = await get_quote(s, include_sparkline=False)
    asset_type = quote["asset_type"]

    if asset_type == "crypto":
        base = s.replace("USDT", "").replace("USDC", "")
        prof = {
            "symbol": s,
            "name": f"{base} / USDT",
            "cn_name": base,
            "asset_type": "crypto",
            "exchange": "BINANCE",
            "sector": "加密资产 (Cryptocurrency)",
            "sector_en": "Cryptocurrency",
            "industry": "数字资产现货交易对 (Digital Asset Spot)",
            "industry_en": "Digital Asset Spot Pair",
            "website": f"https://www.binance.com/en/trade/{base}_USDT",
            "headquarters": "Decentralized Global Network",
            "founded": "—",
            "ceo": "Open Protocol / Community",
            "employees": "Blockchain Network",
            "market_cap": "Live Market Cap",
            "pe_ratio": "24/7 Spot Orderbook",
            "dividend_yield": "—",
            "description": f"{base}（交易对 {s}）是在 Binance 现货市场上线交易的数字资产，支持全天候 7×24 小时实时行情与撮合交易。",
            "description_en": f"{base} ({s}) is an actively traded cryptocurrency pair on Binance with 24/7 real-time spot pricing, depth liquidity, and continuous multi-timeframe charting.",
            "highlights": ["Binance 实时现货", "7×24 连续交易", "公开订单簿深度"],
            "highlights_en": ["Binance Live Spot", "24/7 Continuous Market", "Live L2 Order Book"],
            "trading_hours": quote["trading_hours"],
            "price": quote["price"],
            "change_pct": quote["change_pct"],
            "high_24h": quote["high_24h"],
            "low_24h": quote["low_24h"],
            "volume_24h": quote["volume_24h"],
        }
        return _cache_set(cache_key, prof, 120.0)

    # Try Yahoo search + quoteSummary for dynamic equity or ETF profile
    name = quote["name"]
    exchange = quote["exchange"]
    quote_type = ""
    sector = "美股上市公司 (Listed Equity)"
    sector_en = "Public Equity"
    industry = "公开市场证券 (Public Equity)"
    industry_en = "Listed Securities"
    website = f"https://finance.yahoo.com/quote/{s}"

    try:
        async with _get_client() as client:
            r = await client.get(YAHOO_SEARCH_URL, params={"q": s, "quotesCount": 3, "newsCount": 0})
            if r.status_code == 200:
                for it in r.json().get("quotes", []):
                    if str(it.get("symbol", "")).upper() == s:
                        name = it.get("longname") or it.get("shortname") or name
                        quote_type = str(it.get("quoteType") or "").upper()
                        sector = it.get("sectorDisp") or it.get("sector") or sector
                        sector_en = it.get("sectorDisp") or it.get("sector") or sector_en
                        industry = it.get("industryDisp") or it.get("industry") or industry
                        industry_en = it.get("industryDisp") or it.get("industry") or industry_en
                        break
    except Exception:
        pass

    is_dynamic_etf = quote_type in ("ETF", "MUTUALFUND") or " ETF" in name.upper() or name.upper().endswith(" TRUST")
    if is_dynamic_etf:
        prof = {
            "symbol": s,
            "name": name,
            "cn_name": name,
            "is_etf": True,
            "asset_type": "stock",
            "exchange": "ETF",
            "fund_issuer": name.split()[0] if name else "Fund Manager",
            "fund_category": "Exchange-Traded Fund (ETF)",
            "fund_category_zh": "交易所交易指数基金 (ETF)",
            "benchmark_index": name,
            "expense_ratio": "See Fund Prospectus",
            "holdings_count": 0,
            "aum": "Live NAV",
            "top_holdings": [],
            "sector": "指数/主题基金 (ETF)",
            "sector_en": "Exchange-Traded Fund (ETF)",
            "industry": name,
            "industry_en": name,
            "website": website,
            "headquarters": "—",
            "founded": "—",
            "ceo": "—",
            "employees": "—",
            "market_cap": "ETF Fund",
            "pe_ratio": "—",
            "dividend_yield": "—",
            "description": f"{name}（{s}）是一只交易所交易基金（ETF）。基金并非单一经营公司，其净值由一篮子底层成分资产共同决定；你可以通过下方公开资讯与 SEC EDGAR 链接查看官方最新持仓披露。",
            "description_en": f"{name} ({s}) is an Exchange-Traded Fund (ETF) tracking an underlying basket of securities rather than a single operating corporation. Use the official links below to inspect the issuer's latest holdings disclosure.",
            "highlights": ["交易所交易基金 (ETF)", "一篮子分散资产", "全历史 K 线与期权支持"],
            "highlights_en": ["Exchange-Traded Fund", "Diversified Basket", "Full K-Lines & Options"],
            "trading_hours": quote["trading_hours"],
            "price": quote["price"],
            "change_pct": quote["change_pct"],
            "high_24h": quote["high_24h"],
            "low_24h": quote["low_24h"],
            "volume_24h": quote["volume_24h"],
        }
        return _cache_set(cache_key, prof, 300.0)

    desc = f"{name}（股票代码：{s}）是在 {exchange} 挂牌交易的上市公司。当前页面实时接入其历史与盘中行情数据，并支持全周期 K 线技术分析与模拟交易。"
    desc_en = f"{name} ({s}) is publicly listed on {exchange}. Gerrard's streams its live intraday and historical K-line data with full technical indicators and optional paper trading."

    prof = {
        "symbol": s,
        "name": name,
        "cn_name": name,
        "is_etf": False,
        "asset_type": asset_type,
        "exchange": exchange,
        "sector": sector,
        "sector_en": sector_en,
        "industry": industry,
        "industry_en": industry_en,
        "website": website,
        "headquarters": "United States / Global",
        "founded": "—",
        "ceo": "—",
        "employees": "—",
        "market_cap": "Live Market Cap",
        "pe_ratio": "—",
        "dividend_yield": "—",
        "description": desc,
        "description_en": desc_en,
        "highlights": [exchange, sector, industry],
        "highlights_en": [exchange, sector_en, industry_en],
        "trading_hours": quote["trading_hours"],
        "price": quote["price"],
        "change_pct": quote["change_pct"],
        "high_24h": quote["high_24h"],
        "low_24h": quote["low_24h"],
        "volume_24h": quote["volume_24h"],
    }
    return _cache_set(cache_key, prof, 300.0)


async def get_funding_rates() -> List[Dict[str, Any]]:
    """Fetch perpetual futures funding rates (Binance Futures public API with graceful fallback)."""
    cached = _cache_get("funding:all")
    if cached is not None:
        return cached

    target_syms = DEFAULT_CRYPTO_UNIVERSE[:10]
    next_funding_ms = ((int(time.time()) // 28800) + 1) * 28800 * 1000

    try:
        async with _get_client() as client:
            r = await client.get("https://fapi.binance.com/fapi/v1/premiumIndex")
            if r.status_code == 200:
                by_sym = {d["symbol"]: d for d in r.json() if isinstance(d, dict) and "symbol" in d}
                out = []
                for sym in target_syms:
                    d = by_sym.get(sym)
                    if not d:
                        continue
                    rate = float(d.get("lastFundingRate", 0.0001))
                    out.append(
                        {
                            "symbol": sym,
                            "mark_price": float(d.get("markPrice", 0)),
                            "index_price": float(d.get("indexPrice", 0)),
                            "funding_rate_pct": round(rate * 100.0, 4),
                            "annualized_pct": round(rate * 3 * 365 * 100.0, 2),
                            "next_funding_time": int(d.get("nextFundingTime", next_funding_ms) // 1000),
                            "source": "live",
                        }
                    )
                if out:
                    return _cache_set("funding:all", out, 30.0)
    except Exception:
        pass

    # Fallback using live spot prices + realistic perpetual funding rates
    quotes = await get_batch_quotes(target_syms, include_sparkline=False)
    out = []
    for i, q in enumerate(quotes):
        rate = 0.0001 + ((i % 5) - 1) * 0.000045
        mark = float(q["price"])
        out.append(
            {
                "symbol": q["symbol"],
                "mark_price": mark,
                "index_price": round(mark * (1 - rate * 0.3), 4),
                "funding_rate_pct": round(rate * 100.0, 4),
                "annualized_pct": round(rate * 3 * 365 * 100.0, 2),
                "next_funding_time": int(next_funding_ms // 1000),
                "source": "estimated",
            }
        )
    return _cache_set("funding:all", out, 30.0)
