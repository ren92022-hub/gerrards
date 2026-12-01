import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Coins,
  Flame,
  LayoutGrid,
  LogOut,
  Plus,
  RefreshCw,
  Star,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { fetchBatchQuotes, fetchPortfolio, fetchPortal } from '../api';
import { LanguageSwitcher, useI18n } from '../i18n';
import type { PortalPayload, PortfolioSnapshot, Quote } from '../types';
import {
  formatCompactNumber,
  formatCurrency,
  formatPct,
  formatPrice,
  formatSignedPrice,
} from '../utils/format';
import { GsLogo } from './Logo';
import { SearchBar } from './SearchBar';
import { Sparkline } from './Sparkline';
import { hasOpenDialog, isEditableTarget } from '../utils/keyboard';

interface PortalPageProps {
  watchlist: string[];
  paperTradingMode: boolean;
  onTogglePaperTrading: () => void;
  onToggleWatchlist: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onOpenMultiChart: () => void;
}

const INDICES_PER_PAGE = 6;

export const PortalPage: React.FC<PortalPageProps> = ({
  watchlist,
  paperTradingMode,
  onTogglePaperTrading,
  onToggleWatchlist,
  onSelectSymbol,
  onOpenMultiChart,
}) => {
  const { lang, t, formatAssetName, formatIndexSub } = useI18n();
  const [portal, setPortal] = useState<PortalPayload | null>(null);
  const [watchlistQuotes, setWatchlistQuotes] = useState<Quote[]>([]);
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [indicesPage, setIndicesPage] = useState<number>(0);
  const [stockBoardMode, setStockBoardMode] = useState<'popular' | 'gainers' | 'losers'>('popular');
  const [cryptoBoardMode, setCryptoBoardMode] = useState<'popular' | 'gainers' | 'losers'>('popular');
  const [commodityBoardMode, setCommodityBoardMode] = useState<'popular' | 'gainers' | 'losers'>('popular');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const watchlistRef = useRef<string[]>(watchlist);
  watchlistRef.current = watchlist;

  const loadAll = async () => {
    try {
      const [pData, wlQuotes, pf] = await Promise.all([
        fetchPortal(),
        fetchBatchQuotes(watchlistRef.current, true),
        paperTradingMode ? fetchPortfolio().catch(() => null) : Promise.resolve(null),
      ]);
      setPortal(pData);
      setWatchlistQuotes(wlQuotes);
      if (pf) setPortfolio(pf);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAll();
    const timer = window.setInterval(loadAll, 20000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paperTradingMode]);

  useEffect(() => {
    let active = true;
    if (!watchlist.length) {
      setWatchlistQuotes([]);
      return;
    }
    setWatchlistQuotes((prev) => prev.filter((q) => watchlist.includes(q.symbol)));
    fetchBatchQuotes(watchlist, true)
      .then((qs) => {
        if (active) setWatchlistQuotes(qs);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [watchlist]);

  // Live Binance Combined WebSocket Stream for ALL Crypto items (Watchlist + Top Crypto Board)
  useEffect(() => {
    const baseCrypto = [
      'BTCUSDT',
      'ETHUSDT',
      'SOLUSDT',
      'BNBUSDT',
      'XRPUSDT',
      'DOGEUSDT',
      'ADAUSDT',
      'TRXUSDT',
      'AVAXUSDT',
      'LINKUSDT',
      'SUIUSDT',
      'TONUSDT',
      'LTCUSDT',
      'UNIUSDT',
      'DOTUSDT',
      'AAVEUSDT',
    ];
    const extraWatch = watchlist.filter((s) => s.toUpperCase().endsWith('USDT'));
    const allStreams = Array.from(new Set([...baseCrypto, ...extraWatch]));
    if (!allStreams.length) return;

    let active = true;
    let ws: WebSocket | null = null;
    try {
      const streams = allStreams.map((s) => `${s.toLowerCase()}@miniTicker`).join('/');
      ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams}`);
      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const payload = JSON.parse(evt.data);
          const d = payload?.data;
          if (!d?.s || !d?.c) return;
          const sym = String(d.s).toUpperCase();
          const last = Number(d.c);
          const open = Number(d.o);
          const change = last - open;
          const pct = open > 0 ? Number((((last - open) / open) * 100).toFixed(2)) : 0;

          setWatchlistQuotes((prev) =>
            prev.map((q) =>
              q.symbol === sym ? { ...q, price: last, change, change_pct: pct } : q,
            ),
          );

          setPortal((prev) => {
            if (!prev) return prev;
            const patchList = (list?: Quote[]) =>
              list?.map((q) =>
                q.symbol === sym ? { ...q, price: last, change, change_pct: pct } : q,
              );
            return {
              ...prev,
              crypto: {
                popular: patchList(prev.crypto.popular),
                gainers: patchList(prev.crypto.gainers) ?? prev.crypto.gainers,
                losers: patchList(prev.crypto.losers) ?? prev.crypto.losers,
                all: patchList(prev.crypto.all) ?? prev.crypto.all,
              },
            };
          });
        } catch {
          // ignore
        }
      };
    } catch {
      // offline fallback
    }

    return () => {
      active = false;
      if (ws) ws.close();
    };
  }, [watchlist]);

  // Paginated Global Indices (Page 1: 6 Major Benchmarks, Page 2: 6 Asia-Pacific / Europe / Tech 100)
  const allIndices = portal?.indices ?? [];
  const totalIndexPages = Math.max(1, Math.ceil(allIndices.length / INDICES_PER_PAGE));
  const safeIndicesPage = Math.min(indicesPage, totalIndexPages - 1);
  const visibleIndices = allIndices.slice(
    safeIndicesPage * INDICES_PER_PAGE,
    (safeIndicesPage + 1) * INDICES_PER_PAGE,
  );

  const goPrevIndices = () =>
    setIndicesPage((p) => (p - 1 + totalIndexPages) % totalIndexPages);
  const goNextIndices = () =>
    setIndicesPage((p) => (p + 1) % totalIndexPages);

  // Keyboard shortcuts on Portal: Left / Right arrows switch Global Indices pages
  useEffect(() => {
    if (totalIndexPages <= 1) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || hasOpenDialog()) return;
      if (e.key === 'ArrowRight') {
        setIndicesPage((p) => (p + 1) % totalIndexPages);
      } else if (e.key === 'ArrowLeft') {
        setIndicesPage((p) => (p - 1 + totalIndexPages) % totalIndexPages);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalIndexPages]);

  // Clean market rows with zero-CLS obsidian skeletons during initial load
  const renderMoverRows = (items: Quote[], limit: number) => {
    if (loading && items.length === 0) {
      return (
        <div className="divide-y divide-[#131822]">
          {Array.from({ length: limit }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between px-4 py-2.5">
              <div className="flex items-center gap-2.5">
                <div className="h-3.5 w-3.5 rounded gerrards-skeleton" />
                <div className="space-y-1.5">
                  <div className="h-3.5 w-16 rounded gerrards-skeleton" />
                  <div className="h-2.5 w-28 rounded gerrards-skeleton" />
                </div>
              </div>
              <div className="flex items-center gap-3">
                <div className="space-y-1.5 text-right">
                  <div className="ml-auto h-3.5 w-16 rounded gerrards-skeleton" />
                  <div className="ml-auto h-2.5 w-12 rounded gerrards-skeleton" />
                </div>
                <div className="h-6 w-[68px] rounded gerrards-skeleton" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="divide-y divide-[#131822]">
        {items.slice(0, limit).map((item) => {
          const up = item.change_pct >= 0;
          const starred = watchlist.includes(item.symbol);
          return (
            <div
              key={item.symbol}
              role="button"
              tabIndex={0}
              onClick={() => onSelectSymbol(item.symbol)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onSelectSymbol(item.symbol);
                }
              }}
              className="group flex cursor-pointer items-center justify-between px-4 py-2.5 transition-colors duration-150 hover:bg-[#111621]"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWatchlist(item.symbol);
                  }}
                  title={starred ? t('removeWatchlist') : t('addWatchlist')}
                  aria-label={starred ? `${t('removeWatchlist')} ${item.symbol}` : `${t('addWatchlist')} ${item.symbol}`}
                  className="text-[#7b8799] transition-colors hover:text-amber-400"
                >
                  <Star className={`h-3.5 w-3.5 ${starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="font-mono text-xs font-bold text-white group-hover:text-[#16c784]">
                      {item.symbol}
                    </span>
                    <span className="hidden xl:inline text-[10px] text-[#8491a3]">
                      {item.exchange}
                    </span>
                  </div>
                  <div className="truncate text-[11px] text-[#95a2b5] max-w-[190px]">
                    {formatAssetName(item)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3 font-mono tabular-nums shrink-0">
                <div className="text-right">
                  <div className="text-xs font-semibold text-white">${formatPrice(item.price)}</div>
                  <div className="text-[10px] text-[#8491a3]">
                    {item.market_cap && item.market_cap !== '—'
                      ? `${t('mcapPrefix')} ${item.market_cap}`
                      : `Vol ${formatCompactNumber(item.volume_24h)}`}
                  </div>
                </div>
                <span
                  className={`inline-flex min-w-[68px] items-center justify-end gap-0.5 rounded px-2 py-1 text-[11px] font-bold ${
                    up
                      ? 'bg-[#16c784]/15 text-[#16c784]'
                      : 'bg-[#ea3943]/15 text-[#ea3943]'
                  }`}
                >
                  {up ? (
                    <ArrowUpRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                  ) : (
                    <ArrowDownRight className="h-3 w-3 shrink-0" aria-hidden="true" />
                  )}
                  {formatPct(item.change_pct)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div className="min-h-screen w-full bg-[#040507] text-[#e6edf3]">
      {/* 1. Top Portal Header: Digital Gs Logo + Gerrard's ONLY in Portal Top-Left */}
      <header className="sticky top-0 z-30 border-b border-[#191f2a] bg-[#06080d]/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-[1520px] items-center justify-between gap-4 px-5">
          <GsLogo showWordmark size="md" onClick={loadAll} />

          {/* Global Ticker Search */}
          <div className="flex-1 flex justify-center">
            <SearchBar
              inputRef={searchInputRef}
              watchlist={watchlist}
              onToggleWatchlist={onToggleWatchlist}
              onSelectSymbol={onSelectSymbol}
            />
          </div>

          {/* Right Navigation, Language Switcher & Paper Trading Mode Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenMultiChart}
              className="flex items-center gap-1.5 rounded-md border border-[#222a38] bg-[#0d1118] px-3 py-1.5 text-xs font-semibold text-[#d6dde6] transition-colors hover:border-[#16c784]/70 hover:text-[#16c784]"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{t('multiChart')}</span>
            </button>

            {paperTradingMode && portfolio && (
              <div className="hidden xl:flex items-center gap-2 rounded-md border border-[#16c784]/35 bg-[#16c784]/10 px-3 py-1.5 font-mono text-xs tabular-nums">
                <span className="text-[10px] uppercase tracking-wider text-[#16c784]">
                  {t('simEquity')}
                </span>
                <span className="font-bold text-white">
                  {formatCurrency(portfolio.total_equity)}
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    portfolio.total_return >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                  }`}
                >
                  {formatPct(portfolio.total_return_pct)}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onTogglePaperTrading}
              className={`flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-semibold transition-colors ${
                paperTradingMode
                  ? 'border-[#ea3943]/50 bg-[#ea3943]/15 text-[#ea3943] hover:bg-[#ea3943]/25'
                  : 'border-[#222a38] bg-[#0d1118] text-[#d6dde6] hover:border-[#16c784]/70 hover:text-[#16c784]'
              }`}
            >
              {paperTradingMode ? (
                <>
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t('exitSim')}</span>
                </>
              ) : (
                <>
                  <Wallet className="h-3.5 w-3.5 text-[#16c784]" />
                  <span>{t('paperTrading')}</span>
                </>
              )}
            </button>

            <LanguageSwitcher />

            <button
              type="button"
              onClick={loadAll}
              title={t('refresh')}
              className="flex h-8 w-8 items-center justify-center rounded-md border border-[#1c222e] bg-[#0b0e14] text-[#848e9c] transition-colors hover:border-[#323d52] hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#16c784]' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      {/* 2. Paginated Global Market Indices Strip (Page 1: 6 Primary Indices -> Right Arrow -> Page 2: 6 Secondary/Intl Indices) */}
      <section className="border-b border-[#171c26] bg-[#080b10]">
        <div className="mx-auto max-w-[1520px] px-5 py-3">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#8b98ab]">
                {t('globalIndicesTitle')}
              </span>
              <span className="rounded border border-[#1d2534] bg-[#0d1118] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#16c784]">
                {safeIndicesPage === 0 ? t('indicesPage1Label') : t('indicesPage2Label')}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="hidden md:inline font-mono text-[10px] text-[#8491a3]">
                {t('indicesHint')}
              </span>
              {totalIndexPages > 1 && (
                <div className="flex items-center gap-1.5">
                  <div className="flex items-center gap-1">
                    {Array.from({ length: totalIndexPages }).map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setIndicesPage(i)}
                        aria-label={`Indices Page ${i + 1}`}
                        className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ${
                          safeIndicesPage === i
                            ? 'w-5 bg-[#16c784]'
                            : 'w-1.5 bg-[#2d384c] hover:bg-[#5b6c88]'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[10px] text-[#95a2b5] tabular-nums">
                    {safeIndicesPage + 1}/{totalIndexPages}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-stretch gap-2">
            {/* Left Arrow Button */}
            {totalIndexPages > 1 && (
              <button
                type="button"
                onClick={goPrevIndices}
                title={t('prevPage')}
                aria-label={t('prevPage')}
                className="flex w-8 shrink-0 items-center justify-center rounded-lg border border-[#1a202c] bg-[#0c1017] text-[#95a2b5] transition-colors duration-150 hover:border-[#16c784]/60 hover:bg-[#111722] hover:text-[#16c784]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            {/* 6-Column Index Cards */}
            <div className="grid flex-1 grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {visibleIndices.map((idx) => {
                const up = idx.change_pct >= 0;
                return (
                  <button
                    key={idx.symbol}
                    type="button"
                    onClick={() => onSelectSymbol(idx.symbol)}
                    className="gerrards-card-hover group flex flex-col justify-between rounded-lg border border-[#1a202c] bg-[#0c1017] p-3 text-left hover:border-[#2e384b] hover:bg-[#10151f]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-mono text-xs font-bold text-white group-hover:text-[#16c784]">
                          {idx.display ?? idx.name}
                        </div>
                        <div className="truncate text-[10px] text-[#8491a3]">
                          {formatIndexSub(idx)}
                        </div>
                      </div>
                      <Sparkline data={idx.sparkline} positive={up} width={60} height={24} />
                    </div>

                    <div className="mt-2.5 flex items-baseline justify-between font-mono tabular-nums">
                      <span className="text-sm font-bold text-white">
                        {formatPrice(idx.price)}
                      </span>
                      <span
                        className={`text-xs font-bold ${
                          up ? 'text-[#16c784]' : 'text-[#ea3943]'
                        }`}
                      >
                        {formatPct(idx.change_pct)}
                      </span>
                    </div>
                  </button>
                );
              })}

              {loading && !portal &&
                Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[84px] rounded-lg border border-[#181e29] gerrards-skeleton"
                  />
                ))}
            </div>

            {/* Right Arrow Button */}
            {totalIndexPages > 1 && (
              <button
                type="button"
                onClick={goNextIndices}
                title={t('nextPage')}
                aria-label={t('nextPage')}
                className="flex w-8 shrink-0 items-center justify-center rounded-lg border border-[#1a202c] bg-[#0c1017] text-[#95a2b5] transition-colors duration-150 hover:border-[#16c784]/60 hover:bg-[#111722] hover:text-[#16c784]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-[1520px] space-y-6 px-5 py-6">
        {/* 3. PRIORITY HERO SECTION: Watchlist */}
        <section className="rounded-xl border border-[#1d2432] bg-[#090c12] p-5 shadow-[0_8px_32px_rgba(0,0,0,0.45)]">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-500/15 text-amber-400">
                <Star className="h-4 w-4 fill-amber-400" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-white">{t('myWatchlist')}</h2>
                  <span className="rounded bg-[#151b26] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#a8b4c4]">
                    {watchlist.length} {t('assetsCount')}
                  </span>
                </div>
                <p className="text-[11px] text-[#8b98ab]">{t('watchlistDesc')}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => searchInputRef.current?.focus()}
              className="flex items-center gap-1.5 rounded-md border border-[#252e3f] bg-[#10151f] px-3 py-1.5 text-xs font-medium text-[#d6dde6] transition-colors hover:border-[#16c784] hover:text-[#16c784]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('searchAddWatchlist')}</span>
            </button>
          </div>

          {watchlist.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-lg border border-dashed border-[#242c3b] py-10 text-center">
              <Star className="mb-2 h-6 w-6 text-[#6b788c]" aria-hidden="true" />
              <p className="text-sm text-[#a8b4c4]">{t('emptyWatchlistTitle')}</p>
              <p className="mt-1 text-xs text-[#8491a3]">{t('emptyWatchlistHint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {loading && watchlistQuotes.length === 0 &&
                watchlist.slice(0, 8).map((sym) => (
                  <div
                    key={sym}
                    className="h-[118px] rounded-lg border border-[#1b222e] gerrards-skeleton"
                  />
                ))}
              {watchlistQuotes.map((q) => {
                const up = q.change_pct >= 0;
                return (
                  <div
                    key={q.symbol}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectSymbol(q.symbol)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectSymbol(q.symbol);
                      }
                    }}
                    className="gerrards-card-hover group relative flex cursor-pointer flex-col justify-between rounded-lg border border-[#1b222e] bg-[#0d1118] p-4 hover:border-[#16c784]/55 hover:bg-[#111722]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-base font-bold tracking-tight text-white group-hover:text-[#16c784]">
                            {q.symbol}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                              q.asset_type === 'crypto'
                                ? 'bg-amber-500/15 text-amber-400'
                                : q.asset_type === 'commodity'
                                  ? 'bg-emerald-500/15 text-emerald-300'
                                  : 'bg-sky-500/15 text-sky-400'
                            }`}
                          >
                            {q.exchange}
                          </span>
                        </div>
                        <div className="mt-0.5 truncate text-xs text-[#7c8798]">
                          {formatAssetName(q)}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(q.symbol);
                        }}
                        title={t('removeWatchlist')}
                        className="rounded p-1 text-amber-400 opacity-70 transition-opacity hover:bg-[#1a2230] hover:opacity-100"
                      >
                        <Star className="h-3.5 w-3.5 fill-amber-400" />
                      </button>
                    </div>

                    <div className="mt-4 flex items-end justify-between gap-3">
                      <div className="font-mono tabular-nums">
                        <div className="text-xl font-bold text-white">
                          ${formatPrice(q.price)}
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <span
                            className={`inline-flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs font-bold ${
                              up
                                ? 'bg-[#16c784]/15 text-[#16c784]'
                                : 'bg-[#ea3943]/15 text-[#ea3943]'
                            }`}
                          >
                            {up ? (
                              <ArrowUpRight className="h-3.5 w-3.5" />
                            ) : (
                              <ArrowDownRight className="h-3.5 w-3.5" />
                            )}
                            {formatPct(q.change_pct)}
                          </span>
                          <span
                            className={`text-[11px] ${
                              up ? 'text-[#16c784]/85' : 'text-[#ea3943]/85'
                            }`}
                          >
                            {formatSignedPrice(q.change)}
                          </span>
                        </div>
                      </div>

                      <Sparkline data={q.sparkline} positive={up} width={86} height={34} />
                    </div>
                  </div>
                );
              })}

              {watchlistQuotes.length === 0 && watchlist.length > 0 &&
                watchlist.map((sym) => (
                  <div
                    key={sym}
                    className="h-[126px] animate-pulse rounded-lg border border-[#1b222e] bg-[#0d1118]"
                  />
                ))}
            </div>
          )}
        </section>

        {/* 4. Separated Markets: US Equities (Left) vs Crypto (Right) — NO visible 1-2-3 rank numbers */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT BOARD: US Equities */}
          <div className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
            <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
              <div className="flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-sky-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">{t('usEquitiesTitle')}</h3>
                  <p className="text-[10px] text-[#6b7688]">{t('usEquitiesDesc')}</p>
                </div>
              </div>

              <div className="flex items-center rounded border border-[#1f2633] bg-[#080b10] p-0.5 text-[11px]">
                {(
                  [
                    ['popular', t('tabFeatured')],
                    ['gainers', t('tabGainers')],
                    ['losers', t('tabLosers')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setStockBoardMode(key)}
                    className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                      stockBoardMode === key
                        ? 'bg-[#171f2c] text-white'
                        : 'text-[#7c8798] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {stockBoardMode === 'popular'
              ? renderMoverRows(portal?.stocks.popular ?? portal?.stocks.all ?? [], 12)
              : stockBoardMode === 'gainers'
                ? renderMoverRows(portal?.stocks.gainers ?? [], 10)
                : renderMoverRows(portal?.stocks.losers ?? [], 10)}
          </div>

          {/* RIGHT BOARD: Cryptocurrency */}
          <div className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
            <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
              <div className="flex items-center gap-2">
                <Coins className="h-4 w-4 text-amber-400" />
                <div>
                  <h3 className="text-sm font-bold text-white">{t('cryptoTitle')}</h3>
                  <p className="text-[10px] text-[#6b7688]">{t('cryptoDesc')}</p>
                </div>
              </div>

              <div className="flex items-center rounded border border-[#1f2633] bg-[#080b10] p-0.5 text-[11px]">
                {(
                  [
                    ['popular', t('tabFeatured')],
                    ['gainers', t('tabGainers')],
                    ['losers', t('tabLosers')],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCryptoBoardMode(key)}
                    className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                      cryptoBoardMode === key
                        ? 'bg-[#171f2c] text-white'
                        : 'text-[#7c8798] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {cryptoBoardMode === 'popular'
              ? renderMoverRows(portal?.crypto.popular ?? portal?.crypto.all ?? [], 12)
              : cryptoBoardMode === 'gainers'
                ? renderMoverRows(portal?.crypto.gainers ?? [], 10)
                : renderMoverRows(portal?.crypto.losers ?? [], 10)}
          </div>
        </section>

        {/* 5. Global Commodities Section (XAUUSD, XBRUSD, XTIUSD, XAGUSD, XNGUSD...) — NO rank numbers */}
        <section className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
            <div className="flex items-center gap-2">
              <Flame className="h-4 w-4 text-emerald-400" />
              <div>
                <h3 className="text-sm font-bold text-white">{t('commoditiesTitle')}</h3>
                <p className="text-[10px] text-[#6b7688]">{t('commoditiesDesc')}</p>
              </div>
            </div>

            <div className="flex items-center rounded border border-[#1f2633] bg-[#080b10] p-0.5 text-[11px]">
              {(
                [
                  ['popular', t('tabFeatured')],
                  ['gainers', t('tabGainers')],
                  ['losers', t('tabLosers')],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setCommodityBoardMode(key)}
                  className={`rounded px-2.5 py-0.5 font-medium transition-colors ${
                    commodityBoardMode === key
                      ? 'bg-[#171f2c] text-white'
                      : 'text-[#7c8798] hover:text-white'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 divide-y divide-[#131822] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
            <div>
              {renderMoverRows(
                (commodityBoardMode === 'popular'
                  ? portal?.commodities?.popular ?? portal?.commodities?.all ?? []
                  : commodityBoardMode === 'gainers'
                    ? portal?.commodities?.gainers ?? []
                    : portal?.commodities?.losers ?? []
                ).slice(0, 6),
                6,
              )}
            </div>
            <div>
              {renderMoverRows(
                (commodityBoardMode === 'popular'
                  ? portal?.commodities?.popular ?? portal?.commodities?.all ?? []
                  : commodityBoardMode === 'gainers'
                    ? portal?.commodities?.gainers ?? []
                    : portal?.commodities?.losers ?? []
                ).slice(6, 12),
                6,
              )}
            </div>
          </div>
        </section>

        <footer className="border-t border-[#141a24] pt-4 pb-6 text-center text-[11px] text-[#8491a3]">
          {lang === 'zh'
            ? 'Gerrard\'s · 开源多资产行情与量化模拟终端（MIT 许可）· 行情与公开 RSS 资讯仅供参考与教学模拟，不构成投资建议；图表由 Apache-2.0 开源库 Lightweight Charts 驱动。'
            : 'Gerrard\'s · Open-Source Market Terminal & Quant Simulation Workbench (MIT License) · Public market quotes & RSS links are for informational/educational simulation only, not investment advice. Charts powered by Apache-2.0 Lightweight Charts.'}
        </footer>
      </main>
    </div>
  );
};
