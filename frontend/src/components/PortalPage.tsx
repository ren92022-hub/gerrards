import React, { useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  ChevronLeft,
  ChevronRight,
  Coins,
  Flame,
  FlaskConical,
  LayoutGrid,
  LogOut,
  Plus,
  RefreshCw,
  Sparkles,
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
import { LiquidSegmentedTabs, SpotlightCard } from './LiquidPrimitives';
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

  // Live market breadth computed strictly from real loaded market feeds
  const marketBreadth = useMemo(() => {
    const sample: Quote[] = [
      ...(portal?.stocks.all ?? portal?.stocks.popular ?? []),
      ...(portal?.crypto.all ?? portal?.crypto.popular ?? []),
      ...(portal?.commodities?.all ?? portal?.commodities?.popular ?? []),
    ];
    const seen = new Set<string>();
    let upCount = 0;
    let total = 0;
    for (const item of sample) {
      if (seen.has(item.symbol)) continue;
      seen.add(item.symbol);
      total += 1;
      if (item.change_pct >= 0) upCount += 1;
    }
    const downCount = Math.max(0, total - upCount);
    const upPct = total > 0 ? Math.round((upCount / total) * 100) : 50;
    return { total, upCount, downCount, upPct };
  }, [portal]);

  const featuredBenchmarks = allIndices.slice(0, 3);
  const isZh = lang === 'zh';

  // Clean market rows with zero-CLS obsidian skeletons during initial load
  const renderMoverRows = (items: Quote[], limit: number) => {
    if (loading && items.length === 0) {
      return (
        <div className="divide-y divide-white/[0.05]">
          {Array.from({ length: limit }).map((_, idx) => (
            <div key={idx} className="flex items-center justify-between px-5 py-3">
              <div className="flex items-center gap-3">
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
                <div className="h-6 w-[72px] rounded-full gerrards-skeleton" />
              </div>
            </div>
          ))}
        </div>
      );
    }

    return (
      <div className="divide-y divide-white/[0.045]">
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
              className="group flex cursor-pointer items-center justify-between px-5 py-3 transition-colors duration-150 hover:bg-white/[0.045]"
            >
              <div className="flex items-center gap-3 min-w-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleWatchlist(item.symbol);
                  }}
                  title={starred ? t('removeWatchlist') : t('addWatchlist')}
                  aria-label={starred ? `${t('removeWatchlist')} ${item.symbol}` : `${t('addWatchlist')} ${item.symbol}`}
                  className="text-[#7b899e] transition-colors hover:text-amber-400"
                >
                  <Star className={`h-3.5 w-3.5 ${starred ? 'fill-amber-400 text-amber-400' : ''}`} />
                </button>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[13px] font-semibold tracking-tight text-white transition-colors group-hover:text-[#34e3a0]">
                      {item.symbol}
                    </span>
                    <span className="hidden xl:inline rounded-full border border-white/[0.07] bg-white/[0.03] px-1.5 py-0.5 font-mono text-[9.5px] text-[#8c9ab0]">
                      {item.exchange}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11.5px] text-[#97a6bc] max-w-[200px]">
                    {formatAssetName(item)}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-3.5 font-mono tabular-nums shrink-0">
                <div className="text-right">
                  <div className="text-[13px] font-semibold text-white">${formatPrice(item.price)}</div>
                  <div className="text-[10px] text-[#8896aa]">
                    {item.market_cap && item.market_cap !== '—'
                      ? `${t('mcapPrefix')} ${item.market_cap}`
                      : `Vol ${formatCompactNumber(item.volume_24h)}`}
                  </div>
                </div>
                <span
                  className={`inline-flex min-w-[74px] items-center justify-end gap-0.5 rounded-full border px-2.5 py-1 text-[11px] font-semibold ${
                    up
                      ? 'border-[#16c784]/25 bg-[#16c784]/12 text-[#34e3a0]'
                      : 'border-[#ea3943]/25 bg-[#ea3943]/12 text-[#ff6b74]'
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
    <div className="gerrards-aurora-canvas min-h-screen w-full text-[#eef2f8]">
      {/* Subtle architectural dot grid fading into obsidian */}
      <div
        aria-hidden="true"
        className="gerrards-dot-grid pointer-events-none absolute inset-x-0 top-0 h-[440px]"
      />

      {/* 1. Floating Translucent Apple Liquid Header */}
      <header className="liquid-header sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-[1520px] items-center justify-between gap-4 px-5">
          <GsLogo showWordmark size="md" onClick={loadAll} />

          {/* Global Spotlight Search Capsule */}
          <div className="flex-1 flex justify-center">
            <SearchBar
              inputRef={searchInputRef}
              watchlist={watchlist}
              onToggleWatchlist={onToggleWatchlist}
              onSelectSymbol={onSelectSymbol}
            />
          </div>

          {/* Right Navigation Pills, Language Switcher & Paper Trading Mode Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onOpenMultiChart}
              className="liquid-pill flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#dde6f3] hover:text-white"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[#34e3a0]" />
              <span>{t('multiChart')}</span>
            </button>

            {paperTradingMode && portfolio && (
              <div className="hidden xl:flex h-8 items-center gap-2 rounded-full border border-[#16c784]/35 bg-[#16c784]/12 px-3.5 font-mono text-xs tabular-nums shadow-[inset_0_1px_0_rgba(145,255,211,0.2)]">
                <span className="text-[10px] uppercase tracking-wider text-[#34e3a0]">
                  {t('simEquity')}
                </span>
                <span className="font-bold text-white">
                  {formatCurrency(portfolio.total_equity)}
                </span>
                <span
                  className={`text-[11px] font-semibold ${
                    portfolio.total_return >= 0 ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                  }`}
                >
                  {formatPct(portfolio.total_return_pct)}
                </span>
              </div>
            )}

            <button
              type="button"
              onClick={onTogglePaperTrading}
              className={`flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium ${
                paperTradingMode
                  ? 'border border-[#ea3943]/45 bg-[#ea3943]/15 text-[#ff7b83] shadow-[inset_0_1px_0_rgba(255,179,184,0.16)] hover:bg-[#ea3943]/25'
                  : 'liquid-pill text-[#dde6f3] hover:text-white'
              }`}
            >
              {paperTradingMode ? (
                <>
                  <LogOut className="h-3.5 w-3.5" />
                  <span>{t('exitSim')}</span>
                </>
              ) : (
                <>
                  <Wallet className="h-3.5 w-3.5 text-[#34e3a0]" />
                  <span>{t('paperTrading')}</span>
                </>
              )}
            </button>

            <LanguageSwitcher />

            <button
              type="button"
              onClick={loadAll}
              title={t('refresh')}
              aria-label={t('refresh')}
              className="liquid-pill flex h-8 w-8 items-center justify-center rounded-full text-[#95a4ba] hover:text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#34e3a0]' : ''}`} />
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1520px] space-y-6 px-5 pt-6 pb-8">
        {/* 2. Asymmetric Editorial Market Pulse Hero Bento (Apple Liquid + Swiss Editorial + Atelier Aurora) */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.36, ease: [0.23, 1, 0.32, 1] }}
          className="grid grid-cols-1 gap-4 lg:grid-cols-12"
        >
          {/* Left Hero Narrative & Quick-Jump Deck */}
          <SpotlightCard
            variant="glass"
            interactive={false}
            className="flex flex-col justify-between p-6 lg:col-span-7"
          >
            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-[#16c784]/30 bg-[#16c784]/10 px-2.5 py-1 font-mono text-[10.5px] font-semibold uppercase tracking-[0.14em] text-[#34e3a0]">
                  <span className="h-1.5 w-1.5 rounded-full bg-[#34e3a0]" />
                  {isZh ? '多资产实时视野' : 'LIVE MULTI-ASSET PULSE'}
                </span>
                {marketBreadth.total > 0 && (
                  <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-white/[0.03] px-2.5 py-1 font-mono text-[10.5px] text-[#9fb0c7] tabular-nums">
                    <span className="text-[#34e3a0]">{marketBreadth.upCount} ▲</span>
                    <span className="text-white/20">/</span>
                    <span className="text-[#ff6b74]">{marketBreadth.downCount} ▼</span>
                    <span className="hidden sm:inline text-[#7f90a8]">
                      ({marketBreadth.upPct}% {isZh ? '上涨宽度' : 'Breadth'})
                    </span>
                  </span>
                )}
              </div>

              <h1 className="font-display-hero text-metallic mt-4 text-2xl font-semibold sm:text-[32px]">
                {isZh
                  ? '全球股市、加密与大宗期货，一目了然'
                  : 'Global Markets, Distilled in Liquid Clarity.'}
              </h1>
              <p className="mt-2 max-w-2xl text-[13px] leading-relaxed text-[#9aa8be]">
                {isZh
                  ? '全历史 K 线、主流 ETF 穿透成分、公开 RSS 资讯直达、零未来函数量化回测与 BYOK AI 技能引擎——在同一块静谧玻璃桌面协同运行。'
                  : 'Full-history candlesticks, ETF constituent breakdowns, zero-lookahead quant backtesting, portfolio VaR stress tests, and BYOK AI Skills in one fluid obsidian workspace.'}
              </p>
            </div>

            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] pt-4">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="mr-1 font-mono text-[10px] uppercase tracking-[0.14em] text-[#7f90a8]">
                  {isZh ? '直达焦点' : 'Quick Jump'}
                </span>
                {['NVDA', 'QQQ', 'SPY', 'BTCUSDT', 'XAUUSD'].map((ticker) => (
                  <button
                    key={ticker}
                    type="button"
                    onClick={() => onSelectSymbol(ticker)}
                    className="liquid-pill rounded-full px-2.5 py-1 font-mono text-[11px] font-semibold text-[#dce5f2] hover:border-[#16c784]/50 hover:text-[#34e3a0]"
                  >
                    {ticker}
                  </button>
                ))}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('gerrards:open-quant'))}
                  className="liquid-pill flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium text-[#dce5f2] hover:text-white"
                >
                  <FlaskConical className="h-3.5 w-3.5 text-[#34e3a0]" aria-hidden="true" />
                  <span>{isZh ? '量化实验室' : 'Quant Lab'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent('gerrards:toggle-copilot'))}
                  className="liquid-pill-emerald flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-semibold text-[#5bf4bb] hover:text-white"
                >
                  <Bot className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{isZh ? '唤醒 AI 分析师' : 'Ask AI Analyst'}</span>
                </button>
              </div>
            </div>
          </SpotlightCard>

          {/* Right Bento: Macro Benchmark Spotlight + Live Breadth Meter */}
          <SpotlightCard
            variant="glass"
            interactive={false}
            className="flex flex-col justify-between p-5 lg:col-span-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="h-3.5 w-3.5 text-[#34e3a0]" aria-hidden="true" />
                <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.16em] text-[#95a4ba]">
                  {isZh ? '核心基准速览' : 'BENCHMARK SNAPSHOT'}
                </span>
              </div>
              <span className="font-mono text-[10px] text-[#7f90a8]">
                {allIndices.length || 12} {isZh ? '全球指数实时联动' : 'Global Indices'}
              </span>
            </div>

            <div className="mt-3 space-y-2">
              {featuredBenchmarks.length > 0
                ? featuredBenchmarks.map((idx) => {
                    const up = idx.change_pct >= 0;
                    return (
                      <button
                        key={idx.symbol}
                        type="button"
                        onClick={() => onSelectSymbol(idx.symbol)}
                        className="group flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-white/[0.025] px-3.5 py-2.5 text-left transition-colors hover:border-white/[0.15] hover:bg-white/[0.055]"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-display text-[13.5px] font-semibold text-white group-hover:text-[#34e3a0]">
                            {idx.display ?? idx.name}
                          </div>
                          <div className="truncate text-[10.5px] text-[#8896aa]">
                            {formatIndexSub(idx)}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <Sparkline data={idx.sparkline} positive={up} width={58} height={22} />
                          <div className="text-right font-mono tabular-nums min-w-[78px]">
                            <div className="text-[13px] font-semibold text-white">
                              {formatPrice(idx.price)}
                            </div>
                            <div
                              className={`text-[11px] font-semibold ${
                                up ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                              }`}
                            >
                              {formatPct(idx.change_pct)}
                            </div>
                          </div>
                        </div>
                      </button>
                    );
                  })
                : Array.from({ length: 3 }).map((_, i) => (
                    <div
                      key={i}
                      className="h-[54px] rounded-2xl border border-white/[0.06] gerrards-skeleton"
                    />
                  ))}
            </div>

            {/* Live Market Breadth Visual Bar */}
            <div className="mt-3.5 pt-3 border-t border-white/[0.06]">
              <div className="mb-1.5 flex items-center justify-between font-mono text-[10px] text-[#8c9ab0] tabular-nums">
                <span>{isZh ? '当前市场涨跌分布' : 'Session Advancing vs Declining'}</span>
                <span>
                  <strong className="text-[#34e3a0]">{marketBreadth.upPct}%</strong>
                  {' / '}
                  <strong className="text-[#ff6b74]">{100 - marketBreadth.upPct}%</strong>
                </span>
              </div>
              <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-white/[0.07]">
                <div
                  className="h-full rounded-l-full bg-gradient-to-r from-[#16c784] to-[#34e3a0] transition-[width] duration-300"
                  style={{ width: `${marketBreadth.upPct}%` }}
                />
                <div
                  className="h-full rounded-r-full bg-gradient-to-r from-[#ea3943]/80 to-[#ff6b74] transition-[width] duration-300"
                  style={{ width: `${100 - marketBreadth.upPct}%` }}
                />
              </div>
            </div>
          </SpotlightCard>
        </motion.section>

        {/* 3. Paginated Global Market Indices Strip (12 Global Benchmarks in Sculpted Liquid Tiles) */}
        <section className="liquid-glass rounded-3xl p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span className="font-mono text-[10.5px] font-semibold uppercase tracking-[0.18em] text-[#95a4ba]">
                {t('globalIndicesTitle')}
              </span>
              <span className="rounded-full border border-[#16c784]/30 bg-[#16c784]/10 px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#34e3a0]">
                {safeIndicesPage === 0 ? t('indicesPage1Label') : t('indicesPage2Label')}
              </span>
            </div>

            <div className="flex items-center gap-3">
              <span className="hidden md:inline font-mono text-[10.5px] text-[#8896aa]">
                {t('indicesHint')}
              </span>
              {totalIndexPages > 1 && (
                <div className="flex items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    {Array.from({ length: totalIndexPages }).map((_, i) => (
                      <button
                        key={i}
                        type="button"
                        onClick={() => setIndicesPage(i)}
                        aria-label={`Indices Page ${i + 1}`}
                        className={`h-1.5 rounded-full transition-[width,background-color] duration-200 ${
                          safeIndicesPage === i
                            ? 'w-6 bg-[#34e3a0]'
                            : 'w-1.5 bg-white/20 hover:bg-white/40'
                        }`}
                      />
                    ))}
                  </div>
                  <span className="font-mono text-[10.5px] text-[#95a4ba] tabular-nums">
                    {safeIndicesPage + 1}/{totalIndexPages}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="flex items-stretch gap-2.5">
            {totalIndexPages > 1 && (
              <button
                type="button"
                onClick={goPrevIndices}
                title={t('prevPage')}
                aria-label={t('prevPage')}
                className="liquid-pill flex w-9 shrink-0 items-center justify-center rounded-2xl text-[#95a4ba] hover:border-[#16c784]/50 hover:text-[#34e3a0]"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            )}

            <div className="grid flex-1 grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
              {visibleIndices.map((idx) => {
                const up = idx.change_pct >= 0;
                return (
                  <SpotlightCard
                    key={idx.symbol}
                    role="button"
                    tabIndex={0}
                    onClick={() => onSelectSymbol(idx.symbol)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onSelectSymbol(idx.symbol);
                      }
                    }}
                    className="group flex cursor-pointer flex-col justify-between p-3.5 text-left"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-display text-[13px] font-semibold text-white transition-colors group-hover:text-[#34e3a0]">
                          {idx.display ?? idx.name}
                        </div>
                        <div className="truncate text-[10px] text-[#8896aa]">
                          {formatIndexSub(idx)}
                        </div>
                      </div>
                      <Sparkline data={idx.sparkline} positive={up} width={56} height={22} />
                    </div>

                    <div className="mt-3 flex items-baseline justify-between font-mono tabular-nums">
                      <span className="text-[14.5px] font-semibold text-white">
                        {formatPrice(idx.price)}
                      </span>
                      <span
                        className={`text-xs font-semibold ${
                          up ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                        }`}
                      >
                        {formatPct(idx.change_pct)}
                      </span>
                    </div>
                  </SpotlightCard>
                );
              })}

              {loading && !portal &&
                Array.from({ length: 6 }).map((_, i) => (
                  <div
                    key={i}
                    className="h-[92px] rounded-2xl border border-white/[0.06] gerrards-skeleton"
                  />
                ))}
            </div>

            {totalIndexPages > 1 && (
              <button
                type="button"
                onClick={goNextIndices}
                title={t('nextPage')}
                aria-label={t('nextPage')}
                className="liquid-pill flex w-9 shrink-0 items-center justify-center rounded-2xl text-[#95a4ba] hover:border-[#16c784]/50 hover:text-[#34e3a0]"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </section>

        {/* 4. Sculpted Liquid Glass Watchlist Bento */}
        <section className="liquid-glass rounded-3xl p-5 sm:p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-2xl border border-amber-400/25 bg-amber-400/12 text-amber-300 shadow-[inset_0_1px_0_rgba(253,230,138,0.2)]">
                <Star className="h-4 w-4 fill-amber-300" />
              </div>
              <div>
                <div className="flex items-center gap-2.5">
                  <h2 className="font-display text-lg font-semibold tracking-tight text-white">
                    {t('myWatchlist')}
                  </h2>
                  <span className="rounded-full border border-white/[0.09] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#b3c0d4]">
                    {watchlist.length} {t('assetsCount')}
                  </span>
                </div>
                <p className="text-xs text-[#8f9eb4]">{t('watchlistDesc')}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => searchInputRef.current?.focus()}
              className="liquid-pill flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-medium text-[#dde6f3] hover:border-[#16c784]/50 hover:text-[#34e3a0]"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{t('searchAddWatchlist')}</span>
            </button>
          </div>

          {watchlist.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.02] py-12 text-center">
              <Star className="mb-2.5 h-6 w-6 text-[#73839b]" aria-hidden="true" />
              <p className="font-display text-sm font-medium text-[#b5c2d4]">{t('emptyWatchlistTitle')}</p>
              <p className="mt-1 text-xs text-[#8896aa]">{t('emptyWatchlistHint')}</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {loading && watchlistQuotes.length === 0 &&
                watchlist.slice(0, 8).map((sym) => (
                  <div
                    key={sym}
                    className="h-[132px] rounded-2xl border border-white/[0.06] gerrards-skeleton"
                  />
                ))}
              {watchlistQuotes.map((q, idx) => {
                const up = q.change_pct >= 0;
                // Shrinking wave delay capped under 200ms (Emil choreograph: non-uniform, never delays clicks)
                const waveDelay = Math.min(idx, 6) * 0.028;
                return (
                  <motion.div
                    key={q.symbol}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.28, delay: waveDelay, ease: [0.23, 1, 0.32, 1] }}
                  >
                    <SpotlightCard
                      role="button"
                      tabIndex={0}
                      onClick={() => onSelectSymbol(q.symbol)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectSymbol(q.symbol);
                        }
                      }}
                      className="group relative flex h-full cursor-pointer flex-col justify-between p-4"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[15px] font-bold tracking-tight text-white transition-colors group-hover:text-[#34e3a0]">
                              {q.symbol}
                            </span>
                            <span
                              className={`rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-semibold ${
                                q.asset_type === 'crypto'
                                  ? 'border-amber-400/25 bg-amber-400/12 text-amber-300'
                                  : q.asset_type === 'commodity'
                                    ? 'border-emerald-400/25 bg-emerald-400/12 text-emerald-300'
                                    : 'border-sky-400/25 bg-sky-400/12 text-sky-300'
                              }`}
                            >
                              {q.exchange}
                            </span>
                          </div>
                          <div className="mt-1 truncate text-xs text-[#8e9db3]">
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
                          aria-label={`${t('removeWatchlist')} ${q.symbol}`}
                          className="rounded-full p-1.5 text-amber-300/80 transition-colors hover:bg-white/[0.08] hover:text-amber-300"
                        >
                          <Star className="h-3.5 w-3.5 fill-amber-300" />
                        </button>
                      </div>

                      <div className="mt-4 flex items-end justify-between gap-3">
                        <div className="tabular-nums">
                          <div className="font-display text-[22px] font-semibold tracking-tight text-metallic">
                            ${formatPrice(q.price)}
                          </div>
                          <div className="mt-1.5 flex items-center gap-2 font-mono">
                            <span
                              className={`inline-flex items-center gap-0.5 rounded-full border px-2 py-0.5 text-[11px] font-semibold ${
                                up
                                  ? 'border-[#16c784]/25 bg-[#16c784]/12 text-[#34e3a0]'
                                  : 'border-[#ea3943]/25 bg-[#ea3943]/12 text-[#ff6b74]'
                              }`}
                            >
                              {up ? (
                                <ArrowUpRight className="h-3 w-3" />
                              ) : (
                                <ArrowDownRight className="h-3 w-3" />
                              )}
                              {formatPct(q.change_pct)}
                            </span>
                            <span
                              className={`text-[11px] ${
                                up ? 'text-[#34e3a0]/80' : 'text-[#ff6b74]/80'
                              }`}
                            >
                              {formatSignedPrice(q.change)}
                            </span>
                          </div>
                        </div>

                        <Sparkline data={q.sparkline} positive={up} width={88} height={36} />
                      </div>
                    </SpotlightCard>
                  </motion.div>
                );
              })}
            </div>
          )}
        </section>

        {/* 5. Separated Markets: US Equities (Left) vs Crypto (Right) with Apple Spring Segmented Tabs */}
        <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* LEFT BOARD: US Equities */}
          <div className="liquid-glass overflow-hidden rounded-3xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-white/[0.025] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-sky-400/25 bg-sky-400/12 text-sky-300">
                  <TrendingUp className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-[15px] font-semibold text-white">
                    {t('usEquitiesTitle')}
                  </h3>
                  <p className="text-[11px] text-[#8896aa]">{t('usEquitiesDesc')}</p>
                </div>
              </div>

              <LiquidSegmentedTabs
                layoutId="portal-stocks-tab"
                ariaLabel={t('usEquitiesTitle')}
                value={stockBoardMode}
                onChange={setStockBoardMode}
                options={[
                  { value: 'popular', label: t('tabFeatured') },
                  { value: 'gainers', label: t('tabGainers'), accent: 'emerald' },
                  { value: 'losers', label: t('tabLosers') },
                ]}
              />
            </div>

            {stockBoardMode === 'popular'
              ? renderMoverRows(portal?.stocks.popular ?? portal?.stocks.all ?? [], 12)
              : stockBoardMode === 'gainers'
                ? renderMoverRows(portal?.stocks.gainers ?? [], 10)
                : renderMoverRows(portal?.stocks.losers ?? [], 10)}
          </div>

          {/* RIGHT BOARD: Cryptocurrency */}
          <div className="liquid-glass overflow-hidden rounded-3xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-white/[0.025] px-5 py-4">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-amber-400/25 bg-amber-400/12 text-amber-300">
                  <Coins className="h-4 w-4" />
                </div>
                <div>
                  <h3 className="font-display text-[15px] font-semibold text-white">
                    {t('cryptoTitle')}
                  </h3>
                  <p className="text-[11px] text-[#8896aa]">{t('cryptoDesc')}</p>
                </div>
              </div>

              <LiquidSegmentedTabs
                layoutId="portal-crypto-tab"
                ariaLabel={t('cryptoTitle')}
                value={cryptoBoardMode}
                onChange={setCryptoBoardMode}
                options={[
                  { value: 'popular', label: t('tabFeatured') },
                  { value: 'gainers', label: t('tabGainers'), accent: 'emerald' },
                  { value: 'losers', label: t('tabLosers') },
                ]}
              />
            </div>

            {cryptoBoardMode === 'popular'
              ? renderMoverRows(portal?.crypto.popular ?? portal?.crypto.all ?? [], 12)
              : cryptoBoardMode === 'gainers'
                ? renderMoverRows(portal?.crypto.gainers ?? [], 10)
                : renderMoverRows(portal?.crypto.losers ?? [], 10)}
          </div>
        </section>

        {/* 6. Global Commodities / Futures Section */}
        <section className="liquid-glass overflow-hidden rounded-3xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-white/[0.025] px-5 py-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#16c784]/25 bg-[#16c784]/12 text-[#34e3a0]">
                <Flame className="h-4 w-4" />
              </div>
              <div>
                <h3 className="font-display text-[15px] font-semibold text-white">
                  {t('commoditiesTitle')}
                </h3>
                <p className="text-[11px] text-[#8896aa]">{t('commoditiesDesc')}</p>
              </div>
            </div>

            <LiquidSegmentedTabs
              layoutId="portal-commodities-tab"
              ariaLabel={t('commoditiesTitle')}
              value={commodityBoardMode}
              onChange={setCommodityBoardMode}
              options={[
                { value: 'popular', label: t('tabFeatured') },
                { value: 'gainers', label: t('tabGainers'), accent: 'emerald' },
                { value: 'losers', label: t('tabLosers') },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 divide-y divide-white/[0.05] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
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

        <footer className="border-t border-white/[0.06] pt-5 pb-6 text-center text-[11px] text-[#8896aa]">
          {lang === 'zh'
            ? 'Gerrard\'s · 开源多资产行情与量化模拟终端（MIT 许可）· 行情与公开 RSS 资讯仅供参考与教学模拟，不构成投资建议；图表由 Apache-2.0 开源库 Lightweight Charts 驱动。'
            : 'Gerrard\'s · Open-Source Market Terminal & Quant Simulation Workbench (MIT License) · Public market quotes & RSS links are for informational/educational simulation only, not investment advice. Charts powered by Apache-2.0 Lightweight Charts.'}
        </footer>
      </main>
    </div>
  );
};
