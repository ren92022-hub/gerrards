import React from 'react';
import { useI18n } from '../i18n';
import type { OrderBook as OrderBookData } from '../types';
import { formatCompactNumber, formatPrice } from '../utils/format';

interface OrderBookProps {
  orderBook: OrderBookData | null;
  lastPrice: number;
  positive: boolean;
  levels?: number;
  compact?: boolean;
  onSelectPrice?: (price: number) => void;
}

export const OrderBook: React.FC<OrderBookProps> = ({
  orderBook,
  lastPrice,
  positive,
  levels = 7,
  compact = false,
  onSelectPrice,
}) => {
  const { t } = useI18n();
  const asks = orderBook ? [...orderBook.asks.slice(0, levels)].reverse() : [];
  const bids = orderBook ? orderBook.bids.slice(0, levels) : [];

  const maxQty = Math.max(
    1e-9,
    ...asks.map((a) => a.qty),
    ...bids.map((b) => b.qty),
  );

  const buyRatio = orderBook?.buy_ratio ?? 50;
  const sellRatio = orderBook?.sell_ratio ?? 50;

  return (
    <div className="flex h-full flex-col bg-[#080b10] select-none overflow-hidden">
      {/* Header */}
      <div
        className={`flex items-center justify-between border-b border-[#191f2a] px-3 shrink-0 ${
          compact ? 'py-1.5' : 'py-2'
        }`}
      >
        <div className="flex items-center gap-2">
          <span className="text-[11px] font-semibold tracking-wide text-[#e2e8f0]">
            {t('orderBookTitle')}
          </span>
        </div>
        <span className="font-mono text-[10px] text-[#8491a3]">
          {orderBook?.source ?? 'Loading...'}
        </span>
      </div>

      {/* Buy vs Sell Volume Pressure Bar (GPU scaleX, zero layout thrashing at 100ms ticks) */}
      <div className={`border-b border-[#151b26] px-3 shrink-0 ${compact ? 'py-1' : 'py-1.5'}`}>
        <div className="mb-1 flex items-center justify-between font-mono text-[10px] tabular-nums">
          <span className="text-[#16c784]">
            {t('buyVol')} {formatCompactNumber(orderBook?.total_bid_vol)} ({buyRatio.toFixed(1)}%)
          </span>
          <span className="text-[#ea3943]">
            ({sellRatio.toFixed(1)}%) {t('sellVol')} {formatCompactNumber(orderBook?.total_ask_vol)}
          </span>
        </div>
        <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-[#ea3943]/85">
          <div
            className="absolute inset-0 origin-left bg-[#16c784] transition-transform duration-200 ease-out"
            style={{ transform: `scaleX(${Math.max(0, Math.min(1, buyRatio / 100))})` }}
          />
        </div>
      </div>

      {/* Column labels (WCAG AA contrast) */}
      <div className="grid grid-cols-3 px-3 py-0.5 font-mono text-[10px] text-[#8491a3] shrink-0">
        <span>{t('colPriceUsd')}</span>
        <span className="text-right">{t('colQty')}</span>
        <span className="text-right">{t('colTotal')}</span>
      </div>

      {/* Asks (Sell side - Red; depth bar uses GPU transform scaleX instead of layout width) */}
      <div className="flex flex-1 flex-col justify-end overflow-hidden px-1">
        {asks.map((lvl, idx) => {
          const ratio = Math.max(0.02, Math.min(1, lvl.qty / maxQty));
          return (
            <button
              key={`ask-${idx}-${lvl.price}`}
              type="button"
              onClick={() => onSelectPrice?.(lvl.price)}
              className={`group relative grid grid-cols-3 items-center px-2 font-mono text-[11px] tabular-nums transition-colors duration-100 hover:bg-[#141a24] ${
                compact ? 'py-[1.5px]' : 'py-[2.5px]'
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 origin-right bg-[#ea3943]/12 transition-transform duration-150 ease-out"
                style={{ transform: `scaleX(${ratio})` }}
              />
              <span className="relative z-10 text-left font-medium text-[#ea3943]">
                {formatPrice(lvl.price)}
              </span>
              <span className="relative z-10 text-right text-[#d5deeb]">
                {formatCompactNumber(lvl.qty)}
              </span>
              <span className="relative z-10 text-right text-[#8491a3]">
                {formatCompactNumber(lvl.price * lvl.qty)}
              </span>
            </button>
          );
        })}
      </div>

      {/* Center Last Price & Spread Strip */}
      <div
        className={`flex items-center justify-between border-y border-[#191f2a] bg-[#0c1017] px-3 shrink-0 ${
          compact ? 'my-0.5 py-1' : 'my-1 py-1.5'
        }`}
      >
        <span
          className={`font-mono font-bold tabular-nums ${
            compact ? 'text-xs' : 'text-sm'
          } ${positive ? 'text-[#16c784]' : 'text-[#ea3943]'}`}
        >
          ${formatPrice(lastPrice)}
        </span>
        <span className="font-mono text-[10px] text-[#8d99ab] tabular-nums">
          {t('spreadLabel')} {orderBook ? `${orderBook.spread_pct.toFixed(3)}%` : '—'}
        </span>
      </div>

      {/* Bids (Buy side - Green; GPU scaleX depth bar) */}
      <div className="flex flex-1 flex-col justify-start overflow-hidden px-1 pb-0.5">
        {bids.map((lvl, idx) => {
          const ratio = Math.max(0.02, Math.min(1, lvl.qty / maxQty));
          return (
            <button
              key={`bid-${idx}-${lvl.price}`}
              type="button"
              onClick={() => onSelectPrice?.(lvl.price)}
              className={`group relative grid grid-cols-3 items-center px-2 font-mono text-[11px] tabular-nums transition-colors duration-100 hover:bg-[#141a24] ${
                compact ? 'py-[1.5px]' : 'py-[2.5px]'
              }`}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 origin-right bg-[#16c784]/12 transition-transform duration-150 ease-out"
                style={{ transform: `scaleX(${ratio})` }}
              />
              <span className="relative z-10 text-left font-medium text-[#16c784]">
                {formatPrice(lvl.price)}
              </span>
              <span className="relative z-10 text-right text-[#d5deeb]">
                {formatCompactNumber(lvl.qty)}
              </span>
              <span className="relative z-10 text-right text-[#8491a3]">
                {formatCompactNumber(lvl.price * lvl.qty)}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
};
