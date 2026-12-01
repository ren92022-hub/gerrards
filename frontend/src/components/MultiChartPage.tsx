import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  createChart,
  type IChartApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowLeft,
  ArrowUpRight,
  Coins,
  Flame,
  Link2,
  Minus,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { fetchBatchQuotes, fetchKlines, fetchPortal, searchSymbols } from '../api';
import { LanguageSwitcher, useI18n } from '../i18n';
import {
  QUICK_INTERVALS,
  inferAssetType,
  type AssetType,
  type Candle,
  type IntervalKey,
  type Quote,
} from '../types';
import {
  formatChartDateTime,
  formatChartTickMark,
  formatPct,
  formatPrice,
} from '../utils/format';
import { computeCorrelationMatrix, computeNormalizedSeries } from '../utils/indicators';
import { KLineChart } from './KLineChart';
import { hasOpenDialog, isEditableTarget } from '../utils/keyboard';

interface MultiChartPageProps {
  watchlist: string[];
  onSelectSymbol: (symbol: string) => void;
  onBackHome: () => void;
}

const MAX_SELECTED = 8;

const POPULAR_CRYPTO_ORDER = [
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
];

const POPULAR_STOCK_ORDER = [
  'NVDA',
  'MU',
  'TSLA',
  'GOOGL',
  'AAPL',
  'MSFT',
  'AMZN',
  'META',
  'AVGO',
  'TSM',
];

const OVERLAY_COLORS = [
  '#16c784',
  '#38bdf8',
  '#f59e0b',
  '#c084fc',
  '#fb7185',
  '#2dd4bf',
  '#facc15',
  '#818cf8',
];

interface PickerItem {
  symbol: string;
  name: string;
  cn_name: string;
  asset_type: AssetType;
  exchange: string;
  price?: number;
  change_pct?: number;
}

export const MultiChartPage: React.FC<MultiChartPageProps> = ({
  onSelectSymbol,
  onBackHome,
}) => {
  const { t, formatInterval, formatAssetName } = useI18n();

  const [mode, setMode] = useState<'select' | 'compare'>('select');
  const [selectedSymbols, setSelectedSymbols] = useState<string[]>([]);
  const [quoteCache, setQuoteCache] = useState<Record<string, PickerItem>>({});
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [limitNotice, setLimitNotice] = useState<string | null>(null);

  const [popularCrypto, setPopularCrypto] = useState<PickerItem[]>([]);
  const [popularStocks, setPopularStocks] = useState<PickerItem[]>([]);
  const [popularCommodities, setPopularCommodities] = useState<PickerItem[]>([]);
  const [loadingPopular, setLoadingPopular] = useState(true);
  const [popularTab, setPopularTab] = useState<'all' | 'crypto' | 'stock' | 'commodity'>('all');

  const [query, setQuery] = useState('');
  const [searchResults, setSearchResults] = useState<PickerItem[]>([]);
  const [searching, setSearching] = useState(false);

  const [interval, setInterval] = useState<IntervalKey>('60m');
  const [syncCrosshair, setSyncCrosshair] = useState(true);
  const [showAnalytics, setShowAnalytics] = useState(true);
  const [candlesMap, setCandlesMap] = useState<
    Record<string, { candles: Candle[]; assetType: AssetType; source: string }>
  >({});
  const [loadingCompare, setLoadingCompare] = useState(false);
  const [hoverTime, setHoverTime] = useState<number | null>(null);

  const overlayContainerRef = useRef<HTMLDivElement>(null);
  const overlayChartRef = useRef<IChartApi | null>(null);
  const floatingWidgetRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (
        drawerOpen &&
        floatingWidgetRef.current &&
        !floatingWidgetRef.current.contains(e.target as Node)
      ) {
        setDrawerOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || hasOpenDialog()) return;
      if (drawerOpen) {
        e.preventDefault();
        e.stopPropagation();
        setDrawerOpen(false);
        return;
      }
      if (mode === 'compare' && !isEditableTarget(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        setMode('select');
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [drawerOpen, mode]);

  useEffect(() => {
    let active = true;
    setLoadingPopular(true);
    fetchPortal()
      .then((portal) => {
        if (!active) return;
        const mapBySym = (list: Quote[]) => {
          const m = new Map<string, Quote>();
          for (const q of list) m.set(q.symbol, q);
          return m;
        };
        const cMap = mapBySym(portal.crypto.all);
        const sMap = mapBySym(portal.stocks.all);

        const topCryptos: PickerItem[] = [];
        for (const sym of POPULAR_CRYPTO_ORDER) {
          const q = cMap.get(sym);
          if (q) topCryptos.push(q);
        }
        for (const q of portal.crypto.all) {
          if (topCryptos.length >= 10) break;
          if (!topCryptos.some((x) => x.symbol === q.symbol)) topCryptos.push(q);
        }

        const topStocks: PickerItem[] = [];
        for (const sym of POPULAR_STOCK_ORDER) {
          const q = sMap.get(sym);
          if (q) topStocks.push(q);
        }
        for (const q of portal.stocks.all) {
          if (topStocks.length >= 10) break;
          if (!topStocks.some((x) => x.symbol === q.symbol)) topStocks.push(q);
        }

        const topCommodities: PickerItem[] = (
          portal.commodities?.popular ??
          portal.commodities?.all ??
          []
        ).slice(0, 8);

        setPopularCrypto(topCryptos.slice(0, 10));
        setPopularStocks(topStocks.slice(0, 10));
        setPopularCommodities(topCommodities);

        setQuoteCache((prev) => {
          const next = { ...prev };
          for (const item of [...topCryptos, ...topStocks, ...topCommodities]) {
            next[item.symbol] = item;
          }
          return next;
        });
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoadingPopular(false);
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    let active = true;
    setSearching(true);
    const timer = window.setTimeout(async () => {
      try {
        const rawList = await searchSymbols(trimmed);
        if (!active) return;

        const initial: PickerItem[] = rawList.map((r) => ({
          ...r,
          price: quoteCache[r.symbol]?.price,
          change_pct: quoteCache[r.symbol]?.change_pct,
        }));
        setSearchResults(initial);

        if (rawList.length > 0) {
          const quotes = await fetchBatchQuotes(
            rawList.map((r) => r.symbol),
            false,
          );
          if (!active) return;
          const qMap = new Map(quotes.map((q) => [q.symbol, q]));
          const hydrated: PickerItem[] = [];
          for (const r of rawList) {
            const q = qMap.get(r.symbol);
            if (!q) continue;
            hydrated.push({
              symbol: r.symbol,
              name: q.name || r.name,
              cn_name: q.cn_name || r.cn_name,
              asset_type: q.asset_type,
              exchange: q.exchange || r.exchange,
              price: q.price,
              change_pct: q.change_pct,
            });
          }

          setSearchResults(hydrated);
          setQuoteCache((prev) => {
            const next = { ...prev };
            for (const item of hydrated) next[item.symbol] = item;
            return next;
          });
        }
      } catch {
        if (active) setSearchResults([]);
      } finally {
        if (active) setSearching(false);
      }
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const toggleSelected = (item: PickerItem) => {
    setLimitNotice(null);
    setSelectedSymbols((prev) => {
      if (prev.includes(item.symbol)) {
        return prev.filter((s) => s !== item.symbol);
      }
      if (prev.length >= MAX_SELECTED) {
        setLimitNotice(`${t('limitReachedPrefix')} ${MAX_SELECTED} ${t('limitReachedSuffix')}`);
        window.setTimeout(() => setLimitNotice(null), 2600);
        return prev;
      }
      setQuoteCache((c) => ({ ...c, [item.symbol]: item }));
      return [...prev, item.symbol];
    });
  };

  const removeSelected = (symbol: string) => {
    setSelectedSymbols((prev) => prev.filter((s) => s !== symbol));
  };

  const startCompare = () => {
    if (selectedSymbols.length === 0) return;
    setDrawerOpen(false);
    setMode('compare');
  };

  useEffect(() => {
    if (mode !== 'compare' || selectedSymbols.length === 0) return;
    let active = true;
    setLoadingCompare(true);
    Promise.all(
      selectedSymbols.map(
        async (
          sym,
        ): Promise<[string, { candles: Candle[]; assetType: AssetType; source: string }]> => {
          try {
            const res = await fetchKlines(sym, interval);
            return [sym, { candles: res.candles, assetType: res.asset_type, source: res.source }];
          } catch {
            return [sym, { candles: [], assetType: inferAssetType(sym), source: 'simulated' }];
          }
        },
      ),
    )
      .then((entries) => {
        if (!active) return;
        setCandlesMap((prev) => {
          const next = { ...prev };
          for (const [k, v] of entries) next[k] = v;
          return next;
        });
      })
      .finally(() => {
        if (active) setLoadingCompare(false);
      });

    return () => {
      active = false;
    };
  }, [mode, selectedSymbols, interval]);

  useEffect(() => {
    if (mode !== 'compare' || !showAnalytics) return;
    const el = overlayContainerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#070a0f' },
        textColor: '#848e9c',
        fontFamily: 'JetBrains Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#11161f' },
        horzLines: { color: '#11161f' },
      },
      rightPriceScale: {
        borderColor: '#1c222e',
      },
      localization: {
        timeFormatter: (time: unknown) =>
          typeof time === 'number' ? formatChartDateTime(time) : String(time),
      },
      timeScale: {
        borderColor: '#1c222e',
        timeVisible: true,
        tickMarkFormatter: (time: unknown, tickMarkType: number) =>
          typeof time === 'number' ? formatChartTickMark(time, tickMarkType) : String(time),
      },
    });
    overlayChartRef.current = chart;

    selectedSymbols.forEach((sym, idx) => {
      const data = candlesMap[sym]?.candles ?? [];
      if (!data.length) return;
      const norm = computeNormalizedSeries(data).map((p) => ({
        time: p.time as UTCTimestamp,
        value: p.value,
      }));
      const series = chart.addLineSeries({
        color: OVERLAY_COLORS[idx % OVERLAY_COLORS.length],
        lineWidth: 2,
        priceFormat: {
          type: 'custom',
          formatter: (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`,
        },
        title: sym,
      });
      series.setData(norm);
    });

    chart.timeScale().fitContent();

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) chart.applyOptions({ width, height });
      }
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
      overlayChartRef.current = null;
    };
  }, [mode, selectedSymbols, candlesMap, showAnalytics]);

  const correlationMatrix = useMemo(() => {
    const raw: Record<string, Candle[]> = {};
    for (const sym of selectedSymbols) {
      raw[sym] = candlesMap[sym]?.candles ?? [];
    }
    return computeCorrelationMatrix(raw, selectedSymbols);
  }, [selectedSymbols, candlesMap]);

  const compareGridClass = useMemo(() => {
    const n = selectedSymbols.length;
    if (n <= 1) return 'grid-cols-1 grid-rows-1';
    if (n === 2) return 'grid-cols-2 grid-rows-1';
    if (n <= 4) return 'grid-cols-2 grid-rows-2';
    if (n <= 6) return 'grid-cols-3 grid-rows-2';
    return 'grid-cols-4 grid-rows-2';
  }, [selectedSymbols.length]);

  // Clean picker row: leftmost + / - toggle, ticker, price & % change ONLY (NO K-line, NO 1-2-3 rank numbers)
  const renderPickerRow = (item: PickerItem) => {
    const isAdded = selectedSymbols.includes(item.symbol);
    const hasPrice = item.price !== undefined;
    const up = (item.change_pct ?? 0) >= 0;

    return (
      <div
        key={item.symbol}
        className={`group flex items-center justify-between px-4 py-2.5 transition-colors ${
          isAdded ? 'bg-[#16c784]/[0.06]' : 'hover:bg-[#101520]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => toggleSelected(item)}
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
              isAdded
                ? 'border-[#ea3943]/60 bg-[#ea3943]/15 text-[#ea3943] hover:bg-[#ea3943] hover:text-white'
                : 'border-[#2a3447] bg-[#0e131c] text-[#d6dde6] hover:border-[#16c784] hover:bg-[#16c784] hover:text-[#04110b]'
            }`}
          >
            {isAdded ? <Minus className="h-3.5 w-3.5 stroke-[2.5]" /> : <Plus className="h-3.5 w-3.5 stroke-[2.5]" />}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold tracking-tight text-white">
                {item.symbol}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[9px] font-semibold ${
                  item.asset_type === 'crypto'
                    ? 'bg-amber-500/15 text-amber-400'
                    : item.asset_type === 'commodity'
                      ? 'bg-emerald-500/15 text-emerald-300'
                      : 'bg-sky-500/15 text-sky-400'
                }`}
              >
                {item.asset_type === 'crypto'
                  ? 'CRYPTO'
                  : item.asset_type === 'commodity'
                    ? `${t('commodityTag')} · ${item.exchange}`
                    : item.exchange}
              </span>
              {isAdded && (
                <span className="rounded bg-[#16c784]/15 px-1.5 py-0.5 text-[10px] font-medium text-[#16c784]">
                  {t('addedBadge')}
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-[#7c8798] max-w-[260px]">
              {formatAssetName(item)}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4 font-mono tabular-nums shrink-0">
          <div className="text-right">
            <div className="text-sm font-bold text-white">
              {hasPrice ? `$${formatPrice(item.price)}` : '…'}
            </div>
          </div>
          <span
            className={`inline-flex min-w-[78px] items-center justify-end gap-0.5 rounded px-2 py-1 text-xs font-bold ${
              !hasPrice
                ? 'bg-[#151b26] text-[#6b7688]'
                : up
                  ? 'bg-[#16c784]/15 text-[#16c784]'
                  : 'bg-[#ea3943]/15 text-[#ea3943]'
            }`}
          >
            {hasPrice ? (
              <>
                {up ? (
                  <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <ArrowDownRight className="h-3.5 w-3.5 shrink-0" />
                )}
                {formatPct(item.change_pct)}
              </>
            ) : (
              '—'
            )}
          </span>
        </div>
      </div>
    );
  };

  /* ==================== MODE 2: MULTI-CHART COMPARISON VIEW ==================== */
  if (mode === 'compare') {
    return (
      <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#040507] text-[#e6edf3]">
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-[#191f2a] bg-[#070a0f] px-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMode('select')}
              className="flex items-center gap-1.5 rounded border border-[#1f2633] bg-[#0d1118] px-2.5 py-1 text-xs font-medium text-[#d6dde6] hover:border-[#16c784]/60 hover:text-[#16c784]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>
                {t('editSelected')} ({selectedSymbols.length}/{MAX_SELECTED})
              </span>
            </button>

            <button
              type="button"
              onClick={onBackHome}
              className="flex items-center gap-1 rounded border border-[#1a202c] bg-[#0a0d12] px-2 py-1 text-xs text-[#848e9c] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t('portal')}</span>
            </button>

            <div className="h-4 w-px bg-[#1c222e]" />

            <div className="flex items-center gap-1">
              {([...QUICK_INTERVALS.map((x) => x.key), '5D', 'ALL'] as IntervalKey[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setInterval(key)}
                  className={`rounded px-2 py-1 font-mono text-[11px] font-medium transition-colors ${
                    interval === key
                      ? 'bg-[#1a2230] text-[#16c784]'
                      : 'text-[#848e9c] hover:text-white'
                  }`}
                >
                  {formatInterval(key)}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSyncCrosshair((v) => !v)}
              className={`flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                syncCrosshair
                  ? 'border-[#16c784]/50 bg-[#16c784]/15 text-[#16c784]'
                  : 'border-[#1f2633] bg-[#0d1118] text-[#848e9c]'
              }`}
            >
              <Link2 className="h-3 w-3" />
              <span>{t('syncCrosshair')}</span>
            </button>

            <button
              type="button"
              onClick={() => setShowAnalytics((v) => !v)}
              className={`flex items-center gap-1 rounded border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                showAnalytics
                  ? 'border-sky-500/50 bg-sky-500/15 text-sky-400'
                  : 'border-[#1f2633] bg-[#0d1118] text-[#848e9c]'
              }`}
            >
              <TrendingUp className="h-3 w-3" />
              <span>{t('normAndCorr')}</span>
            </button>

            <LanguageSwitcher compact />
          </div>
        </header>

        <div className={`grid flex-1 min-h-0 gap-px bg-[#191f2a] ${compareGridClass}`}>
          {selectedSymbols.map((sym, idx) => {
            const entry = candlesMap[sym];
            const bars = entry?.candles ?? [];
            const lastClose = bars.length ? bars[bars.length - 1].close : 0;
            const firstClose = bars.length ? bars[0].close : lastClose;
            const periodPct = firstClose > 0 ? ((lastClose - firstClose) / firstClose) * 100 : 0;

            return (
              <div key={sym} className="flex flex-col min-h-0 bg-[#05070a] overflow-hidden">
                <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#151b26] bg-[#090c12] px-2.5">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2 w-2 shrink-0 rounded-full"
                      style={{ backgroundColor: OVERLAY_COLORS[idx % OVERLAY_COLORS.length] }}
                    />
                    <span className="font-mono text-xs font-bold text-white truncate">{sym}</span>
                    <span
                      className={`font-mono text-[11px] font-semibold tabular-nums shrink-0 ${
                        periodPct >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                      }`}
                    >
                      {periodPct >= 0 ? '+' : ''}
                      {periodPct.toFixed(2)}%
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(sym)}
                      className="font-mono text-[10px] text-[#7c8798] hover:text-[#16c784]"
                    >
                      {t('detailLink')}
                    </button>
                    {selectedSymbols.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeSelected(sym)}
                        className="text-[#5e6a7c] hover:text-[#ea3943]"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex-1 min-h-0">
                  <KLineChart
                    symbol={sym}
                    assetType={entry?.assetType ?? inferAssetType(sym)}
                    candles={bars}
                    interval={interval}
                    loading={loadingCompare}
                    source={entry?.source}
                    compact
                    showToolbar={false}
                    syncTime={syncCrosshair ? hoverTime : undefined}
                    onHoverTime={(tVal) => {
                      if (syncCrosshair) setHoverTime(tVal);
                    }}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {showAnalytics && (
          <div className="grid h-[185px] shrink-0 grid-cols-12 border-t border-[#1c222e] bg-[#070a0f]">
            <div className="col-span-8 flex flex-col border-r border-[#191f2a] min-h-0">
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-[#141a24] px-3 overflow-x-auto">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#9aa5b5] shrink-0">
                  {t('normalizedTitle')}
                </span>
                <div className="flex items-center gap-2.5 font-mono text-[10px] ml-3 shrink-0">
                  {selectedSymbols.map((sym, idx) => (
                    <span key={sym} className="flex items-center gap-1 text-[#c3ccd8]">
                      <span
                        className="inline-block h-2 w-2 rounded-full"
                        style={{ backgroundColor: OVERLAY_COLORS[idx % OVERLAY_COLORS.length] }}
                      />
                      {sym.replace('USDT', '')}
                    </span>
                  ))}
                </div>
              </div>
              <div ref={overlayContainerRef} className="flex-1 min-h-0 w-full" />
            </div>

            <div className="col-span-4 flex flex-col p-2.5 overflow-auto">
              <div className="mb-1.5 flex items-center justify-between shrink-0">
                <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-[#9aa5b5]">
                  {t('corrTitle')}
                </span>
                <span className="font-mono text-[9px] text-[#5e6a7c]">Pearson r</span>
              </div>

              <div className="flex-1 flex items-center justify-center overflow-auto">
                <table className="w-full border-collapse font-mono text-[10px] tabular-nums">
                  <thead>
                    <tr>
                      <th className="p-0.5 text-left text-[9px] text-[#5e6a7c]" />
                      {selectedSymbols.map((s) => (
                        <th key={s} className="p-0.5 text-center text-[9px] text-[#9aa5b5]">
                          {s.replace('USDT', '')}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {selectedSymbols.map((rowSym, i) => (
                      <tr key={rowSym}>
                        <td className="p-0.5 text-[9px] font-semibold text-[#9aa5b5]">
                          {rowSym.replace('USDT', '')}
                        </td>
                        {selectedSymbols.map((colSym, j) => {
                          const val = correlationMatrix[i]?.[j] ?? 0;
                          const bg =
                            i === j
                              ? 'bg-[#1a2230] text-white'
                              : val >= 0.6
                                ? 'bg-[#16c784]/25 text-[#16c784]'
                                : val >= 0.25
                                  ? 'bg-[#16c784]/12 text-[#8be9c2]'
                                  : val <= -0.25
                                    ? 'bg-[#ea3943]/20 text-[#ea3943]'
                                    : 'bg-[#0e131b] text-[#7c8798]';
                          return (
                            <td
                              key={colSym}
                              className={`border border-[#070a0f] p-0.5 text-center font-semibold ${bg}`}
                            >
                              {val.toFixed(2)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}
      </div>
    );
  }

  /* ==================== MODE 1: SEARCH & PICKER VIEW (NO K-LINE CHARTS) ==================== */
  const isSearchingMode = query.trim().length > 0;

  return (
    <div className="min-h-screen w-full bg-[#040507] text-[#e6edf3] pb-28">
      <header className="sticky top-0 z-30 border-b border-[#191f2a] bg-[#06080d]/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-5 py-2.5">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackHome}
              className="flex items-center gap-1.5 rounded-md border border-[#1f2633] bg-[#0d1118] px-3 py-1.5 text-xs font-medium text-[#b5c0cf] transition-colors hover:border-[#16c784]/60 hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t('backPortal')}</span>
            </button>
            <div>
              <h1 className="text-sm font-bold text-white">{t('multiPickerTitle')}</h1>
              <p className="text-[11px] text-[#6b7688]">{t('multiPickerDesc')}</p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {selectedSymbols.length > 0 && (
              <button
                type="button"
                onClick={startCompare}
                className="flex items-center gap-1.5 rounded-md bg-[#16c784] px-3.5 py-1.5 text-xs font-bold text-[#04110b] transition-colors hover:bg-[#19dc92]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>
                  {t('startCompare')} ({selectedSymbols.length})
                </span>
              </button>
            )}
            <LanguageSwitcher />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-5 px-5 pt-6">
        <div className="rounded-xl border border-[#1f2633] bg-[#090c12] p-4 shadow-[0_8px_28px_rgba(0,0,0,0.4)]">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#6b7688]" />
            <input
              data-global-search="true"
              type="text"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') {
                  e.preventDefault();
                  e.stopPropagation();
                  if (query) setQuery('');
                  else e.currentTarget.blur();
                }
              }}
              placeholder={t('multiSearchPh')}
              className="h-11 w-full rounded-lg border border-[#242c3b] bg-[#0d1118] pl-10 pr-10 text-sm text-white placeholder-[#596475] transition-colors focus:border-[#16c784] focus:bg-[#10151f] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-3 rounded p-1 text-[#6b7688] hover:bg-[#1a2230] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {limitNotice && (
            <div className="mt-2.5 flex items-center gap-1.5 rounded-md border border-[#ea3943]/40 bg-[#ea3943]/10 px-3 py-1.5 text-xs text-[#ea3943]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>{limitNotice}</span>
            </div>
          )}
        </div>

        {isSearchingMode ? (
          <section className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
            <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-2.5">
              <span className="text-xs font-bold text-white">
                {t('searchResultsTitle')} · &ldquo;{query.trim().toUpperCase()}&rdquo;
              </span>
              <span className="font-mono text-[11px] text-[#7c8798]">
                {searching
                  ? t('searchingQuotes')
                  : `${t('foundValidPrefix')} ${searchResults.length} ${t('foundValidSuffix')}`}
              </span>
            </div>

            {searching && searchResults.length === 0 ? (
              <div className="py-12 text-center text-xs text-[#7c8798]">
                {t('searchingAllMarkets')}
              </div>
            ) : searchResults.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 py-12 text-center">
                <AlertCircle className="h-5 w-5 text-[#ea3943]" />
                <p className="text-xs text-[#ea3943]">
                  {query.trim().toUpperCase()}: {t('symbolNotFound')}
                </p>
              </div>
            ) : (
              <div className="divide-y divide-[#141a24]">
                {searchResults.map((item) => renderPickerRow(item))}
              </div>
            )}
          </section>
        ) : (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">{t('featuredMarketsTitle')}</span>
                <span className="font-mono text-[11px] text-[#6b7688]">
                  {t('featuredMarketsSub')}
                </span>
              </div>
              <div className="flex items-center rounded-md border border-[#1f2633] bg-[#090c12] p-0.5 text-[11px]">
                {(
                  [
                    ['all', t('tabAllPopular')],
                    ['crypto', `${t('marketCrypto')} (10)`],
                    ['stock', `${t('marketStocks')} (10)`],
                    ['commodity', `${t('marketCommodities')} (8)`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPopularTab(key)}
                    className={`rounded px-2.5 py-1 font-medium transition-colors ${
                      popularTab === key
                        ? 'bg-[#171f2c] text-[#16c784]'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            {loadingPopular ? (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <div className="h-[480px] animate-pulse rounded-xl border border-[#1c222e] bg-[#090c12]" />
                <div className="h-[480px] animate-pulse rounded-xl border border-[#1c222e] bg-[#090c12]" />
              </div>
            ) : (
              <div className="space-y-4">
                {(popularTab === 'all' || popularTab === 'crypto' || popularTab === 'stock') && (
                  <div
                    className={`grid grid-cols-1 gap-4 ${
                      popularTab === 'all' ? 'lg:grid-cols-2' : ''
                    }`}
                  >
                    {(popularTab === 'all' || popularTab === 'crypto') && (
                      <div className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
                        <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <Coins className="h-4 w-4 text-amber-400" />
                            <span className="text-xs font-bold text-white">
                              {t('popularCryptoHeader')}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[#6b7688]">BINANCE LIVE</span>
                        </div>
                        <div className="divide-y divide-[#131822]">
                          {popularCrypto.map((item) => renderPickerRow(item))}
                        </div>
                      </div>
                    )}

                    {(popularTab === 'all' || popularTab === 'stock') && (
                      <div className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
                        <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <TrendingUp className="h-4 w-4 text-sky-400" />
                            <span className="text-xs font-bold text-white">
                              {t('popularStocksHeader')}
                            </span>
                          </div>
                          <span className="font-mono text-[10px] text-[#6b7688]">US EQUITIES</span>
                        </div>
                        <div className="divide-y divide-[#131822]">
                          {popularStocks.map((item) => renderPickerRow(item))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {(popularTab === 'all' || popularTab === 'commodity') && (
                  <div className="overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
                    <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <Flame className="h-4 w-4 text-emerald-400" />
                        <span className="text-xs font-bold text-white">
                          {t('popularCommoditiesHeader')}
                        </span>
                      </div>
                      <span className="font-mono text-[10px] text-[#6b7688]">
                        COMEX / ICE / NYMEX
                      </span>
                    </div>
                    <div className="grid grid-cols-1 divide-y divide-[#131822] lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                      <div>
                        {popularCommodities.slice(0, 4).map((item) => renderPickerRow(item))}
                      </div>
                      <div>
                        {popularCommodities.slice(4, 8).map((item) => renderPickerRow(item))}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}
      </main>

      {/* BOTTOM FLOATING CIRCULAR WIDGET + RED x/8 BADGE */}
      <div
        ref={floatingWidgetRef}
        className="fixed bottom-6 right-6 z-40 flex flex-col items-end gap-3"
      >
        {drawerOpen && (
          <div className="flex w-[340px] max-w-[44vw] max-h-[44vh] flex-col overflow-hidden rounded-2xl border border-[#263042] bg-[#0b0f16]/95 shadow-[0_18px_50px_rgba(0,0,0,0.8)] backdrop-blur-md">
            <div className="flex items-center justify-between border-b border-[#191f2a] px-4 py-2.5 shrink-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white">{t('selectedDrawerTitle')}</span>
                <span className="rounded-full bg-[#ea3943] px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                  {selectedSymbols.length}/{MAX_SELECTED}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {selectedSymbols.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedSymbols([])}
                    className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-[#848e9c] hover:bg-[#171e2b] hover:text-[#ea3943]"
                  >
                    <Trash2 className="h-3 w-3" />
                    <span>{t('clearAll')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setDrawerOpen(false)}
                  className="rounded p-1 text-[#7c8798] hover:bg-[#171e2b] hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-[#141a24]">
              {selectedSymbols.length === 0 ? (
                <div className="px-4 py-8 text-center text-xs text-[#6b7688]">
                  {t('drawerEmpty')}
                </div>
              ) : (
                selectedSymbols.map((sym, idx) => {
                  const info = quoteCache[sym];
                  const up = (info?.change_pct ?? 0) >= 0;
                  return (
                    <div
                      key={sym}
                      className="flex items-center justify-between px-3.5 py-2 hover:bg-[#121722]"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="h-2 w-2 shrink-0 rounded-full"
                          style={{ backgroundColor: OVERLAY_COLORS[idx % OVERLAY_COLORS.length] }}
                        />
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-white">{sym}</div>
                          {info && (
                            <div className="truncate text-[10px] text-[#7c8798] max-w-[120px]">
                              {formatAssetName(info)}
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 font-mono text-[11px] tabular-nums shrink-0">
                        {info?.price !== undefined && (
                          <span className="text-[#d6dde6]">${formatPrice(info.price)}</span>
                        )}
                        {info?.change_pct !== undefined && (
                          <span className={up ? 'text-[#16c784]' : 'text-[#ea3943]'}>
                            {formatPct(info.change_pct)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => removeSelected(sym)}
                          className="flex h-5 w-5 items-center justify-center rounded-full border border-[#ea3943]/40 bg-[#ea3943]/15 text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="border-t border-[#191f2a] bg-[#080b10] p-2.5 shrink-0">
              <button
                type="button"
                disabled={selectedSymbols.length === 0}
                onClick={startCompare}
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#16c784] py-2 text-xs font-bold text-[#04110b] transition-colors hover:bg-[#19dc92] disabled:cursor-not-allowed disabled:bg-[#1b222e] disabled:text-[#5e6a7c]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>
                  {selectedSymbols.length === 0
                    ? t('pickAtLeastOne')
                    : `${t('launchCompareCta')} (${selectedSymbols.length}/${MAX_SELECTED})`}
                </span>
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={() => setDrawerOpen((v) => !v)}
          className={`relative flex h-16 w-16 items-center justify-center rounded-full border-2 shadow-[0_10px_32px_rgba(0,0,0,0.75)] transition-[color,background-color,border-color,transform] duration-150 select-none ${
            drawerOpen
              ? 'border-[#16c784] bg-[#101823] text-[#16c784] scale-95'
              : 'border-[#293448] bg-[#0c1017] text-white hover:border-[#16c784] hover:scale-105'
          }`}
          title={t('selectedDrawerTitle')}
        >
          <span className="text-xs font-bold tracking-wide">{t('selectedBubble')}</span>
          <span className="absolute -right-1 -top-1 flex min-w-[32px] items-center justify-center rounded-full bg-[#ea3943] px-1.5 py-0.5 font-mono text-[11px] font-bold leading-none text-white shadow-md ring-2 ring-[#040507] tabular-nums">
            {selectedSymbols.length}/{MAX_SELECTED}
          </span>
        </button>
      </div>
    </div>
  );
};
