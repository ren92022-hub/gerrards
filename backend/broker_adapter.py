"""Pluggable Broker Execution Adapter (Local SQLite Paper Engine + Optional Alpaca Paper API)
and secure local BYOK settings store for Gerrard's.

All user API keys (AI provider key, optional Alpaca Paper key) are stored strictly in the
user's local SQLite database (`app_settings` table) and masked when returned to the UI.
"""

from __future__ import annotations

import json
import sqlite3
import time
from typing import Any, Dict, List, Optional

import httpx

import trading

ALPACA_PAPER_BASE = "https://paper-api.alpaca.markets"

DEFAULT_AI_SETTINGS: Dict[str, Any] = {
    "provider": "openai",
    "base_url": "https://api.openai.com/v1",
    "model": "gpt-4o-mini",
    "api_key": "",
    "allow_ai_trading": False,
    "max_order_notional": 10000.0,
}

DEFAULT_BROKER_SETTINGS: Dict[str, Any] = {
    "mode": "local",  # "local" | "alpaca_paper"
    "alpaca_key_id": "",
    "alpaca_secret_key": "",
}

PROVIDER_PRESETS: Dict[str, Dict[str, str]] = {
    "openai": {"label": "OpenAI", "base_url": "https://api.openai.com/v1", "default_model": "gpt-4o-mini"},
    "deepseek": {"label": "DeepSeek", "base_url": "https://api.deepseek.com/v1", "default_model": "deepseek-chat"},
    "anthropic": {"label": "Anthropic Claude", "base_url": "https://api.anthropic.com", "default_model": "claude-sonnet-4-20250514"},
    "gemini": {"label": "Google Gemini", "base_url": "https://generativelanguage.googleapis.com/v1beta", "default_model": "gemini-2.5-flash"},
    "openrouter": {"label": "OpenRouter", "base_url": "https://openrouter.ai/api/v1", "default_model": "openai/gpt-4o-mini"},
    "ollama": {"label": "Ollama (Local Free)", "base_url": "http://127.0.0.1:11434/v1", "default_model": "qwen2.5:14b"},
    "custom": {"label": "Custom OpenAI-Compatible", "base_url": "https://api.openai.com/v1", "default_model": "gpt-4o-mini"},
}


def _ensure_settings_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        )
        """
    )


def _get_json_setting(key: str, defaults: Dict[str, Any]) -> Dict[str, Any]:
    with trading._conn() as conn:
        _ensure_settings_table(conn)
        row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
        merged = dict(defaults)
        if row:
            try:
                parsed = json.loads(row["value"])
                if isinstance(parsed, dict):
                    merged.update(parsed)
            except Exception:
                pass
        return merged


def _set_json_setting(key: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    now = int(time.time())
    with trading._conn() as conn:
        _ensure_settings_table(conn)
        conn.execute(
            """
            INSERT INTO app_settings (key, value, updated_at)
            VALUES (?, ?, ?)
            ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
            """,
            (key, json.dumps(payload), now),
        )
        conn.commit()
    return payload


def mask_secret(secret: str) -> str:
    s = (secret or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "•" * len(s)
    return f"{s[:4]}{'•' * min(12, len(s) - 8)}{s[-4:]}"


def get_ai_settings_raw() -> Dict[str, Any]:
    return _get_json_setting("ai_copilot", DEFAULT_AI_SETTINGS)


def get_ai_settings_public() -> Dict[str, Any]:
    raw = get_ai_settings_raw()
    return {
        "provider": raw.get("provider", "openai"),
        "base_url": raw.get("base_url", "https://api.openai.com/v1"),
        "model": raw.get("model", "gpt-4o-mini"),
        "has_api_key": bool((raw.get("api_key") or "").strip()),
        "api_key_masked": mask_secret(str(raw.get("api_key") or "")),
        "allow_ai_trading": bool(raw.get("allow_ai_trading", False)),
        "max_order_notional": float(raw.get("max_order_notional", 10000.0)),
        "presets": PROVIDER_PRESETS,
    }


def update_ai_settings(patch: Dict[str, Any]) -> Dict[str, Any]:
    cur = get_ai_settings_raw()
    if "provider" in patch:
        prov = str(patch["provider"]).strip().lower()
        if prov in PROVIDER_PRESETS:
            cur["provider"] = prov
    if "base_url" in patch and str(patch["base_url"]).strip():
        cur["base_url"] = str(patch["base_url"]).strip().rstrip("/")
    if "model" in patch and str(patch["model"]).strip():
        cur["model"] = str(patch["model"]).strip()
    if "api_key" in patch:
        new_key = str(patch["api_key"] or "").strip()
        # Preserve existing key if UI sends masked placeholder; clear if explicit empty string
        if new_key == "" or "•" not in new_key:
            cur["api_key"] = new_key
    if "allow_ai_trading" in patch:
        cur["allow_ai_trading"] = bool(patch["allow_ai_trading"])
    if "max_order_notional" in patch:
        val = float(patch["max_order_notional"])
        if val > 0:
            cur["max_order_notional"] = min(val, 200000.0)
    _set_json_setting("ai_copilot", cur)
    return get_ai_settings_public()


def get_broker_settings_raw() -> Dict[str, Any]:
    return _get_json_setting("broker_adapter", DEFAULT_BROKER_SETTINGS)


def get_broker_settings_public() -> Dict[str, Any]:
    raw = get_broker_settings_raw()
    return {
        "mode": raw.get("mode", "local"),
        "alpaca_configured": bool(raw.get("alpaca_key_id") and raw.get("alpaca_secret_key")),
        "alpaca_key_masked": mask_secret(str(raw.get("alpaca_key_id") or "")),
        "alpaca_paper_endpoint": ALPACA_PAPER_BASE,
    }


def update_broker_settings(patch: Dict[str, Any]) -> Dict[str, Any]:
    cur = get_broker_settings_raw()
    if "mode" in patch:
        mode = str(patch["mode"]).strip().lower()
        if mode in ("local", "alpaca_paper"):
            cur["mode"] = mode
    if "alpaca_key_id" in patch:
        v = str(patch["alpaca_key_id"] or "").strip()
        if v == "" or "•" not in v:
            cur["alpaca_key_id"] = v
    if "alpaca_secret_key" in patch:
        v = str(patch["alpaca_secret_key"] or "").strip()
        if v == "" or "•" not in v:
            cur["alpaca_secret_key"] = v
    _set_json_setting("broker_adapter", cur)
    return get_broker_settings_public()


def get_disabled_skills() -> List[str]:
    cfg = _get_json_setting("skills_state", {"disabled": []})
    disabled = cfg.get("disabled")
    return [str(x) for x in disabled] if isinstance(disabled, list) else []


def set_skill_enabled(skill_id: str, enabled: bool) -> List[str]:
    disabled = set(get_disabled_skills())
    if enabled:
        disabled.discard(skill_id)
    else:
        disabled.add(skill_id)
    out = sorted(disabled)
    _set_json_setting("skills_state", {"disabled": out})
    return out


class AlpacaPaperBroker:
    """Strictly sandbox-only Alpaca Paper Trading adapter (never connects to live trading URL)."""

    def __init__(self, key_id: str, secret_key: str, base_url: str = ALPACA_PAPER_BASE):
        if not key_id or not secret_key:
            raise ValueError("Alpaca Paper API Key ID and Secret Key are required.")
        if "paper-api.alpaca.markets" not in base_url:
            raise ValueError("Safety guard: AlpacaPaperBroker only allows paper-api.alpaca.markets")
        self.base_url = base_url.rstrip("/")
        self.headers = {
            "APCA-API-KEY-ID": key_id,
            "APCA-API-SECRET-KEY": secret_key,
            "Accept": "application/json",
            "Content-Type": "application/json",
        }

    async def _request(self, method: str, path: str, payload: Optional[Dict[str, Any]] = None) -> Any:
        url = f"{self.base_url}{path}"
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.request(method, url, headers=self.headers, json=payload)
            if resp.status_code >= 400:
                try:
                    err = resp.json().get("message") or resp.text
                except Exception:
                    err = resp.text
                raise ValueError(f"Alpaca Paper API ({resp.status_code}): {err}")
            return resp.json() if resp.content else {}

    async def get_account(self) -> Dict[str, Any]:
        data = await self._request("GET", "/v2/account")
        return {
            "broker": "alpaca_paper",
            "account_number": data.get("account_number", ""),
            "status": data.get("status", ""),
            "currency": data.get("currency", "USD"),
            "cash": float(data.get("cash", 0.0)),
            "buying_power": float(data.get("buying_power", 0.0)),
            "equity": float(data.get("equity", 0.0)),
            "portfolio_value": float(data.get("portfolio_value", 0.0)),
            "pattern_day_trader": bool(data.get("pattern_day_trader", False)),
        }

    async def get_positions(self) -> List[Dict[str, Any]]:
        rows = await self._request("GET", "/v2/positions")
        return [
            {
                "symbol": r.get("symbol", ""),
                "qty": float(r.get("qty", 0.0)),
                "side": str(r.get("side", "long")).upper(),
                "avg_entry_price": float(r.get("avg_entry_price", 0.0)),
                "current_price": float(r.get("current_price", 0.0)),
                "market_value": float(r.get("market_value", 0.0)),
                "unrealized_pl": float(r.get("unrealized_pl", 0.0)),
                "unrealized_plpc": round(float(r.get("unrealized_plpc", 0.0)) * 100.0, 2),
            }
            for r in (rows or [])
        ]

    async def list_orders(self, status: str = "open") -> List[Dict[str, Any]]:
        rows = await self._request("GET", f"/v2/orders?status={status}&limit=50")
        return [
            {
                "id": r.get("id", ""),
                "symbol": r.get("symbol", ""),
                "side": str(r.get("side", "")).upper(),
                "type": str(r.get("type", "")).upper(),
                "qty": float(r.get("qty") or 0.0),
                "limit_price": float(r["limit_price"]) if r.get("limit_price") else None,
                "status": r.get("status", ""),
                "submitted_at": r.get("submitted_at", ""),
            }
            for r in (rows or [])
        ]

    async def place_order(
        self,
        symbol: str,
        side: str,
        quantity: float,
        order_type: str = "MARKET",
        limit_price: Optional[float] = None,
        time_in_force: str = "day",
    ) -> Dict[str, Any]:
        alpaca_side = "buy" if side.upper() in ("BUY", "LONG") else "sell"
        alpaca_type = "limit" if order_type.upper() == "LIMIT" else "market"
        body: Dict[str, Any] = {
            "symbol": symbol.upper().strip(),
            "qty": str(quantity),
            "side": alpaca_side,
            "type": alpaca_type,
            "time_in_force": time_in_force,
        }
        if alpaca_type == "limit":
            if not limit_price or limit_price <= 0:
                raise ValueError("limit_price is required for LIMIT orders")
            body["limit_price"] = str(round(limit_price, 4))
        res = await self._request("POST", "/v2/orders", payload=body)
        return {
            "broker": "alpaca_paper",
            "order_id": res.get("id", ""),
            "symbol": res.get("symbol", symbol.upper()),
            "side": str(res.get("side", alpaca_side)).upper(),
            "type": str(res.get("type", alpaca_type)).upper(),
            "qty": float(res.get("qty") or quantity),
            "status": res.get("status", "accepted"),
        }

    async def cancel_order(self, order_id: str) -> Dict[str, Any]:
        await self._request("DELETE", f"/v2/orders/{order_id}")
        return {"broker": "alpaca_paper", "cancelled_order_id": order_id}


async def test_alpaca_connection(key_id: Optional[str] = None, secret_key: Optional[str] = None) -> Dict[str, Any]:
    raw = get_broker_settings_raw()
    k = (key_id or "").strip() if key_id and "•" not in key_id else str(raw.get("alpaca_key_id") or "")
    s = (secret_key or "").strip() if secret_key and "•" not in secret_key else str(raw.get("alpaca_secret_key") or "")
    broker = AlpacaPaperBroker(k, s)
    acct = await broker.get_account()
    positions = await broker.get_positions()
    return {"connected": True, "account": acct, "positions_count": len(positions)}
