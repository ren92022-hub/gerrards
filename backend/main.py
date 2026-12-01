"""Gerrard's Financial Terminal — Python ASGI Backend (Starlette + Uvicorn)."""

from __future__ import annotations

from contextlib import asynccontextmanager
import math
import os
import sys
from typing import AsyncIterator, Dict

# Ensure bundled CA certificates work reliably in frozen macOS/Windows desktop executables
try:
    import certifi

    if getattr(sys, "frozen", False) or not os.environ.get("SSL_CERT_FILE"):
        os.environ.setdefault("SSL_CERT_FILE", certifi.where())
except ImportError:
    pass

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from starlette.applications import Starlette
from starlette.middleware import Middleware
from starlette.middleware.cors import CORSMiddleware
from starlette.requests import Request
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles

import ai_agent
import broker_adapter
import market_analysis
import market_data
import news_service
import options_engine
import portfolio_risk
import quant_backtest
import skills_runtime
import trading


def _opt_float(val: object) -> float | None:
    if val is None or str(val).strip() == "":
        return None
    f = float(val)
    if not math.isfinite(f):
        raise ValueError("数值参数无效")
    return f


async def health(request: Request) -> JSONResponse:
    return JSONResponse({"status": "ok", "service": "Gerrard's Terminal API"})


async def portal(request: Request) -> JSONResponse:
    data = await market_data.get_portal_data()
    return JSONResponse(data)


async def quotes(request: Request) -> JSONResponse:
    raw = request.query_params.get("symbols", "")
    symbols = [s.strip() for s in raw.split(",") if s.strip()]
    spark = request.query_params.get("sparkline", "1") != "0"
    data = await market_data.get_batch_quotes(symbols, include_sparkline=spark)
    return JSONResponse({"quotes": data})


async def search(request: Request) -> JSONResponse:
    q = request.query_params.get("q", "")
    results = await market_data.search_symbols(q)
    return JSONResponse({"results": results})


async def ticker(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    try:
        data = await market_data.get_quote(symbol, include_sparkline=False)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    trading.check_and_fill_limit_orders({data["symbol"]: float(data["price"])})
    return JSONResponse(data)


async def klines(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    interval = request.query_params.get("interval", "24h")
    before_raw = request.query_params.get("before")
    before: int | None = None
    if before_raw:
        try:
            before = int(before_raw)
        except ValueError:
            return JSONResponse({"error": "Invalid 'before' timestamp"}, status_code=400)
    try:
        data = await market_data.get_klines(symbol, interval, before=before)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    return JSONResponse(data)


async def orderbook(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    price_str = request.query_params.get("price")
    px = float(price_str) if price_str else None
    try:
        data = await market_data.get_order_book(symbol, last_price=px)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    return JSONResponse(data)


async def profile(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    try:
        data = await market_data.get_company_profile(symbol)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    return JSONResponse(data)


async def news_route(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    limit = min(20, max(1, int(request.query_params.get("limit", "12"))))
    try:
        quote = await market_data.get_quote(symbol, include_sparkline=False)
        data = await news_service.fetch_symbol_news(
            quote["symbol"],
            asset_type=str(quote.get("asset_type") or "stock"),
            display_name=str(quote.get("name") or ""),
            limit=limit,
        )
        return JSONResponse(data)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    except Exception as exc:
        return JSONResponse({"error": f"News fetch failed: {exc}"}, status_code=500)


async def technical_analysis_route(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    interval = request.query_params.get("interval", "24h")
    try:
        kdata = await market_data.get_klines(symbol, interval)
        snap = market_analysis.compute_technical_snapshot(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
        )
        return JSONResponse(snap)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def funding(request: Request) -> JSONResponse:
    data = await market_data.get_funding_rates()
    return JSONResponse({"rates": data})


async def portfolio(request: Request) -> JSONResponse:
    tracked = trading.get_tracked_symbols()
    price_map: Dict[str, float] = {}
    if tracked:
        qlist = await market_data.get_batch_quotes(tracked, include_sparkline=False)
        for q in qlist:
            price_map[q["symbol"]] = float(q["price"])
    snap = trading.get_portfolio_snapshot(price_map)
    return JSONResponse(snap)


async def create_order(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        symbol = str(body.get("symbol", "")).upper().strip()
        market_type = str(body.get("market_type", "PERP")).upper().strip()
        side = str(body.get("side", "BUY" if market_type == "SPOT" else "LONG")).upper().strip()
        order_type = str(body.get("order_type", "MARKET")).upper().strip()
        margin_mode = str(body.get("margin_mode", "ISOLATED")).upper().strip()
        leverage = int(body.get("leverage", 1))
        quantity = float(body.get("quantity", 0))

        if not symbol:
            return JSONResponse({"error": "标的代码不能为空"}, status_code=400)

        quote = await market_data.get_quote(symbol, include_sparkline=False)
        canonical_symbol = quote["symbol"]
        market_price = float(body.get("market_price") or quote["price"])
        asset_type = quote["asset_type"]

        res = trading.place_order(
            symbol=canonical_symbol,
            asset_type=asset_type,
            side=side,
            order_type=order_type,
            quantity=quantity,
            market_price=market_price,
            leverage=leverage,
            margin_mode=margin_mode,
            limit_price=_opt_float(body.get("limit_price")),
            trigger_price=_opt_float(body.get("trigger_price")),
            trailing_pct=_opt_float(body.get("trailing_pct")),
            take_profit=_opt_float(body.get("take_profit")),
            stop_loss=_opt_float(body.get("stop_loss")),
            market_type=market_type,
        )
        return JSONResponse(res, status_code=201)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"下单失败：{exc}"}, status_code=500)


async def close_position_route(request: Request) -> JSONResponse:
    try:
        pos_id = int(request.path_params["position_id"])
        body = await request.json() if (await request.body()) else {}
        ratio = float(body.get("close_ratio", 1.0))
        symbol = body.get("symbol")
        market_price = _opt_float(body.get("market_price"))

        if market_price is None or market_price <= 0:
            if not symbol:
                symbol = trading.get_position_symbol(pos_id)
                if not symbol:
                    return JSONResponse({"error": "持仓不存在"}, status_code=404)
            quote = await market_data.get_quote(str(symbol), include_sparkline=False)
            market_price = float(quote["price"])

        res = trading.close_position(pos_id, market_price, ratio)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def delete_order(request: Request) -> JSONResponse:
    try:
        order_id = int(request.path_params["order_id"])
        res = trading.cancel_order(order_id)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def create_bot_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        symbol = str(body.get("symbol", "")).upper().strip()
        bot_type = str(body.get("bot_type", "GRID")).upper().strip()
        direction = str(body.get("direction", "NEUTRAL")).upper().strip()
        leverage = int(body.get("leverage", 1))
        investment = float(body.get("investment", 0))
        lower_price = float(body.get("lower_price", 0))
        upper_price = float(body.get("upper_price", 0))
        grid_count = int(body.get("grid_count", 10))

        quote = await market_data.get_quote(symbol, include_sparkline=False)
        res = trading.create_bot(
            bot_type=bot_type,
            symbol=quote["symbol"],
            investment=investment,
            market_price=float(quote["price"]),
            direction=direction,
            leverage=leverage,
            lower_price=lower_price,
            upper_price=upper_price,
            grid_count=grid_count,
            asset_type=quote["asset_type"],
        )
        return JSONResponse(res, status_code=201)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def stop_bot_route(request: Request) -> JSONResponse:
    try:
        bot_id = int(request.path_params["bot_id"])
        body = await request.json() if (await request.body()) else {}
        symbol = body.get("symbol") or trading.get_bot_symbol(bot_id)
        if not symbol:
            return JSONResponse({"error": "策略机器人不存在"}, status_code=404)
        market_price = _opt_float(body.get("market_price"))
        if market_price is None or market_price <= 0:
            quote = await market_data.get_quote(str(symbol), include_sparkline=False)
            market_price = float(quote["price"])
        res = trading.stop_bot(bot_id, market_price)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def deposit_vault_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        pool_id = str(body.get("pool_id", "")).strip()
        amount = float(body.get("amount", 0))
        res = trading.deposit_vault(pool_id, amount)
        return JSONResponse(res, status_code=201)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def redeem_vault_route(request: Request) -> JSONResponse:
    try:
        pool_id = request.path_params["pool_id"]
        res = trading.redeem_vault(pool_id)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def options_chain_route(request: Request) -> JSONResponse:
    symbol = request.path_params["symbol"]
    expiry = request.query_params.get("expiry") or None
    spot_override = _opt_float(request.query_params.get("spot"))
    try:
        quote = await market_data.get_quote(symbol, include_sparkline=False)
        if quote.get("asset_type") == "index":
            return JSONResponse(
                {"error": "Indices are view-only and do not support options trading"},
                status_code=400,
            )
        spot = spot_override if (spot_override and spot_override > 0) else float(quote["price"])
        chain = options_engine.build_options_chain(
            symbol=quote["symbol"],
            asset_type=quote["asset_type"],
            spot=spot,
            expiry_date=expiry,
        )
        return JSONResponse(chain)
    except market_data.SymbolNotFoundError as exc:
        return JSONResponse({"error": str(exc)}, status_code=404)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def create_option_order_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        symbol = str(body.get("symbol", "")).upper().strip()
        option_type = str(body.get("option_type", "CALL")).upper().strip()
        side = str(body.get("side", "BUY")).upper().strip()
        strike = float(body.get("strike", 0))
        expiry_date = str(body.get("expiry_date", "")).strip()
        contracts = float(body.get("contracts", 0))

        if not symbol:
            return JSONResponse({"error": "Underlying symbol is required"}, status_code=400)
        if not expiry_date:
            return JSONResponse({"error": "Expiration date is required"}, status_code=400)

        quote = await market_data.get_quote(symbol, include_sparkline=False)
        spot_override = _opt_float(body.get("spot_price"))
        spot = spot_override if (spot_override and spot_override > 0) else float(quote["price"])

        res = trading.place_option_order(
            symbol=quote["symbol"],
            asset_type=quote["asset_type"],
            option_type=option_type,
            side=side,
            strike=strike,
            expiry_date=expiry_date,
            contracts=contracts,
            spot_price=spot,
        )
        return JSONResponse(res, status_code=201)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Option order failed: {exc}"}, status_code=500)


async def close_option_position_route(request: Request) -> JSONResponse:
    try:
        pos_id = int(request.path_params["position_id"])
        body = await request.json() if (await request.body()) else {}
        ratio = float(body.get("close_ratio", 1.0))
        spot = _opt_float(body.get("spot_price"))
        underlying = body.get("underlying") or trading.get_option_position_underlying(pos_id)
        if not underlying:
            return JSONResponse({"error": "Option position not found"}, status_code=404)
        if spot is None or spot <= 0:
            quote = await market_data.get_quote(str(underlying), include_sparkline=False)
            spot = float(quote["price"])
        res = trading.close_option_position(pos_id, spot, ratio)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def reset_account(request: Request) -> JSONResponse:
    res = trading.reset_account()
    return JSONResponse(res)


# ─── Quantitative Backtesting, Portfolio Risk, Skills & BYOK AI Copilot ───────


async def quant_strategies_route(request: Request) -> JSONResponse:
    return JSONResponse({"strategies": quant_backtest.STRATEGY_CATALOG})


async def quant_backtest_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        symbol = str(body.get("symbol", "NVDA")).strip()
        strategy = str(body.get("strategy", "sma_cross")).strip()
        interval = str(body.get("interval", "24h")).strip()
        params = body.get("params") or {}
        initial_capital = float(body.get("initial_capital", 100000.0))
        commission_bps = float(body.get("commission_bps", 5.0))
        slippage_bps = float(body.get("slippage_bps", 2.0))
        start_time = int(body["start_time"]) if body.get("start_time") else None
        end_time = int(body["end_time"]) if body.get("end_time") else None

        kdata = await market_data.get_klines(symbol, interval)
        res = quant_backtest.run_backtest(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            strategy=strategy,
            params=params,
            initial_capital=initial_capital,
            commission_bps=commission_bps,
            slippage_bps=slippage_bps,
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
            start_time=start_time,
            end_time=end_time,
        )
        return JSONResponse(res)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Backtest failed: {exc}"}, status_code=500)


async def quant_compare_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        symbol = str(body.get("symbol", "NVDA")).strip()
        interval = str(body.get("interval", "24h")).strip()
        runs = body.get("runs")
        initial_capital = float(body.get("initial_capital", 100000.0))
        commission_bps = float(body.get("commission_bps", 5.0))
        slippage_bps = float(body.get("slippage_bps", 2.0))

        kdata = await market_data.get_klines(symbol, interval)
        res = quant_backtest.compare_strategies(
            candles=kdata["candles"],
            symbol=kdata["symbol"],
            runs=runs,
            initial_capital=initial_capital,
            commission_bps=commission_bps,
            slippage_bps=slippage_bps,
            interval=interval,
            asset_type=str(kdata.get("asset_type") or "stock"),
        )
        return JSONResponse(res)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Strategy comparison failed: {exc}"}, status_code=500)


async def portfolio_risk_route(request: Request) -> JSONResponse:
    try:
        res = await ai_agent.compute_live_portfolio_risk()
        return JSONResponse(res)
    except Exception as exc:
        return JSONResponse({"error": f"Risk audit failed: {exc}"}, status_code=500)


async def list_skills_route(request: Request) -> JSONResponse:
    include_body = request.query_params.get("include_body", "0") == "1"
    return JSONResponse({"skills": skills_runtime.list_skills(include_body=include_body)})


async def get_skill_route(request: Request) -> JSONResponse:
    skill_id = request.path_params["skill_id"]
    sk = skills_runtime.get_skill(skill_id)
    if not sk:
        return JSONResponse({"error": f"Skill '{skill_id}' not found"}, status_code=404)
    return JSONResponse(sk)


async def import_skill_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        slug = str(body.get("id") or body.get("slug") or "").strip()
        markdown = str(body.get("markdown") or "").strip()
        saved = skills_runtime.import_custom_skill(slug, markdown)
        return JSONResponse(saved, status_code=201)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def toggle_skill_route(request: Request) -> JSONResponse:
    try:
        skill_id = request.path_params["skill_id"]
        body = await request.json()
        enabled = bool(body.get("enabled", True))
        broker_adapter.set_skill_enabled(skill_id, enabled)
        return JSONResponse({"id": skill_id, "enabled": enabled, "skills": skills_runtime.list_skills()})
    except Exception as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def delete_skill_route(request: Request) -> JSONResponse:
    try:
        skill_id = request.path_params["skill_id"]
        res = skills_runtime.delete_custom_skill(skill_id)
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def get_ai_settings_route(request: Request) -> JSONResponse:
    return JSONResponse(broker_adapter.get_ai_settings_public())


async def update_ai_settings_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        return JSONResponse(broker_adapter.update_ai_settings(body))
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def ai_chat_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        messages = body.get("messages") or []
        context = body.get("context") or {}
        res = await ai_agent.run_copilot_chat(messages=messages, context=context)
        return JSONResponse(res)
    except (ValueError, market_data.SymbolNotFoundError) as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"AI Copilot failed: {exc}"}, status_code=500)


async def get_broker_settings_route(request: Request) -> JSONResponse:
    return JSONResponse(broker_adapter.get_broker_settings_public())


async def update_broker_settings_route(request: Request) -> JSONResponse:
    try:
        body = await request.json()
        return JSONResponse(broker_adapter.update_broker_settings(body))
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)


async def test_alpaca_route(request: Request) -> JSONResponse:
    try:
        body = await request.json() if (await request.body()) else {}
        res = await broker_adapter.test_alpaca_connection(
            key_id=body.get("alpaca_key_id"),
            secret_key=body.get("alpaca_secret_key"),
        )
        return JSONResponse(res)
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Alpaca connection failed: {exc}"}, status_code=502)


async def alpaca_account_route(request: Request) -> JSONResponse:
    try:
        cfg = broker_adapter.get_broker_settings_raw()
        broker = broker_adapter.AlpacaPaperBroker(
            str(cfg.get("alpaca_key_id") or ""), str(cfg.get("alpaca_secret_key") or "")
        )
        acct = await broker.get_account()
        positions = await broker.get_positions()
        orders = await broker.list_orders("open")
        return JSONResponse({"account": acct, "positions": positions, "open_orders": orders})
    except ValueError as exc:
        return JSONResponse({"error": str(exc)}, status_code=400)
    except Exception as exc:
        return JSONResponse({"error": f"Alpaca fetch failed: {exc}"}, status_code=502)


@asynccontextmanager
async def lifespan(app: Starlette) -> AsyncIterator[None]:
    trading.init_db()
    yield


def _resolve_frontend_dist() -> str | None:
    """Locate built frontend/dist in both PyInstaller desktop bundles and source checkouts."""
    candidates = []
    if os.environ.get("GERRARDS_FRONTEND_DIST"):
        candidates.append(os.environ["GERRARDS_FRONTEND_DIST"])
    meipass = getattr(sys, "_MEIPASS", None)
    if meipass:
        candidates.append(os.path.join(meipass, "frontend_dist"))
    backend_dir = os.path.dirname(os.path.abspath(__file__))
    candidates.append(os.path.join(os.path.dirname(backend_dir), "frontend", "dist"))
    for path in candidates:
        if path and os.path.isfile(os.path.join(path, "index.html")):
            return os.path.abspath(path)
    return None


FRONTEND_DIST = _resolve_frontend_dist()


async def spa_fallback(request: Request) -> Response:
    """Serve built SPA frontend files so Gerrard's runs standalone on a single port."""
    if not FRONTEND_DIST:
        return JSONResponse({"status": "ok", "service": "Gerrard's Terminal API"})
    rel = request.path_params.get("full_path", "").lstrip("/")
    if rel:
        candidate = os.path.abspath(os.path.join(FRONTEND_DIST, rel))
        if candidate.startswith(FRONTEND_DIST + os.sep) and os.path.isfile(candidate):
            return FileResponse(candidate)
    return FileResponse(os.path.join(FRONTEND_DIST, "index.html"))


routes: list = [
    Route("/api/health", health, methods=["GET"]),
    Route("/api/portal", portal, methods=["GET"]),
    Route("/api/quotes", quotes, methods=["GET"]),
    Route("/api/search", search, methods=["GET"]),
    Route("/api/ticker/{symbol:str}", ticker, methods=["GET"]),
    Route("/api/klines/{symbol:str}", klines, methods=["GET"]),
    Route("/api/orderbook/{symbol:str}", orderbook, methods=["GET"]),
    Route("/api/profile/{symbol:str}", profile, methods=["GET"]),
    Route("/api/news/{symbol:str}", news_route, methods=["GET"]),
    Route("/api/analysis/{symbol:str}", technical_analysis_route, methods=["GET"]),
    Route("/api/funding", funding, methods=["GET"]),
    Route("/api/options/chain/{symbol:str}", options_chain_route, methods=["GET"]),
    Route("/api/options/orders", create_option_order_route, methods=["POST"]),
    Route("/api/options/positions/{position_id:int}/close", close_option_position_route, methods=["POST"]),
    Route("/api/portfolio", portfolio, methods=["GET"]),
    Route("/api/orders", create_order, methods=["POST"]),
    Route("/api/orders/{order_id:int}", delete_order, methods=["DELETE"]),
    Route("/api/positions/{position_id:int}/close", close_position_route, methods=["POST"]),
    Route("/api/bots", create_bot_route, methods=["POST"]),
    Route("/api/bots/{bot_id:int}/stop", stop_bot_route, methods=["POST"]),
    Route("/api/vaults/deposit", deposit_vault_route, methods=["POST"]),
    Route("/api/vaults/{pool_id:str}/redeem", redeem_vault_route, methods=["POST"]),
    Route("/api/account/reset", reset_account, methods=["POST"]),
    # Quantitative Backtesting, Portfolio Risk, Skills Runtime & BYOK AI Copilot
    Route("/api/quant/strategies", quant_strategies_route, methods=["GET"]),
    Route("/api/quant/backtest", quant_backtest_route, methods=["POST"]),
    Route("/api/quant/compare", quant_compare_route, methods=["POST"]),
    Route("/api/portfolio/risk", portfolio_risk_route, methods=["GET"]),
    Route("/api/skills", list_skills_route, methods=["GET"]),
    Route("/api/skills/import", import_skill_route, methods=["POST"]),
    Route("/api/skills/{skill_id:str}", get_skill_route, methods=["GET"]),
    Route("/api/skills/{skill_id:str}/toggle", toggle_skill_route, methods=["POST"]),
    Route("/api/skills/{skill_id:str}", delete_skill_route, methods=["DELETE"]),
    Route("/api/ai/settings", get_ai_settings_route, methods=["GET"]),
    Route("/api/ai/settings", update_ai_settings_route, methods=["POST"]),
    Route("/api/ai/chat", ai_chat_route, methods=["POST"]),
    Route("/api/broker/settings", get_broker_settings_route, methods=["GET"]),
    Route("/api/broker/settings", update_broker_settings_route, methods=["POST"]),
    Route("/api/broker/alpaca/test", test_alpaca_route, methods=["POST"]),
    Route("/api/broker/alpaca/account", alpaca_account_route, methods=["GET"]),
]

if FRONTEND_DIST:
    assets_dir = os.path.join(FRONTEND_DIST, "assets")
    if os.path.isdir(assets_dir):
        routes.append(Mount("/assets", app=StaticFiles(directory=assets_dir), name="assets"))
    routes.append(Route("/", spa_fallback, methods=["GET"]))
    routes.append(Route("/{full_path:path}", spa_fallback, methods=["GET"]))

middleware = [
    Middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )
]

app = Starlette(debug=False, routes=routes, middleware=middleware, lifespan=lifespan)

if __name__ == "__main__":
    import uvicorn

    host = os.environ.get("GERRARDS_HOST", "127.0.0.1")
    port = int(os.environ.get("GERRARDS_PORT", "8000"))
    trading.init_db()
    uvicorn.run(
        app,
        host=host,
        port=port,
        log_level="info",
        log_config=None if sys.stdout is None else uvicorn.config.LOGGING_CONFIG,
    )
