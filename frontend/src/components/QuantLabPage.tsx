import React, { useEffect, useRef, useState } from 'react';
import { ColorType, createChart, type UTCTimestamp } from 'lightweight-charts';
import { motion } from 'motion/react';
import { toast } from 'sonner';
import {
  Activity,
  ArrowLeft,
  BarChart3,
  Bot,
  FlaskConical,
  GitCompare,
  Loader2,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import {
  compareQuantStrategies,
  fetchPortfolioRisk,
  fetchQuantStrategies,
  runQuantBacktest,
} from '../api';
import { LanguageSwitcher, useI18n } from '../i18n';
import type {
  BacktestResult,
  IntervalKey,
  PortfolioRiskReport,
  QuantStrategySpec,
  StrategyComparisonResponse,
} from '../types';
import { formatCurrency } from '../utils/format';
import { LiquidSegmentedTabs, SpotlightCard } from './LiquidPrimitives';
import { GsLogo } from './Logo';

interface QuantLabPageProps {
  initialSymbol?: string;
  onBackHome: () => void;
  onSelectSymbol: (symbol: string) => void;
  onAskCopilot: (prompt: string) => void;
}

const QUICK_SYMBOLS = ['NVDA', 'AAPL', 'SPY', 'TSLA', 'BTCUSDT', 'ETHUSDT', 'XAUUSD'];

function formatDate(ts: number): string {
  try {
    return new Date(ts * 1000).toISOString().slice(0, 10);
  } catch {
    return String(ts);
  }
}

export const QuantLabPage: React.FC<QuantLabPageProps> = ({
  initialSymbol = 'NVDA',
  onBackHome,
  onSelectSymbol,
  onAskCopilot,
}) => {
  const { lang } = useI18n();
  const isZh = lang === 'zh';
  const [activeTab, setActiveTab] = useState<'backtest' | 'risk'>('backtest');

  // Backtest state
  const [strategies, setStrategies] = useState<QuantStrategySpec[]>([]);
  const [symbol, setSymbol] = useState(initialSymbol.toUpperCase());
  const [strategyId, setStrategyId] = useState('sma_cross');
  const [interval, setInterval] = useState<IntervalKey>('24h');
  const [params, setParams] = useState<Record<string, number | string>>({
    fast_period: 20,
    slow_period: 60,
  });
  const [initialCapital, setInitialCapital] = useState(100000);
  const [commissionBps, setCommissionBps] = useState(5);
  const [slippageBps, setSlippageBps] = useState(2);

  const [btResult, setBtResult] = useState<BacktestResult | null>(null);
  const [compareResult, setCompareResult] = useState<StrategyComparisonResponse | null>(null);
  const [runningBt, setRunningBt] = useState(false);
  const [runningCompare, setRunningCompare] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  // Risk state
  const [riskReport, setRiskReport] = useState<PortfolioRiskReport | null>(null);
  const [loadingRisk, setLoadingRisk] = useState(false);
  const [riskError, setRiskError] = useState<string | null>(null);

  const chartHostRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetchQuantStrategies()
      .then((list) => {
        setStrategies(list);
      })
      .catch(() => {});
  }, []);

  const currentStrategySpec = strategies.find((s) => s.id === strategyId);

  const handleSelectStrategy = (id: string) => {
    setStrategyId(id);
    const spec = strategies.find((s) => s.id === id);
    if (spec) {
      const defaults: Record<string, number | string> = {};
      for (const p of spec.params) {
        defaults[p.key] = p.default;
      }
      setParams(defaults);
    }
  };

  const handleRunBacktest = async () => {
    setRunningBt(true);
    setBtError(null);
    try {
      const res = await runQuantBacktest({
        symbol: symbol.trim().toUpperCase() || 'NVDA',
        strategy: strategyId,
        interval,
        params,
        initial_capital: initialCapital,
        commission_bps: commissionBps,
        slippage_bps: slippageBps,
      });
      setBtResult(res);
      toast.success(
        isZh
          ? `${res.symbol} · ${res.strategy} 回测完成`
          : `${res.symbol} · ${res.strategy} backtest complete`,
        {
          description: `Return ${res.metrics.total_return_pct >= 0 ? '+' : ''}${res.metrics.total_return_pct.toFixed(2)}% · Sharpe ${res.metrics.sharpe_ratio.toFixed(2)}`,
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBtError(msg);
      toast.error(isZh ? '回测失败' : 'Backtest failed', { description: msg });
    } finally {
      setRunningBt(false);
    }
  };

  const handleCompareAll = async () => {
    setRunningCompare(true);
    setBtError(null);
    try {
      const res = await compareQuantStrategies({
        symbol: symbol.trim().toUpperCase() || 'NVDA',
        interval,
        initial_capital: initialCapital,
        commission_bps: commissionBps,
        slippage_bps: slippageBps,
      });
      setCompareResult(res);
      toast.success(
        isZh
          ? `${res.symbol} 全策略对比完成`
          : `${res.symbol} strategy tournament complete`,
        {
          description: res.best_by_sharpe
            ? `${isZh ? '最高夏普策略：' : 'Top Sharpe: '}${res.best_by_sharpe}`
            : undefined,
        },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setBtError(msg);
      toast.error(isZh ? '策略对比失败' : 'Comparison failed', { description: msg });
    } finally {
      setRunningCompare(false);
    }
  };

  const loadRisk = async () => {
    setLoadingRisk(true);
    setRiskError(null);
    try {
      const data = await fetchPortfolioRisk();
      setRiskReport(data);
    } catch (err) {
      setRiskError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingRisk(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'risk') {
      loadRisk();
    }
  }, [activeTab]);

  // Render Equity Curve vs Buy & Hold + Underwater Drawdown via lightweight-charts
  useEffect(() => {
    if (activeTab !== 'backtest' || !btResult || !chartHostRef.current) return;
    const el = chartHostRef.current;
    el.innerHTML = '';

    const chart = createChart(el, {
      width: el.clientWidth || 720,
      height: 310,
      layout: {
        background: { type: ColorType.Solid, color: '#070b12' },
        textColor: '#8d99ab',
        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
      },
      grid: {
        vertLines: { color: '#121824' },
        horzLines: { color: '#121824' },
      },
      rightPriceScale: { borderColor: '#1a2230' },
      leftPriceScale: { visible: true, borderColor: '#1a2230' },
      timeScale: { borderColor: '#1a2230', timeVisible: interval !== '24h' && interval !== 'ALL' },
    });

    const eqSeries = chart.addAreaSeries({
      lineColor: '#16c784',
      topColor: 'rgba(22, 199, 132, 0.28)',
      bottomColor: 'rgba(22, 199, 132, 0.01)',
      lineWidth: 2,
      title: 'Strategy',
    });

    const bmSeries = chart.addLineSeries({
      color: '#64748b',
      lineWidth: 1,
      lineStyle: 2,
      title: 'Buy & Hold',
    });

    const ddSeries = chart.addHistogramSeries({
      priceScaleId: 'left',
      color: 'rgba(234, 57, 67, 0.35)',
      title: 'Drawdown %',
    });

    // Deduplicate timestamps strictly ascending
    const seen = new Set<number>();
    const pts = btResult.equity_curve.filter((pt) => {
      if (seen.has(pt.time)) return false;
      seen.add(pt.time);
      return true;
    });

    eqSeries.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.equity })));
    bmSeries.setData(pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.benchmark_equity })));
    ddSeries.setData(
      pts.map((p) => ({
        time: p.time as UTCTimestamp,
        value: p.drawdown_pct,
        color: 'rgba(234, 57, 67, 0.35)',
      })),
    );
    chart.timeScale().fitContent();

    const ro = new ResizeObserver(() => {
      if (el.clientWidth > 0) chart.applyOptions({ width: el.clientWidth });
    });
    ro.observe(el);

    return () => {
      ro.disconnect();
      chart.remove();
    };
  }, [btResult, activeTab, interval]);

  return (
    <div className="gerrards-aurora-canvas min-h-screen text-[#eef2f8]">
      {/* Translucent Liquid Header */}
      <header className="liquid-header sticky top-0 z-30">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-5 py-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onBackHome}
              className="liquid-pill flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-[#cfd9e8] hover:text-white"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{isZh ? '返回' : 'Back'}</span>
            </button>
            <div className="flex items-center gap-2.5">
              <GsLogo size="sm" showWordmark={false} onClick={onBackHome} />
              <div>
                <div className="flex items-center gap-1.5 font-display text-[15px] font-semibold tracking-tight text-white">
                  <FlaskConical className="h-4 w-4 text-[#34e3a0]" />
                  <span>{isZh ? '量化回测 & 组合风控实验室' : 'Quant Backtest & Risk Lab'}</span>
                </div>
                <div className="text-[11px] text-[#8896aa]">
                  {isZh
                    ? '零未来函数事件驱动回测 · Historical/Parametric VaR · 非线性期权压力测试'
                    : 'Zero-Lookahead Backtesting · Historical/Parametric VaR · Non-Linear Option Stress Tests'}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <LiquidSegmentedTabs
              layoutId="quant-lab-tabs"
              ariaLabel="Quant Lab sections"
              size="sm"
              value={activeTab}
              onChange={setActiveTab}
              options={[
                {
                  value: 'backtest',
                  accent: 'emerald',
                  icon: <BarChart3 className="h-3.5 w-3.5" />,
                  label: isZh ? '策略回测' : 'Backtest Lab',
                },
                {
                  value: 'risk',
                  accent: 'emerald',
                  icon: <ShieldAlert className="h-3.5 w-3.5" />,
                  label: isZh ? '组合风控 & 压力测试' : 'Portfolio Risk',
                },
              ]}
            />
            <LanguageSwitcher compact />
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-5 px-5 py-6">
        {/* TAB 1: BACKTEST LAB */}
        {activeTab === 'backtest' && (
          <>
            {/* Config Panel */}
            <section className="liquid-glass rounded-3xl p-5">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
                <div className="md:col-span-3">
                  <label className="mb-1 block text-[11px] text-[#848e9c]">
                    {isZh ? '标的 Ticker' : 'Symbol'}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={symbol}
                      onChange={(e) => setSymbol(e.target.value.toUpperCase())}
                      className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2.5 py-1.5 font-mono text-xs font-semibold text-white focus:border-[#16c784] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => onSelectSymbol(symbol)}
                      className="shrink-0 rounded-md border border-[#222c3c] bg-[#0e1420] px-2 text-[11px] text-[#9aa5b5] hover:text-white"
                      title={isZh ? '打开 K 线行情页' : 'Open Chart'}
                    >
                      K
                    </button>
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {QUICK_SYMBOLS.map((s) => (
                      <button
                        key={s}
                        type="button"
                        onClick={() => setSymbol(s)}
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] ${
                          symbol === s
                            ? 'bg-[#16c784]/20 text-[#16c784]'
                            : 'bg-[#111723] text-[#7c8799] hover:text-white'
                        }`}
                      >
                        {s}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="md:col-span-3">
                  <label className="mb-1 block text-[11px] text-[#848e9c]">
                    {isZh ? '量化策略' : 'Strategy'}
                  </label>
                  <select
                    value={strategyId}
                    onChange={(e) => handleSelectStrategy(e.target.value)}
                    className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2.5 py-1.5 text-xs text-white focus:border-[#16c784] focus:outline-none"
                  >
                    {strategies.map((s) => (
                      <option key={s.id} value={s.id}>
                        {isZh ? `${s.name_zh} (${s.id})` : `${s.name} (${s.id})`}
                      </option>
                    ))}
                  </select>
                  {currentStrategySpec && (
                    <p className="mt-1 text-[10.5px] text-[#7c8799]">
                      {isZh ? currentStrategySpec.description_zh : currentStrategySpec.description}
                    </p>
                  )}
                </div>

                <div className="md:col-span-2">
                  <label className="mb-1 block text-[11px] text-[#848e9c]">
                    {isZh ? '历史周期' : 'Interval'}
                  </label>
                  <select
                    value={interval}
                    onChange={(e) => setInterval(e.target.value as IntervalKey)}
                    className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2.5 py-1.5 font-mono text-xs text-white focus:border-[#16c784] focus:outline-none"
                  >
                    <option value="24h">1D (Full Daily History)</option>
                    <option value="ALL">1W (Max Weekly History)</option>
                    <option value="4h">4H</option>
                    <option value="60m">1H</option>
                  </select>
                </div>

                <div className="grid grid-cols-3 gap-2 md:col-span-4">
                  <label className="block">
                    <span className="mb-1 block text-[10.5px] text-[#848e9c]">Capital ($)</span>
                    <input
                      type="number"
                      min={1000}
                      step={10000}
                      value={initialCapital}
                      onChange={(e) => setInitialCapital(Number(e.target.value) || 100000)}
                      className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2 py-1.5 font-mono text-xs text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10.5px] text-[#848e9c]">Fee (bps)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={commissionBps}
                      onChange={(e) => setCommissionBps(Number(e.target.value) || 0)}
                      className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2 py-1.5 font-mono text-xs text-white"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10.5px] text-[#848e9c]">Slip (bps)</span>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      step={1}
                      value={slippageBps}
                      onChange={(e) => setSlippageBps(Number(e.target.value) || 0)}
                      className="w-full rounded-md border border-[#222c3c] bg-[#05080f] px-2 py-1.5 font-mono text-xs text-white"
                    />
                  </label>
                </div>
              </div>

              {/* Dynamic Strategy Parameters + Action Buttons */}
              <div className="mt-3 flex flex-wrap items-end justify-between gap-3 border-t border-[#141c28] pt-3">
                <div className="flex flex-wrap items-center gap-3">
                  {(currentStrategySpec?.params || []).map((p) => (
                    <label key={p.key} className="flex items-center gap-1.5 text-xs">
                      <span className="text-[11px] text-[#848e9c]">{p.label}:</span>
                      {p.type === 'str' ? (
                        <select
                          value={String(params[p.key] ?? p.default)}
                          onChange={(e) => setParams((prev) => ({ ...prev, [p.key]: e.target.value }))}
                          className="rounded border border-[#222c3c] bg-[#05080f] px-2 py-1 font-mono text-xs text-white"
                        >
                          <option value="mean_reversion">mean_reversion</option>
                          <option value="breakout">breakout</option>
                        </select>
                      ) : (
                        <input
                          type="number"
                          min={p.min}
                          max={p.max}
                          step={p.type === 'float' ? 0.1 : 1}
                          value={Number(params[p.key] ?? p.default)}
                          onChange={(e) =>
                            setParams((prev) => ({
                              ...prev,
                              [p.key]: p.type === 'int' ? parseInt(e.target.value, 10) || 0 : parseFloat(e.target.value) || 0,
                            }))
                          }
                          className="w-20 rounded border border-[#222c3c] bg-[#05080f] px-2 py-1 font-mono text-xs text-white"
                        />
                      )}
                    </label>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRunBacktest}
                    disabled={runningBt}
                    className="flex items-center gap-1.5 rounded-lg bg-[#16c784] px-4 py-1.5 text-xs font-semibold text-[#040507] hover:opacity-90 disabled:opacity-50"
                  >
                    {runningBt ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                    <span>{isZh ? '运行全历史回测' : 'Run Backtest'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleCompareAll}
                    disabled={runningCompare}
                    className="flex items-center gap-1.5 rounded-lg border border-[#263246] bg-[#101724] px-3.5 py-1.5 text-xs font-medium text-[#d9e1ec] hover:border-[#16c784]/60 hover:text-white disabled:opacity-50"
                  >
                    {runningCompare ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <GitCompare className="h-3.5 w-3.5 text-[#16c784]" />
                    )}
                    <span>{isZh ? '一键对比全策略' : 'Compare All 6'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onAskCopilot(
                        isZh
                          ? `请调用 quant-backtest 技能分析 ${symbol} 的 ${strategyId} 策略与全策略对比结果，指出最大回撤来源和参数稳健性。`
                          : `Analyze ${symbol} (${strategyId}) vs all built-in strategies using the quant-backtest skill, highlighting drawdown drivers and parameter robustness.`,
                      )
                    }
                    className="flex items-center gap-1.5 rounded-lg border border-[#16c784]/40 bg-[#16c784]/10 px-3 py-1.5 text-xs font-medium text-[#16c784] hover:bg-[#16c784]/20"
                  >
                    <Bot className="h-3.5 w-3.5" />
                    <span>{isZh ? '让 AI 深度解读' : 'Analyze with AI'}</span>
                  </button>
                </div>
              </div>

              {btError && (
                <div className="mt-3 rounded-lg border border-[#ea3943]/40 bg-[#ea3943]/10 px-3 py-2 text-xs text-[#ffb3b8]">
                  {btError}
                </div>
              )}
            </section>

            {/* Backtest Results */}
            {btResult && (
              <section className="space-y-4">
                {/* KPI Cards */}
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8">
                  {[
                    {
                      label: isZh ? '策略总收益' : 'Total Return',
                      value: `${btResult.metrics.total_return_pct >= 0 ? '+' : ''}${btResult.metrics.total_return_pct.toFixed(2)}%`,
                      sub: `B&H ${btResult.metrics.benchmark_return_pct >= 0 ? '+' : ''}${btResult.metrics.benchmark_return_pct.toFixed(1)}%`,
                      pos: btResult.metrics.total_return_pct >= 0,
                    },
                    {
                      label: 'CAGR',
                      value: `${btResult.metrics.cagr_pct >= 0 ? '+' : ''}${btResult.metrics.cagr_pct.toFixed(2)}%`,
                      sub: `Vol ${btResult.metrics.annualized_volatility_pct.toFixed(1)}%`,
                      pos: btResult.metrics.cagr_pct >= 0,
                    },
                    {
                      label: 'Sharpe',
                      value: btResult.metrics.sharpe_ratio.toFixed(2),
                      sub: `Sortino ${btResult.metrics.sortino_ratio.toFixed(2)}`,
                      pos: btResult.metrics.sharpe_ratio >= 1,
                    },
                    {
                      label: 'Calmar',
                      value: btResult.metrics.calmar_ratio.toFixed(2),
                      sub: `Exp ${btResult.metrics.exposure_pct.toFixed(0)}%`,
                      pos: btResult.metrics.calmar_ratio >= 0.5,
                    },
                    {
                      label: isZh ? '最大回撤' : 'Max Drawdown',
                      value: `${btResult.metrics.max_drawdown_pct.toFixed(2)}%`,
                      sub: `${btResult.metrics.max_drawdown_duration_bars} bars`,
                      pos: false,
                    },
                    {
                      label: isZh ? '胜率' : 'Win Rate',
                      value: `${btResult.metrics.win_rate_pct.toFixed(1)}%`,
                      sub: `${btResult.metrics.total_trades} trades`,
                      pos: btResult.metrics.win_rate_pct >= 50,
                    },
                    {
                      label: 'Profit Factor',
                      value: btResult.metrics.profit_factor.toFixed(2),
                      sub: `Avg ${btResult.metrics.avg_trade_return_pct >= 0 ? '+' : ''}${btResult.metrics.avg_trade_return_pct.toFixed(2)}%`,
                      pos: btResult.metrics.profit_factor >= 1.2,
                    },
                    {
                      label: isZh ? '期末净值' : 'Final Equity',
                      value: formatCurrency(btResult.metrics.final_equity),
                      sub: `Fees ${formatCurrency(btResult.metrics.total_fees_paid)}`,
                      pos: btResult.metrics.final_equity >= btResult.initial_capital,
                    },
                  ].map((kpi, idx) => (
                    <motion.div
                      key={kpi.label}
                      initial={{ opacity: 0, y: 8 }}
                      animate={{ opacity: 1, y: 0 }}
                      transition={{ duration: 0.28, delay: Math.min(idx, 6) * 0.025, ease: [0.23, 1, 0.32, 1] }}
                    >
                      <SpotlightCard className="h-full p-3.5">
                        <div className="text-[10.5px] font-medium text-[#8f9eb4]">{kpi.label}</div>
                        <div
                          className={`mt-1.5 font-display text-lg font-semibold tracking-tight tabular-nums ${
                            kpi.pos ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                          }`}
                        >
                          {kpi.value}
                        </div>
                        <div className="mt-0.5 font-mono text-[10.5px] text-[#8896aa]">{kpi.sub}</div>
                      </SpotlightCard>
                    </motion.div>
                  ))}
                </div>

                {/* Equity & Drawdown Chart */}
                <div className="liquid-glass rounded-3xl p-5">
                  <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 font-display font-semibold text-white">
                      <Activity className="h-4 w-4 text-[#34e3a0]" />
                      <span>
                        {btResult.symbol} · {btResult.strategy} ({btResult.bars_analyzed} bars:{' '}
                        {formatDate(btResult.start_time)} → {formatDate(btResult.end_time)})
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[11px] text-[#8f9eb4]">
                      <span className="text-[#34e3a0]">● Strategy</span>
                      <span className="text-[#94a3b8]">--- Buy & Hold</span>
                      <span className="text-[#ff6b74]">▮ Drawdown %</span>
                      <span className="rounded-full border border-white/[0.08] bg-white/[0.04] px-2 py-0.5 text-[#a8b6cb]">
                        {btResult.execution_ms}ms
                      </span>
                    </div>
                  </div>
                  <div ref={chartHostRef} className="h-[310px] w-full overflow-hidden rounded-2xl border border-white/[0.06]" />
                </div>

                {/* Trade Trace Table */}
                <div className="liquid-glass rounded-3xl p-5">
                  <div className="mb-2 text-xs font-semibold text-white">
                    {isZh
                      ? `历史逐笔执行轨迹（展示最近 ${btResult.trades.length} 笔）`
                      : `Execution Trade Trace (Latest ${btResult.trades.length})`}
                  </div>
                  <div className="max-h-64 overflow-auto">
                    <table className="w-full border-collapse text-left font-mono text-[11px]">
                      <thead className="sticky top-0 bg-[#0d131e] text-[#7c8799]">
                        <tr>
                          <th className="px-2.5 py-1.5">Entry</th>
                          <th className="px-2.5 py-1.5">Exit</th>
                          <th className="px-2.5 py-1.5 text-right">Entry Px</th>
                          <th className="px-2.5 py-1.5 text-right">Exit Px</th>
                          <th className="px-2.5 py-1.5 text-right">Qty</th>
                          <th className="px-2.5 py-1.5 text-right">Fees</th>
                          <th className="px-2.5 py-1.5 text-right">Net PnL</th>
                          <th className="px-2.5 py-1.5 text-right">Return</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#141b27]">
                        {[...btResult.trades].reverse().map((tr, i) => (
                          <tr key={`${tr.entry_time}-${i}`} className="hover:bg-[#0e1522]">
                            <td className="px-2.5 py-1.5 text-[#9aa5b5]">{formatDate(tr.entry_time)}</td>
                            <td className="px-2.5 py-1.5 text-[#9aa5b5]">
                              {tr.status === 'OPEN_MTM' ? 'OPEN (MTM)' : formatDate(tr.exit_time)}
                            </td>
                            <td className="px-2.5 py-1.5 text-right">${tr.entry_price.toFixed(2)}</td>
                            <td className="px-2.5 py-1.5 text-right">${tr.exit_price.toFixed(2)}</td>
                            <td className="px-2.5 py-1.5 text-right">{tr.quantity.toFixed(3)}</td>
                            <td className="px-2.5 py-1.5 text-right text-[#7c8799]">${tr.fees.toFixed(2)}</td>
                            <td
                              className={`px-2.5 py-1.5 text-right font-semibold ${
                                tr.pnl >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                              }`}
                            >
                              {tr.pnl >= 0 ? '+' : ''}${tr.pnl.toFixed(2)}
                            </td>
                            <td
                              className={`px-2.5 py-1.5 text-right ${
                                tr.pnl_pct >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                              }`}
                            >
                              {tr.pnl_pct >= 0 ? '+' : ''}
                              {tr.pnl_pct.toFixed(2)}%
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </section>
            )}

            {/* Multi-Strategy Comparison Diff Table */}
            {compareResult && (
              <section className="rounded-xl border border-[#18202e] bg-[#090d15] p-4">
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">
                    {isZh
                      ? `${compareResult.symbol} 全策略绩效对比（按 Sharpe 降序 · ${compareResult.bars_analyzed} 根 K 线）`
                      : `${compareResult.symbol} Multi-Strategy Diff (Ranked by Sharpe · ${compareResult.bars_analyzed} bars)`}
                  </span>
                  <span className="font-mono text-[10.5px] text-[#7c8799]">
                    {compareResult.total_execution_ms}ms
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left font-mono text-xs">
                    <thead className="bg-[#0d131e] text-[11px] text-[#7c8799]">
                      <tr>
                        <th className="px-3 py-2">Strategy</th>
                        <th className="px-3 py-2 text-right">Return</th>
                        <th className="px-3 py-2 text-right">CAGR</th>
                        <th className="px-3 py-2 text-right">Sharpe</th>
                        <th className="px-3 py-2 text-right">Δ Sharpe</th>
                        <th className="px-3 py-2 text-right">Max DD</th>
                        <th className="px-3 py-2 text-right">Win Rate</th>
                        <th className="px-3 py-2 text-right">Trades</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#141b27]">
                      {compareResult.comparisons.map((row, idx) => (
                        <tr
                          key={row.strategy}
                          className={`hover:bg-[#0e1522] ${idx === 0 ? 'bg-[#16c784]/5' : ''}`}
                        >
                          <td className="px-3 py-2 font-semibold text-white">
                            {idx === 0 && <span className="mr-1.5 text-[#16c784]">★</span>}
                            {row.strategy}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${
                              row.metrics.total_return_pct >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                            }`}
                          >
                            {row.metrics.total_return_pct >= 0 ? '+' : ''}
                            {row.metrics.total_return_pct.toFixed(2)}%
                          </td>
                          <td className="px-3 py-2 text-right">{row.metrics.cagr_pct.toFixed(2)}%</td>
                          <td className="px-3 py-2 text-right font-bold text-white">
                            {row.metrics.sharpe_ratio.toFixed(3)}
                          </td>
                          <td className="px-3 py-2 text-right text-[#848e9c]">
                            {row.delta_vs_best.sharpe_diff === 0
                              ? 'BEST'
                              : row.delta_vs_best.sharpe_diff.toFixed(3)}
                          </td>
                          <td className="px-3 py-2 text-right text-[#ea3943]">
                            {row.metrics.max_drawdown_pct.toFixed(2)}%
                          </td>
                          <td className="px-3 py-2 text-right">{row.metrics.win_rate_pct.toFixed(1)}%</td>
                          <td className="px-3 py-2 text-right text-[#9aa5b5]">{row.metrics.total_trades}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            )}
          </>
        )}

        {/* TAB 2: PORTFOLIO RISK & STRESS TEST */}
        {activeTab === 'risk' && (
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-white">
                  {isZh ? '实时模拟盘风险敞口、VaR/CVaR 与非线性压力测试' : 'Live Portfolio Risk, VaR/CVaR & Non-Linear Stress Matrix'}
                </h2>
                <p className="text-xs text-[#7c8799]">
                  {isZh
                    ? '基于现有现货 + 永续 + Black-Scholes 期权持仓实时重定价'
                    : 'Reprices Spot, Perpetuals, and Black-Scholes Options across market & volatility shocks'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={loadRisk}
                  disabled={loadingRisk}
                  className="flex items-center gap-1.5 rounded-lg border border-[#243043] bg-[#0d131e] px-3 py-1.5 text-xs text-[#d9e1ec] hover:border-[#16c784]/60 hover:text-white"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingRisk ? 'animate-spin' : ''}`} />
                  <span>{isZh ? '重新计算' : 'Recalculate'}</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onAskCopilot(
                      isZh
                        ? '请调用 portfolio-risk 技能评估我当前的 VaR、敞口集中度和净 Greeks，并给出具体对冲建议。'
                        : 'Run the portfolio-risk skill on my live account and propose specific delta/tail hedges.',
                    )
                  }
                  className="flex items-center gap-1.5 rounded-lg bg-[#16c784] px-3 py-1.5 text-xs font-semibold text-[#040507]"
                >
                  <Bot className="h-3.5 w-3.5" />
                  <span>{isZh ? 'AI 风控诊断' : 'AI Risk Audit'}</span>
                </button>
              </div>
            </div>

            {riskError && (
              <div className="rounded-lg border border-[#ea3943]/40 bg-[#ea3943]/10 p-3 text-xs text-[#ffb3b8]">
                {riskError}
              </div>
            )}

            {loadingRisk && !riskReport && (
              <div className="space-y-4" aria-busy="true" aria-label="Computing portfolio risk">
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-[100px] rounded-xl border border-[#18202e] gerrards-skeleton" />
                  ))}
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                  {Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="h-[88px] rounded-lg border border-[#18202e] gerrards-skeleton" />
                  ))}
                </div>
              </div>
            )}

            {riskReport && (
              <>
                {/* Top Metrics */}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                  <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-3.5">
                    <div className="text-[11px] text-[#7c8799]">
                      1D VaR (95%) · {riskReport.var.method.toUpperCase()}
                    </div>
                    <div className="mt-1 font-mono text-xl font-bold text-[#ea3943]">
                      -{formatCurrency(riskReport.var.var_95_1d)}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#848e9c]">
                      {riskReport.var.var_95_1d_pct.toFixed(2)}% of Equity · CVaR -{formatCurrency(riskReport.var.cvar_95_1d)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-3.5">
                    <div className="text-[11px] text-[#7c8799]">1D VaR (99%) / 10D VaR (95%)</div>
                    <div className="mt-1 font-mono text-xl font-bold text-amber-400">
                      -{formatCurrency(riskReport.var.var_99_1d)}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#848e9c]">
                      10D(95%): -{formatCurrency(riskReport.var.var_95_10d)} · AnnVol {riskReport.var.portfolio_annual_vol_pct.toFixed(1)}%
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-3.5">
                    <div className="text-[11px] text-[#7c8799]">
                      {isZh ? '总敞口 / 杠杆 / 集中度 HHI' : 'Gross / Leverage / HHI'}
                    </div>
                    <div className="mt-1 font-mono text-xl font-bold text-white">
                      {formatCurrency(riskReport.exposure.gross_exposure)}
                    </div>
                    <div className="mt-1 font-mono text-[11px] text-[#848e9c]">
                      Lev {riskReport.exposure.leverage_ratio.toFixed(2)}x · Cash {riskReport.exposure.cash_ratio_pct.toFixed(1)}% · HHI {riskReport.exposure.concentration_hhi.toFixed(3)}
                    </div>
                  </div>

                  <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-3.5">
                    <div className="text-[11px] text-[#7c8799]">
                      {isZh ? '组合汇总 Greeks & 净值夏普' : 'Portfolio Net Greeks'}
                    </div>
                    <div className="mt-1 font-mono text-xl font-bold text-[#16c784]">
                      Δ {formatCurrency(riskReport.greeks.total_dollar_delta)}
                    </div>
                    <div className="mt-1 font-mono text-[10.5px] text-[#848e9c]">
                      Γ {riskReport.greeks.net_option_gamma.toFixed(4)} · ν {riskReport.greeks.net_option_vega.toFixed(1)} · Θ {riskReport.greeks.net_option_theta.toFixed(1)}/d
                    </div>
                  </div>
                </div>

                {/* Stress Testing Matrix */}
                <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-4">
                  <div className="mb-3 flex items-center justify-between text-xs">
                    <span className="font-semibold text-white">
                      {isZh ? '情景压力测试矩阵（含 Black-Scholes 非线性重定价）' : 'Scenario Stress-Testing Matrix (Full BS Repricing)'}
                    </span>
                    <span className="font-mono text-[10.5px] text-[#7c8799]">
                      Equity {formatCurrency(riskReport.account_equity)} · {riskReport.execution_ms}ms
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
                    {riskReport.stress_tests.map((sc) => {
                      const pos = sc.pnl >= 0;
                      return (
                        <div
                          key={sc.id}
                          className="rounded-lg border border-[#1a2232] bg-[#0b1019] p-3 font-mono"
                        >
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="font-sans font-medium text-[#d9e1ec]">
                              {isZh ? sc.label_zh : sc.label}
                            </span>
                            {sc.estimated_liquidations > 0 && (
                              <span className="rounded bg-[#ea3943]/20 px-1.5 py-0.5 text-[9.5px] text-[#ea3943]">
                                {sc.estimated_liquidations} LIQ
                              </span>
                            )}
                          </div>
                          <div
                            className={`mt-1.5 text-base font-bold ${
                              pos ? 'text-[#16c784]' : 'text-[#ea3943]'
                            }`}
                          >
                            {pos ? '+' : ''}
                            {formatCurrency(sc.pnl)} ({pos ? '+' : ''}
                            {sc.pnl_pct.toFixed(2)}%)
                          </div>
                          <div className="mt-1 text-[10px] text-[#7c8799]">
                            Post Equity: {formatCurrency(sc.post_shock_equity)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Per-Symbol Exposure Table */}
                {riskReport.exposure.by_symbol.length > 0 && (
                  <div className="rounded-xl border border-[#18202e] bg-[#090d15] p-4">
                    <div className="mb-2 text-xs font-semibold text-white">
                      {isZh ? '分标的敞口与 Greeks 明细' : 'Exposure & Greeks by Underlying'}
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left font-mono text-xs">
                        <thead className="bg-[#0d131e] text-[11px] text-[#7c8799]">
                          <tr>
                            <th className="px-3 py-2">Symbol</th>
                            <th className="px-3 py-2 text-right">Dollar Delta</th>
                            <th className="px-3 py-2 text-right">Gross Notional</th>
                            <th className="px-3 py-2 text-right">Weight</th>
                            <th className="px-3 py-2 text-right">Opt Δ</th>
                            <th className="px-3 py-2 text-right">Opt Γ</th>
                            <th className="px-3 py-2 text-right">Opt ν</th>
                            <th className="px-3 py-2 text-right">Opt Θ/d</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#141b27]">
                          {riskReport.exposure.by_symbol.map((row) => (
                            <tr key={row.symbol} className="hover:bg-[#0e1522]">
                              <td className="px-3 py-2 font-semibold text-white">{row.symbol}</td>
                              <td
                                className={`px-3 py-2 text-right ${
                                  row.dollar_delta >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'
                                }`}
                              >
                                {formatCurrency(row.dollar_delta)}
                              </td>
                              <td className="px-3 py-2 text-right">{formatCurrency(row.gross_notional)}</td>
                              <td className="px-3 py-2 text-right text-[#9aa5b5]">{row.weight_pct.toFixed(1)}%</td>
                              <td className="px-3 py-2 text-right">{row.option_delta.toFixed(2)}</td>
                              <td className="px-3 py-2 text-right">{row.option_gamma.toFixed(5)}</td>
                              <td className="px-3 py-2 text-right">{row.option_vega.toFixed(2)}</td>
                              <td className="px-3 py-2 text-right">{row.option_theta.toFixed(2)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}
      </main>
    </div>
  );
};
