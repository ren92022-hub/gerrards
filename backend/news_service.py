"""Metadata-only open RSS news aggregator & direct official platform links for Gerrard's.

Copyright & Compliance Design:
- Fetches ONLY public RSS/Atom metadata (headline title, publisher attribution, publication
  timestamp, and canonical outbound URL). Never scrapes, stores, or republishes full
  article body text, and never bypasses paywalls.
- Clicking any item opens the original publisher's article directly in a new tab.
- Always returns curated one-click direct links to major news & regulatory filings platforms
  (Yahoo Finance, Google News, Reuters, Bloomberg, CNBC, SEC EDGAR, CoinDesk, CoinMarketCap).
"""

from __future__ import annotations

import email.utils
import re
import time
import urllib.parse
import xml.etree.ElementTree as ET
from typing import Any, Dict, List, Optional

import httpx

import profiles

_NEWS_CACHE: Dict[str, tuple[float, Dict[str, Any]]] = {}
_HTTP_HEADERS = {"User-Agent": "Mozilla/5.0 (compatible; GerrardsTerminal/1.0)"}


def _parse_pub_date(raw: str) -> int:
    if not raw:
        return 0
    try:
        dt = email.utils.parsedate_to_datetime(raw.strip())
        return int(dt.timestamp())
    except Exception:
        return 0


def _clean_title_and_source(title: str, explicit_source: str = "") -> tuple[str, str]:
    t = re.sub(r"\s+", " ", (title or "").strip())
    src = (explicit_source or "").strip()
    # Google News RSS often appends " - Publisher Name" to the title
    if not src and " - " in t:
        parts = t.rsplit(" - ", 1)
        if 2 <= len(parts[1]) <= 48:
            t, src = parts[0].strip(), parts[1].strip()
    return t, src or "Public RSS"


def parse_rss_xml(xml_text: str, default_source: str = "RSS", max_items: int = 12) -> List[Dict[str, Any]]:
    """Parse standard RSS 2.0 XML into metadata-only headline records."""
    items: List[Dict[str, Any]] = []
    if not xml_text or "<" not in xml_text:
        return items
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return items

    for elem in root.findall(".//item"):
        raw_title = (elem.findtext("title") or "").strip()
        link = (elem.findtext("link") or "").strip()
        if not raw_title or not link or not link.startswith(("http://", "https://")):
            continue
        source_el = elem.find("source")
        explicit_src = source_el.text.strip() if (source_el is not None and source_el.text) else ""
        title, publisher = _clean_title_and_source(raw_title, explicit_src or ("" if default_source == "Google News" else default_source))
        pub_ts = _parse_pub_date(elem.findtext("pubDate") or "")
        items.append(
            {
                "title": title,
                "publisher": publisher,
                "published_at": pub_ts,
                "url": link,
                "feed": default_source,
            }
        )
        if len(items) >= max_items:
            break
    return items


def build_platform_news_links(symbol: str, asset_type: str, display_name: str = "") -> List[Dict[str, str]]:
    """Build one-click official outbound links to major news & public regulatory platforms."""
    s = symbol.upper().strip()
    q_sym = urllib.parse.quote_plus(s)

    if asset_type == "crypto":
        coin = s.replace("USDT", "").replace("USDC", "").replace("BUSD", "")
        q_coin = urllib.parse.quote_plus(f"{coin} crypto")
        return [
            {"id": "yahoo", "name": "Yahoo Finance", "url": f"https://finance.yahoo.com/quote/{coin}-USD/news/", "category": "news"},
            {"id": "google", "name": "Google News", "url": f"https://news.google.com/search?q={q_coin}&hl=en-US&gl=US", "category": "news"},
            {"id": "coindesk", "name": "CoinDesk", "url": f"https://www.coindesk.com/search?s={urllib.parse.quote_plus(coin)}", "category": "crypto"},
            {"id": "reuters", "name": "Reuters", "url": f"https://www.reuters.com/site-search/?query={q_coin}", "category": "news"},
            {"id": "bloomberg", "name": "Bloomberg", "url": f"https://www.bloomberg.com/search?query={q_coin}", "category": "news"},
            {"id": "cmc", "name": "CoinMarketCap", "url": f"https://coinmarketcap.com/currencies/{coin.lower()}/news/", "category": "crypto"},
        ]

    if asset_type == "commodity":
        label = display_name or s
        q_term = urllib.parse.quote_plus(f"{label} futures commodity")
        y_sym = urllib.parse.quote_plus(profiles.resolve_yahoo_symbol(s))
        return [
            {"id": "yahoo", "name": "Yahoo Finance", "url": f"https://finance.yahoo.com/quote/{y_sym}/news/", "category": "news"},
            {"id": "google", "name": "Google News", "url": f"https://news.google.com/search?q={q_term}&hl=en-US&gl=US", "category": "news"},
            {"id": "reuters", "name": "Reuters Commodities", "url": f"https://www.reuters.com/site-search/?query={q_term}", "category": "news"},
            {"id": "bloomberg", "name": "Bloomberg", "url": f"https://www.bloomberg.com/search?query={q_term}", "category": "news"},
            {"id": "cnbc", "name": "CNBC", "url": f"https://www.cnbc.com/search/?query={q_term}", "category": "news"},
        ]

    # Equities, ETFs & Indices
    q_query = urllib.parse.quote_plus(f"{s} {display_name}".strip() if display_name and display_name != s else f"{s} stock")
    links = [
        {"id": "yahoo", "name": "Yahoo Finance", "url": f"https://finance.yahoo.com/quote/{q_sym}/news/", "category": "news"},
        {"id": "google", "name": "Google News", "url": f"https://news.google.com/search?q={q_query}&hl=en-US&gl=US", "category": "news"},
        {"id": "reuters", "name": "Reuters", "url": f"https://www.reuters.com/site-search/?query={q_sym}", "category": "news"},
        {"id": "bloomberg", "name": "Bloomberg", "url": f"https://www.bloomberg.com/search?query={q_sym}", "category": "news"},
        {"id": "cnbc", "name": "CNBC", "url": f"https://www.cnbc.com/quotes/{q_sym}", "category": "news"},
    ]
    if asset_type == "stock":
        links.append(
            {
                "id": "sec",
                "name": "SEC EDGAR Filings",
                "url": f"https://www.sec.gov/edgar/search/#/q={q_sym}",
                "category": "filings",
            }
        )
    return links


async def fetch_symbol_news(
    symbol: str,
    asset_type: str = "stock",
    display_name: str = "",
    limit: int = 12,
) -> Dict[str, Any]:
    """Fetch public RSS headlines + direct links to major news & regulatory platforms."""
    s = profiles.canonicalize_symbol(symbol)
    cache_key = f"news:{s}"
    cached = _NEWS_CACHE.get(cache_key)
    if cached and cached[0] > time.time():
        return cached[1]

    platform_links = build_platform_news_links(s, asset_type, display_name)

    # Determine RSS ticker & query
    if asset_type == "crypto":
        coin = s.replace("USDT", "").replace("USDC", "")
        yahoo_rss_sym = f"{coin}-USD"
        gnews_q = f"{coin} cryptocurrency OR {coin} price"
    elif asset_type == "commodity":
        yahoo_rss_sym = profiles.resolve_yahoo_symbol(s)
        gnews_q = f"{display_name or s} futures market"
    else:
        yahoo_rss_sym = s
        gnews_q = f"{s} {display_name}".strip() if display_name and display_name != s else f"{s} stock market"

    yahoo_rss_url = f"https://feeds.finance.yahoo.com/rss/2.0/headline?s={urllib.parse.quote_plus(yahoo_rss_sym)}&region=US&lang=en-US"
    google_rss_url = f"https://news.google.com/rss/search?q={urllib.parse.quote_plus(gnews_q)}&hl=en-US&gl=US&ceid=US:en"

    headlines: List[Dict[str, Any]] = []
    seen_titles: set[str] = set()

    async with httpx.AsyncClient(timeout=8.0, headers=_HTTP_HEADERS, follow_redirects=True) as client:
        for feed_name, url in (("Yahoo Finance RSS", yahoo_rss_url), ("Google News", google_rss_url)):
            if len(headlines) >= limit:
                break
            try:
                resp = await client.get(url)
                if resp.status_code == 200 and resp.text:
                    parsed = parse_rss_xml(resp.text, default_source=feed_name, max_items=limit)
                    for item in parsed:
                        norm = item["title"].lower()
                        if norm in seen_titles:
                            continue
                        seen_titles.add(norm)
                        headlines.append(item)
                        if len(headlines) >= limit:
                            break
            except Exception:
                continue

    headlines.sort(key=lambda x: x.get("published_at", 0), reverse=True)

    payload = {
        "symbol": s,
        "asset_type": asset_type,
        "updated_at": int(time.time()),
        "attribution_notice": "Headlines & links are fetched live from public RSS syndication feeds (metadata only). Every link opens directly on the original publisher's website.",
        "attribution_notice_zh": "资讯标题与链接均来自公开 RSS 聚合源（仅展示标题、来源与原文跳转，不抓取正文），点击直达各大平台原文页面。",
        "platform_links": platform_links,
        "headlines": headlines[:limit],
    }
    _NEWS_CACHE[cache_key] = (time.time() + 180.0, payload)
    return payload
