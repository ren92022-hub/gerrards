import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CandlestickChart,
  Clock,
  LayoutGrid,
  LogOut,
  Newspaper,
  PieChart,
  RotateCcw,
  Star,
  Trash2,
  Wallet,
} from 'lucide-react';
import {
  cancelOrder,
  closeOptionPosition,
  closePosition,
  fetchCompanyProfile,
  fetchKlines,
  fetchOrderBook,
  fetchPortfolio,
  fetchTicker,
  placeOrder,
  resetAccount,
} from '../api';
import { LanguageSwitcher, useI18n } from '../i18n';
import {
  inferAssetType,
  type Candle,
  type CompanyProfileData,
  type IntervalKey,
  type OrderBook as OrderBookData,
  type PortfolioSnapshot,
  type Quote,
} from '../types';
import {
  formatCompactNumber,
  formatCurrency,
  formatPct,
  formatPrice,
  formatSignedPrice,
  formatTimestamp,
} from '../utils/format';
import { AssetNewsPanel } from './AssetNewsPanel';
import { CompanyProfile } from './CompanyProfile';
import { KLineChart } from './KLineChart';
import { OrderBook } from './OrderBook';
import { OrderPanel } from './OrderPanel';
import { SearchBar } from './SearchBar';
import { hasOpenDialog, isEditableTarget } from '../utils/keyboard';

interface TradingPageProps {
  symbol: string;
  watchlist: string[];
  paperTradingMode: boolean;
  onTogglePaperTrading: () => void;
  onToggleWatchlist: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onBackHome: () => void;
  onOpenMultiChart: () => void;
}

export const TradingPage: React.FC<TradingPageProps> = ({
  symbol,
  watchlist,
  paperTradingMode,
  onTogglePaperTrading,
  onToggleWatchlist,
  onSelectSymbol,
  onBackHome,
  onOpenMultiChart,
}) => {
  const { lang, t, formatAssetName } = useI18n();
  const isZh = lang === 'zh';

  const [activeTab, setActiveTab] = useState<'trade' | 'profile' | 'news'>('trade');
  // Default to Daily ('24h') so every opened asset immediately loads 100% of full historical K-lines since IPO/listing
  const [interval, setInterval] = useState<IntervalKey>('24h');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [livePrice, setLivePrice] = useState<number>(0);
  const [candles, setCandles] = useState<Candle[]>([]);
  const [klineSource, setKlineSource] = useState<string>('live');
  const [loadingKlines, setLoadingKlines] = useState<boolean>(false);
  const [hasMoreHistory, setHasMoreHistory] = useState<boolean>(false);
  const [loadingMoreHistory, setLoadingMoreHistory] = useState<boolean>(false);
  const klineReqGenRef = React.useRef<number>(0);
  const candlesRef = React.useRef<Candle[]>([]);
  candlesRef.current = candles;
  const [orderBook, setOrderBook] = useState<OrderBookData | null>(null);
  const [profile, setProfile] = useState<CompanyProfileData | null>(null);
  const [loadingProfile, setLoadingProfile] = useState<boolean>(false);
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot | null>(null);
  const [bottomTab, setBottomTab] = useState<'spot' | 'positions' | 'options' | 'orders' | 'trades'>('positions');
  const [selectedBookPrice, setSelectedBookPrice] = useState<number | null>(null);
  const [notFoundError, setNotFoundError] = useState<string | null>(null);
  const [tickFlash, setTickFlash] = useState<'up' | 'down' | null>(null);
  const prevTickRef = React.useRef<number>(0);
  const flashTimerRef = React.useRef<number | null>(null);

  const inWatchlist = watchlist.includes(symbol);

  const loadPortfolio = useCallback(async () => {
    try {
      const snap = await fetchPortfolio();
      setPortfolio(snap);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    setSelectedBookPrice(null);
    setProfile(null);
    setNotFoundError(null);
    setQuote(null);
    setLivePrice(0);
    setCandles([]);
    setOrderBook(null);
  }, [symbol]);

  // Fetch Ticker + OrderBook + Portfolio on symbol change and poll cleanly
  useEffect(() => {
    let active = true;
    const isCrypto = symbol.toUpperCase().endsWith('USDT');

    const loadTickerAndBook = async (initial = false) => {
      try {
        const q = await fetchTicker(symbol);
        if (!active) return;
        setNotFoundError(null);
        setQuote(q);
        if (initial || !isCrypto) {
          setLivePrice((prev) => {
            if (prev > 0 && q.price !== prev) {
              setTickFlash(q.price > prev ? 'up' : 'down');
              if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
              flashTimerRef.current = window.setTimeout(() => setTickFlash(null), 260);
            }
            prevTickRef.current = q.price;
            return q.price;
          });
        }
        if (initial || !isCrypto) {
          const ob = await fetchOrderBook(symbol, q.price);
          if (active) setOrderBook(ob);
        }
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : '';
        const low = msg.toLowerCase();
        if (low.includes('not found') || msg.includes('未找到') || low.includes('404')) {
          setNotFoundError(msg || `${symbol}: ${t('symbolNotFound')}`);
        }
      }
    };

    loadTickerAndBook(true);
    if (paperTradingMode) loadPortfolio();

    const pollMs = isCrypto ? 5000 : 2000;
    const timer = window.setInterval(() => {
      loadTickerAndBook(false);
      if (paperTradingMode) loadPortfolio();
    }, pollMs);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, paperTradingMode, loadPortfolio]);

  // Direct Binance 100ms WebSocket for Live Order Book (@depth20@100ms) + 24h Header Stats (@ticker)
  useEffect(() => {
    if (!symbol.toUpperCase().endsWith('USDT')) return;
    let active = true;
    let ws: WebSocket | null = null;
    const lower = symbol.toLowerCase();

    try {
      ws = new WebSocket(
        `wss://data-stream.binance.vision/stream?streams=${lower}@depth20@100ms/${lower}@ticker`,
      );
      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const payload = JSON.parse(evt.data);
          const stream = String(payload?.stream || '');
          const d = payload?.data;
          if (!d) return;

          if (stream.includes('@depth20')) {
            const rawAsks = Array.isArray(d.asks) ? d.asks : [];
            const rawBids = Array.isArray(d.bids) ? d.bids : [];
            const asks = rawAsks.slice(0, 12).map((row: [string, string]) => ({
              price: Number(row[0]),
              qty: Number(row[1]),
            }));
            const bids = rawBids.slice(0, 12).map((row: [string, string]) => ({
              price: Number(row[0]),
              qty: Number(row[1]),
            }));
            const askVol = asks.reduce((acc: number, x: { qty: number }) => acc + x.qty, 0);
            const bidVol = bids.reduce((acc: number, x: { qty: number }) => acc + x.qty, 0);
            const total = askVol + bidVol || 1;
            const spread = asks[0] && bids[0] ? asks[0].price - bids[0].price : 0;
            const spreadPct = asks[0] && asks[0].price > 0 ? (spread / asks[0].price) * 100 : 0;

            setOrderBook({
              symbol: symbol.toUpperCase(),
              source: 'Binance WS 100ms',
              asks,
              bids,
              total_ask_vol: Number(askVol.toFixed(4)),
              total_bid_vol: Number(bidVol.toFixed(4)),
              buy_ratio: Number(((bidVol / total) * 100).toFixed(1)),
              sell_ratio: Number(((askVol / total) * 100).toFixed(1)),
              spread: Number(spread.toFixed(6)),
              spread_pct: Number(spreadPct.toFixed(4)),
            });
          } else if (stream.endsWith('@ticker')) {
            setQuote((prev) =>
              prev && prev.symbol === symbol.toUpperCase()
                ? {
                    ...prev,
                    price: Number(d.c) || prev.price,
                    prev_close: Number(d.o) || prev.prev_close,
                    change: Number(d.p) || prev.change,
                    change_pct: Number(Number(d.P).toFixed(2)),
                    high_24h: Number(d.h) || prev.high_24h,
                    low_24h: Number(d.l) || prev.low_24h,
                    volume_24h: Number(d.v) || prev.volume_24h,
                    quote_volume_24h: Number(d.q) || prev.quote_volume_24h,
                  }
                : prev,
            );
          }
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore offline WS errors
    }

    return () => {
      active = false;
      if (ws) ws.close();
    };
  }, [symbol]);

  // Fetch Full Historical K-Lines on symbol or interval change
  useEffect(() => {
    let active = true;
    const gen = ++klineReqGenRef.current;
    setLoadingKlines(true);
    setHasMoreHistory(false);
    setLoadingMoreHistory(false);
    fetchKlines(symbol, interval)
      .then((res) => {
        if (!active || gen !== klineReqGenRef.current) return;
        setCandles(res.candles);
        setKlineSource(res.source);
        setHasMoreHistory(Boolean(res.has_more));
      })
      .catch(() => {
        if (active && gen === klineReqGenRef.current) {
          setCandles([]);
          setHasMoreHistory(false);
        }
      })
      .finally(() => {
        if (active && gen === klineReqGenRef.current) setLoadingKlines(false);
      });

    return () => {
      active = false;
    };
  }, [symbol, interval]);

  // Seamless backward infinite-scroll pagination for deep intraday crypto history back to listing day
  const handleLoadMoreHistory = useCallback(async () => {
    const current = candlesRef.current;
    if (!current.length || loadingMoreHistory || !hasMoreHistory) return;
    const oldestTime = current[0].time;
    const gen = klineReqGenRef.current;
    setLoadingMoreHistory(true);
    try {
      const res = await fetchKlines(symbol, interval, oldestTime);
      if (gen !== klineReqGenRef.current) return;
      if (res.candles.length === 0) {
        setHasMoreHistory(false);
        return;
      }
      setCandles((prev) => {
        const merged = new Map<number, Candle>();
        for (const c of res.candles) merged.set(c.time, c);
        for (const c of prev) merged.set(c.time, c);
        return Array.from(merged.values()).sort((a, b) => a.time - b.time);
      });
      setHasMoreHistory(Boolean(res.has_more));
    } catch {
      // keep existing candles intact
    } finally {
      if (gen === klineReqGenRef.current) setLoadingMoreHistory(false);
    }
  }, [symbol, interval, loadingMoreHistory, hasMoreHistory]);

  // Load Company Profile when user switches to profile tab
  useEffect(() => {
    if (activeTab !== 'profile') return;
    let active = true;
    setLoadingProfile(true);
    fetchCompanyProfile(symbol)
      .then((data) => {
        if (active) setProfile(data);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingProfile(false);
      });
    return () => {
      active = false;
    };
  }, [activeTab, symbol]);

  const handleLivePrice = useCallback((px: number) => {
    const prev = prevTickRef.current;
    if (prev > 0 && px !== prev) {
      setTickFlash(px > prev ? 'up' : 'down');
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
      flashTimerRef.current = window.setTimeout(() => setTickFlash(null), 220);
    }
    prevTickRef.current = px;
    setLivePrice(px);
  }, []);

  const handleCancelOrder = async (orderId: number) => {
    try {
      await cancelOrder(orderId);
      loadPortfolio();
    } catch {
      // ignore
    }
  };

  const handleClosePosition = async (posId: number, posSym: string, ratio = 1.0) => {
    try {
      await closePosition(posId, posSym, ratio, posSym === symbol ? livePrice || undefined : undefined);
      loadPortfolio();
    } catch {
      // ignore
    }
  };

  const handleCloseOption = async (posId: number, underlying: string, ratio = 1.0) => {
    try {
      await closeOptionPosition(
        posId,
        underlying,
        ratio,
        underlying === symbol ? livePrice || undefined : undefined,
      );
      loadPortfolio();
    } catch {
      // ignore
    }
  };

  const handleSellSpot = async (spotSym: string, qty: number) => {
    if (qty <= 0) return;
    try {
      await placeOrder({
        symbol: spotSym,
        market_type: 'SPOT',
        side: 'SELL',
        order_type: 'MARKET',
        quantity: qty,
        market_price: spotSym === symbol ? livePrice || undefined : undefined,
      });
      loadPortfolio();
    } catch {
      // ignore
    }
  };

  const handleResetAccount = async () => {
    if (!window.confirm(t('confirmResetTrade'))) return;
    try {
      await resetAccount();
      loadPortfolio();
    } catch {
      // ignore
    }
  };

  // K-Line Terminal keyboard shortcuts (1-6 intervals, F Fit All/Latest, W Watchlist, I Profile, O Options, Esc Profile->Chart)
  useEffect(() => {
    const INTERVAL_HOTKEYS: Record<string, IntervalKey> = {
      '1': '1m',
      '2': '15m',
      '3': '60m',
      '4': '4h',
      '5': '24h',
      '6': 'ALL',
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasOpenDialog()) return;
      if (e.key === 'Escape' && activeTab !== 'trade' && !isEditableTarget(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        setActiveTab('trade');
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target)) return;

      if (e.key in INTERVAL_HOTKEYS) {
        e.preventDefault();
        setActiveTab('trade');
        setInterval(INTERVAL_HOTKEYS[e.key]);
        return;
      }
      const lower = e.key.toLowerCase();
      if (lower === 'f' && activeTab === 'trade') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('gerrards:toggle-fit'));
      } else if (lower === 'w') {
        e.preventDefault();
        onToggleWatchlist(symbol);
      } else if (lower === 'i') {
        e.preventDefault();
        setActiveTab((prev) => (prev === 'profile' ? 'trade' : 'profile'));
      } else if (lower === 'n') {
        e.preventDefault();
        setActiveTab((prev) => (prev === 'news' ? 'trade' : 'news'));
      } else if (lower === 'o') {
        e.preventDefault();
        setActiveTab('trade');
        if (!paperTradingMode) {
          onTogglePaperTrading();
          window.setTimeout(() => {
            window.dispatchEvent(new CustomEvent('gerrards:open-options-chain'));
          }, 80);
        } else {
          window.dispatchEvent(new CustomEvent('gerrards:open-options-chain'));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeTab, symbol, paperTradingMode, onToggleWatchlist, onTogglePaperTrading]);

  const activeQuote = quote && quote.symbol === symbol ? quote : null;
  const activeOrderBook = orderBook && orderBook.symbol === symbol ? orderBook : null;
  const displayPrice = activeQuote ? livePrice || activeQuote.price : 0;
  const prevClose = activeQuote?.prev_close ?? displayPrice;
  const displayChange = activeQuote
    ? livePrice
      ? livePrice - prevClose
      : activeQuote.change
    : 0;
  const displayPct =
    activeQuote && prevClose > 0 && livePrice
      ? ((livePrice - prevClose) / prevClose) * 100
      : activeQuote?.change_pct ?? 0;
  const positive = displayPct >= 0;
  const assetType = activeQuote?.asset_type ?? inferAssetType(symbol);
  const th = activeQuote?.trading_hours;
  const thLabel = isZh ? th?.status_label : th?.status_label_en || th?.status_label;
  const thSchedule = isZh ? th?.schedule : th?.schedule_en || th?.schedule;

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#040507] text-[#e6edf3]">
      {/* 1. Top Navigation Bar */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-[#191f2a] bg-[#070a0f] px-3">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-1.5 rounded border border-[#1f2633] bg-[#0d1118] px-2.5 py-1 text-xs font-medium text-[#b5c0cf] transition-colors hover:border-[#16c784]/60 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{paperTradingMode ? t('simOverview') : t('portal')}</span>
          </button>

          {/* Top-level Mode Switcher: Chart/Trade vs Company Profile */}
          <nav className="flex items-center rounded-md border border-[#1c222e] bg-[#0b0e14] p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('trade')}
              className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs font-semibold transition-colors ${
                activeTab === 'trade'
                  ? 'bg-[#171f2c] text-[#16c784]'
                  : 'text-[#848e9c] hover:text-white'
              }`}
            >
              <CandlestickChart className="h-3.5 w-3.5" />
              <span>{paperTradingMode ? t('tabPaperTrade') : t('tabMarketChart')}</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('profile')}
              className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs font-semibold transition-colors ${
                activeTab === 'profile'
                  ? 'bg-[#171f2c] text-[#16c784]'
                  : 'text-[#848e9c] hover:text-white'
              }`}
            >
              {profile?.is_etf ? (
                <PieChart className="h-3.5 w-3.5" />
              ) : (
                <Building2 className="h-3.5 w-3.5" />
              )}
              <span>
                {profile?.is_etf
                  ? isZh
                    ? '基金构成'
                    : 'Holdings'
                  : t('tabCompanyProfile')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('news')}
              className={`flex items-center gap-1.5 rounded px-3 py-1 text-xs font-semibold transition-colors ${
                activeTab === 'news'
                  ? 'bg-[#171f2c] text-[#16c784]'
                  : 'text-[#848e9c] hover:text-white'
              }`}
            >
              <Newspaper className="h-3.5 w-3.5" />
              <span>{isZh ? '公开新闻' : 'News'}</span>
            </button>
          </nav>

          <button
            type="button"
            onClick={onOpenMultiChart}
            className="hidden sm:flex items-center gap-1.5 rounded border border-[#1c222e] bg-[#0b0e14] px-2.5 py-1 text-xs text-[#9aa5b5] transition-colors hover:border-[#303b4f] hover:text-white"
          >
            <LayoutGrid className="h-3.5 w-3.5 text-[#16c784]" />
            <span>{t('multiChart')}</span>
          </button>
        </div>

        {/* Right: Compact Search, Cash, Paper Toggle, Language */}
        <div className="flex items-center gap-2">
          <SearchBar
            watchlist={watchlist}
            onToggleWatchlist={onToggleWatchlist}
            onSelectSymbol={onSelectSymbol}
            compact
          />
          {paperTradingMode && portfolio && (
            <div className="hidden lg:flex items-center gap-2.5 rounded border border-[#16c784]/35 bg-[#16c784]/10 px-2.5 py-1 font-mono text-[11px] tabular-nums">
              <span>
                <span className="text-[#8be9c2]">{t('availableCash')} </span>
                <span className="font-bold text-white">{formatCurrency(portfolio.cash)}</span>
              </span>
              <span className="text-[#2b374b]">|</span>
              <span className="hidden xl:inline">
                <span className="text-[#8be9c2]">{t('totalEquity')} </span>
                <span className="font-semibold text-white">
                  {formatCurrency(portfolio.total_equity)}
                </span>
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={onTogglePaperTrading}
            className={`flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${
              paperTradingMode
                ? 'border-[#ea3943]/50 bg-[#ea3943]/15 text-[#ea3943] hover:bg-[#ea3943]/25'
                : 'border-[#242c3b] bg-[#0e131b] text-[#d6dde6] hover:border-[#16c784]/70 hover:text-[#16c784]'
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

          <LanguageSwitcher compact />
        </div>
      </header>

      {/* 2. Ticker Key Metrics Header Strip */}
      <div className="flex h-12 shrink-0 items-center justify-between gap-4 border-b border-[#191f2a] bg-[#090c12] px-4 overflow-x-auto">
        <div className="flex items-center gap-4 shrink-0">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => onToggleWatchlist(symbol)}
              title={inWatchlist ? t('removeWatchlist') : t('addWatchlist')}
              className="text-[#6b7688] transition-colors hover:text-amber-400"
            >
              <Star
                className={`h-4 w-4 ${inWatchlist ? 'fill-amber-400 text-amber-400' : ''}`}
              />
            </button>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-mono text-base font-bold tracking-tight text-white">
                  {symbol}
                </span>
                <span className="rounded bg-[#151b26] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[#9aa5b5]">
                  {profile?.is_etf
                    ? 'ETF'
                    : (activeQuote?.exchange ?? (assetType === 'crypto' ? 'BINANCE' : 'US'))}
                </span>
              </div>
              <div className="text-[11px] text-[#7c8798] leading-tight">
                {activeQuote ? formatAssetName(activeQuote) : symbol}
              </div>
            </div>
          </div>

          <div className="h-7 w-px bg-[#1c222e]" />

          {/* Last Price & Change */}
          <div className="flex items-baseline gap-2.5 font-mono tabular-nums">
            <span
              className={`rounded px-1 text-xl font-bold transition-colors duration-150 ${
                tickFlash === 'up'
                  ? 'bg-[#16c784]/25 text-[#3ef7b0]'
                  : tickFlash === 'down'
                    ? 'bg-[#ea3943]/25 text-[#ff6b74]'
                    : positive
                      ? 'text-[#16c784]'
                      : 'text-[#ea3943]'
              }`}
            >
              ${formatPrice(displayPrice)}
            </span>
            <div className="flex flex-col text-[11px] leading-tight">
              <span className={positive ? 'text-[#16c784]' : 'text-[#ea3943]'}>
                {formatSignedPrice(displayChange)} ({formatPct(displayPct)})
              </span>
              <span className="text-[10px] text-[#5e6a7c]">{t('change24h')}</span>
            </div>
          </div>

          <div className="h-7 w-px bg-[#1c222e]" />

          {/* 24h High, Low, Volume */}
          <div className="flex items-center gap-5 font-mono text-[11px] tabular-nums">
            <div>
              <div className="text-[10px] text-[#6b7688]">{t('high24h')}</div>
              <div className="font-semibold text-[#16c784]">
                ${formatPrice(activeQuote?.high_24h)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6b7688]">{t('low24h')}</div>
              <div className="font-semibold text-[#ea3943]">
                ${formatPrice(activeQuote?.low_24h)}
              </div>
            </div>
            <div>
              <div className="text-[10px] text-[#6b7688]">{t('vol24h')}</div>
              <div className="font-semibold text-[#d6dde6]">
                {formatCompactNumber(activeQuote?.volume_24h)}
              </div>
            </div>
            <div className="hidden lg:block">
              <div className="text-[10px] text-[#6b7688]">{t('turnover24h')}</div>
              <div className="font-semibold text-[#d6dde6]">
                ${formatCompactNumber(activeQuote?.quote_volume_24h)}
              </div>
            </div>
          </div>
        </div>

        {/* Right: Current Market Trading Hours & Status */}
        <div className="flex items-center gap-2 shrink-0 rounded-md border border-[#1c222e] bg-[#0d1118] px-3 py-1.5">
          <span
            className={`h-2 w-2 rounded-full ${
              th?.status === 'OPEN'
                ? 'bg-[#16c784] ring-2 ring-[#16c784]/25'
                : th?.status === 'PRE' || th?.status === 'POST'
                  ? 'bg-amber-400 ring-2 ring-amber-400/25'
                  : 'bg-[#7d899c]'
            }`}
          />
          <Clock className="h-3.5 w-3.5 text-[#7c8798]" />
          <div className="flex flex-col leading-tight">
            <span className="text-[11px] font-semibold text-[#e2e8f0]">
              {thLabel ?? (assetType === 'crypto' ? 'LIVE · 24/7' : 'Market')}
            </span>
            <span className="font-mono text-[10px] text-[#6b7688]">
              {thSchedule ?? 'US ET 09:30–16:00'}
            </span>
          </div>
        </div>
      </div>

      {/* 3. Main Content Body */}
      {notFoundError ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-4 bg-[#05070a] px-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#ea3943]/40 bg-[#ea3943]/10 text-[#ea3943]">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <div className="space-y-1">
            <h2 className="font-mono text-base font-bold text-white">
              {t('invalidSymbolTitle')}: {symbol}
            </h2>
            <p className="text-xs text-[#848e9c]">{notFoundError}</p>
          </div>
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-1.5 rounded-md border border-[#242c3b] bg-[#10151f] px-4 py-2 text-xs font-semibold text-white transition-colors hover:border-[#16c784] hover:text-[#16c784]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t('returnSearch')}</span>
          </button>
        </div>
      ) : activeTab === 'profile' ? (
        <CompanyProfile
          profile={profile}
          loading={loadingProfile}
          onBackToTrade={() => setActiveTab('trade')}
          onSelectSymbol={(sym) => {
            setActiveTab('trade');
            onSelectSymbol(sym);
          }}
          onOpenNews={() => setActiveTab('news')}
        />
      ) : activeTab === 'news' ? (
        <AssetNewsPanel
          symbol={symbol}
          displayName={activeQuote ? formatAssetName(activeQuote) : symbol}
          onBackToTrade={() => setActiveTab('trade')}
        />
      ) : (
        <div className="flex flex-1 min-h-0 overflow-hidden">
          {/* LEFT / CENTER COLUMN: Dominant K-Line Chart + Compact Positions/Orders Strip */}
          <div className="flex flex-1 min-w-0 flex-col overflow-hidden">
            <div className="flex-1 min-h-0 overflow-hidden">
              <KLineChart
                symbol={symbol}
                assetType={assetType}
                candles={candles}
                interval={interval}
                loading={loadingKlines}
                source={klineSource}
                externalLivePrice={displayPrice}
                hasMoreHistory={hasMoreHistory}
                loadingMoreHistory={loadingMoreHistory}
                onLoadMoreHistory={handleLoadMoreHistory}
                onIntervalChange={setInterval}
                onLivePrice={handleLivePrice}
              />
            </div>

            {/* Bottom Compact Account / Positions / Orders / History Panel (ONLY shown in Paper Trading Mode) */}
            {paperTradingMode && (
              <div className="flex h-[155px] shrink-0 flex-col border-t border-[#191f2a] bg-[#080b10]">
                <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#161c26] px-3">
                  <div className="flex items-center gap-4 text-[11px]">
                    <button
                      type="button"
                      onClick={() => setBottomTab('spot')}
                      className={`font-semibold transition-colors ${
                        bottomTab === 'spot'
                          ? 'text-[#16c784]'
                          : 'text-[#7c8798] hover:text-white'
                      }`}
                    >
                      {t('spotHoldingsTab')} ({portfolio?.spot_positions?.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('positions')}
                      className={`font-semibold transition-colors ${
                        bottomTab === 'positions'
                          ? 'text-amber-400'
                          : 'text-[#7c8798] hover:text-white'
                      }`}
                    >
                      {t('perpPositionsTab')} ({portfolio?.positions.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('options')}
                      className={`font-semibold transition-colors ${
                        bottomTab === 'options'
                          ? 'text-sky-400'
                          : 'text-[#7c8798] hover:text-white'
                      }`}
                    >
                      {t('optionsHoldingsTab')} ({portfolio?.option_positions?.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('orders')}
                      className={`font-semibold transition-colors ${
                        bottomTab === 'orders'
                          ? 'text-[#16c784]'
                          : 'text-[#7c8798] hover:text-white'
                      }`}
                    >
                      {t('openOrdersTab')} ({portfolio?.open_orders.length ?? 0})
                    </button>
                    <button
                      type="button"
                      onClick={() => setBottomTab('trades')}
                      className={`font-semibold transition-colors ${
                        bottomTab === 'trades'
                          ? 'text-[#16c784]'
                          : 'text-[#7c8798] hover:text-white'
                      }`}
                    >
                      {t('tradeHistoryTab')} ({portfolio?.trades.length ?? 0})
                    </button>
                  </div>

                  <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                    <span className="text-[#7c8798]">
                      {t('availableCash')}{' '}
                      <span className="font-semibold text-white">
                        {formatCurrency(portfolio?.cash)}
                      </span>
                    </span>
                    <span className="hidden md:inline text-[#7c8798]">
                      {t('unrealizedPnl')}{' '}
                      <span
                        className={`font-semibold ${
                          (portfolio?.unrealized_pnl ?? 0) >= 0
                            ? 'text-[#16c784]'
                            : 'text-[#ea3943]'
                        }`}
                      >
                        {formatCurrency(portfolio?.unrealized_pnl)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={handleResetAccount}
                      className="flex items-center gap-1 rounded border border-[#222a38] px-2 py-0.5 text-[10px] text-[#848e9c] transition-colors hover:border-[#ea3943]/50 hover:text-white"
                      title={t('reset200k')}
                    >
                      <RotateCcw className="h-2.5 w-2.5" />
                      <span>{t('reset200k')}</span>
                    </button>
                  </div>
                </div>

                <div className="flex-1 overflow-y-auto px-3 py-1">
                  {bottomTab === 'spot' && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#080b10] text-[10px] text-[#5e6a7c]">
                        <tr>
                          <th className="py-1 font-normal">{t('colSpotAsset')}</th>
                          <th className="py-1 text-right font-normal">{t('colHeldQty')}</th>
                          <th className="py-1 text-right font-normal">{t('colAvgCost')}</th>
                          <th className="py-1 text-right font-normal">{t('colMarkPrice')}</th>
                          <th className="py-1 text-right font-normal">{t('colMarketVal')}</th>
                          <th className="py-1 text-right font-normal">{t('colPnl')}</th>
                          <th className="py-1 text-right font-normal">{t('colSell')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#121721]">
                        {!portfolio?.spot_positions?.length ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center font-sans text-xs text-[#596475]">
                              {t('noSpotHoldings')}
                            </td>
                          </tr>
                        ) : (
                          portfolio.spot_positions.map((sp) => (
                            <tr
                              key={sp.symbol}
                              onClick={() => onSelectSymbol(sp.symbol)}
                              className="cursor-pointer hover:bg-[#111620]"
                            >
                              <td className="py-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="rounded bg-[#16c784]/15 px-1 py-0.5 text-[9px] font-bold text-[#16c784]">
                                    {t('spotBadge')}
                                  </span>
                                  <span className="font-semibold text-white">{sp.symbol}</span>
                                </div>
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">{sp.quantity}</td>
                              <td className="py-1.5 text-right text-[#9aa5b5]">
                                ${formatPrice(sp.avg_cost)}
                              </td>
                              <td className="py-1.5 text-right text-white">
                                ${formatPrice(sp.last_price)}
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">
                                {formatCurrency(sp.market_value)}
                              </td>
                              <td
                                className={`py-1.5 text-right font-semibold ${
                                  sp.unrealized_pnl >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                                }`}
                              >
                                {formatCurrency(sp.unrealized_pnl)} ({formatPct(sp.unrealized_pnl_pct)})
                              </td>
                              <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleSellSpot(sp.symbol, Number((sp.quantity * 0.5).toFixed(6)))}
                                    className="rounded border border-[#2a3447] px-1.5 py-0.5 text-[10px] text-[#c3ccd8] hover:border-white hover:text-white"
                                  >
                                    {t('sell50')}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleSellSpot(sp.symbol, sp.quantity)}
                                    className="rounded bg-[#ea3943]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                  >
                                    {t('sellAll')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {bottomTab === 'positions' && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#080b10] text-[10px] text-[#5e6a7c]">
                        <tr>
                          <th className="py-1 font-normal">{t('colContractLev')}</th>
                          <th className="py-1 text-right font-normal">{t('colQty')}</th>
                          <th className="py-1 text-right font-normal">{t('colEntryPrice')}</th>
                          <th className="py-1 text-right font-normal">{t('colMarkPrice')}</th>
                          <th className="py-1 text-right font-normal">{t('colLiqPrice')}</th>
                          <th className="py-1 text-right font-normal">{t('colMargin')}</th>
                          <th className="py-1 text-right font-normal">{t('colPnlRoe')}</th>
                          <th className="py-1 text-right font-normal">{t('colClose')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#121721]">
                        {!portfolio?.positions.length ? (
                          <tr>
                            <td colSpan={8} className="py-6 text-center font-sans text-xs text-[#596475]">
                              {t('noPerpPositions')}
                            </td>
                          </tr>
                        ) : (
                          portfolio.positions.map((pos) => (
                            <tr
                              key={pos.id}
                              onClick={() => onSelectSymbol(pos.symbol)}
                              className="cursor-pointer hover:bg-[#111620]"
                            >
                              <td className="py-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded px-1 py-0.5 text-[9px] font-bold ${
                                      pos.side === 'LONG'
                                        ? 'bg-[#16c784]/20 text-[#16c784]'
                                        : 'bg-[#ea3943]/20 text-[#ea3943]'
                                    }`}
                                  >
                                    {pos.side === 'LONG' ? t('longBadge') : t('shortBadge')} {pos.leverage}x
                                  </span>
                                  <span className="font-semibold text-white">{pos.symbol}</span>
                                  <span className="text-[9px] text-[#6b7688]">
                                    {pos.margin_mode === 'ISOLATED' ? t('isoShort') : t('crossShort')}
                                  </span>
                                </div>
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">{pos.quantity}</td>
                              <td className="py-1.5 text-right text-[#9aa5b5]">
                                ${formatPrice(pos.entry_price)}
                              </td>
                              <td className="py-1.5 text-right text-white">
                                ${formatPrice(pos.last_price)}
                              </td>
                              <td className="py-1.5 text-right text-amber-400">
                                ${formatPrice(pos.liquidation_price)}
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">
                                {formatCurrency(pos.margin)}
                              </td>
                              <td
                                className={`py-1.5 text-right font-semibold ${
                                  pos.unrealized_pnl >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                                }`}
                              >
                                {formatCurrency(pos.unrealized_pnl)} ({formatPct(pos.roe_pct)})
                              </td>
                              <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleClosePosition(pos.id, pos.symbol, 0.5)}
                                    className="rounded border border-[#2a3447] px-1.5 py-0.5 text-[10px] text-[#c3ccd8] hover:border-white hover:text-white"
                                  >
                                    50%
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleClosePosition(pos.id, pos.symbol, 1.0)}
                                    className="rounded bg-[#ea3943]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                  >
                                    {t('closeBtn')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {bottomTab === 'options' && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#080b10] text-[10px] text-[#5e6a7c]">
                        <tr>
                          <th className="py-1 font-normal">{t('optColContract')}</th>
                          <th className="py-1 text-right font-normal">{t('optContractsLabel')}</th>
                          <th className="py-1 text-right font-normal">{t('optColEntryMark')}</th>
                          <th className="py-1 text-right font-normal">{t('optColGreeks')}</th>
                          <th className="py-1 text-right font-normal">{t('optColDte')}</th>
                          <th className="py-1 text-right font-normal">{t('colPnlRoe')}</th>
                          <th className="py-1 text-right font-normal">{t('colClose')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#121721]">
                        {!portfolio?.option_positions?.length ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center font-sans text-xs text-[#596475]">
                              {t('noOptionsPositions')}
                            </td>
                          </tr>
                        ) : (
                          portfolio.option_positions.map((opt) => (
                            <tr
                              key={opt.id}
                              onClick={() => onSelectSymbol(opt.underlying)}
                              className="cursor-pointer hover:bg-[#111620]"
                            >
                              <td className="py-1.5">
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded px-1 py-0.5 text-[9px] font-bold ${
                                      opt.side === 'LONG'
                                        ? 'bg-[#16c784]/20 text-[#16c784]'
                                        : 'bg-[#ea3943]/20 text-[#ea3943]'
                                    }`}
                                  >
                                    {opt.side === 'LONG' ? t('longBadge') : t('shortBadge')}{' '}
                                    {opt.option_type}
                                  </span>
                                  <span className="font-semibold text-white">
                                    {opt.contract_symbol}
                                  </span>
                                </div>
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">
                                {opt.contracts}
                                {opt.multiplier > 1 ? ` ×${opt.multiplier}` : ''}
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">
                                ${formatPrice(opt.entry_price)} /{' '}
                                <span className="text-white">${formatPrice(opt.mark_price)}</span>
                              </td>
                              <td className="py-1.5 text-right text-[#9aa5b5]">
                                Δ {opt.delta.toFixed(2)} · Θ {opt.theta.toFixed(2)}
                              </td>
                              <td className="py-1.5 text-right text-amber-400">
                                {opt.dte_days}d
                              </td>
                              <td
                                className={`py-1.5 text-right font-semibold ${
                                  opt.unrealized_pnl >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                                }`}
                              >
                                {formatCurrency(opt.unrealized_pnl)} ({formatPct(opt.roi_pct)})
                              </td>
                              <td className="py-1.5 text-right" onClick={(e) => e.stopPropagation()}>
                                <div className="inline-flex items-center gap-1">
                                  {(opt.multiplier === 1 || opt.contracts >= 2) && (
                                    <button
                                      type="button"
                                      onClick={() => handleCloseOption(opt.id, opt.underlying, 0.5)}
                                      className="rounded border border-[#2a3447] px-1.5 py-0.5 text-[10px] text-[#c3ccd8] hover:border-white hover:text-white"
                                    >
                                      50%
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleCloseOption(opt.id, opt.underlying, 1.0)}
                                    className="rounded bg-[#ea3943]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                  >
                                    {t('closeBtn')}
                                  </button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {bottomTab === 'orders' && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#080b10] text-[10px] text-[#5e6a7c]">
                        <tr>
                          <th className="py-1 font-normal">{t('colTime')}</th>
                          <th className="py-1 font-normal">{t('colAsset')}</th>
                          <th className="py-1 font-normal">{t('colTypeSide')}</th>
                          <th className="py-1 text-right font-normal">{t('colLimitTrigger')}</th>
                          <th className="py-1 text-right font-normal">{t('colQty')}</th>
                          <th className="py-1 text-right font-normal">{t('colReserved')}</th>
                          <th className="py-1 text-right font-normal">{t('colAction')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#121721]">
                        {!portfolio?.open_orders.length ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center font-sans text-xs text-[#596475]">
                              {t('noOpenOrders')}
                            </td>
                          </tr>
                        ) : (
                          portfolio.open_orders.map((ord) => (
                            <tr key={ord.id} className="hover:bg-[#111620]">
                              <td className="py-1.5 text-[#7c8798]">
                                {formatTimestamp(ord.created_at)}
                              </td>
                              <td className="py-1.5 font-semibold text-white">{ord.symbol}</td>
                              <td
                                className={`py-1.5 font-semibold ${
                                  ord.side === 'LONG' || ord.side === 'BUY'
                                    ? 'text-[#16c784]'
                                    : 'text-[#ea3943]'
                                }`}
                              >
                                {ord.market_type === 'SPOT'
                                  ? `${t('spotBadge')} ${ord.order_type} ${ord.side}`
                                  : `PERP ${ord.order_type} · ${ord.side} ${ord.leverage}x`}
                              </td>
                              <td className="py-1.5 text-right text-white">
                                {ord.order_type === 'TRAILING'
                                  ? `${ord.trailing_pct}%`
                                  : ord.order_type === 'TRIGGER'
                                    ? `$${formatPrice(ord.trigger_price)}`
                                    : `$${formatPrice(ord.limit_price)}`}
                              </td>
                              <td className="py-1.5 text-right text-[#d6dde6]">{ord.quantity}</td>
                              <td className="py-1.5 text-right text-[#9aa5b5]">
                                {formatCurrency(ord.margin_reserved)}
                              </td>
                              <td className="py-1.5 text-right">
                                <button
                                  type="button"
                                  onClick={() => handleCancelOrder(ord.id)}
                                  className="inline-flex items-center gap-1 rounded bg-[#ea3943]/15 px-2 py-0.5 text-[10px] text-[#ea3943] hover:bg-[#ea3943]/25"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                  <span>{t('cancelBtn')}</span>
                                </button>
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  )}

                  {bottomTab === 'trades' && (
                    <table className="w-full text-left font-mono text-[11px] tabular-nums">
                      <thead className="sticky top-0 bg-[#080b10] text-[10px] text-[#5e6a7c]">
                        <tr>
                          <th className="py-1 font-normal">{t('colTime')}</th>
                          <th className="py-1 font-normal">{t('colAsset')}</th>
                          <th className="py-1 font-normal">{t('colTypeSide')}</th>
                          <th className="py-1 text-right font-normal">{t('colExecPrice')}</th>
                          <th className="py-1 text-right font-normal">{t('colQty')}</th>
                          <th className="py-1 text-right font-normal">{t('colFee')}</th>
                          <th className="py-1 text-right font-normal">{t('colRealizedPnl')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#121721]">
                        {!portfolio?.trades.length ? (
                          <tr>
                            <td colSpan={7} className="py-6 text-center font-sans text-xs text-[#596475]">
                              {t('noTrades')}
                            </td>
                          </tr>
                        ) : (
                          portfolio.trades.map((tr) => {
                            const actionLabel =
                              tr.action === 'SPOT_BUY'
                                ? t('actionSpotBuy')
                                : tr.action === 'SPOT_SELL'
                                  ? t('actionSpotSell')
                                  : tr.action === 'OPT_BUY'
                                    ? t('actionOptBuy')
                                    : tr.action === 'OPT_SELL'
                                      ? t('actionOptSell')
                                      : tr.action === 'OPT_CLOSE'
                                        ? t('actionOptClose')
                                        : tr.action === 'OPT_EXPIRE'
                                          ? t('actionOptExpire')
                                          : tr.action === 'OPEN'
                                            ? tr.side === 'LONG'
                                              ? t('actionOpenLong')
                                              : t('actionOpenShort')
                                            : tr.action === 'LIQUIDATION'
                                              ? t('actionLiq')
                                              : tr.action === 'TP_CLOSE'
                                                ? t('actionTpClose')
                                                : tr.action === 'SL_CLOSE'
                                                  ? t('actionSlClose')
                                                  : tr.side === 'LONG'
                                                    ? t('actionCloseLong')
                                                    : t('actionCloseShort');
                            const isGreenSide = tr.side === 'LONG' || tr.side === 'BUY';
                            const isOpeningAction =
                              tr.action === 'OPEN' ||
                              tr.action === 'SPOT_BUY' ||
                              tr.action === 'OPT_BUY' ||
                              tr.action === 'OPT_SELL';
                            return (
                              <tr key={tr.id} className="hover:bg-[#111620]">
                                <td className="py-1.5 text-[#7c8798]">
                                  {formatTimestamp(tr.executed_at)}
                                </td>
                                <td className="py-1.5 font-semibold text-white">{tr.symbol}</td>
                                <td
                                  className={`py-1.5 font-semibold ${
                                    tr.action === 'LIQUIDATION'
                                      ? 'text-amber-400'
                                      : tr.market_type === 'OPTION'
                                        ? 'text-sky-400'
                                        : isGreenSide
                                          ? 'text-[#16c784]'
                                          : 'text-[#ea3943]'
                                  }`}
                                >
                                  {actionLabel}{' '}
                                  {tr.market_type === 'SPOT' || tr.market_type === 'OPTION'
                                    ? ''
                                    : `${tr.leverage}x`}
                                </td>
                                <td className="py-1.5 text-right text-white">
                                  ${formatPrice(tr.price)}
                                </td>
                                <td className="py-1.5 text-right text-[#d6dde6]">{tr.quantity}</td>
                                <td className="py-1.5 text-right text-[#7c8798]">
                                  ${tr.fee.toFixed(2)}
                                </td>
                                <td
                                  className={`py-1.5 text-right font-semibold ${
                                    tr.realized_pnl > 0
                                      ? 'text-[#16c784]'
                                      : tr.realized_pnl < 0
                                        ? 'text-[#ea3943]'
                                        : 'text-[#6b7688]'
                                  }`}
                                >
                                  {!isOpeningAction ? formatCurrency(tr.realized_pnl) : '—'}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* RIGHT SIDEBAR: Shortened Compact OrderBook on Top + Generous Expanded OrderPanel on Bottom */}
          <aside className="flex w-[325px] xl:w-[345px] shrink-0 flex-col border-l border-[#191f2a] bg-[#080b10] overflow-hidden">
            {/* Top: Compact OrderBook (shortened in Paper Trading Mode so trading controls get ample space!) */}
            <div
              className={
                paperTradingMode
                  ? 'h-[205px] shrink-0 border-b border-[#191f2a] overflow-hidden'
                  : 'flex-1 min-h-[220px] border-b border-[#191f2a] overflow-hidden'
              }
            >
              <OrderBook
                orderBook={activeOrderBook}
                lastPrice={displayPrice}
                positive={positive}
                levels={paperTradingMode ? 3 : 10}
                compact={paperTradingMode}
                onSelectPrice={paperTradingMode ? setSelectedBookPrice : undefined}
              />
            </div>

            {/* Bottom: Expanded Paper Trading Order Panel (flex-1 ~75% height) OR Clean Market Summary */}
            {paperTradingMode ? (
              <div className="flex-1 min-h-0 overflow-y-auto">
                <OrderPanel
                  symbol={symbol}
                  assetType={assetType}
                  lastPrice={displayPrice}
                  portfolio={portfolio}
                  selectedBookPrice={selectedBookPrice}
                  onOrderSuccess={loadPortfolio}
                  onSelectSymbol={onSelectSymbol}
                />
              </div>
            ) : (
              <div className="shrink-0 bg-[#080b10] p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold tracking-wide text-[#d6dde6]">
                    {t('keyStats')}
                  </span>
                  <span className="font-mono text-[10px] text-[#5e6a7c]">KEY STATS</span>
                </div>
                <div className="grid grid-cols-2 gap-2 font-mono text-[11px] tabular-nums">
                  <div className="rounded border border-[#161c26] bg-[#0c1017] px-2.5 py-2">
                    <div className="text-[10px] text-[#6b7688]">{t('prevClose')}</div>
                    <div className="mt-0.5 font-semibold text-white">
                      ${formatPrice(activeQuote?.prev_close)}
                    </div>
                  </div>
                  <div className="rounded border border-[#161c26] bg-[#0c1017] px-2.5 py-2">
                    <div className="text-[10px] text-[#6b7688]">{t('amplitude24h')}</div>
                    <div className="mt-0.5 font-semibold text-white">
                      {activeQuote && activeQuote.low_24h > 0
                        ? `${(((activeQuote.high_24h - activeQuote.low_24h) / activeQuote.low_24h) * 100).toFixed(2)}%`
                        : '—'}
                    </div>
                  </div>
                  <div className="rounded border border-[#161c26] bg-[#0c1017] px-2.5 py-2">
                    <div className="text-[10px] text-[#6b7688]">{t('vol24h')}</div>
                    <div className="mt-0.5 font-semibold text-[#d6dde6]">
                      {formatCompactNumber(activeQuote?.volume_24h)}
                    </div>
                  </div>
                  <div className="rounded border border-[#161c26] bg-[#0c1017] px-2.5 py-2">
                    <div className="text-[10px] text-[#6b7688]">{t('turnover24h')}</div>
                    <div className="mt-0.5 font-semibold text-[#d6dde6]">
                      ${formatCompactNumber(activeQuote?.quote_volume_24h)}
                    </div>
                  </div>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}
    </div>
  );
};
