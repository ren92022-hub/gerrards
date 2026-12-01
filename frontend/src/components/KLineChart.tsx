import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import { ChevronDown, History, Maximize2, RefreshCw, SkipForward } from 'lucide-react';
import { useI18n } from '../i18n';
import {
  ALL_INTERVALS,
  QUICK_INTERVALS,
  type AssetType,
  type Candle,
  type IntervalKey,
} from '../types';
import { calculateBOLL, calculateSMA } from '../utils/indicators';
import {
  formatChartDateTime,
  formatChartTickMark,
  formatCompactNumber,
  formatPrice,
} from '../utils/format';

interface KLineChartProps {
  symbol: string;
  assetType: AssetType;
  candles: Candle[];
  interval: IntervalKey;
  loading?: boolean;
  source?: string;
  compact?: boolean;
  externalLivePrice?: number;
  hasMoreHistory?: boolean;
  loadingMoreHistory?: boolean;
  onLoadMoreHistory?: () => void;
  onIntervalChange?: (next: IntervalKey) => void;
  onLivePrice?: (price: number) => void;
  showToolbar?: boolean;
  syncTime?: number | null;
  onHoverTime?: (time: number | null) => void;
}

function formatShortYearMonth(tsSec: number): string {
  const d = new Date(tsSec * 1000);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

const BINANCE_WS_INTERVAL: Partial<Record<IntervalKey, string>> = {
  '1m': '1m',
  '5m': '5m',
  '15m': '15m',
  '30m': '30m',
  '60m': '1h',
  '4h': '4h',
  '12h': '12h',
  '24h': '1d',
};

const INTERVAL_SECONDS: Record<IntervalKey, number> = {
  '1m': 60,
  '2m': 120,
  '5m': 300,
  '10m': 600,
  '15m': 900,
  '30m': 1800,
  '60m': 3600,
  '4h': 14400,
  '12h': 43200,
  '24h': 86400,
  '5D': 1800,
  ALL: 604800,
};

export const KLineChart: React.FC<KLineChartProps> = ({
  symbol,
  assetType,
  candles,
  interval,
  loading = false,
  source,
  compact = false,
  externalLivePrice,
  hasMoreHistory = false,
  loadingMoreHistory = false,
  onLoadMoreHistory,
  onIntervalChange,
  onLivePrice,
  showToolbar = true,
  syncTime,
  onHoverTime,
}) => {
  const { t, formatInterval } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const candleSeriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const volumeSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null);
  const ma5SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma10SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const ma20SeriesRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bollUpRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bollMidRef = useRef<ISeriesApi<'Line'> | null>(null);
  const bollLowRef = useRef<ISeriesApi<'Line'> | null>(null);

  const [showMA5, setShowMA5] = useState(true);
  const [showMA10, setShowMA10] = useState(true);
  const [showMA20, setShowMA20] = useState(true);
  const [showBOLL, setShowBOLL] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const isFitAllRef = useRef<boolean>(false);

  // Refs for seamless infinite-scroll backward history loading & viewport preservation
  const hasMoreRef = useRef(hasMoreHistory);
  hasMoreRef.current = hasMoreHistory;
  const loadingMoreRef = useRef(loadingMoreHistory);
  loadingMoreRef.current = loadingMoreHistory;
  const onLoadMoreRef = useRef(onLoadMoreHistory);
  onLoadMoreRef.current = onLoadMoreHistory;
  const lastLoadTriggerRef = useRef<number>(0);
  const prevContextKeyRef = useRef<string>('');
  const prevEarliestRef = useRef<number | null>(null);
  const prevCountRef = useRef<number>(0);

  const [hovered, setHovered] = useState<{
    time: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
    ma5?: number;
    ma10?: number;
    ma20?: number;
    bollUp?: number;
    bollMid?: number;
    bollLow?: number;
  } | null>(null);

  const candlesMapRef = useRef<Map<number, Candle>>(new Map());
  const lastCandleRef = useRef<Candle | null>(null);
  const [liveBar, setLiveBar] = useState<Candle | null>(null);

  // Close interval dropdown when clicking outside OR pressing Escape (stops propagation so page doesn't exit)
  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const onEsc = (e: KeyboardEvent) => {
      if (dropdownOpen && e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    document.addEventListener('keydown', onEsc, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      document.removeEventListener('keydown', onEsc, true);
    };
  }, [dropdownOpen]);

  // Listen to 'F' shortcut event to toggle cleanly between Fit All history and Latest ~160 candles
  useEffect(() => {
    if (!showToolbar) return;
    const onToggleFit = () => {
      if (!candles.length) return;
      if (isFitAllRef.current && candles.length > 160) {
        isFitAllRef.current = false;
        chartRef.current?.timeScale().setVisibleLogicalRange({
          from: candles.length - 160,
          to: candles.length + 6,
        });
        setStatusMsg(t('chartJumpLatest'));
      } else {
        isFitAllRef.current = true;
        chartRef.current?.timeScale().fitContent();
        setStatusMsg(`${t('chartFitAll')} (${candles.length.toLocaleString()} ${t('chartBarsUnit')})`);
      }
    };
    window.addEventListener('gerrards:toggle-fit', onToggleFit);
    return () => window.removeEventListener('gerrards:toggle-fit', onToggleFit);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showToolbar, candles.length]);

  // Conditional roving-tabindex fallback ONLY when browser lacks native focusgroup (modern-web-guidance: toolbar)
  useEffect(() => {
    const bar = toolbarRef.current;
    if (!showToolbar || !bar || 'focusGroup' in HTMLElement.prototype) return;

    const getItems = () =>
      Array.from(bar.querySelectorAll<HTMLButtonElement>('[data-toolbar-item="true"]'));

    const init = getItems();
    if (!init.length) return;
    init.forEach((b, i) => {
      b.tabIndex = i === 0 ? 0 : -1;
    });

    const onFocusIn = (e: FocusEvent) => {
      const items = getItems();
      const target = e.target as HTMLButtonElement | null;
      if (target && items.includes(target)) {
        items.forEach((b) => {
          b.tabIndex = b === target ? 0 : -1;
        });
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const items = getItems();
      const idx = items.indexOf(document.activeElement as HTMLButtonElement);
      if (idx === -1) return;
      const rtl = getComputedStyle(bar).direction === 'rtl';
      const steps: Record<string, number> = {
        ArrowRight: rtl ? -1 : 1,
        ArrowLeft: rtl ? 1 : -1,
      };
      let nextIdx = -1;
      if (e.key in steps) {
        nextIdx = (idx + steps[e.key] + items.length) % items.length;
      } else if (e.key === 'Home') {
        nextIdx = 0;
      } else if (e.key === 'End') {
        nextIdx = items.length - 1;
      }
      if (nextIdx !== -1) {
        e.preventDefault();
        items.forEach((b, i) => {
          b.tabIndex = i === nextIdx ? 0 : -1;
        });
        items[nextIdx].focus();
      }
    };

    bar.addEventListener('focusin', onFocusIn);
    bar.addEventListener('keydown', onKeyDown);
    return () => {
      bar.removeEventListener('focusin', onFocusIn);
      bar.removeEventListener('keydown', onKeyDown);
    };
  }, [showToolbar, hasMoreHistory, candles.length]);

  const computed = useMemo(() => {
    const ma5 = calculateSMA(candles, 5);
    const ma10 = calculateSMA(candles, 10);
    const ma20 = calculateSMA(candles, 20);
    const boll = calculateBOLL(candles, 20, 2);
    const maps = {
      ma5: new Map(ma5.map((p) => [p.time, p.value])),
      ma10: new Map(ma10.map((p) => [p.time, p.value])),
      ma20: new Map(ma20.map((p) => [p.time, p.value])),
      bollUp: new Map(boll.upper.map((p) => [p.time, p.value])),
      bollMid: new Map(boll.middle.map((p) => [p.time, p.value])),
      bollLow: new Map(boll.lower.map((p) => [p.time, p.value])),
    };
    return { ma5, ma10, ma20, boll, maps };
  }, [candles]);

  const indicatorsMapRef = useRef(computed.maps);
  indicatorsMapRef.current = computed.maps;

  // Create chart instance once
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#05070a' },
        textColor: '#848e9c',
        fontFamily: 'JetBrains Mono, SF Mono, monospace',
        fontSize: compact ? 10 : 11,
      },
      grid: {
        vertLines: { color: '#11161f' },
        horzLines: { color: '#11161f' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: '#3a4659',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1d2432',
        },
        horzLine: {
          color: '#3a4659',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1d2432',
        },
      },
      rightPriceScale: {
        borderColor: '#1c222e',
        scaleMargins: {
          top: 0.08,
          bottom: 0.22,
        },
      },
      localization: {
        timeFormatter: (time: unknown) =>
          typeof time === 'number' ? formatChartDateTime(time) : String(time),
      },
      timeScale: {
        borderColor: '#1c222e',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 6,
        tickMarkFormatter: (time: unknown, tickMarkType: number) =>
          typeof time === 'number' ? formatChartTickMark(time, tickMarkType) : String(time),
      },
      handleScroll: true,
      handleScale: true,
    });

    const candleSeries = chart.addCandlestickSeries({
      upColor: '#16c784',
      downColor: '#ea3943',
      borderUpColor: '#16c784',
      borderDownColor: '#ea3943',
      wickUpColor: '#16c784',
      wickDownColor: '#ea3943',
    });

    const volumeSeries = chart.addHistogramSeries({
      priceFormat: { type: 'volume' },
      priceScaleId: '',
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: {
        top: 0.82,
        bottom: 0,
      },
    });

    const ma5Series = chart.addLineSeries({
      color: '#f59e0b',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ma10Series = chart.addLineSeries({
      color: '#22d3ee',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const ma20Series = chart.addLineSeries({
      color: '#c084fc',
      lineWidth: 1,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    const bollUp = chart.addLineSeries({
      color: '#60a5fa',
      lineWidth: 1,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const bollMid = chart.addLineSeries({
      color: '#94a3b8',
      lineWidth: 1,
      lineStyle: LineStyle.Dotted,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });
    const bollLow = chart.addLineSeries({
      color: '#60a5fa',
      lineWidth: 1,
      lineStyle: LineStyle.Solid,
      priceLineVisible: false,
      lastValueVisible: false,
      crosshairMarkerVisible: false,
    });

    chartRef.current = chart;
    candleSeriesRef.current = candleSeries;
    volumeSeriesRef.current = volumeSeries;
    ma5SeriesRef.current = ma5Series;
    ma10SeriesRef.current = ma10Series;
    ma20SeriesRef.current = ma20Series;
    bollUpRef.current = bollUp;
    bollMidRef.current = bollMid;
    bollLowRef.current = bollLow;

    const resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect;
        if (width > 0 && height > 0) {
          chart.applyOptions({ width, height });
        }
      }
    });
    resizeObserver.observe(el);

    chart.subscribeCrosshairMove((param) => {
      if (!param.time || typeof param.time !== 'number') {
        setHovered(null);
        onHoverTime?.(null);
        return;
      }
      const t = param.time;
      const c = candlesMapRef.current.get(t);
      if (c) {
        setHovered({
          time: c.time,
          open: c.open,
          high: c.high,
          low: c.low,
          close: c.close,
          volume: c.volume,
          ma5: indicatorsMapRef.current.ma5.get(t),
          ma10: indicatorsMapRef.current.ma10.get(t),
          ma20: indicatorsMapRef.current.ma20.get(t),
          bollUp: indicatorsMapRef.current.bollUp.get(t),
          bollMid: indicatorsMapRef.current.bollMid.get(t),
          bollLow: indicatorsMapRef.current.bollLow.get(t),
        });
      }
      onHoverTime?.(t);
    });

    // Auto-load older historical K-lines seamlessly when scrolling near the left edge
    const onLogicalRangeChange = (range: { from: number; to: number } | null) => {
      if (!range) return;
      if (
        range.from < 80 &&
        hasMoreRef.current &&
        !loadingMoreRef.current &&
        onLoadMoreRef.current
      ) {
        const nowMs = Date.now();
        if (nowMs - lastLoadTriggerRef.current > 450) {
          lastLoadTriggerRef.current = nowMs;
          onLoadMoreRef.current();
        }
      }
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onLogicalRangeChange);

    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onLogicalRangeChange);
      resizeObserver.disconnect();
      chart.remove();
      chartRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compact]);

  // 1. Apply candlesticks & volume data with smart TradingView-style viewport management:
  //    - Fresh symbol/interval load: load ALL historical candles in memory & show crisp recent ~160 bars (or Fit All for ALL)
  //    - Older history prepended via left scroll: shift logical range by +addedCount so user position NEVER jumps
  useEffect(() => {
    if (!candleSeriesRef.current || !volumeSeriesRef.current) return;

    const contextKey = `${symbol}|${interval}`;
    const prevRange = chartRef.current?.timeScale().getVisibleLogicalRange() ?? null;

    const cMap = new Map<number, Candle>();
    const candleData = candles.map((c) => {
      cMap.set(c.time, c);
      return {
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      };
    });
    candlesMapRef.current = cMap;
    const tail = candles.length ? { ...candles[candles.length - 1] } : null;
    lastCandleRef.current = tail;
    setLiveBar(tail);

    const volData = candles.map((c) => ({
      time: c.time as UTCTimestamp,
      value: c.volume,
      color: c.close >= c.open ? 'rgba(22, 199, 132, 0.34)' : 'rgba(234, 57, 67, 0.34)',
    }));

    // Adaptive decimal precision (handles BTC, AAPL, DOGE, and micro-priced PEPEUSDT cleanly)
    const samplePx = candles.length ? Math.abs(candles[candles.length - 1].close) : 100;
    const precision = samplePx < 0.0001 ? 8 : samplePx < 0.01 ? 6 : samplePx < 1 ? 4 : 2;
    candleSeriesRef.current.applyOptions({
      priceFormat: { type: 'price', precision, minMove: Math.pow(10, -precision) },
    });

    candleSeriesRef.current.setData(candleData);
    volumeSeriesRef.current.setData(volData);
    setHovered(null);

    const newEarliest = candles.length ? candles[0].time : null;
    const isSameContext = contextKey === prevContextKeyRef.current;
    const wasPrepended =
      isSameContext &&
      prevEarliestRef.current !== null &&
      newEarliest !== null &&
      newEarliest < prevEarliestRef.current &&
      candles.length > prevCountRef.current;

    if (wasPrepended && prevRange) {
      const added = candles.length - prevCountRef.current;
      chartRef.current?.timeScale().setVisibleLogicalRange({
        from: prevRange.from + added,
        to: prevRange.to + added,
      });
    } else if (candleData.length > 0 && (!isSameContext || prevCountRef.current === 0)) {
      if (interval === 'ALL' || candleData.length <= 160) {
        chartRef.current?.timeScale().fitContent();
      } else {
        chartRef.current?.timeScale().setVisibleLogicalRange({
          from: candleData.length - 160,
          to: candleData.length + 6,
        });
      }
    }

    prevContextKeyRef.current = contextKey;
    prevEarliestRef.current = newEarliest;
    prevCountRef.current = candles.length;
  }, [candles, symbol, interval]);

  // 2. Apply indicator overlays independently so toggling MA/BOLL preserves user zoom
  useEffect(() => {
    const toLine = (pts: { time: number; value: number }[]) =>
      pts.map((p) => ({ time: p.time as UTCTimestamp, value: p.value }));

    ma5SeriesRef.current?.setData(showMA5 ? toLine(computed.ma5) : []);
    ma10SeriesRef.current?.setData(showMA10 ? toLine(computed.ma10) : []);
    ma20SeriesRef.current?.setData(showMA20 ? toLine(computed.ma20) : []);

    bollUpRef.current?.setData(showBOLL ? toLine(computed.boll.upper) : []);
    bollMidRef.current?.setData(showBOLL ? toLine(computed.boll.middle) : []);
    bollLowRef.current?.setData(showBOLL ? toLine(computed.boll.lower) : []);
  }, [computed, showMA5, showMA10, showMA20, showBOLL]);

  // Synchronize external crosshair for Multi-Chart mode
  useEffect(() => {
    if (!chartRef.current || !candleSeriesRef.current || syncTime === undefined) return;
    if (syncTime === null) {
      chartRef.current.clearCrosshairPosition();
      return;
    }
    const c = candlesMapRef.current.get(syncTime);
    if (c) {
      chartRef.current.setCrosshairPosition(c.close, syncTime as UTCTimestamp, candleSeriesRef.current);
    }
  }, [syncTime]);

  // Update rightmost live candle smoothly when external stock quote price refreshes
  useEffect(() => {
    if (assetType === 'crypto' || !externalLivePrice || externalLivePrice <= 0) return;
    const cur = lastCandleRef.current;
    if (!cur || !candleSeriesRef.current) return;
    if (Math.abs(cur.close - externalLivePrice) < 1e-8) return;

    const updated: Candle = {
      ...cur,
      close: externalLivePrice,
      high: Math.max(cur.high, externalLivePrice),
      low: Math.min(cur.low, externalLivePrice),
    };
    lastCandleRef.current = updated;
    candlesMapRef.current.set(updated.time, updated);
    try {
      candleSeriesRef.current.update({
        time: updated.time as UTCTimestamp,
        open: updated.open,
        high: updated.high,
        low: updated.low,
        close: updated.close,
      });
    } catch {
      // ignore if chart not ready
    }
    setLiveBar(updated);
  }, [externalLivePrice, assetType]);

  // High-frequency Binance Combined WebSocket (@bookTicker + @trade + @kline) for ALL 12 crypto intervals!
  useEffect(() => {
    if (assetType !== 'crypto') return;

    const lower = symbol.toLowerCase();
    const wsInterval = BINANCE_WS_INTERVAL[interval];
    const streams = [`${lower}@bookTicker`, `${lower}@trade`];
    if (wsInterval) streams.push(`${lower}@kline_${wsInterval}`);

    const stepSec = INTERVAL_SECONDS[interval] ?? 900;
    let active = true;
    let ws: WebSocket | null = null;
    let lastDrawMs = 0;
    let lastLegendMs = 0;

    const applyRealtimeTick = (px: number, addVol = 0, eventSec?: number) => {
      const nowMs = performance.now();
      const cur = lastCandleRef.current;
      if (!cur || !candleSeriesRef.current || !volumeSeriesRef.current) {
        if (nowMs - lastDrawMs >= 80) {
          lastDrawMs = nowMs;
          onLivePrice?.(px);
        }
        return;
      }

      // Roll over cleanly into a new bar when current interval closes (important for 2m/10m/5D/ALL!)
      const tsSec = eventSec ?? Math.floor(Date.now() / 1000);
      const bucket = Math.floor(tsSec / stepSec) * stepSec;
      let nextBar: Candle;
      if (!wsInterval && bucket > cur.time) {
        nextBar = {
          time: bucket,
          open: cur.close,
          high: Math.max(cur.close, px),
          low: Math.min(cur.close, px),
          close: px,
          volume: addVol,
        };
      } else {
        nextBar = {
          time: cur.time,
          open: cur.open,
          high: Math.max(cur.high, px),
          low: Math.min(cur.low, px),
          close: px,
          volume: cur.volume + addVol,
        };
      }

      lastCandleRef.current = nextBar;
      candlesMapRef.current.set(nextBar.time, nextBar);

      // Throttle canvas + header updates to ~12fps (80ms) for silky real-time responsiveness without CPU spikes
      if (addVol > 0 || nowMs - lastDrawMs >= 80) {
        lastDrawMs = nowMs;
        try {
          candleSeriesRef.current.update({
            time: nextBar.time as UTCTimestamp,
            open: nextBar.open,
            high: nextBar.high,
            low: nextBar.low,
            close: nextBar.close,
          });
          volumeSeriesRef.current.update({
            time: nextBar.time as UTCTimestamp,
            value: nextBar.volume,
            color:
              nextBar.close >= nextBar.open
                ? 'rgba(22, 199, 132, 0.34)'
                : 'rgba(234, 57, 67, 0.34)',
          });
        } catch {
          // ignore race during interval switch
        }
        onLivePrice?.(px);
      }

      if (nowMs - lastLegendMs >= 160) {
        lastLegendMs = nowMs;
        setLiveBar({ ...nextBar });
      }
    };

    try {
      ws = new WebSocket(`wss://data-stream.binance.vision/stream?streams=${streams.join('/')}`);
      ws.onmessage = (evt) => {
        if (!active) return;
        try {
          const payload = JSON.parse(evt.data);
          const streamName = String(payload?.stream || '');
          const data = payload?.data;
          if (!data) return;

          if (streamName.endsWith('@bookTicker')) {
            const bid = Number(data.b);
            const ask = Number(data.a);
            if (bid > 0 && ask > 0) {
              const mid = Number(((bid + ask) / 2).toFixed(bid < 0.001 ? 8 : bid < 1 ? 5 : 2));
              applyRealtimeTick(mid, 0);
            }
          } else if (streamName.endsWith('@trade')) {
            const px = Number(data.p);
            const qty = Number(data.q) || 0;
            const tSec = data.T ? Math.floor(Number(data.T) / 1000) : undefined;
            if (px > 0) applyRealtimeTick(px, qty, tSec);
          } else if (streamName.includes('@kline_') && data.k) {
            const k = data.k;
            const t = Math.floor(Number(k.t) / 1000);
            const cur = lastCandleRef.current;
            if (!cur || t < cur.time) return;
            const nextBar: Candle = {
              time: t,
              open: Number(k.o),
              high: Number(k.h),
              low: Number(k.l),
              close: Number(k.c),
              volume: Number(k.v),
            };
            lastCandleRef.current = nextBar;
            candlesMapRef.current.set(t, nextBar);
            candleSeriesRef.current?.update({
              time: t as UTCTimestamp,
              open: nextBar.open,
              high: nextBar.high,
              low: nextBar.low,
              close: nextBar.close,
            });
            volumeSeriesRef.current?.update({
              time: t as UTCTimestamp,
              value: nextBar.volume,
              color:
                nextBar.close >= nextBar.open
                  ? 'rgba(22, 199, 132, 0.34)'
                  : 'rgba(234, 57, 67, 0.34)',
            });
            setLiveBar({ ...nextBar });
            onLivePrice?.(nextBar.close);
          }
        } catch {
          // ignore malformed tick
        }
      };
    } catch {
      // ignore offline WS errors
    }

    return () => {
      active = false;
      if (ws) ws.close();
    };
  }, [symbol, assetType, interval, onLivePrice]);

  const latest = liveBar ?? (candles.length ? candles[candles.length - 1] : null);
  const activeBar = hovered ?? (latest ? {
    ...latest,
    ma5: computed.maps.ma5.get(latest.time),
    ma10: computed.maps.ma10.get(latest.time),
    ma20: computed.maps.ma20.get(latest.time),
    bollUp: computed.maps.bollUp.get(latest.time),
    bollMid: computed.maps.bollMid.get(latest.time),
    bollLow: computed.maps.bollLow.get(latest.time),
  } : null);

  const isQuickInterval = QUICK_INTERVALS.some((q) => q.key === interval);
  const currentIntervalLabel = formatInterval(interval);
  const historySpan =
    candles.length >= 2
      ? `${formatShortYearMonth(candles[0].time)} ~ ${formatShortYearMonth(candles[candles.length - 1].time)}`
      : null;

  const handleFitAll = () => {
    if (!candles.length) return;
    isFitAllRef.current = true;
    chartRef.current?.timeScale().fitContent();
    setStatusMsg(`${t('chartFitAll')} (${candles.length.toLocaleString()} ${t('chartBarsUnit')})`);
  };

  const handleJumpLatest = () => {
    if (!candles.length) return;
    isFitAllRef.current = false;
    if (candles.length <= 160) {
      chartRef.current?.timeScale().fitContent();
    } else {
      chartRef.current?.timeScale().setVisibleLogicalRange({
        from: candles.length - 160,
        to: candles.length + 6,
      });
    }
    setStatusMsg(t('chartJumpLatest'));
  };

  return (
    <div className="flex h-full w-full flex-col bg-[#05070a] select-none">
      {/* Live region outside role="toolbar" for action button feedback (modern-web-guidance: toolbar) */}
      <p role="status" className="sr-only">
        {statusMsg}
      </p>

      {/* Chart Controls Toolbar (modern-web-guidance: toolbar — role="toolbar", focusgroup + fallback, role="group", border separator) */}
      {showToolbar && (
        <div
          ref={toolbarRef}
          role="toolbar"
          aria-label={t('chartToolbarLabel')}
          {...({ focusgroup: 'toolbar wrap' } as Record<string, string>)}
          className="flex min-h-9 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#191f2a] bg-[#080b10] px-3 py-1"
        >
          {/* Left: Quick timeframes + Full dropdown + Indicators + History View Actions */}
          <div className="flex flex-wrap items-center gap-1">
            <div role="group" aria-label="Timeframes" className="flex items-center gap-1">
              {QUICK_INTERVALS.map((item) => {
                const active = interval === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    data-toolbar-item="true"
                    aria-pressed={active}
                    onClick={() => onIntervalChange?.(item.key)}
                    className={`min-h-[24px] min-w-[24px] rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                      active
                        ? 'bg-[#1a2230] text-[#16c784]'
                        : 'text-[#848e9c] hover:bg-[#121721] hover:text-white'
                    }`}
                  >
                    {formatInterval(item.key)}
                  </button>
                );
              })}

              {/* Full 12-interval dropdown */}
              <div ref={dropdownRef} className="relative ml-0.5">
                <button
                  type="button"
                  data-toolbar-item="true"
                  aria-haspopup="menu"
                  aria-expanded={dropdownOpen}
                  onClick={() => setDropdownOpen((v) => !v)}
                  className={`flex min-h-[24px] items-center gap-1 rounded border px-2 py-0.5 font-mono text-[11px] transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                    !isQuickInterval
                      ? 'border-[#16c784]/40 bg-[#16c784]/10 text-[#16c784]'
                      : 'border-[#1f2633] bg-[#0d1118] text-[#9aa5b5] hover:border-[#323d52] hover:text-white'
                  }`}
                >
                  <span>{!isQuickInterval ? currentIntervalLabel : t('moreIntervals')}</span>
                  <ChevronDown aria-hidden="true" className="h-3 w-3" />
                </button>

                {dropdownOpen && (
                  <div className="absolute left-0 top-full z-40 mt-1 grid w-64 grid-cols-3 gap-1 rounded-md border border-[#242c3b] bg-[#0b0f16] p-2 shadow-2xl">
                    {ALL_INTERVALS.map((opt) => {
                      const active = interval === opt.key;
                      return (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => {
                            onIntervalChange?.(opt.key);
                            setDropdownOpen(false);
                          }}
                          className={`rounded px-2 py-1.5 text-center font-mono text-[11px] transition-colors ${
                            active
                              ? 'bg-[#16c784]/20 font-semibold text-[#16c784]'
                              : 'text-[#9aa5b5] hover:bg-[#171e2b] hover:text-white'
                          }`}
                        >
                          {formatInterval(opt.key)}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-1.5 h-4 border-l border-[#1c222e]"
            />

            {/* Indicator Toggles: MA5, MA10, MA20, BOLL */}
            <div role="group" aria-label="Indicators" className="flex items-center gap-1">
              <button
                type="button"
                data-toolbar-item="true"
                aria-pressed={showMA5}
                onClick={() => setShowMA5((v) => !v)}
                className={`min-h-[24px] rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                  showMA5
                    ? 'bg-amber-500/15 text-amber-400 ring-1 ring-inset ring-amber-500/30'
                    : 'text-[#626d7f] hover:text-[#9aa5b5]'
                }`}
              >
                MA5
              </button>
              <button
                type="button"
                data-toolbar-item="true"
                aria-pressed={showMA10}
                onClick={() => setShowMA10((v) => !v)}
                className={`min-h-[24px] rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                  showMA10
                    ? 'bg-cyan-500/15 text-cyan-400 ring-1 ring-inset ring-cyan-500/30'
                    : 'text-[#626d7f] hover:text-[#9aa5b5]'
                }`}
              >
                MA10
              </button>
              <button
                type="button"
                data-toolbar-item="true"
                aria-pressed={showMA20}
                onClick={() => setShowMA20((v) => !v)}
                className={`min-h-[24px] rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                  showMA20
                    ? 'bg-purple-500/15 text-purple-400 ring-1 ring-inset ring-purple-500/30'
                    : 'text-[#626d7f] hover:text-[#9aa5b5]'
                }`}
              >
                MA20
              </button>
              <button
                type="button"
                data-toolbar-item="true"
                aria-pressed={showBOLL}
                onClick={() => setShowBOLL((v) => !v)}
                className={`min-h-[24px] rounded px-2 py-0.5 font-mono text-[11px] font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] ${
                  showBOLL
                    ? 'bg-blue-500/15 text-blue-400 ring-1 ring-inset ring-blue-500/30'
                    : 'text-[#626d7f] hover:text-[#9aa5b5]'
                }`}
              >
                BOLL
              </button>
            </div>

            <span
              role="separator"
              aria-orientation="vertical"
              className="mx-1.5 h-4 border-l border-[#1c222e]"
            />

            {/* History Zoom & Older Data Actions (one-shot action buttons — no aria-pressed) */}
            <div role="group" aria-label="History view" className="flex items-center gap-1">
              <button
                type="button"
                data-toolbar-item="true"
                onClick={handleFitAll}
                title={t('chartFitAll')}
                className="flex min-h-[24px] items-center gap-1 rounded border border-[#1f2633] bg-[#0d1118] px-2 py-0.5 font-mono text-[10px] text-[#9aa5b5] transition-colors hover:border-[#16c784]/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784]"
              >
                <Maximize2 aria-hidden="true" className="h-3 w-3" />
                <span>{t('chartFitAll')}</span>
              </button>
              <button
                type="button"
                data-toolbar-item="true"
                onClick={handleJumpLatest}
                title={t('chartJumpLatest')}
                className="flex min-h-[24px] items-center gap-1 rounded border border-[#1f2633] bg-[#0d1118] px-2 py-0.5 font-mono text-[10px] text-[#9aa5b5] transition-colors hover:border-[#16c784]/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784]"
              >
                <SkipForward aria-hidden="true" className="h-3 w-3" />
                <span>{t('chartJumpLatest')}</span>
              </button>
              {hasMoreHistory && onLoadMoreHistory && (
                <button
                  type="button"
                  data-toolbar-item="true"
                  aria-disabled={loadingMoreHistory ? 'true' : undefined}
                  onClick={() => {
                    if (!loadingMoreHistory) onLoadMoreHistory();
                  }}
                  className="flex min-h-[24px] items-center gap-1 rounded border border-sky-500/40 bg-sky-500/10 px-2 py-0.5 font-mono text-[10px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] aria-disabled:opacity-50"
                >
                  <History aria-hidden="true" className={`h-3 w-3 ${loadingMoreHistory ? 'animate-spin' : ''}`} />
                  <span>{loadingMoreHistory ? t('chartLoadingHistory') : t('chartLoadOlder')}</span>
                </button>
              )}
            </div>
          </div>

          {/* Right: Loaded Historical K-line Count + Date Span + Data source indicator */}
          <div className="flex items-center gap-2 text-[10px] font-mono tabular-nums">
            {(loading || loadingMoreHistory) && (
              <RefreshCw aria-hidden="true" className="h-3 w-3 animate-spin text-[#16c784]" />
            )}
            {candles.length > 0 && (
              <span className="hidden xl:inline-flex items-center gap-1.5 rounded border border-[#1a2230] bg-[#0b0f17] px-2 py-0.5 text-[#8c97a8]">
                <strong className="text-[#d6dde6]">{candles.length.toLocaleString()}</strong>
                <span>{t('chartBarsUnit')}</span>
                {historySpan && <span className="text-[#5e6a7c]">· {historySpan}</span>}
              </span>
            )}
            <span
              className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 ${
                source === 'live'
                  ? 'bg-[#16c784]/10 text-[#16c784]'
                  : 'bg-[#1c222e] text-[#848e9c]'
              }`}
            >
              {source === 'live' && (
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#16c784]" />
              )}
              {source === 'live'
                ? assetType === 'crypto'
                  ? 'BINANCE LIVE · 100ms'
                  : 'MARKET LIVE'
                : 'SIM FEED'}
            </span>
          </div>
        </div>
      )}

      {/* Chart Canvas Area */}
      <div className="relative flex-1 min-h-0 w-full">
        {/* Top-left dynamic OHLCV + MA / BOLL legend */}
        {activeBar && (
          <div className="pointer-events-none absolute left-3 top-2 z-10 flex flex-wrap items-center gap-x-3 gap-y-0.5 font-mono text-[11px] tabular-nums">
            <span className="text-[#9aa5b5]">{formatChartDateTime(activeBar.time)}</span>
            <span className="text-[#6b7688]">
              O <span className="text-[#d6dde6]">{formatPrice(activeBar.open)}</span>
            </span>
            <span className="text-[#6b7688]">
              H <span className="text-[#16c784]">{formatPrice(activeBar.high)}</span>
            </span>
            <span className="text-[#6b7688]">
              L <span className="text-[#ea3943]">{formatPrice(activeBar.low)}</span>
            </span>
            <span className="text-[#6b7688]">
              C{' '}
              <span className={activeBar.close >= activeBar.open ? 'text-[#16c784]' : 'text-[#ea3943]'}>
                {formatPrice(activeBar.close)}
              </span>
            </span>
            <span className="text-[#6b7688]">
              VOL <span className="text-[#9aa5b5]">{formatCompactNumber(activeBar.volume)}</span>
            </span>

            {!compact && showMA5 && activeBar.ma5 !== undefined && (
              <span className="text-amber-400">MA5 {formatPrice(activeBar.ma5)}</span>
            )}
            {!compact && showMA10 && activeBar.ma10 !== undefined && (
              <span className="text-cyan-400">MA10 {formatPrice(activeBar.ma10)}</span>
            )}
            {!compact && showMA20 && activeBar.ma20 !== undefined && (
              <span className="text-purple-400">MA20 {formatPrice(activeBar.ma20)}</span>
            )}
            {!compact && showBOLL && activeBar.bollUp !== undefined && (
              <span className="text-blue-400">
                BOLL({formatPrice(activeBar.bollUp)} / {formatPrice(activeBar.bollMid)} /{' '}
                {formatPrice(activeBar.bollLow)})
              </span>
            )}
          </div>
        )}

        {/* Lightweight Charts Mount Point */}
        <div ref={containerRef} className="h-full w-full" />

        {/* Subtle Gerrard's Watermark in bottom-left of every K-line chart */}
        <div className="pointer-events-none absolute bottom-8 left-4 z-10 select-none">
          <div className="flex items-baseline gap-1.5 opacity-[0.11]">
            <span className="font-mono text-2xl font-bold tracking-[-0.03em] text-white">
              Gerrard&apos;s
            </span>
            <span className="font-mono text-[10px] uppercase tracking-[0.25em] text-[#9aa5b5]">
              {symbol}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
