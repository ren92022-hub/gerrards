import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ColorType,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bot,
  Briefcase,
  Coins,
  Cpu,
  ExternalLink,
  Flame,
  Layers,
  LayoutGrid,
  LogOut,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Square,
  Star,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  closeOptionPosition,
  closePosition,
  createTradingBot,
  depositVault,
  fetchBatchQuotes,
  fetchFundingRates,
  fetchPortal,
  fetchPortfolio,
  placeOrder,
  redeemVault,
  resetAccount,
  stopTradingBot,
} from '../api';
import { LanguageSwitcher, useI18n } from '../i18n';
import type {
  FundingRate,
  PortalPayload,
  PortfolioSnapshot,
  Quote,
} from '../types';
import {
  formatChartDateTime,
  formatChartTickMark,
  formatCurrency,
  formatPct,
  formatPrice,
} from '../utils/format';
import { OptionsChainDialog } from './OptionsChainDialog';
import { SearchBar } from './SearchBar';
import { hasOpenDialog, isEditableTarget } from '../utils/keyboard';

interface SimDashboardPageProps {
  simWatchlist: string[];
  onToggleSimWatchlist: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  onExitSim: () => void;
  onOpenMultiChart: () => void;
}

export const SimDashboardPage: React.FC<SimDashboardPageProps> = ({
  simWatchlist,
  onToggleSimWatchlist,
  onSelectSymbol,
  onExitSim,
  onOpenMultiChart,
}) => {
  const { t, formatAssetName, formatVault } = useI18n();
  const [activeTab, setActiveTab] = useState<'overview' | 'tools'>('overview');
  const [portfolio, setPortfolio] = useState<PortfolioSnapshot | null>(null);
  const [portal, setPortal] = useState<PortalPayload | null>(null);
  const [watchQuotes, setWatchQuotes] = useState<Quote[]>([]);
  const [fundingRates, setFundingRates] = useState<FundingRate[]>([]);
  const [loading, setLoading] = useState(true);

  const [moverMarket, setMoverMarket] = useState<'crypto' | 'stocks' | 'commodities'>('crypto');
  const [moverDir, setMoverDir] = useState<'popular' | 'gainers' | 'losers'>('popular');
  const [posFilter, setPosFilter] = useState<'all' | 'spot' | 'perp' | 'options'>('all');
  const [optionsModalOpen, setOptionsModalOpen] = useState<boolean>(false);

  // Trading Bot creator state
  const [botType, setBotType] = useState<'GRID' | 'DCA'>('GRID');
  const [botSymbol, setBotSymbol] = useState('BTCUSDT');
  const [botDirection, setBotDirection] = useState<'NEUTRAL' | 'LONG' | 'SHORT'>('NEUTRAL');
  const [botLeverage, setBotLeverage] = useState(10);
  const [botLower, setBotLower] = useState('');
  const [botUpper, setBotUpper] = useState('');
  const [botGrids, setBotGrids] = useState('20');
  const [botInvestment, setBotInvestment] = useState('5000');
  const [toolFeedback, setToolFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Smart Contract Vault deposit inputs
  const [vaultInputs, setVaultInputs] = useState<Record<string, string>>({});

  // 5-Day Equity Chart refs (mount once, update data smoothly without flicker)
  const equityChartRef = useRef<HTMLDivElement>(null);
  const chartApiRef = useRef<IChartApi | null>(null);
  const areaSeriesRef = useRef<ISeriesApi<'Area'> | null>(null);
  const baselineCreatedRef = useRef<boolean>(false);
  const hasFitEquityRef = useRef<boolean>(false);

  useEffect(() => {
    setWatchQuotes((prev) => prev.filter((q) => simWatchlist.includes(q.symbol)));
  }, [simWatchlist]);

  const loadDashboard = useCallback(async () => {
    try {
      const [pf, pData, wlq] = await Promise.all([
        fetchPortfolio(),
        fetchPortal(),
        simWatchlist.length ? fetchBatchQuotes(simWatchlist, false) : Promise.resolve([]),
      ]);
      setPortfolio(pf);
      setPortal(pData);
      setWatchQuotes(wlq);
    } catch {
      // ignore transient errors
    } finally {
      setLoading(false);
    }
  }, [simWatchlist]);

  useEffect(() => {
    loadDashboard();
    const timer = window.setInterval(loadDashboard, 5000);
    return () => window.clearInterval(timer);
  }, [loadDashboard]);

  // Live Binance Combined WebSocket so Sim Watchlist, Active Positions P&L/ROE%, and Total Equity tick live
  const heldCryptoKey = React.useMemo(() => {
    const syms = new Set<string>();
    for (const s of simWatchlist) {
      if (s.toUpperCase().endsWith('USDT')) syms.add(s.toUpperCase());
    }
    for (const p of portfolio?.positions ?? []) {
      if (p.symbol.toUpperCase().endsWith('USDT')) syms.add(p.symbol.toUpperCase());
    }
    for (const sp of portfolio?.spot_positions ?? []) {
      if (sp.symbol.toUpperCase().endsWith('USDT')) syms.add(sp.symbol.toUpperCase());
    }
    return Array.from(syms).sort().join(',');
  }, [simWatchlist, portfolio?.positions, portfolio?.spot_positions]);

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
    ];
    const extra = heldCryptoKey ? heldCryptoKey.split(',') : [];
    const allStreams = Array.from(new Set([...baseCrypto, ...extra]));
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

          setWatchQuotes((prev) =>
            prev.map((q) => (q.symbol === sym ? { ...q, price: last, change, change_pct: pct } : q)),
          );

          setPortal((prev) => {
            if (!prev) return prev;
            const patch = (list?: Quote[]) =>
              list?.map((q) =>
                q.symbol === sym ? { ...q, price: last, change, change_pct: pct } : q,
              );
            return {
              ...prev,
              crypto: {
                popular: patch(prev.crypto.popular),
                gainers: patch(prev.crypto.gainers) ?? prev.crypto.gainers,
                losers: patch(prev.crypto.losers) ?? prev.crypto.losers,
                all: patch(prev.crypto.all) ?? prev.crypto.all,
              },
            };
          });

          setPortfolio((prev) => {
            if (
              !prev ||
              (!prev.positions.some((p) => p.symbol === sym) &&
                !(prev.spot_positions ?? []).some((s) => s.symbol === sym))
            ) {
              return prev;
            }
            let perpUnrealized = 0;
            let usedMarginTotal = 0;
            const updatedPositions = prev.positions.map((p) => {
              const mark = p.symbol === sym ? last : p.last_price;
              const upnl =
                p.side === 'LONG'
                  ? (mark - p.entry_price) * p.quantity
                  : (p.entry_price - mark) * p.quantity;
              const roe = p.margin > 0 ? (upnl / p.margin) * 100 : 0;
              perpUnrealized += upnl;
              usedMarginTotal += p.margin;
              return p.symbol === sym
                ? {
                    ...p,
                    last_price: mark,
                    unrealized_pnl: Number(upnl.toFixed(2)),
                    unrealized_pnl_pct: Number(roe.toFixed(2)),
                    roe_pct: Number(roe.toFixed(2)),
                  }
                : p;
            });

            let spotVal = 0;
            let spotUnrealized = 0;
            const updatedSpots = (prev.spot_positions ?? []).map((s) => {
              const mark = s.symbol === sym ? last : s.last_price;
              const mv = mark * s.quantity;
              const upnl = (mark - s.avg_cost) * s.quantity;
              const pctUpnl = s.avg_cost > 0 ? ((mark - s.avg_cost) / s.avg_cost) * 100 : 0;
              spotVal += mv;
              spotUnrealized += upnl;
              return s.symbol === sym
                ? {
                    ...s,
                    last_price: mark,
                    market_value: Number(mv.toFixed(2)),
                    unrealized_pnl: Number(upnl.toFixed(2)),
                    unrealized_pnl_pct: Number(pctUpnl.toFixed(2)),
                  }
                : s;
            });

            const posEq = Math.max(0, usedMarginTotal + perpUnrealized);
            const optUnrealized = (prev.option_positions ?? []).reduce(
              (acc, op) => acc + op.unrealized_pnl,
              0,
            );
            const totalEq = Number(
              (
                prev.cash +
                prev.reserved_cash +
                spotVal +
                posEq +
                (prev.options_value ?? 0) +
                prev.bots_equity +
                prev.vault_equity
              ).toFixed(2),
            );
            const totalRet = Number((totalEq - prev.initial_cash).toFixed(2));
            const totalRetPct =
              prev.initial_cash > 0 ? Number(((totalRet / prev.initial_cash) * 100).toFixed(2)) : 0;
            return {
              ...prev,
              spot_positions: updatedSpots,
              spot_value: Number(spotVal.toFixed(2)),
              positions: updatedPositions,
              unrealized_pnl: Number((perpUnrealized + spotUnrealized + optUnrealized).toFixed(2)),
              total_equity: totalEq,
              total_return: totalRet,
              total_return_pct: totalRetPct,
            };
          });
        } catch {
          // ignore
        }
      };
    } catch {
      // ignore offline
    }

    return () => {
      active = false;
      if (ws) ws.close();
    };
  }, [heldCryptoKey]);

  useEffect(() => {
    if (activeTab !== 'tools') return;
    fetchFundingRates()
      .then(setFundingRates)
      .catch(() => {});
  }, [activeTab]);

  // Seed Grid Price Lower/Upper ONLY when botSymbol changes (never overwrite user edits on live WS portal ticks!)
  const lastSeededBotSymRef = useRef<string>('');
  useEffect(() => {
    if (!portal || lastSeededBotSymRef.current === botSymbol) return;
    const all = [
      ...portal.crypto.all,
      ...portal.stocks.all,
      ...(portal.commodities?.all ?? []),
    ];
    const match = all.find((x) => x.symbol === botSymbol);
    if (match && match.price > 0) {
      lastSeededBotSymRef.current = botSymbol;
      const dec = match.price < 1 ? 4 : 2;
      setBotLower((match.price * 0.9).toFixed(dec));
      setBotUpper((match.price * 1.1).toFixed(dec));
    }
  }, [botSymbol, portal]);

  // SimDashboard shortcuts: 'O' opens Options Chain, 'Esc' steps back from Tools tab -> Overview
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasOpenDialog()) return;
      if (e.key === 'Escape' && activeTab === 'tools' && !isEditableTarget(e.target)) {
        e.preventDefault();
        e.stopPropagation();
        setActiveTab('overview');
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target) && e.key.toLowerCase() === 'o') {
        e.preventDefault();
        setOptionsModalOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [activeTab]);

  // 1. Mount 5-Day Account Equity Chart ONCE per overview view
  useEffect(() => {
    if (activeTab !== 'overview') return;
    const el = equityChartRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#080b10' },
        textColor: '#848e9c',
        fontFamily: 'JetBrains Mono, SF Mono, monospace',
        fontSize: 10,
      },
      grid: {
        vertLines: { color: '#11161f' },
        horzLines: { color: '#11161f' },
      },
      rightPriceScale: {
        borderColor: '#1a202c',
        scaleMargins: { top: 0.14, bottom: 0.14 },
      },
      localization: {
        timeFormatter: (time: unknown) =>
          typeof time === 'number' ? formatChartDateTime(time) : String(time),
      },
      timeScale: {
        borderColor: '#1a202c',
        timeVisible: true,
        tickMarkFormatter: (time: unknown, tickMarkType: number) =>
          typeof time === 'number' ? formatChartTickMark(time, tickMarkType) : String(time),
      },
    });

    const area = chart.addAreaSeries({
      lineColor: '#16c784',
      topColor: 'rgba(22, 199, 132, 0.28)',
      bottomColor: 'rgba(8, 11, 16, 0.0)',
      lineWidth: 2,
      priceFormat: {
        type: 'custom',
        formatter: (v: number) => `$${v.toLocaleString('en-US', { maximumFractionDigits: 0 })}`,
      },
    });

    chartApiRef.current = chart;
    areaSeriesRef.current = area;
    baselineCreatedRef.current = false;
    hasFitEquityRef.current = false;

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
      chartApiRef.current = null;
      areaSeriesRef.current = null;
    };
  }, [activeTab]);

  // 2. Smoothly update 5-Day Equity Curve data in-place
  useEffect(() => {
    if (activeTab !== 'overview') return;
    const area = areaSeriesRef.current;
    const chart = chartApiRef.current;
    if (!area || !chart || !portfolio?.equity_history?.length) return;

    const isUp = portfolio.total_equity >= portfolio.initial_cash;
    area.applyOptions({
      lineColor: isUp ? '#16c784' : '#ea3943',
      topColor: isUp ? 'rgba(22, 199, 132, 0.28)' : 'rgba(234, 57, 67, 0.28)',
    });

    const sorted = [...portfolio.equity_history].sort((a, b) => a.time - b.time);
    const dedup = new Map<number, number>();
    for (const pt of sorted) {
      dedup.set(pt.time, pt.equity);
    }
    const seriesData = Array.from(dedup.entries()).map(([tVal, val]) => ({
      time: tVal as UTCTimestamp,
      value: val,
    }));

    area.setData(seriesData);

    if (!baselineCreatedRef.current) {
      area.createPriceLine({
        price: portfolio.initial_cash,
        color: '#4b5563',
        lineWidth: 1,
        lineStyle: LineStyle.Dashed,
        axisLabelVisible: true,
        title: t('baseline200k'),
      });
      baselineCreatedRef.current = true;
    }

    if (!hasFitEquityRef.current) {
      chart.timeScale().fitContent();
      hasFitEquityRef.current = true;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, portfolio?.equity_history, portfolio?.total_equity, portfolio?.initial_cash]);

  const handleClosePosition = async (posId: number, symbol: string) => {
    try {
      await closePosition(posId, symbol, 1.0);
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const handleCloseOption = async (posId: number, underlying: string) => {
    try {
      await closeOptionPosition(posId, underlying, 1.0);
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const handleSellSpot = async (symbol: string, quantity: number) => {
    try {
      await placeOrder({
        symbol,
        market_type: 'SPOT',
        side: 'SELL',
        order_type: 'MARKET',
        quantity,
      });
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const handleReset = async () => {
    if (!window.confirm(t('confirmResetSim'))) return;
    try {
      await resetAccount();
      loadDashboard();
    } catch {
      // ignore
    }
  };

  const handleCreateBot = async (e: React.FormEvent) => {
    e.preventDefault();
    setToolFeedback(null);
    try {
      await createTradingBot({
        bot_type: botType,
        symbol: botSymbol,
        direction: botType === 'DCA' ? 'LONG' : botDirection,
        leverage: botType === 'DCA' ? 1 : botLeverage,
        lower_price: botType === 'GRID' ? Number(botLower) : 0,
        upper_price: botType === 'GRID' ? Number(botUpper) : 0,
        grid_count: botType === 'GRID' ? Number(botGrids) : 0,
        investment: Number(botInvestment),
      });
      setToolFeedback({
        ok: true,
        msg: `${t('botStartedMsg')} ${botSymbol} (${botType})`,
      });
      loadDashboard();
    } catch (err) {
      setToolFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    }
  };

  const handleStopBot = async (botId: number, symbol: string) => {
    try {
      await stopTradingBot(botId, symbol);
      setToolFeedback({ ok: true, msg: `${t('botStoppedMsg')} #${botId}` });
      loadDashboard();
    } catch (err) {
      setToolFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    }
  };

  const handleVaultDeposit = async (poolId: string) => {
    setToolFeedback(null);
    const amt = Number(vaultInputs[poolId] || 5000);
    try {
      await depositVault(poolId, amt);
      setToolFeedback({ ok: true, msg: `${t('vaultDepositedMsg')} ${formatCurrency(amt)}` });
      setVaultInputs((prev) => ({ ...prev, [poolId]: '' }));
      loadDashboard();
    } catch (err) {
      setToolFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    }
  };

  const handleVaultRedeem = async (poolId: string) => {
    setToolFeedback(null);
    try {
      await redeemVault(poolId);
      setToolFeedback({ ok: true, msg: t('vaultRedeemedMsg') });
      loadDashboard();
    } catch (err) {
      setToolFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    }
  };

  const equityUp = (portfolio?.total_return ?? 0) >= 0;
  const histVals = (portfolio?.equity_history ?? []).map((h) => h.equity);
  const fiveDayHigh = histVals.length ? Math.max(...histVals) : portfolio?.total_equity ?? 200000;
  const fiveDayLow = histVals.length ? Math.min(...histVals) : portfolio?.total_equity ?? 200000;

  const moverList =
    moverMarket === 'crypto'
      ? moverDir === 'popular'
        ? portal?.crypto.popular ?? portal?.crypto.all ?? []
        : moverDir === 'gainers'
          ? portal?.crypto.gainers ?? []
          : portal?.crypto.losers ?? []
      : moverMarket === 'stocks'
        ? moverDir === 'popular'
          ? portal?.stocks.popular ?? portal?.stocks.all ?? []
          : moverDir === 'gainers'
            ? portal?.stocks.gainers ?? []
            : portal?.stocks.losers ?? []
        : moverDir === 'popular'
          ? portal?.commodities?.popular ?? portal?.commodities?.all ?? []
          : moverDir === 'gainers'
            ? portal?.commodities?.gainers ?? []
            : portal?.commodities?.losers ?? [];

  return (
    <div className="gerrards-aurora-canvas min-h-screen w-full text-[#eef2f8]">
      {/* 1. Floating Translucent Liquid Header Bar */}
      <header className="liquid-header sticky top-0 z-30">
        <div className="mx-auto flex h-16 max-w-[1540px] items-center justify-between gap-4 px-5">
          <div className="flex items-center gap-3 shrink-0">
            <div className="liquid-pill-emerald flex items-center gap-2 rounded-2xl px-3 py-1.5">
              <Wallet className="h-4 w-4 text-[#34e3a0]" />
              <div className="leading-none">
                <div className="font-display text-xs font-semibold text-[#5bf4bb]">{t('simCenterTitle')}</div>
                <div className="font-mono text-[9px] text-[#95a4ba]">SPOT · PERP · OPTIONS</div>
              </div>
            </div>

            <nav className="flex items-center rounded-full border border-white/[0.08] bg-white/[0.03] p-0.5 backdrop-blur-md">
              <button
                type="button"
                onClick={() => setActiveTab('overview')}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'overview'
                    ? 'bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                    : 'text-[#8f9eb4] hover:text-white'
                }`}
              >
                <Briefcase className="h-3.5 w-3.5 text-[#34e3a0]" />
                <span>{t('tabAssetOverview')}</span>
              </button>
              <button
                type="button"
                onClick={() => setOptionsModalOpen(true)}
                className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold text-sky-300 transition-colors hover:bg-white/[0.08] hover:text-white"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{t('optionsChainNav')}</span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('tools')}
                className={`flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors ${
                  activeTab === 'tools'
                    ? 'bg-white/[0.12] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]'
                    : 'text-[#8f9eb4] hover:text-white'
                }`}
              >
                <Bot className="h-3.5 w-3.5 text-amber-300" />
                <span>{t('tabSmartTools')}</span>
              </button>
            </nav>
          </div>

          <div className="flex-1 flex justify-center">
            <SearchBar
              watchlist={simWatchlist}
              onToggleWatchlist={onToggleSimWatchlist}
              onSelectSymbol={onSelectSymbol}
              placeholder={t('searchSimPlaceholder')}
            />
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:flex h-8 items-center gap-2 rounded-full border border-white/[0.09] bg-white/[0.04] px-3.5 font-mono text-xs tabular-nums">
              <span className="text-[10px] text-[#8896aa]">{t('availableCash')}</span>
              <span className="font-bold text-[#34e3a0]">{formatCurrency(portfolio?.cash)}</span>
            </div>

            <button
              type="button"
              onClick={onOpenMultiChart}
              className="liquid-pill hidden sm:flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-[#cfd9e8] hover:text-white"
            >
              <LayoutGrid className="h-3.5 w-3.5 text-[#34e3a0]" />
              <span>{t('multiChart')}</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              title={t('reset200k')}
              className="liquid-pill flex h-8 items-center gap-1.5 rounded-full px-3 text-xs text-[#b5c2d4] hover:border-amber-400/50 hover:text-amber-300"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span className="hidden md:inline">{t('reset200k')}</span>
            </button>

            <LanguageSwitcher />

            <button
              type="button"
              onClick={onExitSim}
              className="flex h-8 items-center gap-1.5 rounded-full border border-[#ea3943]/45 bg-[#ea3943]/15 px-3 text-xs font-semibold text-[#ff7b83] transition-colors hover:bg-[#ea3943] hover:text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>{t('exitSim')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* ==================== TAB 1: ACCOUNT OVERVIEW ==================== */}
      {activeTab === 'overview' ? (
        <main className="mx-auto max-w-[1540px] space-y-5 px-5 py-6">
          {/* CENTER HERO: LARGE TOTAL EQUITY + REMAINING BALANCE + 5-DAY EQUITY CURVE */}
          <section className="liquid-glass overflow-hidden rounded-3xl">
            <div className="grid grid-cols-1 gap-5 border-b border-white/[0.07] p-6 lg:grid-cols-12 lg:items-end">
              <div className="lg:col-span-5 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-[#8f9eb4]">
                    {t('totalAccountEquity')}
                  </span>
                  <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2.5 py-0.5 font-mono text-[10px] text-[#b3c0d4]">
                    {t('initial200k')}
                  </span>
                </div>

                <div className="flex flex-wrap items-baseline gap-3 tabular-nums">
                  <span className="font-display text-4xl sm:text-5xl font-semibold tracking-tight text-metallic">
                    {formatCurrency(portfolio?.total_equity ?? 200000)}
                  </span>
                  <span
                    className={`inline-flex items-center gap-0.5 rounded-md px-2.5 py-1 text-sm font-bold ${
                      equityUp
                        ? 'bg-[#16c784]/15 text-[#16c784]'
                        : 'bg-[#ea3943]/15 text-[#ea3943]'
                    }`}
                  >
                    {equityUp ? (
                      <ArrowUpRight className="h-4 w-4" />
                    ) : (
                      <ArrowDownRight className="h-4 w-4" />
                    )}
                    {equityUp ? '+' : ''}
                    {formatCurrency(portfolio?.total_return ?? 0)} (
                    {formatPct(portfolio?.total_return_pct ?? 0)})
                  </span>
                </div>
              </div>

              <div className="lg:col-span-7 grid grid-cols-2 gap-3 sm:grid-cols-4 font-mono tabular-nums">
                <div className="rounded-lg border border-[#16c784]/30 bg-[#16c784]/[0.06] p-3">
                  <div className="text-[11px] text-[#8be9c2]">{t('remainingCashCard')}</div>
                  <div className="mt-1 text-lg font-bold text-white">
                    {formatCurrency(portfolio?.cash ?? 200000)}
                  </div>
                </div>

                <div className="rounded-lg border border-[#1a212e] bg-[#0c1017] p-3">
                  <div className="text-[11px] text-[#7c8798]">{t('spotAndMarginCard')}</div>
                  <div className="mt-1 text-base font-bold text-[#d6dde6]">
                    {formatCurrency(portfolio?.spot_value ?? 0)}{' '}
                    <span className="text-xs font-normal text-[#7c8798]">
                      / {formatCurrency(portfolio?.used_margin ?? 0)}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-[#1a212e] bg-[#0c1017] p-3">
                  <div className="text-[11px] text-[#7c8798]">{t('openPnlCard')}</div>
                  <div
                    className={`mt-1 text-lg font-bold ${
                      (portfolio?.unrealized_pnl ?? 0) >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                    }`}
                  >
                    {(portfolio?.unrealized_pnl ?? 0) >= 0 ? '+' : ''}
                    {formatCurrency(portfolio?.unrealized_pnl ?? 0)}
                  </div>
                </div>

                <div className="rounded-lg border border-[#1a212e] bg-[#0c1017] p-3">
                  <div className="text-[11px] text-[#7c8798]">{t('botsVaultsCard')}</div>
                  <div className="mt-1 text-lg font-bold text-amber-400">
                    {formatCurrency((portfolio?.bots_equity ?? 0) + (portfolio?.vault_equity ?? 0))}
                  </div>
                </div>
              </div>
            </div>

            {/* 5-Day Account Equity Curve */}
            <div className="p-4">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#16c784]" />
                  <span className="text-xs font-bold text-white">{t('equityCurveTitle')}</span>
                  <span className="rounded bg-[#131823] px-2 py-0.5 font-mono text-[10px] text-[#7c8798]">
                    {t('equityCurveBadge')}
                  </span>
                </div>
                <div className="flex items-center gap-4 font-mono text-[11px] tabular-nums">
                  <span className="text-[#7c8798]">
                    {t('high5d')}{' '}
                    <span className="font-semibold text-[#16c784]">{formatCurrency(fiveDayHigh)}</span>
                  </span>
                  <span className="text-[#7c8798]">
                    {t('low5d')}{' '}
                    <span className="font-semibold text-[#ea3943]">{formatCurrency(fiveDayLow)}</span>
                  </span>
                  <button
                    type="button"
                    onClick={loadDashboard}
                    className="text-[#7c8798] hover:text-white"
                    title={t('refresh')}
                  >
                    <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#16c784]' : ''}`} />
                  </button>
                </div>
              </div>
              <div ref={equityChartRef} className="h-[220px] w-full" />
            </div>
          </section>

          {/* BOTTOM ROW: [1. Watchlist (Leftmost)] | [2. Positions (Second)] | [3. Markets (Right)] */}
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* COLUMN 1 (Leftmost): Simulation Watchlist */}
            <div className="lg:col-span-3 flex flex-col overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
              <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Star className="h-4 w-4 fill-amber-400 text-amber-400" />
                  <div>
                    <h3 className="text-sm font-bold text-white">{t('simWatchlistTitle')}</h3>
                    <p className="text-[10px] text-[#6b7688]">{t('simWatchlistSub')}</p>
                  </div>
                </div>
                <span className="rounded bg-[#151b26] px-2 py-0.5 font-mono text-[10px] text-[#9aa5b5]">
                  {simWatchlist.length}
                </span>
              </div>

              <div className="max-h-[430px] flex-1 overflow-y-auto divide-y divide-[#131822]">
                {simWatchlist.length === 0 ? (
                  <div className="px-4 py-10 text-center text-xs text-[#6b7688]">
                    {t('simWatchlistEmpty')}
                  </div>
                ) : (
                  watchQuotes.map((q) => {
                    const up = q.change_pct >= 0;
                    return (
                      <div
                        key={q.symbol}
                        onClick={() => onSelectSymbol(q.symbol)}
                        className="group flex cursor-pointer items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-[#111722]"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              onToggleSimWatchlist(q.symbol);
                            }}
                            title={t('removeWatchlist')}
                            className="text-amber-400/80 hover:text-amber-400"
                          >
                            <Star className="h-3.5 w-3.5 fill-amber-400" />
                          </button>
                          <div className="min-w-0">
                            <div className="font-mono text-xs font-bold text-white group-hover:text-[#16c784]">
                              {q.symbol}
                            </div>
                            <div className="truncate text-[10px] text-[#6b7688] max-w-[110px]">
                              {formatAssetName(q)}
                            </div>
                          </div>
                        </div>

                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-xs font-semibold text-white">
                            ${formatPrice(q.price)}
                          </div>
                          <div
                            className={`text-[11px] font-bold ${
                              up ? 'text-[#16c784]' : 'text-[#ea3943]'
                            }`}
                          >
                            {formatPct(q.change_pct)}
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* COLUMN 2 (Second from Left): Unified Spot + Perpetual Positions */}
            <div className="lg:col-span-5 flex flex-col overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Briefcase className="h-4 w-4 text-[#16c784]" />
                  <div>
                    <h3 className="text-sm font-bold text-white">{t('positionsColTitle')}</h3>
                    <p className="text-[10px] text-[#6b7688]">{t('positionsColSub')}</p>
                  </div>
                </div>
                <div className="flex items-center rounded border border-[#1f2633] bg-[#080b10] p-0.5 text-[10px]">
                  {(
                    [
                      [
                        'all',
                        `${t('filterAll')} (${(portfolio?.spot_positions?.length ?? 0) + (portfolio?.positions.length ?? 0) + (portfolio?.option_positions?.length ?? 0)})`,
                      ],
                      ['spot', `${t('filterSpot')} (${portfolio?.spot_positions?.length ?? 0})`],
                      ['perp', `${t('filterPerp')} (${portfolio?.positions.length ?? 0})`],
                      ['options', `${t('filterOptions')} (${portfolio?.option_positions?.length ?? 0})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPosFilter(key)}
                      className={`rounded px-2 py-0.5 font-semibold ${
                        posFilter === key ? 'bg-[#171f2c] text-white' : 'text-[#7c8798]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[430px] flex-1 overflow-y-auto divide-y divide-[#131822]">
                {!(
                  portfolio?.spot_positions?.length ||
                  portfolio?.positions.length ||
                  portfolio?.option_positions?.length
                ) ? (
                  <div className="flex flex-col items-center justify-center gap-2 px-6 py-14 text-center">
                    <Briefcase className="h-7 w-7 text-[#343f54]" />
                    <p className="text-xs font-medium text-[#9aa5b5]">{t('noPositionsSim')}</p>
                    <p className="text-[11px] text-[#5e6a7c]">{t('noPositionsSimHint')}</p>
                  </div>
                ) : (
                  <>
                    {/* Spot Holdings */}
                    {(posFilter === 'all' || posFilter === 'spot') &&
                      (portfolio?.spot_positions ?? []).map((sp) => {
                        const pnlUp = sp.unrealized_pnl >= 0;
                        return (
                          <div
                            key={`spot-${sp.symbol}`}
                            className="p-3.5 transition-colors hover:bg-[#0f141e]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(sp.symbol)}
                                className="flex items-center gap-2 text-left"
                              >
                                <span className="rounded bg-[#16c784]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#16c784]">
                                  {t('spotBadge')} 1x
                                </span>
                                <span className="font-mono text-sm font-bold text-white hover:text-[#16c784]">
                                  {sp.symbol}
                                </span>
                              </button>

                              <div className="flex items-center gap-2">
                                <div
                                  className={`font-mono text-xs font-bold tabular-nums ${
                                    pnlUp ? 'text-[#16c784]' : 'text-[#ea3943]'
                                  }`}
                                >
                                  {pnlUp ? '+' : ''}
                                  {formatCurrency(sp.unrealized_pnl)} ({formatPct(sp.unrealized_pnl_pct)})
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleSellSpot(sp.symbol, sp.quantity)}
                                  className="rounded border border-[#ea3943]/40 bg-[#ea3943]/15 px-2 py-1 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                >
                                  {t('sellBtn')}
                                </button>
                              </div>
                            </div>

                            <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[10px] tabular-nums">
                              <div>
                                <div className="text-[#5e6a7c]">{t('colAvgCost')}</div>
                                <div className="text-[#d6dde6]">${formatPrice(sp.avg_cost)}</div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('colMarkPrice')}</div>
                                <div className="text-white">${formatPrice(sp.last_price)}</div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('colHeldQty')}</div>
                                <div className="text-[#d6dde6]">{sp.quantity}</div>
                              </div>
                              <div className="text-right">
                                <div className="text-[#5e6a7c]">{t('colMarketVal')}</div>
                                <div className="font-semibold text-white">
                                  {formatCurrency(sp.market_value)}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                    {/* Perpetual Futures Positions */}
                    {(posFilter === 'all' || posFilter === 'perp') &&
                      (portfolio?.positions ?? []).map((pos) => {
                        const isLong = pos.side === 'LONG';
                        const pnlUp = pos.unrealized_pnl >= 0;
                        return (
                          <div
                            key={`perp-${pos.id}`}
                            className="p-3.5 transition-colors hover:bg-[#0f141e]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(pos.symbol)}
                                className="flex items-center gap-2 text-left"
                              >
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    isLong
                                      ? 'bg-[#16c784]/20 text-[#16c784]'
                                      : 'bg-[#ea3943]/20 text-[#ea3943]'
                                  }`}
                                >
                                  {isLong ? t('longBadge') : t('shortBadge')} {pos.leverage}x
                                </span>
                                <span className="font-mono text-sm font-bold text-white hover:text-[#16c784]">
                                  {pos.symbol}
                                </span>
                                <span className="rounded bg-[#151b26] px-1.5 py-0.5 text-[10px] text-[#848e9c]">
                                  {pos.margin_mode === 'ISOLATED' ? t('isolatedMode') : t('crossMode')}
                                </span>
                              </button>

                              <div className="flex items-center gap-2">
                                <div className="text-right font-mono tabular-nums">
                                  <div
                                    className={`text-xs font-bold ${
                                      pnlUp ? 'text-[#16c784]' : 'text-[#ea3943]'
                                    }`}
                                  >
                                    {pnlUp ? '+' : ''}
                                    {formatCurrency(pos.unrealized_pnl)} ({formatPct(pos.roe_pct)})
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleClosePosition(pos.id, pos.symbol)}
                                  className="rounded border border-[#ea3943]/40 bg-[#ea3943]/15 px-2 py-1 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                >
                                  {t('closeBtn')}
                                </button>
                              </div>
                            </div>

                            <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[10px] tabular-nums">
                              <div>
                                <div className="text-[#5e6a7c]">{t('colEntryPrice')}</div>
                                <div className="text-[#d6dde6]">${formatPrice(pos.entry_price)}</div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('colMarkPrice')}</div>
                                <div className="text-white">${formatPrice(pos.last_price)}</div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('colMargin')}</div>
                                <div className="text-[#d6dde6]">
                                  {formatCurrency(pos.margin)} ({pos.quantity})
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[#5e6a7c]">{t('colLiqPrice')}</div>
                                <div className="font-semibold text-amber-400">
                                  ${formatPrice(pos.liquidation_price)}
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}

                    {/* Options Positions (Calls & Puts) */}
                    {(posFilter === 'all' || posFilter === 'options') &&
                      (portfolio?.option_positions ?? []).map((opt) => {
                        const pnlUp = opt.unrealized_pnl >= 0;
                        return (
                          <div
                            key={`opt-${opt.id}`}
                            className="p-3.5 transition-colors hover:bg-[#0f141e]"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                onClick={() => onSelectSymbol(opt.underlying)}
                                className="flex items-center gap-2 text-left"
                              >
                                <span
                                  className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                    opt.side === 'LONG'
                                      ? 'bg-sky-500/20 text-sky-300'
                                      : 'bg-[#ea3943]/20 text-[#ea3943]'
                                  }`}
                                >
                                  {opt.side === 'LONG' ? t('longBadge') : t('shortBadge')}{' '}
                                  {opt.option_type}
                                </span>
                                <span className="font-mono text-xs font-bold text-white hover:text-[#16c784]">
                                  {opt.contract_symbol}
                                </span>
                              </button>

                              <div className="flex items-center gap-2">
                                <div
                                  className={`font-mono text-xs font-bold tabular-nums ${
                                    pnlUp ? 'text-[#16c784]' : 'text-[#ea3943]'
                                  }`}
                                >
                                  {pnlUp ? '+' : ''}
                                  {formatCurrency(opt.unrealized_pnl)} ({formatPct(opt.roi_pct)})
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleCloseOption(opt.id, opt.underlying)}
                                  className="rounded border border-[#ea3943]/40 bg-[#ea3943]/15 px-2 py-1 text-[10px] font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                                >
                                  {t('closeBtn')}
                                </button>
                              </div>
                            </div>

                            <div className="mt-2 grid grid-cols-4 gap-2 font-mono text-[10px] tabular-nums">
                              <div>
                                <div className="text-[#5e6a7c]">{t('optColEntryMark')}</div>
                                <div className="text-[#d6dde6]">
                                  ${formatPrice(opt.entry_price)} /{' '}
                                  <span className="text-white">${formatPrice(opt.mark_price)}</span>
                                </div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('optContractsLabel')}</div>
                                <div className="text-white">
                                  {opt.contracts}
                                  {opt.multiplier > 1 ? ` ×${opt.multiplier}` : ''}
                                </div>
                              </div>
                              <div>
                                <div className="text-[#5e6a7c]">{t('optColGreeks')}</div>
                                <div className="text-[#d6dde6]">
                                  Δ {opt.delta.toFixed(2)} · Θ {opt.theta.toFixed(2)}
                                </div>
                              </div>
                              <div className="text-right">
                                <div className="text-[#5e6a7c]">{t('optColDte')}</div>
                                <div className="font-semibold text-amber-400">
                                  {opt.dte_days}d ({opt.expiry_date.slice(5)})
                                </div>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                  </>
                )}
              </div>
            </div>

            {/* COLUMN 3 (Right): Markets Board (NO visible 1-2-3 rank numbers) */}
            <div className="lg:col-span-4 flex flex-col overflow-hidden rounded-xl border border-[#1c222e] bg-[#090c12]">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setMoverMarket('crypto')}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold ${
                      moverMarket === 'crypto'
                        ? 'bg-amber-500/15 text-amber-400'
                        : 'text-[#7c8798] hover:text-white'
                    }`}
                  >
                    <Coins className="h-3 w-3" />
                    <span>{t('marketCrypto')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoverMarket('stocks')}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold ${
                      moverMarket === 'stocks'
                        ? 'bg-sky-500/15 text-sky-400'
                        : 'text-[#7c8798] hover:text-white'
                    }`}
                  >
                    <TrendingUp className="h-3 w-3" />
                    <span>{t('marketStocks')}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoverMarket('commodities')}
                    className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold ${
                      moverMarket === 'commodities'
                        ? 'bg-emerald-500/15 text-emerald-400'
                        : 'text-[#7c8798] hover:text-white'
                    }`}
                  >
                    <Flame className="h-3 w-3" />
                    <span>{t('marketCommodities')}</span>
                  </button>
                </div>

                <div className="flex items-center rounded border border-[#1f2633] bg-[#080b10] p-0.5 text-[10px]">
                  <button
                    type="button"
                    onClick={() => setMoverDir('popular')}
                    className={`rounded px-2 py-0.5 font-semibold ${
                      moverDir === 'popular' ? 'bg-[#171f2c] text-white' : 'text-[#7c8798]'
                    }`}
                  >
                    {t('tabFeatured')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoverDir('gainers')}
                    className={`rounded px-2 py-0.5 font-semibold ${
                      moverDir === 'gainers' ? 'bg-[#16c784]/20 text-[#16c784]' : 'text-[#7c8798]'
                    }`}
                  >
                    {t('tabGainers')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMoverDir('losers')}
                    className={`rounded px-2 py-0.5 font-semibold ${
                      moverDir === 'losers' ? 'bg-[#ea3943]/20 text-[#ea3943]' : 'text-[#7c8798]'
                    }`}
                  >
                    {t('tabLosers')}
                  </button>
                </div>
              </div>

              <div className="max-h-[430px] flex-1 overflow-y-auto divide-y divide-[#131822]">
                {moverList.map((item) => {
                  const up = item.change_pct >= 0;
                  const starred = simWatchlist.includes(item.symbol);
                  return (
                    <div
                      key={item.symbol}
                      onClick={() => onSelectSymbol(item.symbol)}
                      className="group flex cursor-pointer items-center justify-between px-3.5 py-2.5 transition-colors hover:bg-[#111722]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onToggleSimWatchlist(item.symbol);
                          }}
                          title={starred ? t('removeWatchlist') : t('addWatchlist')}
                          className="text-[#4a5464] hover:text-amber-400"
                        >
                          <Star
                            className={`h-3.5 w-3.5 ${starred ? 'fill-amber-400 text-amber-400' : ''}`}
                          />
                        </button>
                        <div className="min-w-0">
                          <div className="font-mono text-xs font-bold text-white group-hover:text-[#16c784]">
                            {item.symbol}
                          </div>
                          <div className="truncate text-[10px] text-[#6b7688] max-w-[130px]">
                            {formatAssetName(item)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
                        <span className="text-xs font-semibold text-white">
                          ${formatPrice(item.price)}
                        </span>
                        <span
                          className={`min-w-[66px] rounded px-1.5 py-0.5 text-right text-[11px] font-bold ${
                            up
                              ? 'bg-[#16c784]/15 text-[#16c784]'
                              : 'bg-[#ea3943]/15 text-[#ea3943]'
                          }`}
                        >
                          {formatPct(item.change_pct)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </section>
        </main>
      ) : (
        /* ==================== TAB 2: SMART CONTRACTS & TRADING BOTS ==================== */
        <main className="mx-auto max-w-[1540px] space-y-6 px-5 py-6">
          {toolFeedback && (
            <div
              className={`rounded-lg border px-4 py-2.5 text-xs font-medium ${
                toolFeedback.ok
                  ? 'border-[#16c784]/40 bg-[#16c784]/10 text-[#16c784]'
                  : 'border-[#ea3943]/40 bg-[#ea3943]/10 text-[#ea3943]'
              }`}
            >
              {toolFeedback.msg}
            </div>
          )}

          {/* SECTION 1: GRID & DCA TRADING BOTS */}
          <section className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <form
              onSubmit={handleCreateBot}
              className="lg:col-span-5 rounded-xl border border-[#1d2534] bg-[#090c12] p-5 space-y-4"
            >
              <div className="flex items-center justify-between border-b border-[#191f2a] pb-3">
                <div className="flex items-center gap-2">
                  <Bot className="h-4 w-4 text-[#16c784]" />
                  <div>
                    <h2 className="text-sm font-bold text-white">{t('botsTitle')}</h2>
                    <p className="text-[11px] text-[#6b7688]">{t('botsDesc')}</p>
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#8be9c2] tabular-nums">
                  {t('availableCash')} {formatCurrency(portfolio?.cash)}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1.5 rounded-md bg-[#0e131b] p-1 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setBotType('GRID')}
                  className={`rounded py-1.5 ${
                    botType === 'GRID' ? 'bg-[#16c784] text-[#04110b]' : 'text-[#848e9c]'
                  }`}
                >
                  {t('gridBotTab')}
                </button>
                <button
                  type="button"
                  onClick={() => setBotType('DCA')}
                  className={`rounded py-1.5 ${
                    botType === 'DCA' ? 'bg-[#16c784] text-[#04110b]' : 'text-[#848e9c]'
                  }`}
                >
                  {t('dcaBotTab')}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#7c8798]">{t('botAssetLabel')}</span>
                  <select
                    value={botSymbol}
                    onChange={(e) => setBotSymbol(e.target.value)}
                    className="w-full rounded border border-[#242c3b] bg-[#0d1118] px-2.5 py-2 font-mono text-xs text-white focus:border-[#16c784] focus:outline-none"
                  >
                    {[
                      'BTCUSDT',
                      'ETHUSDT',
                      'SOLUSDT',
                      'BNBUSDT',
                      'XRPUSDT',
                      'NVDA',
                      'MU',
                      'TSLA',
                      'GOOGL',
                      'AAPL',
                      'XAUUSD',
                      'XBRUSD',
                      'XTIUSD',
                      'XAGUSD',
                      'XNGUSD',
                    ].map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[#7c8798]">{t('botInvestmentLabel')}</span>
                  <input
                    type="number"
                    min="100"
                    step="100"
                    value={botInvestment}
                    onChange={(e) => setBotInvestment(e.target.value)}
                    className="w-full rounded border border-[#242c3b] bg-[#0d1118] px-2.5 py-2 font-mono text-xs text-white focus:border-[#16c784] focus:outline-none"
                  />
                </label>
              </div>

              {botType === 'GRID' && (
                <>
                  <div className="grid grid-cols-3 gap-1.5 text-[11px] font-semibold">
                    {(
                      [
                        ['NEUTRAL', t('gridNeutral')],
                        ['LONG', t('gridLong')],
                        ['SHORT', t('gridShort')],
                      ] as const
                    ).map(([dir, label]) => (
                      <button
                        key={dir}
                        type="button"
                        onClick={() => setBotDirection(dir)}
                        className={`rounded border py-1.5 ${
                          botDirection === dir
                            ? 'border-[#16c784]/60 bg-[#16c784]/15 text-[#16c784]'
                            : 'border-[#1f2633] bg-[#0d1118] text-[#848e9c]'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-xs">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#7c8798]">{t('lowerPriceLabel')}</span>
                      <input
                        type="number"
                        step="any"
                        value={botLower}
                        onChange={(e) => setBotLower(e.target.value)}
                        className="w-full rounded border border-[#242c3b] bg-[#0d1118] px-2 py-1.5 font-mono text-white focus:border-[#16c784] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#7c8798]">{t('upperPriceLabel')}</span>
                      <input
                        type="number"
                        step="any"
                        value={botUpper}
                        onChange={(e) => setBotUpper(e.target.value)}
                        className="w-full rounded border border-[#242c3b] bg-[#0d1118] px-2 py-1.5 font-mono text-white focus:border-[#16c784] focus:outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[11px] text-[#7c8798]">{t('gridCountLabel')}</span>
                      <input
                        type="number"
                        min="2"
                        max="100"
                        value={botGrids}
                        onChange={(e) => setBotGrids(e.target.value)}
                        className="w-full rounded border border-[#242c3b] bg-[#0d1118] px-2 py-1.5 font-mono text-white focus:border-[#16c784] focus:outline-none"
                      />
                    </label>
                  </div>

                  <div>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="text-[#7c8798]">{t('gridLevLabel')}</span>
                      <span className="font-mono font-bold text-[#16c784]">{botLeverage}x</span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={50}
                      value={botLeverage}
                      onChange={(e) => setBotLeverage(Number(e.target.value))}
                      className="w-full accent-[#16c784]"
                    />
                  </div>
                </>
              )}

              <button
                type="submit"
                className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#16c784] py-2.5 text-xs font-bold text-[#04110b] hover:bg-[#19dc92]"
              >
                <Play className="h-3.5 w-3.5 fill-current" />
                <span>{botType === 'GRID' ? t('launchGridBtn') : t('launchDcaBtn')}</span>
              </button>
            </form>

            {/* Running & Historical Bots Table */}
            <div className="lg:col-span-7 flex flex-col overflow-hidden rounded-xl border border-[#1d2534] bg-[#090c12]">
              <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-4 py-3">
                <div className="flex items-center gap-2">
                  <Cpu className="h-4 w-4 text-sky-400" />
                  <h3 className="text-sm font-bold text-white">{t('activeBotsTitle')}</h3>
                </div>
                <span className="font-mono text-[11px] text-[#7c8798]">
                  {portfolio?.bots.length ?? 0} {t('botsCountSuffix')}
                </span>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-[#131822]">
                {!portfolio?.bots.length ? (
                  <div className="py-16 text-center text-xs text-[#6b7688]">
                    {t('noBotsEmpty')}
                  </div>
                ) : (
                  portfolio.bots.map((b) => {
                    const up = b.live_pnl >= 0;
                    return (
                      <div key={b.id} className="flex flex-wrap items-center justify-between gap-3 p-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-bold text-white">{b.symbol}</span>
                            <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-400">
                              {b.bot_type === 'GRID' ? `GRID ${b.grid_count}` : 'DCA'}
                            </span>
                            <span className="rounded bg-[#171f2c] px-1.5 py-0.5 font-mono text-[10px] text-[#c3ccd8]">
                              {b.direction} {b.leverage}x
                            </span>
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                b.status === 'RUNNING'
                                  ? 'bg-[#16c784]/15 text-[#16c784]'
                                  : 'bg-[#1c222e] text-[#7c8798]'
                              }`}
                            >
                              {b.status === 'RUNNING' ? t('statusRunning') : t('statusStopped')}
                            </span>
                          </div>
                          <div className="font-mono text-[11px] text-[#7c8798] tabular-nums">
                            {t('investedLabel')} {formatCurrency(b.investment)} · {t('startPriceLabel')} $
                            {formatPrice(b.entry_price)}
                            {b.bot_type === 'GRID' &&
                              ` · ${t('rangeLabel')} $${formatPrice(b.lower_price)} ~ $${formatPrice(b.upper_price)}`}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 font-mono tabular-nums">
                          <div className="text-right">
                            <div
                              className={`text-sm font-bold ${
                                up ? 'text-[#16c784]' : 'text-[#ea3943]'
                              }`}
                            >
                              {up ? '+' : ''}
                              {formatCurrency(b.live_pnl)} ({formatPct(b.live_roi_pct)})
                            </div>
                            <div className="text-[10px] text-[#6b7688]">{t('liveBotPnl')}</div>
                          </div>
                          {b.status === 'RUNNING' && (
                            <button
                              type="button"
                              onClick={() => handleStopBot(b.id, b.symbol)}
                              className="flex items-center gap-1 rounded border border-[#ea3943]/50 bg-[#ea3943]/15 px-2.5 py-1.5 text-xs font-semibold text-[#ea3943] hover:bg-[#ea3943] hover:text-white"
                            >
                              <Square className="h-3 w-3 fill-current" />
                              <span>{t('stopSettleBtn')}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* SECTION 2: SIMULATED DEFI SMART CONTRACT VAULTS */}
          <section className="rounded-xl border border-[#1d2534] bg-[#090c12] p-5">
            <div className="mb-4 flex items-center justify-between border-b border-[#191f2a] pb-3">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-amber-400" />
                <div>
                  <h2 className="text-sm font-bold text-white">{t('vaultsTitle')}</h2>
                  <p className="text-[11px] text-[#6b7688]">{t('vaultsDesc')}</p>
                </div>
              </div>
              <span className="font-mono text-xs text-amber-400 tabular-nums">
                {t('vaultTotalLabel')}: {formatCurrency(portfolio?.vault_equity ?? 0)}
              </span>
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
              {(portfolio?.vault_pools ?? []).map((pool) => {
                const pos = portfolio?.vaults.find((v) => v.pool_id === pool.pool_id);
                const localized = formatVault(pool);
                return (
                  <div
                    key={pool.pool_id}
                    className="flex flex-col justify-between rounded-xl border border-[#1e2636] bg-[#0c1017] p-4 space-y-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-sm font-bold text-white">{localized.name}</div>
                          <div className="font-mono text-[10px] text-[#7c8798]">{pool.protocol}</div>
                        </div>
                        <span className="rounded bg-[#16c784]/15 px-2 py-0.5 font-mono text-xs font-bold text-[#16c784]">
                          {pool.apy.toFixed(2)}% APY
                        </span>
                      </div>

                      <p className="text-[11px] leading-relaxed text-[#9aa5b5]">{localized.desc}</p>

                      <div className="flex items-center justify-between rounded bg-[#080b10] px-2.5 py-1.5 font-mono text-[10px] text-[#6b7688]">
                        <span className="truncate max-w-[155px]" title={pool.contract_address}>
                          {t('contractLabel')} {pool.contract_address.slice(0, 8)}...
                          {pool.contract_address.slice(-6)}
                        </span>
                        <span>TVL {pool.tvl}</span>
                      </div>

                      {pos && (
                        <div className="rounded border border-[#16c784]/30 bg-[#16c784]/10 px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
                          <div className="flex justify-between">
                            <span className="text-[#8be9c2]">{t('depositedPrincipal')}</span>
                            <span className="font-bold text-white">
                              {formatCurrency(pos.principal)}
                            </span>
                          </div>
                          <div className="flex justify-between text-[10px]">
                            <span className="text-[#8be9c2]">{t('accruedInterest')}</span>
                            <span className="text-[#16c784]">+${pos.accrued_yield.toFixed(4)}</span>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-1.5">
                        <input
                          type="number"
                          min="100"
                          step="500"
                          placeholder={t('depositPh')}
                          value={vaultInputs[pool.pool_id] ?? ''}
                          onChange={(e) =>
                            setVaultInputs((prev) => ({ ...prev, [pool.pool_id]: e.target.value }))
                          }
                          className="w-full rounded border border-[#242c3b] bg-[#080b10] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#4f596a] focus:border-[#16c784] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => handleVaultDeposit(pool.pool_id)}
                          className="shrink-0 rounded bg-[#16c784] px-3 py-1.5 text-xs font-bold text-[#04110b] hover:bg-[#19dc92]"
                        >
                          {t('depositBtn')}
                        </button>
                      </div>

                      {pos && (
                        <button
                          type="button"
                          onClick={() => handleVaultRedeem(pool.pool_id)}
                          className="w-full rounded border border-[#2a3447] bg-[#121823] py-1.5 text-xs font-semibold text-[#d6dde6] hover:border-amber-400 hover:text-amber-400"
                        >
                          {t('redeemAllBtn')}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* SECTION 3: PERPETUAL FUTURES FUNDING RATE MONITOR */}
          <section className="overflow-hidden rounded-xl border border-[#1d2534] bg-[#090c12]">
            <div className="flex items-center justify-between border-b border-[#191f2a] bg-[#0b0f16] px-5 py-3">
              <div className="flex items-center gap-2">
                <Flame className="h-4 w-4 text-amber-400" />
                <div>
                  <h2 className="text-sm font-bold text-white">{t('fundingTitle')}</h2>
                  <p className="text-[11px] text-[#6b7688]">{t('fundingDesc')}</p>
                </div>
              </div>
              <Layers className="h-4 w-4 text-[#5e6a7c]" />
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left font-mono text-xs tabular-nums">
                <thead className="border-b border-[#151b26] bg-[#0c1017] text-[10px] text-[#7c8798]">
                  <tr>
                    <th className="px-4 py-2.5">{t('colPerpContract')}</th>
                    <th className="px-4 py-2.5 text-right">{t('colMarkCol')}</th>
                    <th className="px-4 py-2.5 text-right">{t('colIndexCol')}</th>
                    <th className="px-4 py-2.5 text-right">{t('colFunding8h')}</th>
                    <th className="px-4 py-2.5 text-right">{t('colApr')}</th>
                    <th className="px-4 py-2.5 text-right">{t('colAction')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#131822]">
                  {fundingRates.map((fr) => {
                    const posRate = fr.funding_rate_pct >= 0;
                    return (
                      <tr key={fr.symbol} className="hover:bg-[#101520]">
                        <td className="px-4 py-2.5 font-bold text-white">{fr.symbol} PERP</td>
                        <td className="px-4 py-2.5 text-right text-[#d6dde6]">
                          ${formatPrice(fr.mark_price)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-[#848e9c]">
                          ${formatPrice(fr.index_price)}
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-bold ${
                            posRate ? 'text-[#16c784]' : 'text-[#ea3943]'
                          }`}
                        >
                          {posRate ? '+' : ''}
                          {fr.funding_rate_pct.toFixed(4)}%
                        </td>
                        <td
                          className={`px-4 py-2.5 text-right font-semibold ${
                            posRate ? 'text-[#16c784]' : 'text-[#ea3943]'
                          }`}
                        >
                          {posRate ? '+' : ''}
                          {fr.annualized_pct.toFixed(2)}%
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <button
                            type="button"
                            onClick={() => onSelectSymbol(fr.symbol)}
                            className="inline-flex items-center gap-1 rounded border border-[#242c3b] bg-[#111722] px-2.5 py-1 font-sans text-[11px] font-medium text-[#d6dde6] hover:border-[#16c784] hover:text-[#16c784]"
                          >
                            <span>{t('tradePerpBtn')}</span>
                            <ExternalLink className="h-3 w-3" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      )}

      {/* Multi-Asset Options Chain & Payoff Simulator Modal */}
      <OptionsChainDialog
        open={optionsModalOpen}
        symbol="NVDA"
        availableCash={portfolio?.cash ?? 200000}
        onClose={() => setOptionsModalOpen(false)}
        onOrderSuccess={loadDashboard}
        onOpenChart={(sym) => {
          setOptionsModalOpen(false);
          onSelectSymbol(sym);
        }}
      />
    </div>
  );
};
