"""SQLite leveraged derivatives, paper trading, bots & smart contract vault engine for Gerrard's."""

from __future__ import annotations

import math
import os
import sqlite3
import sys
import time
from typing import Any, Dict, List, Optional

import options_engine


def _require_positive_finite(val: float, label: str) -> float:
    if not isinstance(val, (int, float)) or not math.isfinite(val) or val <= 0:
        raise ValueError(f"{label} 必须是大于 0 的有效数值")
    return float(val)


def _resolve_db_path() -> str:
    """Resolve a writable SQLite path across source dev mode and frozen macOS/Windows desktop apps."""
    override = os.environ.get("GERRARDS_DB_PATH")
    if override:
        parent = os.path.dirname(os.path.abspath(override))
        if parent:
            os.makedirs(parent, exist_ok=True)
        return os.path.abspath(override)

    if getattr(sys, "frozen", False):
        if sys.platform == "darwin":
            base_dir = os.path.join(os.path.expanduser("~"), "Library", "Application Support", "Gerrards")
        elif sys.platform == "win32":
            appdata = os.environ.get("APPDATA") or os.path.join(os.path.expanduser("~"), "AppData", "Roaming")
            base_dir = os.path.join(appdata, "Gerrards")
        else:
            xdg = os.environ.get("XDG_DATA_HOME") or os.path.join(os.path.expanduser("~"), ".local", "share")
            base_dir = os.path.join(xdg, "gerrards")
        os.makedirs(base_dir, exist_ok=True)
        return os.path.join(base_dir, "gerrards.db")

    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "gerrards.db")


DB_PATH = _resolve_db_path()
INITIAL_CASH = 200000.0
MAX_LEVERAGE = 150
FEE_RATE = 0.0004  # 0.04% perpetual futures fee
SPOT_FEE_RATE = 0.0005  # 0.05% spot trading fee
MAINTENANCE_MARGIN_RATE = 0.004  # 0.4% MMR

VAULT_POOLS: List[Dict[str, Any]] = [
    {
        "pool_id": "aave-v3-usdt",
        "pool_name": "USDT 超额抵押借贷金库 (模拟)",
        "protocol": "Over-Collateralized Lending Model",
        "contract_address": "0x0000...SIM-LEND-01",
        "token": "USDT",
        "apy": 6.45,
        "risk": "低风险 · 借贷利率模型",
        "tvl": "$4.82B (Ref)",
        "desc": "模拟将闲置稳定币存入去中心化超额抵押借贷资金池，按秒复利计息，随时可赎回用于合约保证金（教学仿真）。",
    },
    {
        "pool_id": "lido-steth-vault",
        "pool_name": "ETH 流动性质押收益金库 (模拟)",
        "protocol": "PoS Liquid Staking Model",
        "contract_address": "0x0000...SIM-STAKE-02",
        "token": "stETH",
        "apy": 3.85,
        "risk": "低风险 · PoS 验证节点模型",
        "tvl": "$29.4B (Ref)",
        "desc": "模拟参与以太坊信标链验证节点质押机制，赚取链上原生质押奖励与出块收益（教学仿真）。",
    },
    {
        "pool_id": "uniswap-v3-btc-eth",
        "pool_name": "BTC/ETH 集中流动性 LP (模拟)",
        "protocol": "Concentrated Liquidity AMM Model",
        "contract_address": "0x0000...SIM-AMM-03",
        "token": "LP-USDT",
        "apy": 16.80,
        "risk": "中风险 · 做市手续费模型",
        "tvl": "$640M (Ref)",
        "desc": "模拟向自动做市商（AMM）提供双币集中流动性，捕获 0.3% 池内交易手续费收益（教学仿真）。",
    },
    {
        "pool_id": "ethena-delta-neutral",
        "pool_name": "Delta 中性资金费率套利金库 (模拟)",
        "protocol": "Delta-Neutral Basis Model",
        "contract_address": "0x0000...SIM-ARB-04",
        "token": "sUSD",
        "apy": 21.50,
        "risk": "中高风险 · 期现基差套利模型",
        "tvl": "$3.15B (Ref)",
        "desc": "模拟现货多头 + 永续合约 1x 空头对冲策略，持续捕获正向永续资金费率收益（教学仿真）。",
    },
]


def _conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def _seed_equity_history(conn: sqlite3.Connection, now: int) -> None:
    """Seed a clean 5-day baseline equity curve at $200,000."""
    conn.execute("DELETE FROM equity_history")
    five_days = 5 * 86400
    step = 4 * 3600  # 4-hour points across 5 days (~31 points)
    start = now - five_days
    ts = start
    rows = []
    while ts < now:
        rows.append((ts, INITIAL_CASH, INITIAL_CASH))
        ts += step
    rows.append((now, INITIAL_CASH, INITIAL_CASH))
    conn.executemany(
        "INSERT INTO equity_history (timestamp, equity, cash) VALUES (?, ?, ?)",
        rows,
    )


def _calc_liq_price(
    side: str,
    entry_price: float,
    leverage: int,
    margin_mode: str = "ISOLATED",
    extra_cash: float = 0.0,
    quantity: float = 1.0,
) -> float:
    if entry_price <= 0 or leverage <= 0:
        return 0.0
    notional = entry_price * quantity
    effective_margin = (notional / leverage) + (extra_cash if margin_mode == "CROSS" else 0.0)
    buffer_ratio = min(0.995, effective_margin / max(notional, 1e-9))
    if side == "LONG":
        liq = entry_price * max(0.0, 1.0 - buffer_ratio + MAINTENANCE_MARGIN_RATE)
    else:
        liq = entry_price * (1.0 + max(0.002, buffer_ratio - MAINTENANCE_MARGIN_RATE))
    return round(liq, 6 if entry_price < 1 else 2)


def init_db() -> None:
    with _conn() as conn:
        # Detect legacy v1 schema (positions missing 'leverage' column) and migrate cleanly
        cols = [r["name"] for r in conn.execute("PRAGMA table_info(positions)").fetchall()]
        if cols and "leverage" not in cols:
            conn.executescript(
                """
                DROP TABLE IF EXISTS account;
                DROP TABLE IF EXISTS positions;
                DROP TABLE IF EXISTS orders;
                DROP TABLE IF EXISTS trades;
                """
            )

        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS account (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                cash REAL NOT NULL,
                initial_cash REAL NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                symbol TEXT NOT NULL,
                asset_type TEXT NOT NULL,
                side TEXT NOT NULL,
                margin_mode TEXT NOT NULL DEFAULT 'ISOLATED',
                leverage INTEGER NOT NULL DEFAULT 1,
                quantity REAL NOT NULL,
                entry_price REAL NOT NULL,
                margin REAL NOT NULL,
                liquidation_price REAL NOT NULL,
                take_profit REAL,
                stop_loss REAL,
                updated_at INTEGER NOT NULL,
                UNIQUE(symbol, side)
            );

            CREATE TABLE IF NOT EXISTS spot_holdings (
                symbol TEXT PRIMARY KEY,
                asset_type TEXT NOT NULL,
                quantity REAL NOT NULL,
                avg_cost REAL NOT NULL,
                updated_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS orders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                market_type TEXT NOT NULL DEFAULT 'PERP',
                symbol TEXT NOT NULL,
                asset_type TEXT NOT NULL,
                side TEXT NOT NULL,
                order_type TEXT NOT NULL,
                margin_mode TEXT NOT NULL DEFAULT 'ISOLATED',
                leverage INTEGER NOT NULL DEFAULT 1,
                quantity REAL NOT NULL,
                limit_price REAL,
                trigger_price REAL,
                trailing_pct REAL,
                peak_price REAL,
                take_profit REAL,
                stop_loss REAL,
                margin_reserved REAL NOT NULL DEFAULT 0.0,
                filled_price REAL,
                status TEXT NOT NULL,
                created_at INTEGER NOT NULL,
                filled_at INTEGER
            );

            CREATE TABLE IF NOT EXISTS trades (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id INTEGER NOT NULL,
                market_type TEXT NOT NULL DEFAULT 'PERP',
                symbol TEXT NOT NULL,
                asset_type TEXT NOT NULL,
                side TEXT NOT NULL,
                action TEXT NOT NULL,
                leverage INTEGER NOT NULL DEFAULT 1,
                quantity REAL NOT NULL,
                price REAL NOT NULL,
                notional REAL NOT NULL,
                fee REAL NOT NULL DEFAULT 0.0,
                realized_pnl REAL NOT NULL DEFAULT 0.0,
                executed_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS equity_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                timestamp INTEGER NOT NULL,
                equity REAL NOT NULL,
                cash REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS trading_bots (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                bot_type TEXT NOT NULL,
                symbol TEXT NOT NULL,
                direction TEXT NOT NULL DEFAULT 'NEUTRAL',
                leverage INTEGER NOT NULL DEFAULT 1,
                lower_price REAL NOT NULL DEFAULT 0,
                upper_price REAL NOT NULL DEFAULT 0,
                grid_count INTEGER NOT NULL DEFAULT 0,
                investment REAL NOT NULL,
                entry_price REAL NOT NULL,
                status TEXT NOT NULL DEFAULT 'RUNNING',
                realized_profit REAL NOT NULL DEFAULT 0,
                matched_trades INTEGER NOT NULL DEFAULT 0,
                created_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS vault_positions (
                pool_id TEXT PRIMARY KEY,
                pool_name TEXT NOT NULL,
                protocol TEXT NOT NULL,
                token TEXT NOT NULL,
                apy REAL NOT NULL,
                principal REAL NOT NULL,
                accrued_saved REAL NOT NULL DEFAULT 0.0,
                deposited_at INTEGER NOT NULL
            );

            CREATE TABLE IF NOT EXISTS option_positions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                contract_symbol TEXT NOT NULL,
                underlying TEXT NOT NULL,
                asset_type TEXT NOT NULL,
                option_type TEXT NOT NULL,
                side TEXT NOT NULL,
                strike REAL NOT NULL,
                expiry_date TEXT NOT NULL,
                expiry_ts INTEGER NOT NULL,
                multiplier REAL NOT NULL DEFAULT 1.0,
                contracts REAL NOT NULL,
                entry_price REAL NOT NULL,
                margin REAL NOT NULL DEFAULT 0.0,
                updated_at INTEGER NOT NULL,
                UNIQUE(contract_symbol, side)
            );
            """
        )

        # Safe column migrations for existing DBs
        vcols = [r["name"] for r in conn.execute("PRAGMA table_info(vault_positions)").fetchall()]
        if vcols and "accrued_saved" not in vcols:
            conn.execute("ALTER TABLE vault_positions ADD COLUMN accrued_saved REAL NOT NULL DEFAULT 0.0")
        ocols = [r["name"] for r in conn.execute("PRAGMA table_info(orders)").fetchall()]
        if ocols and "market_type" not in ocols:
            conn.execute("ALTER TABLE orders ADD COLUMN market_type TEXT NOT NULL DEFAULT 'PERP'")
        tcols = [r["name"] for r in conn.execute("PRAGMA table_info(trades)").fetchall()]
        if tcols and "market_type" not in tcols:
            conn.execute("ALTER TABLE trades ADD COLUMN market_type TEXT NOT NULL DEFAULT 'PERP'")

        now = int(time.time())
        acct = conn.execute("SELECT * FROM account WHERE id = 1").fetchone()
        if acct is None:
            conn.execute(
                "INSERT INTO account (id, cash, initial_cash, updated_at) VALUES (1, ?, ?, ?)",
                (INITIAL_CASH, INITIAL_CASH, now),
            )
            _seed_equity_history(conn, now)
        else:
            hist_cnt = conn.execute("SELECT COUNT(*) AS c FROM equity_history").fetchone()["c"]
            if hist_cnt == 0:
                _seed_equity_history(conn, now)
        conn.commit()


def reset_account() -> Dict[str, Any]:
    now = int(time.time())
    with _conn() as conn:
        conn.execute("DELETE FROM spot_holdings")
        conn.execute("DELETE FROM positions")
        conn.execute("DELETE FROM option_positions")
        conn.execute("DELETE FROM orders")
        conn.execute("DELETE FROM trades")
        conn.execute("DELETE FROM trading_bots")
        conn.execute("DELETE FROM vault_positions")
        conn.execute(
            "UPDATE account SET cash = ?, initial_cash = ?, updated_at = ? WHERE id = 1",
            (INITIAL_CASH, INITIAL_CASH, now),
        )
        _seed_equity_history(conn, now)
        conn.commit()
    return {"cash": INITIAL_CASH, "initial_cash": INITIAL_CASH}


def _record_equity_point(conn: sqlite3.Connection, equity: float, cash: float, force: bool = False) -> None:
    now = int(time.time())
    last = conn.execute(
        "SELECT id, timestamp, equity FROM equity_history ORDER BY timestamp DESC, id DESC LIMIT 1"
    ).fetchone()
    if last is not None:
        if int(last["timestamp"]) == now:
            conn.execute(
                "UPDATE equity_history SET equity = ?, cash = ? WHERE id = ?",
                (round(equity, 2), round(cash, 2), int(last["id"])),
            )
            return
        if not force and (now - int(last["timestamp"])) < 120 and abs(float(last["equity"]) - equity) < 0.05:
            return
    conn.execute(
        "INSERT INTO equity_history (timestamp, equity, cash) VALUES (?, ?, ?)",
        (now, round(equity, 2), round(cash, 2)),
    )
    # Keep recent 6 days of history
    cutoff = now - 6 * 86400
    conn.execute("DELETE FROM equity_history WHERE timestamp < ?", (cutoff,))


def _open_position_fill(
    conn: sqlite3.Connection,
    order_id: int,
    symbol: str,
    asset_type: str,
    side: str,
    margin_mode: str,
    leverage: int,
    quantity: float,
    fill_price: float,
    take_profit: Optional[float],
    stop_loss: Optional[float],
    already_reserved: float = 0.0,
) -> Dict[str, Any]:
    now = int(time.time())
    notional = round(quantity * fill_price, 6)
    required_margin = round(notional / leverage, 6)
    fee = round(notional * FEE_RATE, 6)
    total_needed = round(required_margin + fee, 6)

    acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
    cash = float(acct["cash"])

    diff = round(total_needed - already_reserved, 6)
    if diff > 0:
        if cash + 1e-4 < diff:
            raise ValueError(
                f"可用保证金不足：开仓需 ${total_needed:,.2f}（保证金 ${required_margin:,.2f} + 手续费 ${fee:,.2f}），当前剩余 ${cash:,.2f}"
            )
        cash = round(cash - diff, 6)
    elif diff < 0:
        cash = round(cash + abs(diff), 6)

    conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (cash, now))

    existing = conn.execute(
        "SELECT * FROM positions WHERE symbol = ? AND side = ?", (symbol, side)
    ).fetchone()

    if existing is None:
        liq = _calc_liq_price(side, fill_price, leverage, margin_mode, cash, quantity)
        conn.execute(
            """
            INSERT INTO positions
              (symbol, asset_type, side, margin_mode, leverage, quantity, entry_price, margin, liquidation_price, take_profit, stop_loss, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                symbol,
                asset_type,
                side,
                margin_mode,
                leverage,
                quantity,
                fill_price,
                required_margin,
                liq,
                take_profit,
                stop_loss,
                now,
            ),
        )
    else:
        old_qty = float(existing["quantity"])
        old_entry = float(existing["entry_price"])
        old_margin = float(existing["margin"])
        new_qty = round(old_qty + quantity, 8)
        new_entry = ((old_qty * old_entry) + (quantity * fill_price)) / new_qty
        new_margin = round(old_margin + required_margin, 6)
        eff_lev = max(1, min(MAX_LEVERAGE, int(round((new_qty * new_entry) / max(new_margin, 1e-6)))))
        new_tp = take_profit if take_profit is not None else existing["take_profit"]
        new_sl = stop_loss if stop_loss is not None else existing["stop_loss"]
        liq = _calc_liq_price(side, new_entry, eff_lev, margin_mode, cash, new_qty)
        conn.execute(
            """
            UPDATE positions
            SET margin_mode = ?, leverage = ?, quantity = ?, entry_price = ?, margin = ?,
                liquidation_price = ?, take_profit = ?, stop_loss = ?, updated_at = ?
            WHERE id = ?
            """,
            (margin_mode, eff_lev, new_qty, new_entry, new_margin, liq, new_tp, new_sl, now, existing["id"]),
        )

    conn.execute(
        "UPDATE orders SET filled_price = ?, status = 'FILLED', filled_at = ? WHERE id = ?",
        (fill_price, now, order_id),
    )
    conn.execute(
        """
        INSERT INTO trades (order_id, symbol, asset_type, side, action, leverage, quantity, price, notional, fee, realized_pnl, executed_at)
        VALUES (?, ?, ?, ?, 'OPEN', ?, ?, ?, ?, ?, 0.0, ?)
        """,
        (order_id, symbol, asset_type, side, leverage, quantity, fill_price, notional, fee, now),
    )
    return {
        "order_id": order_id,
        "status": "FILLED",
        "filled_price": fill_price,
        "notional": notional,
        "margin": required_margin,
        "fee": fee,
        "cash": cash,
    }


def _spot_fill(
    conn: sqlite3.Connection,
    order_id: int,
    symbol: str,
    asset_type: str,
    side: str,
    quantity: float,
    fill_price: float,
    already_reserved: float = 0.0,
) -> Dict[str, Any]:
    """Execute a 1x Spot Buy or Spot Sell with zero leverage and zero liquidation risk."""
    now = int(time.time())
    notional = round(quantity * fill_price, 6)
    fee = round(notional * SPOT_FEE_RATE, 6)
    acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
    cash = float(acct["cash"])
    holding = conn.execute("SELECT * FROM spot_holdings WHERE symbol = ?", (symbol,)).fetchone()
    realized_pnl = 0.0

    if side == "BUY":
        total_needed = round(notional + fee, 6)
        diff = round(total_needed - already_reserved, 6)
        if diff > 0:
            if cash + 1e-4 < diff:
                raise ValueError(f"现货可用余额不足：需要 ${total_needed:,.2f}，当前剩余 ${cash:,.2f}")
            cash = round(cash - diff, 6)
        elif diff < 0:
            cash = round(cash + abs(diff), 6)
        conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (cash, now))

        if holding is None:
            conn.execute(
                "INSERT INTO spot_holdings (symbol, asset_type, quantity, avg_cost, updated_at) VALUES (?, ?, ?, ?, ?)",
                (symbol, asset_type, quantity, fill_price, now),
            )
        else:
            old_qty = float(holding["quantity"])
            old_avg = float(holding["avg_cost"])
            new_qty = round(old_qty + quantity, 8)
            new_avg = ((old_qty * old_avg) + (quantity * fill_price)) / new_qty
            conn.execute(
                "UPDATE spot_holdings SET quantity = ?, avg_cost = ?, updated_at = ? WHERE symbol = ?",
                (new_qty, new_avg, now, symbol),
            )
        action = "SPOT_BUY"
    else:  # SELL
        held = float(holding["quantity"]) if holding else 0.0
        # For direct market sells (already_reserved == 0), ensure we never oversell shares locked in open limit sells
        open_sell_qty = 0.0
        if already_reserved <= 0:
            open_sells = conn.execute(
                "SELECT COALESCE(SUM(quantity), 0) AS q FROM orders WHERE market_type = 'SPOT' AND symbol = ? AND side = 'SELL' AND status = 'OPEN' AND id != ?",
                (symbol, order_id),
            ).fetchone()
            open_sell_qty = float(open_sells["q"]) if open_sells else 0.0
        available_to_sell = max(0.0, held - open_sell_qty)
        if holding is None or available_to_sell + 1e-8 < quantity:
            raise ValueError(
                f"现货可卖数量不足：当前可用 {available_to_sell:g}（已挂卖 {open_sell_qty:g}），尝试卖出 {quantity:g}"
            )
        old_qty = float(holding["quantity"])
        old_avg = float(holding["avg_cost"])
        realized_pnl = round((fill_price - old_avg) * quantity - fee, 2)
        new_qty = round(old_qty - quantity, 8)
        proceeds = round(max(0.0, notional - fee), 6)
        cash = round(cash + proceeds, 6)
        conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (cash, now))
        if new_qty <= 1e-7:
            conn.execute("DELETE FROM spot_holdings WHERE symbol = ?", (symbol,))
        else:
            conn.execute(
                "UPDATE spot_holdings SET quantity = ?, updated_at = ? WHERE symbol = ?",
                (new_qty, now, symbol),
            )
        action = "SPOT_SELL"

    conn.execute(
        "UPDATE orders SET filled_price = ?, status = 'FILLED', filled_at = ? WHERE id = ?",
        (fill_price, now, order_id),
    )
    conn.execute(
        """
        INSERT INTO trades (order_id, market_type, symbol, asset_type, side, action, leverage, quantity, price, notional, fee, realized_pnl, executed_at)
        VALUES (?, 'SPOT', ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
        """,
        (order_id, symbol, asset_type, side, action, quantity, fill_price, notional, fee, realized_pnl, now),
    )
    return {
        "order_id": order_id,
        "market_type": "SPOT",
        "status": "FILLED",
        "filled_price": fill_price,
        "notional": notional,
        "fee": fee,
        "realized_pnl": realized_pnl,
        "cash": cash,
    }


def place_order(
    symbol: str,
    asset_type: str,
    side: str,
    order_type: str,
    quantity: float,
    market_price: float,
    leverage: int = 1,
    margin_mode: str = "ISOLATED",
    limit_price: Optional[float] = None,
    trigger_price: Optional[float] = None,
    trailing_pct: Optional[float] = None,
    take_profit: Optional[float] = None,
    stop_loss: Optional[float] = None,
    market_type: str = "PERP",
) -> Dict[str, Any]:
    symbol = symbol.upper().strip()
    market_type = market_type.upper().strip()
    if market_type not in ("SPOT", "PERP"):
        market_type = "PERP"
    side = side.upper().strip()
    order_type = order_type.upper().strip()
    margin_mode = margin_mode.upper().strip()

    if asset_type == "index":
        raise ValueError("指数仅支持行情查看，暂不支持下单交易")
    quantity = _require_positive_finite(quantity, "下单数量")
    market_price = _require_positive_finite(market_price, "当前行情价格")
    if limit_price is not None:
        limit_price = _require_positive_finite(limit_price, "委托价格")
    if trigger_price is not None:
        trigger_price = _require_positive_finite(trigger_price, "触发价格")
    if take_profit is not None:
        take_profit = _require_positive_finite(take_profit, "止盈价格")
    if stop_loss is not None:
        stop_loss = _require_positive_finite(stop_loss, "止损价格")

    now = int(time.time())

    # ==================== SPOT MODE (现货买入 / 卖出，无杠杆无爆仓) ====================
    if market_type == "SPOT":
        if side == "LONG":
            side = "BUY"
        elif side == "SHORT":
            side = "SELL"
        if side not in ("BUY", "SELL"):
            raise ValueError("现货方向必须为 BUY（买入）或 SELL（卖出）")
        if order_type not in ("MARKET", "LIMIT", "TRIGGER"):
            order_type = "MARKET"

        with _conn() as conn:
            if order_type == "MARKET":
                cur = conn.execute(
                    """
                    INSERT INTO orders (market_type, symbol, asset_type, side, order_type, margin_mode, leverage, quantity, status, created_at)
                    VALUES ('SPOT', ?, ?, ?, 'MARKET', 'SPOT', 1, ?, 'PENDING', ?)
                    """,
                    (symbol, asset_type, side, quantity, now),
                )
                res = _spot_fill(conn, int(cur.lastrowid), symbol, asset_type, side, quantity, market_price)
                conn.commit()
                return res

            ref_price = market_price
            if order_type == "LIMIT":
                if limit_price is None or limit_price <= 0:
                    raise ValueError("现货限价单必须输入有效委托价格")
                ref_price = limit_price
                marketable = (side == "BUY" and limit_price >= market_price) or (
                    side == "SELL" and limit_price <= market_price
                )
                if marketable:
                    cur = conn.execute(
                        """
                        INSERT INTO orders (market_type, symbol, asset_type, side, order_type, margin_mode, leverage, quantity, limit_price, status, created_at)
                        VALUES ('SPOT', ?, ?, ?, 'LIMIT', 'SPOT', 1, ?, ?, 'PENDING', ?)
                        """,
                        (symbol, asset_type, side, quantity, limit_price, now),
                    )
                    res = _spot_fill(conn, int(cur.lastrowid), symbol, asset_type, side, quantity, market_price)
                    conn.commit()
                    return res
            elif order_type == "TRIGGER":
                if trigger_price is None or trigger_price <= 0:
                    raise ValueError("条件触发单必须设置有效触发价")
                ref_price = trigger_price

            reserve = 0.0
            if side == "BUY":
                reserve = round(quantity * ref_price * (1.0 + SPOT_FEE_RATE), 6)
                acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
                cash = float(acct["cash"])
                if cash + 1e-4 < reserve:
                    raise ValueError(f"现货可用余额不足：挂单需冻结 ${reserve:,.2f}，当前剩余 ${cash:,.2f}")
                conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (round(cash - reserve, 6), now))
            else:
                holding = conn.execute("SELECT quantity FROM spot_holdings WHERE symbol = ?", (symbol,)).fetchone()
                held = float(holding["quantity"]) if holding else 0.0
                open_sells = conn.execute(
                    "SELECT COALESCE(SUM(quantity), 0) AS q FROM orders WHERE market_type = 'SPOT' AND symbol = ? AND side = 'SELL' AND status = 'OPEN'",
                    (symbol,),
                ).fetchone()
                reserved_qty = float(open_sells["q"]) if open_sells else 0.0
                if held - reserved_qty + 1e-8 < quantity:
                    raise ValueError(f"现货可挂卖数量不足：当前可卖 {max(0.0, held - reserved_qty):g}")

            cur = conn.execute(
                """
                INSERT INTO orders
                  (market_type, symbol, asset_type, side, order_type, margin_mode, leverage, quantity, limit_price, trigger_price, margin_reserved, status, created_at)
                VALUES ('SPOT', ?, ?, ?, ?, 'SPOT', 1, ?, ?, ?, ?, 'OPEN', ?)
                """,
                (symbol, asset_type, side, order_type, quantity, limit_price, trigger_price, reserve, now),
            )
            conn.commit()
            return {
                "order_id": int(cur.lastrowid),
                "market_type": "SPOT",
                "status": "OPEN",
                "order_type": order_type,
                "symbol": symbol,
                "side": side,
                "margin_reserved": reserve,
            }

    # ==================== PERPETUAL FUTURES MODE (永续合约 1x-150x 做多 / 做空) ====================
    if side == "BUY":
        side = "LONG"
    elif side == "SELL":
        side = "SHORT"

    if side not in ("LONG", "SHORT"):
        raise ValueError("永续合约方向必须为 LONG（做多）或 SHORT（做空）")
    if order_type not in ("MARKET", "LIMIT", "TRIGGER", "TRAILING"):
        raise ValueError("订单类型支持 MARKET / LIMIT / TRIGGER / TRAILING")
    if margin_mode not in ("ISOLATED", "CROSS"):
        margin_mode = "ISOLATED"
    if leverage < 1 or leverage > MAX_LEVERAGE:
        raise ValueError(f"杠杆倍数需在 1x 至 {MAX_LEVERAGE}x 之间")

    with _conn() as conn:
        if order_type == "MARKET":
            cur = conn.execute(
                """
                INSERT INTO orders
                  (market_type, symbol, asset_type, side, order_type, margin_mode, leverage, quantity, take_profit, stop_loss, status, created_at)
                VALUES ('PERP', ?, ?, ?, 'MARKET', ?, ?, ?, ?, ?, 'PENDING', ?)
                """,
                (symbol, asset_type, side, margin_mode, leverage, quantity, take_profit, stop_loss, now),
            )
            order_id = int(cur.lastrowid)
            res = _open_position_fill(
                conn,
                order_id,
                symbol,
                asset_type,
                side,
                margin_mode,
                leverage,
                quantity,
                market_price,
                take_profit,
                stop_loss,
            )
            conn.commit()
            return res

        # Pending orders: LIMIT / TRIGGER / TRAILING
        ref_price = market_price
        if order_type == "LIMIT":
            if limit_price is None or limit_price <= 0:
                raise ValueError("限价单必须输入有效委托价格")
            ref_price = limit_price
            marketable = (side == "LONG" and limit_price >= market_price) or (
                side == "SHORT" and limit_price <= market_price
            )
            if marketable:
                cur = conn.execute(
                    """
                    INSERT INTO orders
                      (symbol, asset_type, side, order_type, margin_mode, leverage, quantity, limit_price, take_profit, stop_loss, status, created_at)
                    VALUES (?, ?, ?, 'LIMIT', ?, ?, ?, ?, ?, ?, 'PENDING', ?)
                    """,
                    (symbol, asset_type, side, margin_mode, leverage, quantity, limit_price, take_profit, stop_loss, now),
                )
                order_id = int(cur.lastrowid)
                res = _open_position_fill(
                    conn,
                    order_id,
                    symbol,
                    asset_type,
                    side,
                    margin_mode,
                    leverage,
                    quantity,
                    market_price,
                    take_profit,
                    stop_loss,
                )
                conn.commit()
                return res
        elif order_type == "TRIGGER":
            if trigger_price is None or trigger_price <= 0:
                raise ValueError("条件触发单必须设置有效触发价")
            ref_price = limit_price if (limit_price and limit_price > 0) else trigger_price
        elif order_type == "TRAILING":
            if trailing_pct is None or trailing_pct <= 0 or trailing_pct > 50:
                raise ValueError("追踪委托回调比例需在 0.1% – 50% 之间")
            ref_price = market_price

        notional = round(quantity * ref_price, 6)
        reserve = round((notional / leverage) + (notional * FEE_RATE), 6)
        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        cash = float(acct["cash"])
        if cash + 1e-4 < reserve:
            raise ValueError(f"可用保证金不足：委托需冻结 ${reserve:,.2f}，当前剩余 ${cash:,.2f}")

        conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (round(cash - reserve, 6), now))
        cur = conn.execute(
            """
            INSERT INTO orders
              (symbol, asset_type, side, order_type, margin_mode, leverage, quantity, limit_price, trigger_price, trailing_pct, peak_price, take_profit, stop_loss, margin_reserved, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'OPEN', ?)
            """,
            (
                symbol,
                asset_type,
                side,
                order_type,
                margin_mode,
                leverage,
                quantity,
                limit_price,
                trigger_price,
                trailing_pct,
                market_price if order_type == "TRAILING" else None,
                take_profit,
                stop_loss,
                reserve,
                now,
            ),
        )
        order_id = int(cur.lastrowid)
        conn.commit()
        return {
            "order_id": order_id,
            "status": "OPEN",
            "order_type": order_type,
            "symbol": symbol,
            "side": side,
            "leverage": leverage,
            "margin_reserved": reserve,
        }


def _close_position_internal(
    conn: sqlite3.Connection,
    pos: sqlite3.Row,
    close_price: float,
    action_label: str = "CLOSE",
    close_ratio: float = 1.0,
) -> Dict[str, Any]:
    now = int(time.time())
    close_price = _require_positive_finite(close_price, "平仓价格")
    if not math.isfinite(close_ratio):
        close_ratio = 1.0
    qty = float(pos["quantity"])
    close_qty = min(qty, max(1e-8, round(qty * min(1.0, max(0.01, close_ratio)), 8)))
    entry = float(pos["entry_price"])
    margin = float(pos["margin"])
    released_margin = round(margin * (close_qty / qty), 6)
    side = pos["side"]

    if side == "LONG":
        raw_pnl = (close_price - entry) * close_qty
    else:
        raw_pnl = (entry - close_price) * close_qty

    notional = round(close_qty * close_price, 6)
    fee = round(notional * FEE_RATE, 6) if action_label != "LIQUIDATION" else 0.0

    # Isolated margin caps loss at allocated margin; Cross can draw from available cash
    if action_label == "LIQUIDATION":
        returned = 0.0
        realized_pnl = round(-released_margin, 2)
    else:
        net_return = released_margin + raw_pnl - fee
        if pos["margin_mode"] == "ISOLATED":
            returned = max(0.0, net_return)
            realized_pnl = round(returned - released_margin, 2)
        else:
            returned = net_return
            realized_pnl = round(raw_pnl - fee, 2)

    acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
    new_cash = round(max(0.0, float(acct["cash"]) + returned), 6)
    conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (new_cash, now))

    remaining_qty = round(qty - close_qty, 8)
    if remaining_qty <= 1e-7 or close_ratio >= 0.999:
        conn.execute("DELETE FROM positions WHERE id = ?", (pos["id"],))
    else:
        rem_margin = round(margin - released_margin, 6)
        conn.execute(
            "UPDATE positions SET quantity = ?, margin = ?, updated_at = ? WHERE id = ?",
            (remaining_qty, rem_margin, now, pos["id"]),
        )

    conn.execute(
        """
        INSERT INTO trades (order_id, symbol, asset_type, side, action, leverage, quantity, price, notional, fee, realized_pnl, executed_at)
        VALUES (0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            pos["symbol"],
            pos["asset_type"],
            side,
            action_label,
            int(pos["leverage"]),
            close_qty,
            close_price,
            notional,
            fee,
            realized_pnl,
            now,
        ),
    )
    return {
        "symbol": pos["symbol"],
        "side": side,
        "action": action_label,
        "closed_qty": close_qty,
        "close_price": close_price,
        "realized_pnl": realized_pnl,
        "cash": new_cash,
    }


def get_position_symbol(position_id: int) -> Optional[str]:
    with _conn() as conn:
        row = conn.execute("SELECT symbol FROM positions WHERE id = ?", (position_id,)).fetchone()
        return str(row["symbol"]) if row else None


def close_position(position_id: int, market_price: float, close_ratio: float = 1.0) -> Dict[str, Any]:
    with _conn() as conn:
        pos = conn.execute("SELECT * FROM positions WHERE id = ?", (position_id,)).fetchone()
        if pos is None:
            raise ValueError("持仓不存在或已平仓")
        res = _close_position_internal(conn, pos, market_price, "CLOSE", close_ratio)
        conn.commit()
        return res


def cancel_order(order_id: int) -> Dict[str, Any]:
    now = int(time.time())
    with _conn() as conn:
        row = conn.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
        if row is None:
            raise ValueError("订单不存在")
        if row["status"] != "OPEN":
            raise ValueError("只能撤销未成交的委托单")
        conn.execute("UPDATE orders SET status = 'CANCELLED' WHERE id = ?", (order_id,))
        refund = float(row["margin_reserved"] or 0.0)
        if refund > 0:
            acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
            conn.execute(
                "UPDATE account SET cash = ?, updated_at = ? WHERE id = 1",
                (round(float(acct["cash"]) + refund, 6), now),
            )
        conn.commit()
    return {"order_id": order_id, "status": "CANCELLED"}


def check_and_fill_limit_orders(price_map: Dict[str, float]) -> int:
    """Process open LIMIT/TRIGGER/TRAILING orders, TP/SL triggers, and auto-liquidations."""
    events = 0
    dirty = False
    with _conn() as conn:
        # 1. Check active positions for Liquidation and TP/SL
        positions = conn.execute("SELECT * FROM positions").fetchall()
        for pos in positions:
            px = price_map.get(pos["symbol"])
            if px is None or px <= 0:
                continue
            side = pos["side"]
            liq = float(pos["liquidation_price"])
            tp = float(pos["take_profit"]) if pos["take_profit"] is not None else None
            sl = float(pos["stop_loss"]) if pos["stop_loss"] is not None else None

            if (side == "LONG" and px <= liq) or (side == "SHORT" and px >= liq):
                _close_position_internal(conn, pos, liq, "LIQUIDATION", 1.0)
                events += 1
                continue
            if tp is not None and ((side == "LONG" and px >= tp) or (side == "SHORT" and px <= tp)):
                _close_position_internal(conn, pos, px, "TP_CLOSE", 1.0)
                events += 1
                continue
            if sl is not None and ((side == "LONG" and px <= sl) or (side == "SHORT" and px >= sl)):
                _close_position_internal(conn, pos, px, "SL_CLOSE", 1.0)
                events += 1
                continue

        # 2. Check open pending orders (both SPOT & PERP)
        open_orders = conn.execute("SELECT * FROM orders WHERE status = 'OPEN' ORDER BY id ASC").fetchall()
        for row in open_orders:
            px = price_map.get(row["symbol"])
            if px is None or px <= 0:
                continue
            mtype = str(row["market_type"] or "PERP").upper()
            otype = row["order_type"]
            side = row["side"]
            is_buy_like = side in ("LONG", "BUY")
            should_fill = False

            if otype == "LIMIT" and row["limit_price"] is not None:
                lim = float(row["limit_price"])
                should_fill = (is_buy_like and px <= lim) or ((not is_buy_like) and px >= lim)
            elif otype == "TRIGGER" and row["trigger_price"] is not None:
                trig = float(row["trigger_price"])
                should_fill = (is_buy_like and px >= trig) or ((not is_buy_like) and px <= trig)
            elif otype == "TRAILING" and row["trailing_pct"] is not None:
                cb = float(row["trailing_pct"]) / 100.0
                peak = float(row["peak_price"] or px)
                if is_buy_like:
                    if px < peak:
                        conn.execute("UPDATE orders SET peak_price = ? WHERE id = ?", (px, row["id"]))
                        peak = px
                        dirty = True
                    elif px >= peak * (1.0 + cb):
                        should_fill = True
                else:
                    if px > peak:
                        conn.execute("UPDATE orders SET peak_price = ? WHERE id = ?", (px, row["id"]))
                        peak = px
                        dirty = True
                    elif px <= peak * (1.0 - cb):
                        should_fill = True

            if should_fill:
                try:
                    if mtype == "SPOT":
                        _spot_fill(
                            conn,
                            int(row["id"]),
                            row["symbol"],
                            row["asset_type"],
                            side,
                            float(row["quantity"]),
                            px,
                            already_reserved=float(row["margin_reserved"] or 0.0),
                        )
                    else:
                        _open_position_fill(
                            conn,
                            int(row["id"]),
                            row["symbol"],
                            row["asset_type"],
                            side,
                            row["margin_mode"],
                            int(row["leverage"]),
                            float(row["quantity"]),
                            px,
                            row["take_profit"],
                            row["stop_loss"],
                            already_reserved=float(row["margin_reserved"] or 0.0),
                        )
                    events += 1
                except ValueError:
                    continue

        if events or dirty:
            conn.commit()
    return events


# ==================== TRADING BOTS (GRID / DCA) ====================


def create_bot(
    bot_type: str,
    symbol: str,
    investment: float,
    market_price: float,
    direction: str = "NEUTRAL",
    leverage: int = 1,
    lower_price: float = 0.0,
    upper_price: float = 0.0,
    grid_count: int = 10,
    asset_type: str = "stock",
) -> Dict[str, Any]:
    bot_type = bot_type.upper().strip()
    symbol = symbol.upper().strip()
    if asset_type == "index":
        raise ValueError("指数仅支持行情查看，无法启动策略机器人")
    if bot_type not in ("GRID", "DCA"):
        raise ValueError("策略类型仅支持 GRID（网格）或 DCA（定投）")
    investment = _require_positive_finite(investment, "投入资金")
    market_price = _require_positive_finite(market_price, "当前行情价格")
    if leverage < 1 or leverage > 50:
        raise ValueError("策略机器人杠杆需在 1x – 50x 之间")
    if bot_type == "GRID":
        lower_price = _require_positive_finite(lower_price, "网格价格下限")
        upper_price = _require_positive_finite(upper_price, "网格价格上限")
        if upper_price <= lower_price:
            raise ValueError("网格价格上限必须大于下限")
        if grid_count < 2 or grid_count > 100:
            raise ValueError("网格数量需在 2 – 100 之间")

    now = int(time.time())
    with _conn() as conn:
        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        cash = float(acct["cash"])
        if cash + 1e-4 < investment:
            raise ValueError(f"可用余额不足：需要 ${investment:,.2f}，当前剩余 ${cash:,.2f}")
        conn.execute(
            "UPDATE account SET cash = ?, updated_at = ? WHERE id = 1",
            (round(cash - investment, 6), now),
        )
        cur = conn.execute(
            """
            INSERT INTO trading_bots
              (bot_type, symbol, direction, leverage, lower_price, upper_price, grid_count, investment, entry_price, status, realized_profit, matched_trades, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RUNNING', 0, 1, ?)
            """,
            (
                bot_type,
                symbol,
                direction.upper(),
                leverage,
                lower_price,
                upper_price,
                grid_count,
                investment,
                market_price,
                now,
            ),
        )
        bot_id = int(cur.lastrowid)
        conn.commit()
    return {"id": bot_id, "status": "RUNNING", "symbol": symbol, "bot_type": bot_type}


def get_bot_symbol(bot_id: int) -> Optional[str]:
    with _conn() as conn:
        row = conn.execute("SELECT symbol FROM trading_bots WHERE id = ?", (bot_id,)).fetchone()
        return str(row["symbol"]) if row else None


def stop_bot(bot_id: int, market_price: float) -> Dict[str, Any]:
    now = int(time.time())
    with _conn() as conn:
        bot = conn.execute("SELECT * FROM trading_bots WHERE id = ?", (bot_id,)).fetchone()
        if bot is None or bot["status"] != "RUNNING":
            raise ValueError("策略机器人不存在或已停止")
        inv = float(bot["investment"])
        entry = float(bot["entry_price"]) or market_price
        lev = int(bot["leverage"])
        ret = (market_price - entry) / entry if entry > 0 else 0.0
        if bot["direction"] == "SHORT":
            ret = -ret
        elif bot["bot_type"] == "GRID" and bot["direction"] == "NEUTRAL":
            # Grid captures oscillation yield + partial directional drift
            elapsed_hrs = max(0.05, (now - int(bot["created_at"])) / 3600.0)
            grid_yield = min(0.18, abs(ret) * 0.65 + elapsed_hrs * 0.0012)
            ret = grid_yield + ret * 0.25
        pnl = round(inv * ret * lev, 2)
        returned = max(0.0, round(inv + pnl, 2))

        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        conn.execute(
            "UPDATE account SET cash = ?, updated_at = ? WHERE id = 1",
            (round(float(acct["cash"]) + returned, 6), now),
        )
        conn.execute(
            "UPDATE trading_bots SET status = 'STOPPED', realized_profit = ? WHERE id = ?",
            (pnl, bot_id),
        )
        conn.commit()
    return {"id": bot_id, "status": "STOPPED", "returned": returned, "realized_pnl": pnl}


# ==================== SMART CONTRACT VAULTS ====================


def deposit_vault(pool_id: str, amount: float) -> Dict[str, Any]:
    pool = next((p for p in VAULT_POOLS if p["pool_id"] == pool_id), None)
    if pool is None:
        raise ValueError("未找到该智能合约资金池")
    amount = _require_positive_finite(amount, "存入金额")
    now = int(time.time())
    with _conn() as conn:
        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        cash = float(acct["cash"])
        if cash + 1e-4 < amount:
            raise ValueError(f"可用余额不足：需要 ${amount:,.2f}，当前剩余 ${cash:,.2f}")
        conn.execute(
            "UPDATE account SET cash = ?, updated_at = ? WHERE id = 1",
            (round(cash - amount, 6), now),
        )
        existing = conn.execute("SELECT * FROM vault_positions WHERE pool_id = ?", (pool_id,)).fetchone()
        if existing is None:
            conn.execute(
                """
                INSERT INTO vault_positions (pool_id, pool_name, protocol, token, apy, principal, accrued_saved, deposited_at)
                VALUES (?, ?, ?, ?, ?, ?, 0.0, ?)
                """,
                (pool_id, pool["pool_name"], pool["protocol"], pool["token"], pool["apy"], amount, now),
            )
        else:
            # Accrue interest earned on existing principal up to now before adding new capital
            old_principal = float(existing["principal"])
            old_saved = float(existing["accrued_saved"] or 0.0)
            elapsed = max(0, now - int(existing["deposited_at"]))
            earned_so_far = old_principal * (float(existing["apy"]) / 100.0) * (elapsed / 31536000.0)
            conn.execute(
                "UPDATE vault_positions SET principal = ?, accrued_saved = ?, deposited_at = ? WHERE pool_id = ?",
                (round(old_principal + amount, 6), round(old_saved + earned_so_far, 6), now, pool_id),
            )
        conn.commit()
    return {"pool_id": pool_id, "deposited": amount}


def redeem_vault(pool_id: str) -> Dict[str, Any]:
    now = int(time.time())
    with _conn() as conn:
        row = conn.execute("SELECT * FROM vault_positions WHERE pool_id = ?", (pool_id,)).fetchone()
        if row is None:
            raise ValueError("当前未持有该合约池仓位")
        principal = float(row["principal"])
        saved = float(row["accrued_saved"] or 0.0)
        elapsed = max(1, now - int(row["deposited_at"]))
        accrued = round(saved + principal * (float(row["apy"]) / 100.0) * (elapsed / 31536000.0), 4)
        total = round(principal + accrued, 4)
        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        conn.execute(
            "UPDATE account SET cash = ?, updated_at = ? WHERE id = 1",
            (round(float(acct["cash"]) + total, 6), now),
        )
        conn.execute("DELETE FROM vault_positions WHERE pool_id = ?", (pool_id,))
        conn.commit()
    return {"pool_id": pool_id, "principal": principal, "accrued_yield": accrued, "returned": total}


# ==================== OPTIONS TRADING ENGINE (CALLS & PUTS) ====================


def place_option_order(
    symbol: str,
    asset_type: str,
    option_type: str,
    side: str,
    strike: float,
    expiry_date: str,
    contracts: float,
    spot_price: float,
) -> Dict[str, Any]:
    """Execute a Buy (LONG) or Sell/Write (SHORT) Call/Put option contract at live Black-Scholes mark."""
    underlying = symbol.upper().strip()
    opt_type = option_type.upper().strip()
    raw_side = side.upper().strip()
    pos_side = "LONG" if raw_side in ("BUY", "LONG") else ("SHORT" if raw_side in ("SELL", "SHORT") else "")

    if asset_type == "index":
        raise ValueError("Indices are view-only and cannot be traded directly")
    if opt_type not in ("CALL", "PUT"):
        raise ValueError("option_type must be CALL or PUT")
    if pos_side not in ("LONG", "SHORT"):
        raise ValueError("side must be BUY/LONG or SELL/SHORT")
    strike = _require_positive_finite(strike, "Strike price")
    contracts = _require_positive_finite(contracts, "Contracts")
    spot_price = _require_positive_finite(spot_price, "Spot price")
    if asset_type == "stock" and abs(contracts - round(contracts)) > 1e-6:
        raise ValueError("US equity option contracts must be whole integers (1 contract = 100 shares)")

    now = int(time.time())
    priced = options_engine.price_single_option(
        underlying, asset_type, spot_price, strike, expiry_date, opt_type, now
    )
    if priced["expiry_ts"] <= now:
        raise ValueError("Selected option expiration has already expired")

    mark = float(priced["mark_price"])
    mult = float(priced["multiplier"])
    contract_sym = str(priced["contract_symbol"])
    premium_total = round(mark * mult * contracts, 6)
    fee = options_engine.calc_option_fee(spot_price, mark, asset_type, mult, contracts)

    if pos_side == "LONG":
        req_margin = 0.0
        cash_delta = round(premium_total + fee, 6)
    else:
        req_margin = options_engine.calc_short_option_margin(
            spot_price, strike, opt_type, mark, mult, contracts
        )
        # Seller receives premium upfront into collateral pool; net cash deducted = req_margin - premium_total + fee
        net_collateral = max(0.0, req_margin - premium_total)
        cash_delta = round(net_collateral + fee, 6)

    with _conn() as conn:
        acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
        cash = float(acct["cash"])
        if cash + 1e-4 < cash_delta:
            raise ValueError(
                f"Insufficient cash: requires ${cash_delta:,.2f} (incl. ${fee:,.2f} fee), available ${cash:,.2f}"
            )
        new_cash = round(cash - cash_delta, 6)
        conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (new_cash, now))

        existing = conn.execute(
            "SELECT * FROM option_positions WHERE contract_symbol = ? AND side = ?",
            (contract_sym, pos_side),
        ).fetchone()

        if existing is None:
            cur = conn.execute(
                """
                INSERT INTO option_positions
                  (contract_symbol, underlying, asset_type, option_type, side, strike, expiry_date, expiry_ts, multiplier, contracts, entry_price, margin, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    contract_sym,
                    underlying,
                    asset_type,
                    opt_type,
                    pos_side,
                    strike,
                    expiry_date,
                    int(priced["expiry_ts"]),
                    mult,
                    round(contracts, 6),
                    mark,
                    req_margin,
                    now,
                ),
            )
            pos_id = int(cur.lastrowid)
        else:
            old_qty = float(existing["contracts"])
            old_entry = float(existing["entry_price"])
            old_margin = float(existing["margin"])
            new_qty = round(old_qty + contracts, 6)
            new_entry = round((old_qty * old_entry + contracts * mark) / new_qty, 6)
            new_margin = round(old_margin + req_margin, 6)
            conn.execute(
                """
                UPDATE option_positions
                SET contracts = ?, entry_price = ?, margin = ?, updated_at = ?
                WHERE id = ?
                """,
                (new_qty, new_entry, new_margin, now, int(existing["id"])),
            )
            pos_id = int(existing["id"])

        conn.execute(
            """
            INSERT INTO trades
              (order_id, market_type, symbol, asset_type, side, action, leverage, quantity, price, notional, fee, realized_pnl, executed_at)
            VALUES (0, 'OPTION', ?, ?, ?, ?, 1, ?, ?, ?, ?, 0.0, ?)
            """,
            (
                contract_sym,
                asset_type,
                pos_side,
                "OPT_BUY" if pos_side == "LONG" else "OPT_SELL",
                round(contracts, 6),
                mark,
                premium_total,
                fee,
                now,
            ),
        )
        conn.commit()

    return {
        "id": pos_id,
        "status": "FILLED",
        "contract_symbol": contract_sym,
        "underlying": underlying,
        "option_type": opt_type,
        "side": pos_side,
        "strike": strike,
        "expiry_date": expiry_date,
        "contracts": round(contracts, 6),
        "filled_price": mark,
        "premium_total": round(premium_total, 2),
        "margin": round(req_margin, 2),
        "fee": round(fee, 4),
    }


def get_option_position_underlying(pos_id: int) -> Optional[str]:
    with _conn() as conn:
        row = conn.execute("SELECT underlying FROM option_positions WHERE id = ?", (pos_id,)).fetchone()
        return str(row["underlying"]) if row else None


def _settle_option_row(
    conn: sqlite3.Connection,
    pos: sqlite3.Row,
    close_price: float,
    spot_price: float,
    close_ratio: float = 1.0,
    action: str = "OPT_CLOSE",
) -> Dict[str, Any]:
    now = int(time.time())
    ratio = max(0.01, min(1.0, float(close_ratio)))
    total_qty = float(pos["contracts"])
    mult = float(pos["multiplier"])
    entry = float(pos["entry_price"])
    side = str(pos["side"])
    total_margin = float(pos["margin"])
    asset_type = str(pos["asset_type"])

    if ratio >= 0.9999:
        close_qty = total_qty
        rem_qty = 0.0
    else:
        close_qty = round(total_qty * ratio, 6)
        if asset_type == "stock":
            close_qty = max(1.0, float(int(round(close_qty))))
            if close_qty >= total_qty:
                close_qty = total_qty
        rem_qty = round(total_qty - close_qty, 6)

    actual_ratio = close_qty / total_qty if total_qty > 0 else 1.0
    released_margin = round(total_margin * actual_ratio, 6)
    close_notional = round(close_price * mult * close_qty, 6)
    fee = 0.0 if action == "OPT_EXPIRE" else options_engine.calc_option_fee(
        spot_price, close_price, asset_type, mult, close_qty
    )

    if side == "LONG":
        raw_pnl = (close_price - entry) * mult * close_qty
        cash_return = round(close_notional - fee, 6)
    else:
        raw_pnl = (entry - close_price) * mult * close_qty
        # Return collateral minus buyback obligation and fee
        cash_return = round(released_margin - close_notional - fee, 6)

    realized = round(raw_pnl - fee, 2)
    acct = conn.execute("SELECT cash FROM account WHERE id = 1").fetchone()
    new_cash = max(0.0, round(float(acct["cash"]) + cash_return, 6))
    conn.execute("UPDATE account SET cash = ?, updated_at = ? WHERE id = 1", (new_cash, now))

    if rem_qty <= 1e-8:
        conn.execute("DELETE FROM option_positions WHERE id = ?", (int(pos["id"]),))
    else:
        conn.execute(
            "UPDATE option_positions SET contracts = ?, margin = ?, updated_at = ? WHERE id = ?",
            (rem_qty, round(total_margin - released_margin, 6), now, int(pos["id"])),
        )

    conn.execute(
        """
        INSERT INTO trades
          (order_id, market_type, symbol, asset_type, side, action, leverage, quantity, price, notional, fee, realized_pnl, executed_at)
        VALUES (0, 'OPTION', ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
        """,
        (
            pos["contract_symbol"],
            asset_type,
            side,
            action,
            close_qty,
            close_price,
            close_notional,
            fee,
            realized,
            now,
        ),
    )

    return {
        "position_id": int(pos["id"]),
        "contract_symbol": pos["contract_symbol"],
        "closed_contracts": close_qty,
        "close_price": close_price,
        "realized_pnl": realized,
        "fee": round(fee, 4),
    }


def close_option_position(pos_id: int, spot_price: float, close_ratio: float = 1.0) -> Dict[str, Any]:
    now = int(time.time())
    with _conn() as conn:
        pos = conn.execute("SELECT * FROM option_positions WHERE id = ?", (pos_id,)).fetchone()
        if pos is None:
            raise ValueError("Option position not found")
        priced = options_engine.price_single_option(
            pos["underlying"],
            pos["asset_type"],
            spot_price,
            float(pos["strike"]),
            pos["expiry_date"],
            pos["option_type"],
            now,
        )
        res = _settle_option_row(conn, pos, float(priced["mark_price"]), spot_price, close_ratio, "OPT_CLOSE")
        conn.commit()
    return res


def get_portfolio_snapshot(price_map: Dict[str, float]) -> Dict[str, Any]:
    check_and_fill_limit_orders(price_map)
    now = int(time.time())

    with _conn() as conn:
        # Auto-settle any expired option positions at intrinsic value
        exp_opt_rows = conn.execute(
            "SELECT * FROM option_positions WHERE expiry_ts <= ?", (now,)
        ).fetchall()
        if exp_opt_rows:
            for erow in exp_opt_rows:
                spot = float(price_map.get(erow["underlying"], erow["strike"]))
                strike = float(erow["strike"])
                intrinsic = (
                    max(0.0, spot - strike)
                    if erow["option_type"] == "CALL"
                    else max(0.0, strike - spot)
                )
                _settle_option_row(conn, erow, round(intrinsic, 6), spot, 1.0, "OPT_EXPIRE")
            conn.commit()

        acct = conn.execute("SELECT cash, initial_cash FROM account WHERE id = 1").fetchone()
        cash = float(acct["cash"])
        initial_cash = float(acct["initial_cash"])

        spot_rows = conn.execute("SELECT * FROM spot_holdings ORDER BY updated_at DESC").fetchall()
        pos_rows = conn.execute("SELECT * FROM positions ORDER BY updated_at DESC").fetchall()
        opt_rows = conn.execute("SELECT * FROM option_positions ORDER BY updated_at DESC").fetchall()
        order_rows = conn.execute(
            "SELECT * FROM orders WHERE status = 'OPEN' ORDER BY created_at DESC LIMIT 50"
        ).fetchall()
        trade_rows = conn.execute(
            "SELECT * FROM trades ORDER BY executed_at DESC, id DESC LIMIT 60"
        ).fetchall()
        bot_rows = conn.execute("SELECT * FROM trading_bots ORDER BY created_at DESC LIMIT 30").fetchall()
        vault_rows = conn.execute("SELECT * FROM vault_positions").fetchall()

        spot_positions: List[Dict[str, Any]] = []
        spot_value_total = 0.0
        spot_unrealized_total = 0.0
        for srow in spot_rows:
            sym = srow["symbol"]
            qty = float(srow["quantity"])
            avg = float(srow["avg_cost"])
            last = float(price_map.get(sym, avg))
            mv = qty * last
            upnl = (last - avg) * qty
            upnl_pct = ((last - avg) / avg * 100.0) if avg > 0 else 0.0
            spot_value_total += mv
            spot_unrealized_total += upnl
            spot_positions.append(
                {
                    "symbol": sym,
                    "asset_type": srow["asset_type"],
                    "quantity": round(qty, 6),
                    "avg_cost": round(avg, 6),
                    "last_price": round(last, 6),
                    "market_value": round(mv, 2),
                    "unrealized_pnl": round(upnl, 2),
                    "unrealized_pnl_pct": round(upnl_pct, 2),
                }
            )

        positions: List[Dict[str, Any]] = []
        used_margin_total = 0.0
        unrealized_total = 0.0
        position_equity_sum = 0.0

        for r in pos_rows:
            sym = r["symbol"]
            side = r["side"]
            qty = float(r["quantity"])
            entry = float(r["entry_price"])
            margin = float(r["margin"])
            lev = int(r["leverage"])
            last = float(price_map.get(sym, entry))
            notional = qty * last
            upnl = (last - entry) * qty if side == "LONG" else (entry - last) * qty
            roe_pct = (upnl / margin * 100.0) if margin > 0 else 0.0

            used_margin_total += margin
            unrealized_total += upnl
            # Isolated positions cap downside at their own allocated margin individually
            position_equity_sum += max(0.0, margin + upnl) if r["margin_mode"] == "ISOLATED" else (margin + upnl)
            positions.append(
                {
                    "id": int(r["id"]),
                    "symbol": sym,
                    "asset_type": r["asset_type"],
                    "side": side,
                    "margin_mode": r["margin_mode"],
                    "leverage": lev,
                    "quantity": round(qty, 6),
                    "entry_price": round(entry, 6),
                    "avg_cost": round(entry, 6),
                    "last_price": round(last, 6),
                    "margin": round(margin, 2),
                    "notional": round(notional, 2),
                    "market_value": round(notional, 2),
                    "liquidation_price": round(float(r["liquidation_price"]), 4),
                    "take_profit": r["take_profit"],
                    "stop_loss": r["stop_loss"],
                    "unrealized_pnl": round(upnl, 2),
                    "unrealized_pnl_pct": round(roe_pct, 2),
                    "roe_pct": round(roe_pct, 2),
                }
            )

        open_orders = [dict(r) for r in order_rows]
        trades = [dict(r) for r in trade_rows]

        # Active trading bots live valuation
        bots: List[Dict[str, Any]] = []
        bots_equity = 0.0
        for b in bot_rows:
            d = dict(b)
            if d["status"] == "RUNNING":
                cur_px = float(price_map.get(d["symbol"], d["entry_price"]))
                entry_px = float(d["entry_price"]) or cur_px
                ret = (cur_px - entry_px) / entry_px if entry_px > 0 else 0.0
                if d["direction"] == "SHORT":
                    ret = -ret
                elif d["bot_type"] == "GRID" and d["direction"] == "NEUTRAL":
                    elapsed_hrs = max(0.05, (now - int(d["created_at"])) / 3600.0)
                    ret = min(0.18, abs(ret) * 0.65 + elapsed_hrs * 0.0012) + ret * 0.25
                live_pnl = round(float(d["investment"]) * ret * int(d["leverage"]), 2)
                d["live_price"] = round(cur_px, 4)
                d["live_pnl"] = live_pnl
                d["live_roi_pct"] = round((live_pnl / float(d["investment"])) * 100.0, 2)
                bots_equity += max(0.0, float(d["investment"]) + live_pnl)
            else:
                d["live_price"] = d["entry_price"]
                d["live_pnl"] = d["realized_profit"]
                d["live_roi_pct"] = round(
                    (float(d["realized_profit"]) / max(1.0, float(d["investment"]))) * 100.0, 2
                )
            bots.append(d)

        # Smart contract vault valuation
        vaults: List[Dict[str, Any]] = []
        vault_equity = 0.0
        for v in vault_rows:
            principal = float(v["principal"])
            saved = float(v["accrued_saved"] or 0.0)
            elapsed = max(1, now - int(v["deposited_at"]))
            accrued = round(saved + principal * (float(v["apy"]) / 100.0) * (elapsed / 31536000.0), 4)
            vault_equity += principal + accrued
            vaults.append(
                {
                    "pool_id": v["pool_id"],
                    "pool_name": v["pool_name"],
                    "protocol": v["protocol"],
                    "token": v["token"],
                    "apy": float(v["apy"]),
                    "principal": round(principal, 2),
                    "accrued_yield": accrued,
                    "deposited_at": int(v["deposited_at"]),
                }
            )

        # Live Black-Scholes valuation & Greeks for all open Option positions (Calls & Puts)
        option_positions: List[Dict[str, Any]] = []
        options_equity_total = 0.0
        options_unrealized_total = 0.0
        for orow in opt_rows:
            und = str(orow["underlying"])
            atype = str(orow["asset_type"])
            otype = str(orow["option_type"])
            oside = str(orow["side"])
            strike = float(orow["strike"])
            exp_date = str(orow["expiry_date"])
            mult = float(orow["multiplier"])
            qty = float(orow["contracts"])
            entry = float(orow["entry_price"])
            margin_locked = float(orow["margin"])
            spot = float(price_map.get(und, strike))

            priced = options_engine.price_single_option(und, atype, spot, strike, exp_date, otype, now)
            mark = float(priced["mark_price"])
            mv_raw = mark * mult * qty

            if oside == "LONG":
                upnl = (mark - entry) * mult * qty
                cost_basis = entry * mult * qty
                roi_pct = (upnl / cost_basis * 100.0) if cost_basis > 0 else 0.0
                pos_eq = mv_raw
            else:
                upnl = (entry - mark) * mult * qty
                roi_pct = (upnl / margin_locked * 100.0) if margin_locked > 0 else 0.0
                pos_eq = max(0.0, margin_locked - mv_raw)

            options_equity_total += pos_eq
            options_unrealized_total += upnl
            option_positions.append(
                {
                    "id": int(orow["id"]),
                    "contract_symbol": str(orow["contract_symbol"]),
                    "underlying": und,
                    "asset_type": atype,
                    "option_type": otype,
                    "side": oside,
                    "strike": strike,
                    "expiry_date": exp_date,
                    "dte_days": priced["dte_days"],
                    "multiplier": mult,
                    "contracts": round(qty, 6),
                    "entry_price": round(entry, 6),
                    "mark_price": round(mark, 6),
                    "spot_price": round(spot, 6),
                    "margin": round(margin_locked, 2),
                    "market_value": round(mv_raw, 2),
                    "unrealized_pnl": round(upnl, 2),
                    "roi_pct": round(roi_pct, 2),
                    "iv": priced["iv"],
                    "delta": round(priced["delta"] * (1 if oside == "LONG" else -1), 4),
                    "gamma": round(priced["gamma"] * (1 if oside == "LONG" else -1), 6),
                    "theta": round(priced["theta"] * (1 if oside == "LONG" else -1), 4),
                    "vega": round(priced["vega"] * (1 if oside == "LONG" else -1), 4),
                    "breakeven": priced["breakeven"],
                }
            )

        res_row = conn.execute(
            "SELECT COALESCE(SUM(margin_reserved), 0) AS s FROM orders WHERE status = 'OPEN'"
        ).fetchone()
        reserved_cash = float(res_row["s"]) if res_row else 0.0
        realized_row = conn.execute("SELECT COALESCE(SUM(realized_pnl), 0) AS s FROM trades").fetchone()
        realized_total = round(float(realized_row["s"]) if realized_row else 0.0, 2)

        position_equity = max(0.0, position_equity_sum)
        total_unrealized = round(unrealized_total + spot_unrealized_total + options_unrealized_total, 2)
        total_equity = round(
            cash
            + reserved_cash
            + spot_value_total
            + position_equity
            + options_equity_total
            + bots_equity
            + vault_equity,
            2,
        )
        total_return = round(total_equity - initial_cash, 2)
        total_return_pct = round((total_return / initial_cash * 100.0) if initial_cash > 0 else 0.0, 2)

        _record_equity_point(conn, total_equity, cash)
        conn.commit()

        # Fetch recent 5 days equity curve
        cutoff_5d = now - 5 * 86400
        hist_rows = conn.execute(
            "SELECT timestamp, equity, cash FROM equity_history WHERE timestamp >= ? ORDER BY timestamp ASC",
            (cutoff_5d,),
        ).fetchall()
        equity_history = [
            {"time": int(h["timestamp"]), "equity": round(float(h["equity"]), 2), "cash": round(float(h["cash"]), 2)}
            for h in hist_rows
        ]
        # Ensure latest live equity is reflected at the tip of the curve
        if not equity_history or equity_history[-1]["time"] < now:
            equity_history.append({"time": now, "equity": total_equity, "cash": round(cash, 2)})
        else:
            equity_history[-1]["equity"] = total_equity

        return {
            "cash": round(cash, 2),
            "reserved_cash": round(reserved_cash, 2),
            "used_margin": round(used_margin_total, 2),
            "spot_value": round(spot_value_total, 2),
            "options_value": round(options_equity_total, 2),
            "initial_cash": round(initial_cash, 2),
            "market_value": round(
                spot_value_total + sum(p["notional"] for p in positions) + options_equity_total, 2
            ),
            "bots_equity": round(bots_equity, 2),
            "vault_equity": round(vault_equity, 2),
            "total_equity": total_equity,
            "unrealized_pnl": total_unrealized,
            "realized_pnl": realized_total,
            "total_return": total_return,
            "total_return_pct": total_return_pct,
            "spot_positions": spot_positions,
            "positions": positions,
            "option_positions": option_positions,
            "open_orders": open_orders,
            "trades": trades,
            "bots": bots,
            "vaults": vaults,
            "vault_pools": VAULT_POOLS,
            "equity_history": equity_history,
        }


def get_tracked_symbols() -> List[str]:
    with _conn() as conn:
        s = conn.execute("SELECT symbol FROM spot_holdings").fetchall()
        p = conn.execute("SELECT symbol FROM positions").fetchall()
        op = conn.execute("SELECT DISTINCT underlying FROM option_positions").fetchall()
        o = conn.execute("SELECT DISTINCT symbol FROM orders WHERE status = 'OPEN'").fetchall()
        b = conn.execute("SELECT DISTINCT symbol FROM trading_bots WHERE status = 'RUNNING'").fetchall()
        return sorted(
            {r["symbol"] for r in s}
            | {r["symbol"] for r in p}
            | {r["underlying"] for r in op}
            | {r["symbol"] for r in o}
            | {r["symbol"] for r in b}
        )
