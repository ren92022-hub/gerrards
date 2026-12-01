import React, { useEffect, useId, useRef, useState } from 'react';
import { Calculator, Layers, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { fetchOptionsChain, placeOptionOrder, placeOrder } from '../api';
import { useI18n } from '../i18n';
import type {
  AssetType,
  MarginMode,
  MarketType,
  OptionChainResponse,
  OptionQuote,
  OptionType,
  OrderType,
  PortfolioSnapshot,
} from '../types';
import { formatCurrency, formatPrice } from '../utils/format';
import { OptionsChainDialog } from './OptionsChainDialog';
import { OptionsSymbolSearch } from './OptionsSymbolSearch';

interface OrderPanelProps {
  symbol: string;
  assetType: AssetType;
  lastPrice: number;
  portfolio: PortfolioSnapshot | null;
  selectedBookPrice?: number | null;
  onOrderSuccess: () => void;
  onSelectSymbol?: (symbol: string) => void;
}

const LEVERAGE_PRESETS = [1, 5, 10, 20, 50, 100, 150];

function estimateLiqPrice(side: 'LONG' | 'SHORT', entry: number, leverage: number): number {
  if (entry <= 0 || leverage <= 0) return 0;
  const mmr = 0.004;
  if (side === 'LONG') {
    return Math.max(0, entry * (1 - 1 / leverage + mmr));
  }
  return entry * (1 + Math.max(0.002, 1 / leverage - mmr));
}

function estimateShortOptionMargin(
  spot: number,
  strike: number,
  optionType: OptionType,
  premium: number,
  multiplier: number,
  contracts: number,
): number {
  const otm = optionType === 'CALL' ? Math.max(0, strike - spot) : Math.max(0, spot - strike);
  let unit = premium + Math.max(0.2 * spot - otm, 0.1 * spot);
  if (optionType === 'PUT') unit = Math.min(unit, strike);
  return Math.max(premium, unit) * multiplier * contracts;
}

function formatQtyDisplay(qty: number): string {
  if (!Number.isFinite(qty) || qty <= 0) return '0';
  const dec = qty < 0.01 ? 6 : qty < 1 ? 4 : qty < 100 ? 3 : 2;
  return qty.toFixed(dec).replace(/\.?0+$/, '');
}

export const OrderPanel: React.FC<OrderPanelProps> = ({
  symbol,
  assetType,
  lastPrice,
  portfolio,
  selectedBookPrice,
  onOrderSuccess,
  onSelectSymbol,
}) => {
  const { t } = useI18n();

  // Triple mode: Spot (1x) | Perpetual Futures (1x-150x) | Options (Calls & Puts)
  const [marketType, setMarketType] = useState<MarketType>('PERP');
  const [spotSide, setSpotSide] = useState<'BUY' | 'SELL'>('BUY');
  const [perpSide, setPerpSide] = useState<'LONG' | 'SHORT'>('LONG');

  const [marginMode, setMarginMode] = useState<MarginMode>('ISOLATED');
  const [leverage, setLeverage] = useState<number>(10);
  const [levMenuOpen, setLevMenuOpen] = useState<boolean>(false);
  const [orderType, setOrderType] = useState<OrderType>('MARKET');

  const [limitPrice, setLimitPrice] = useState('');
  const [triggerPrice, setTriggerPrice] = useState('');
  const [trailingPct, setTrailingPct] = useState('1.5');

  // Default to USDT-denominated order entry (user can toggle USDT <-> Qty seamlessly)
  const [sizeUnit, setSizeUnit] = useState<'USDT' | 'QTY'>('USDT');
  const [amountInput, setAmountInput] = useState('');

  const [enableTpSl, setEnableTpSl] = useState(false);
  const [takeProfit, setTakeProfit] = useState('');
  const [stopLoss, setStopLoss] = useState('');

  // Options trading state
  const [optSide, setOptSide] = useState<'BUY' | 'SELL'>('BUY');
  const [optType, setOptType] = useState<OptionType>('CALL');
  const [optExpiry, setOptExpiry] = useState<string | undefined>(undefined);
  const [optStrike, setOptStrike] = useState<number | null>(null);
  const [optContracts, setOptContracts] = useState<string>('1');
  const [optChain, setOptChain] = useState<OptionChainResponse | null>(null);
  const [chainDialogOpen, setChainDialogOpen] = useState<boolean>(false);

  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  // Built-in Perpetual Futures P&L & Liquidation Calculator Native <dialog> Modal
  const [calcOpen, setCalcOpen] = useState(false);
  const [calcSide, setCalcSide] = useState<'LONG' | 'SHORT'>('LONG');
  const [calcLev, setCalcLev] = useState(20);
  const [calcEntry, setCalcEntry] = useState('');
  const [calcExit, setCalcExit] = useState('');
  const [calcQty, setCalcQty] = useState('1');
  const calcDialogRef = useRef<HTMLDialogElement>(null);
  const calcTitleId = useId();
  const lastPriceRef = useRef<number>(lastPrice);
  lastPriceRef.current = lastPrice;

  // Native <dialog> open/close + Safari light-dismiss fallback for Calculator (modern-web-guidance: platform-controls-dismiss-dialog)
  useEffect(() => {
    const dlg = calcDialogRef.current;
    if (!dlg) return;
    if (calcOpen) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [calcOpen]);

  useEffect(() => {
    const dlg = calcDialogRef.current;
    if (!dlg) return;
    const handleNativeClose = () => {
      dlg.returnValue = '';
      setCalcOpen(false);
    };
    dlg.addEventListener('close', handleNativeClose);

    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dlg.open) dlg.close();
      pressedOutside = false;
    };
    const needsFallback = !('closedBy' in HTMLDialogElement.prototype);
    if (needsFallback) {
      dlg.addEventListener('pointerdown', onPointerDown);
      dlg.addEventListener('pointerup', onPointerUp);
    }
    return () => {
      dlg.removeEventListener('close', handleNativeClose);
      if (needsFallback) {
        dlg.removeEventListener('pointerdown', onPointerDown);
        dlg.removeEventListener('pointerup', onPointerUp);
      }
    };
  }, []);

  // Close leverage popover on Escape without triggering page exit
  useEffect(() => {
    if (!levMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setLevMenuOpen(false);
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [levMenuOpen]);

  // Listen to 'O' keyboard shortcut event to open full Options Chain dialog
  useEffect(() => {
    const onOpenOptions = () => setChainDialogOpen(true);
    window.addEventListener('gerrards:open-options-chain', onOpenOptions);
    return () => window.removeEventListener('gerrards:open-options-chain', onOpenOptions);
  }, []);

  useEffect(() => {
    if (selectedBookPrice && selectedBookPrice > 0 && marketType !== 'OPTION') {
      setOrderType('LIMIT');
      setLimitPrice(String(selectedBookPrice));
    }
  }, [selectedBookPrice, marketType]);

  useEffect(() => {
    setFeedback(null);
    setAmountInput('');
    setTakeProfit('');
    setStopLoss('');
    setLimitPrice('');
    setTriggerPrice('');
    setOptExpiry(undefined);
    setOptStrike(null);
    setOptChain(null);
    setOptContracts(assetType === 'stock' ? '1' : '0.5');
  }, [symbol, assetType]);

  useEffect(() => {
    if (lastPrice <= 0) return;
    const dec = lastPrice < 0.0001 ? 8 : lastPrice < 0.01 ? 6 : lastPrice < 1 ? 4 : 2;
    const formatted = String(Number(lastPrice.toFixed(dec)));
    setLimitPrice((prev) => (prev === '' ? formatted : prev));
    setTriggerPrice((prev) => (prev === '' ? formatted : prev));
  }, [lastPrice, symbol]);

  useEffect(() => {
    if (marketType === 'SPOT' && orderType === 'TRAILING') {
      setOrderType('MARKET');
    }
    setFeedback(null);
  }, [marketType, orderType]);

  // Fetch & refresh live Black-Scholes options chain calmly every 5s (reads lastPriceRef to avoid 12 req/s WS storms!)
  useEffect(() => {
    if (marketType !== 'OPTION' || assetType === 'index') return;
    let active = true;

    const loadOptChain = async () => {
      try {
        const curSpot = lastPriceRef.current;
        const res = await fetchOptionsChain(
          symbol,
          optExpiry,
          curSpot > 0 ? curSpot : undefined,
        );
        if (!active) return;
        setOptChain(res);
        if (!optExpiry) setOptExpiry(res.selected_expiry.expiry_date);
        setOptStrike((prev) => {
          if (prev !== null && res.chain.some((r) => Math.abs(r.strike - prev) < 1e-6)) {
            return prev;
          }
          return res.atm_strike;
        });
      } catch {
        // ignore transient error
      }
    };

    loadOptChain();
    const timer = window.setInterval(loadOptChain, 5000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [marketType, symbol, assetType, optExpiry]);

  const cash = portfolio?.cash ?? 0;
  const spotHolding = portfolio?.spot_positions?.find((p) => p.symbol === symbol);
  const spotHeldQty = spotHolding?.quantity ?? 0;
  const isSpot = marketType === 'SPOT';
  const isOption = marketType === 'OPTION';

  // Active option contract data
  const activeOptRow =
    optChain?.chain.find((r) => optStrike !== null && Math.abs(r.strike - optStrike) < 1e-6) ??
    optChain?.chain.find((r) => r.is_atm) ??
    optChain?.chain[0];
  const activeOption: OptionQuote | null = activeOptRow
    ? optType === 'CALL'
      ? activeOptRow.call
      : activeOptRow.put
    : null;
  const optContractsNum = Math.max(0, Number(optContracts) || 0);
  const optSpot = optChain?.spot_price ?? lastPrice;
  const optPremiumTotal = activeOption
    ? activeOption.mark_price * activeOption.multiplier * optContractsNum
    : 0;
  const optShortMargin =
    activeOption && optSide === 'SELL'
      ? estimateShortOptionMargin(
          optSpot,
          activeOption.strike,
          activeOption.option_type,
          activeOption.mark_price,
          activeOption.multiplier,
          optContractsNum,
        )
      : 0;
  const optEstFee = activeOption
    ? activeOption.asset_type === 'stock'
      ? Math.max(0.01, 0.65 * optContractsNum)
      : Math.min(optSpot * activeOption.multiplier * optContractsNum * 0.0003, optPremiumTotal * 0.125)
    : 0;
  const optCashRequired =
    optSide === 'BUY'
      ? optPremiumTotal + optEstFee
      : Math.max(0, optShortMargin - optPremiumTotal) + optEstFee;

  // Spot / Perp calculations
  const execPrice =
    orderType === 'LIMIT'
      ? Number(limitPrice) || lastPrice
      : orderType === 'TRIGGER'
        ? Number(triggerPrice) || lastPrice
        : lastPrice;

  const inputNum = Math.max(0, Number(amountInput) || 0);
  let qtyNum = 0;
  let notional = 0;
  let estMargin = 0;

  if (!isOption && execPrice > 0 && inputNum > 0) {
    if (sizeUnit === 'USDT') {
      if (isSpot) {
        if (spotSide === 'SELL' && spotHeldQty > 0) {
          const maxSellUsd = spotHeldQty * execPrice;
          const clampedUsd = Math.min(inputNum, maxSellUsd);
          notional = clampedUsd;
          qtyNum = Math.min(spotHeldQty, Number((clampedUsd / execPrice).toFixed(6)));
        } else {
          notional = inputNum;
          qtyNum = Number((inputNum / execPrice).toFixed(6));
        }
        estMargin = notional;
      } else {
        estMargin = inputNum;
        notional = inputNum * leverage;
        qtyNum = Number((notional / execPrice).toFixed(6));
      }
    } else {
      qtyNum = inputNum;
      notional = qtyNum * execPrice;
      estMargin = isSpot ? notional : leverage > 0 ? notional / leverage : notional;
    }
  }

  const estFee = notional * (isSpot ? 0.0005 : 0.0004);
  const estLiq = isSpot || isOption ? 0 : estimateLiqPrice(perpSide, execPrice, leverage);
  const unitTicker = symbol.replace(/USDT$/, '');

  const switchUnit = (nextUnit: 'USDT' | 'QTY') => {
    if (nextUnit === sizeUnit) return;
    if (execPrice > 0 && inputNum > 0) {
      if (nextUnit === 'QTY') {
        setAmountInput(qtyNum > 0 ? formatQtyDisplay(qtyNum) : '');
      } else {
        const usdVal = isSpot ? notional : estMargin;
        setAmountInput(usdVal > 0 ? String(Number(usdVal.toFixed(2))) : '');
      }
    }
    setSizeUnit(nextUnit);
  };

  const applyPct = (pct: number) => {
    if (execPrice <= 0) return;

    if (isSpot) {
      if (spotSide === 'BUY') {
        if (cash <= 0) return;
        const targetSpend = (cash * pct * 0.999) / (1 + 0.0005);
        if (sizeUnit === 'USDT') {
          const roundedUsd = Math.floor(targetSpend * 100) / 100;
          setAmountInput(roundedUsd > 0 ? String(roundedUsd) : '');
        } else {
          const rawQty = targetSpend / execPrice;
          const rounded =
            assetType === 'crypto'
              ? Math.floor(rawQty * 100000) / 100000
              : Math.floor(rawQty * 1000) / 1000;
          setAmountInput(rounded > 0 ? String(rounded) : '');
        }
      } else {
        if (spotHeldQty <= 0) return;
        if (sizeUnit === 'USDT') {
          const usdVal = Math.floor(spotHeldQty * execPrice * pct * 100) / 100;
          setAmountInput(usdVal > 0 ? String(usdVal) : '');
        } else {
          const rounded = Math.floor(spotHeldQty * pct * 100000) / 100000;
          setAmountInput(rounded > 0 ? String(rounded) : '');
        }
      }
      return;
    }

    if (cash <= 0 || leverage <= 0) return;
    const targetMargin = (cash * pct * 0.999) / (1 + leverage * 0.0004);
    if (sizeUnit === 'USDT') {
      const roundedUsd = Math.floor(targetMargin * 100) / 100;
      setAmountInput(roundedUsd > 0 ? String(roundedUsd) : '');
    } else {
      const rawQty = (targetMargin * leverage) / execPrice;
      const rounded =
        assetType === 'crypto'
          ? Math.floor(rawQty * 100000) / 100000
          : Math.floor(rawQty * 1000) / 1000;
      setAmountInput(rounded > 0 ? String(rounded) : '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);

    if (isOption) {
      if (!activeOption || optContractsNum <= 0) {
        setFeedback({ ok: false, msg: t('invalidAmountErr') });
        return;
      }
      setSubmitting(true);
      try {
        const res = (await placeOptionOrder({
          symbol,
          option_type: activeOption.option_type,
          side: optSide,
          strike: activeOption.strike,
          expiry_date: activeOption.expiry_date,
          contracts: optContractsNum,
          spot_price: optSpot,
        })) as { contract_symbol?: string; filled_price?: number };
        setFeedback({
          ok: true,
          msg: `${optSide === 'BUY' ? t('actionOptBuy') : t('actionOptSell')} ${res.contract_symbol ?? activeOption.contract_symbol} @ $${formatPrice(res.filled_price ?? activeOption.mark_price)}`,
        });
        onOrderSuccess();
      } catch (err) {
        setFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (qtyNum <= 0) {
      setFeedback({ ok: false, msg: t('invalidAmountErr') });
      return;
    }
    setSubmitting(true);
    try {
      const res = (await placeOrder({
        symbol,
        market_type: marketType,
        side: isSpot ? spotSide : perpSide,
        order_type: orderType,
        margin_mode: isSpot ? 'ISOLATED' : marginMode,
        leverage: isSpot ? 1 : leverage,
        quantity: qtyNum,
        limit_price: orderType === 'LIMIT' ? Number(limitPrice) : undefined,
        trigger_price: orderType === 'TRIGGER' ? Number(triggerPrice) : undefined,
        trailing_pct: !isSpot && orderType === 'TRAILING' ? Number(trailingPct) : undefined,
        take_profit: !isSpot && enableTpSl && takeProfit ? Number(takeProfit) : undefined,
        stop_loss: !isSpot && enableTpSl && stopLoss ? Number(stopLoss) : undefined,
        market_price: lastPrice,
      })) as { status?: string; filled_price?: number };

      const dirLabel = isSpot
        ? spotSide === 'BUY'
          ? t('actionSpotBuy')
          : t('actionSpotSell')
        : perpSide === 'LONG'
          ? `${t('actionOpenLong')} ${leverage}x`
          : `${t('actionOpenShort')} ${leverage}x`;

      const statusText =
        res.status === 'FILLED'
          ? `${t('filledAt')} $${formatPrice(res.filled_price ?? execPrice)}`
          : t('orderSubmitted');
      setFeedback({ ok: true, msg: `${dirLabel} ${symbol} · ${statusText}` });
      setAmountInput('');
      onOrderSuccess();
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    } finally {
      setSubmitting(false);
    }
  };

  // Calculator math
  const cEntry = Number(calcEntry) || lastPrice;
  const cExit = Number(calcExit) || lastPrice;
  const cQty = Number(calcQty) || 0;
  const cMargin = calcLev > 0 ? (cEntry * cQty) / calcLev : 0;
  const cPnl = calcSide === 'LONG' ? (cExit - cEntry) * cQty : (cEntry - cExit) * cQty;
  const cRoe = cMargin > 0 ? (cPnl / cMargin) * 100 : 0;
  const cLiq = estimateLiqPrice(calcSide, cEntry, calcLev);

  const isGreenAction = isOption
    ? optSide === 'BUY'
    : isSpot
      ? spotSide === 'BUY'
      : perpSide === 'LONG';

  return (
    <div className="relative flex h-full flex-col bg-[#080b10] select-none overflow-y-auto">
      <form onSubmit={handleSubmit} className="flex flex-1 flex-col justify-between p-3.5 space-y-2.5">
        <div className="space-y-2.5">
          {/* Top-Level 3-Mode Switcher: Spot | Perp | Options (accessible tablist + underline indicator) */}
          <div
            role="tablist"
            aria-label="Trading Market Type"
            className="grid grid-cols-3 gap-1 rounded-md border border-[#1c2331] bg-[#0c1017] p-0.5 text-[11px] font-bold"
          >
            <button
              type="button"
              role="tab"
              aria-selected={isSpot}
              onClick={() => setMarketType('SPOT')}
              className={`gerrards-tab rounded py-1.5 transition-colors ${
                isSpot ? 'bg-[#1a2434] text-[#16c784]' : 'text-[#7c8798] hover:text-white'
              }`}
            >
              {t('spotTab')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={marketType === 'PERP'}
              onClick={() => setMarketType('PERP')}
              className={`gerrards-tab rounded py-1.5 transition-colors ${
                marketType === 'PERP'
                  ? 'bg-[#1a2434] text-amber-400'
                  : 'text-[#7c8798] hover:text-white'
              }`}
            >
              {t('perpTab')}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={isOption}
              onClick={() => setMarketType('OPTION')}
              className={`gerrards-tab rounded py-1.5 transition-colors ${
                isOption ? 'bg-[#1a2434] text-sky-400' : 'text-[#7c8798] hover:text-white'
              }`}
            >
              {t('optionsTab')}
            </button>
          </div>

          {/* ==================== OPTIONS MODE ==================== */}
          {isOption ? (
            <>
              {/* Inline Full-Market Options Underlying Search */}
              {onSelectSymbol && (
                <OptionsSymbolSearch
                  compact
                  currentSymbol={assetType === 'index' ? 'SPY' : symbol}
                  onSelectSymbol={onSelectSymbol}
                />
              )}

              {/* Open Full Institutional T-Quote Options Chain & Payoff Dialog (searchable across all markets) */}
              <button
                type="button"
                onClick={() => setChainDialogOpen(true)}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-sky-500/40 bg-sky-500/10 py-1.5 text-[11px] font-semibold text-sky-300 transition-colors hover:bg-sky-500/20 hover:text-white"
              >
                <Layers className="h-3.5 w-3.5" />
                <span>{t('optOpenChainBtn')}</span>
              </button>

              {/* Available Balance */}
              <div className="flex items-center justify-between rounded bg-[#0c1017] px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
                <span className="text-[#6b7688]">{t('availableUsdt')}</span>
                <span className="font-bold text-white">{formatCurrency(cash)}</span>
              </div>

              {/* Buy vs Sell & Call vs Put */}
              <div className="grid grid-cols-2 gap-1.5">
                <div className="grid grid-cols-2 gap-0.5 rounded-md bg-[#0e121a] p-0.5">
                  <button
                    type="button"
                    onClick={() => setOptSide('BUY')}
                    className={`rounded py-1.5 text-[11px] font-bold transition-colors ${
                      optSide === 'BUY'
                        ? 'bg-[#16c784] text-[#04110b]'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('optBuy')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setOptSide('SELL')}
                    className={`rounded py-1.5 text-[11px] font-bold transition-colors ${
                      optSide === 'SELL'
                        ? 'bg-[#ea3943] text-white'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('sellBtn')}
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-0.5 rounded-md bg-[#0e121a] p-0.5">
                  <button
                    type="button"
                    onClick={() => setOptType('CALL')}
                    className={`rounded py-1.5 text-[11px] font-bold transition-colors ${
                      optType === 'CALL'
                        ? 'bg-[#16c784]/20 text-[#16c784] ring-1 ring-inset ring-[#16c784]/40'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    CALL
                  </button>
                  <button
                    type="button"
                    onClick={() => setOptType('PUT')}
                    className={`rounded py-1.5 text-[11px] font-bold transition-colors ${
                      optType === 'PUT'
                        ? 'bg-[#ea3943]/20 text-[#ea3943] ring-1 ring-inset ring-[#ea3943]/40'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    PUT
                  </button>
                </div>
              </div>

              {/* Expiration Pills (single horizontal scrollable row) */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#7c8798]">
                  <span>{t('optExpiryLabel')}</span>
                  <span className="font-mono">
                    {optChain?.selected_expiry.expiry_date ?? '—'}
                  </span>
                </div>
                <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
                  {(optChain?.expirations ?? []).map((exp) => {
                    const active = exp.expiry_date === optChain?.selected_expiry.expiry_date;
                    return (
                      <button
                        key={exp.expiry_date}
                        type="button"
                        onClick={() => setOptExpiry(exp.expiry_date)}
                        className={`flex-none rounded border px-2 py-1 font-mono text-[10px] font-semibold transition-colors ${
                          active
                            ? 'border-sky-400/60 bg-sky-500/15 text-sky-300'
                            : 'border-[#1d2432] bg-[#0c1017] text-[#848e9c] hover:text-white'
                        }`}
                      >
                        {exp.code}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Strike Selector */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#7c8798]">
                  <span>{t('optStrikeLabel')}</span>
                  <span className="font-mono text-[#c3ccd8]">
                    {optChain?.multiplier === 100
                      ? `1 = 100 ${t('optSharesUnit')}`
                      : `1 = 1 ${unitTicker}`}
                  </span>
                </div>
                <select
                  value={activeOption?.strike ?? ''}
                  onChange={(e) => setOptStrike(Number(e.target.value))}
                  aria-label={t('optStrikeLabel')}
                  className="w-full rounded border border-[#242c3b] bg-[#0c1017] px-2.5 py-2 font-mono text-xs font-semibold text-white focus:border-sky-400 focus:outline-none"
                >
                  {(optChain?.chain ?? []).map((row) => {
                    const q = optType === 'CALL' ? row.call : row.put;
                    return (
                      <option key={row.strike} value={row.strike}>
                        ${formatPrice(row.strike)} {row.is_atm ? '[ATM] ' : q.itm ? '[ITM] ' : '[OTM] '}
                        · ${formatPrice(q.mark_price)} (Δ {q.delta.toFixed(2)})
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* Live Black-Scholes Greeks Strip */}
              {activeOption && (
                <div className="grid grid-cols-4 gap-1 rounded border border-[#171f2c] bg-[#0a0e15] p-1.5 text-center font-mono text-[10px] tabular-nums">
                  <div>
                    <div className="text-[9px] text-[#5e6a7c]">IV</div>
                    <div className="font-bold text-amber-400">{activeOption.iv.toFixed(1)}%</div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#5e6a7c]">Δ Delta</div>
                    <div className="font-bold text-white">{activeOption.delta.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#5e6a7c]">Θ / Day</div>
                    <div className="font-bold text-[#ea3943]">{activeOption.theta.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[9px] text-[#5e6a7c]">Γ Gamma</div>
                    <div className="font-bold text-sky-400">{activeOption.gamma.toFixed(4)}</div>
                  </div>
                </div>
              )}

              {/* Contracts Input + Quick Presets */}
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[#848e9c]">
                  <span>{t('optContractsLabel')}</span>
                  {activeOption && (
                    <span className="font-mono text-[10px] text-[#9aa5b5]">
                      {t('optMark')} ${formatPrice(activeOption.mark_price)}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-between rounded border border-[#242c3b] bg-[#0c1017] px-2.5 py-2 focus-within:border-sky-400">
                  <input
                    type="number"
                    step={assetType === 'stock' ? '1' : 'any'}
                    min={assetType === 'stock' ? '1' : '0.01'}
                    value={optContracts}
                    onChange={(e) => setOptContracts(e.target.value)}
                    className="w-full bg-transparent font-mono text-sm font-semibold text-white focus:outline-none tabular-nums"
                  />
                  <span className="ml-2 shrink-0 rounded bg-[#141a24] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#9aa5b5]">
                    {optType}
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-1">
                  {(assetType === 'stock'
                    ? [1, 2, 5, 10]
                    : optSpot > 0 && optSpot < 0.001
                      ? [100000, 500000, 1000000, 5000000]
                      : optSpot > 0 && optSpot < 0.1
                        ? [100, 500, 1000, 5000]
                        : optSpot > 0 && optSpot < 5
                          ? [10, 50, 100, 500]
                          : [0.1, 0.5, 1, 5]
                  ).map((n) => (
                    <button
                      key={n}
                      type="button"
                      onClick={() => setOptContracts(String(n))}
                      className="rounded border border-[#1a202c] bg-[#0d1118] py-1 font-mono text-[10px] text-[#848e9c] hover:border-sky-400/60 hover:text-white"
                    >
                      {n >= 1000000 ? `${n / 1000000}M` : n >= 1000 ? `${n / 1000}K` : n}
                    </button>
                  ))}
                </div>
              </div>

              {/* Options Cost / Margin / Breakeven Summary */}
              <div className="space-y-1 rounded border border-[#151b26] bg-[#0a0d13] px-2.5 py-2 font-mono text-[10px] tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#6b7688]">{t('optTotalPremium')}</span>
                  <span className="font-semibold text-white">{formatCurrency(optPremiumTotal)}</span>
                </div>
                {optSide === 'SELL' && (
                  <div className="flex justify-between">
                    <span className="text-[#6b7688]">{t('optShortMargin')}</span>
                    <span className="text-amber-400">{formatCurrency(optShortMargin)}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-[#6b7688]">{t('optBreakeven')} / {t('feeLabel')}</span>
                  <span>
                    <span className="text-[#16c784]">
                      ${formatPrice(activeOption?.breakeven)}
                    </span>
                    <span className="text-[#5e6a7c]"> · ${optEstFee.toFixed(2)}</span>
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#151b26] pt-1">
                  <span className="text-[#6b7688]">{t('optNetCashNeeded')}</span>
                  <span className="font-bold text-white">{formatCurrency(optCashRequired)}</span>
                </div>
              </div>
            </>
          ) : (
            /* ==================== SPOT & PERP MODES ==================== */
            <>
              {!isSpot ? (
                <>
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setMarginMode((m) => (m === 'ISOLATED' ? 'CROSS' : 'ISOLATED'))
                        }
                        className="rounded border border-[#242c3b] bg-[#0e131c] px-2.5 py-1 text-[11px] font-semibold text-[#d6dde6] hover:border-[#3c4a63]"
                      >
                        {marginMode === 'ISOLATED' ? t('isolatedMode') : t('crossMode')}
                      </button>

                      <button
                        type="button"
                        onClick={() => setLevMenuOpen((v) => !v)}
                        className={`rounded border px-2.5 py-1 font-mono text-[11px] font-bold transition-colors ${
                          leverage >= 50
                            ? 'border-amber-500/50 bg-amber-500/15 text-amber-400'
                            : 'border-[#16c784]/40 bg-[#16c784]/10 text-[#16c784]'
                        }`}
                      >
                        {leverage}x {t('leverageLabel')}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        const pxStr =
                          lastPrice > 0
                            ? String(Number(lastPrice.toFixed(lastPrice < 1 ? 4 : 2)))
                            : '';
                        setCalcEntry(pxStr);
                        setCalcExit(pxStr);
                        setCalcLev(leverage);
                        setCalcSide(perpSide);
                        setCalcOpen(true);
                      }}
                      className="flex items-center gap-1 rounded border border-[#1f2633] bg-[#0d1118] px-2 py-1 text-[10px] text-[#9aa5b5] hover:border-[#36445c] hover:text-white"
                      title={t('calcTitle')}
                    >
                      <Calculator className="h-3 w-3 text-[#16c784]" />
                      <span>{t('calcBtn')}</span>
                    </button>
                  </div>

                  {levMenuOpen && (
                    <div className="rounded-lg border border-[#242c3b] bg-[#0c1017] p-2.5 space-y-2">
                      <div className="flex items-center justify-between text-[11px]">
                        <span className="text-[#848e9c]">{t('perpLeverageMax')}</span>
                        <span className="font-mono font-bold text-white">{leverage}x</span>
                      </div>
                      <input
                        type="range"
                        min={1}
                        max={150}
                        value={leverage}
                        onChange={(e) => setLeverage(Number(e.target.value))}
                        className="w-full accent-[#16c784] cursor-pointer"
                      />
                      <div className="grid grid-cols-7 gap-1">
                        {LEVERAGE_PRESETS.map((lv) => (
                          <button
                            key={lv}
                            type="button"
                            onClick={() => setLeverage(lv)}
                            className={`rounded py-0.5 font-mono text-[10px] font-semibold ${
                              leverage === lv
                                ? 'bg-[#16c784] text-[#04110b]'
                                : 'bg-[#131924] text-[#848e9c] hover:text-white'
                            }`}
                          >
                            {lv}x
                          </button>
                        ))}
                      </div>
                      {leverage >= 50 && (
                        <div className="flex items-center gap-1 text-[10px] text-amber-400">
                          <ShieldAlert className="h-3 w-3 shrink-0" />
                          <span>{t('highLevWarning')}</span>
                        </div>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <div className="flex items-center justify-between rounded border border-[#16c784]/20 bg-[#16c784]/[0.05] px-2.5 py-1.5 text-[10px] text-[#8be9c2]">
                  <span className="flex items-center gap-1">
                    <ShieldCheck className="h-3 w-3 text-[#16c784]" />
                    <span>{t('spotBanner')}</span>
                  </span>
                  <span className="font-mono text-[#7c8798]">{t('feeLabel')} 0.05%</span>
                </div>
              )}

              {/* Available Balance / Spot Held Quantity */}
              <div className="flex items-center justify-between rounded bg-[#0c1017] px-2.5 py-1.5 font-mono text-[11px] tabular-nums">
                {isSpot && spotSide === 'SELL' ? (
                  <>
                    <span className="text-[#6b7688]">{t('sellableSpot')}</span>
                    <span className="font-bold text-white">
                      {formatQtyDisplay(spotHeldQty)} {unitTicker}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="text-[#6b7688]">{t('availableUsdt')}</span>
                    <span className="font-bold text-white">{formatCurrency(cash)}</span>
                  </>
                )}
              </div>

              {/* Direction Tabs */}
              {isSpot ? (
                <div className="grid grid-cols-2 gap-1 rounded-md bg-[#0e121a] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSpotSide('BUY');
                      setFeedback(null);
                    }}
                    className={`rounded py-2 text-xs font-bold transition-colors ${
                      spotSide === 'BUY'
                        ? 'bg-[#16c784] text-[#04110b]'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('spotBuy')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSpotSide('SELL');
                      setFeedback(null);
                    }}
                    className={`rounded py-2 text-xs font-bold transition-colors ${
                      spotSide === 'SELL'
                        ? 'bg-[#ea3943] text-white'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('spotSell')}
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-1 rounded-md bg-[#0e121a] p-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setPerpSide('LONG');
                      setFeedback(null);
                    }}
                    className={`rounded py-2 text-xs font-bold transition-colors ${
                      perpSide === 'LONG'
                        ? 'bg-[#16c784] text-[#04110b]'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('perpLong')}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPerpSide('SHORT');
                      setFeedback(null);
                    }}
                    className={`rounded py-2 text-xs font-bold transition-colors ${
                      perpSide === 'SHORT'
                        ? 'bg-[#ea3943] text-white'
                        : 'text-[#848e9c] hover:text-white'
                    }`}
                  >
                    {t('perpShort')}
                  </button>
                </div>
              )}

              {/* Order Types */}
              <div className="flex items-center justify-between border-b border-[#161c26] pb-1.5 text-[11px]">
                {(
                  (isSpot
                    ? [
                        ['MARKET', t('ordMarket')],
                        ['LIMIT', t('ordLimit')],
                        ['TRIGGER', t('ordTrigger')],
                      ]
                    : [
                        ['MARKET', t('ordMarket')],
                        ['LIMIT', t('ordLimit')],
                        ['TRIGGER', t('ordTrigger')],
                        ['TRAILING', t('ordTrailing')],
                      ]) as readonly (readonly [OrderType, string])[]
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setOrderType(key)}
                    className={`font-medium transition-colors ${
                      orderType === key
                        ? 'text-[#16c784] font-semibold'
                        : 'text-[#6b7688] hover:text-[#c3ccd8]'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Dynamic Price Input */}
              {orderType === 'MARKET' && (
                <div className="flex items-center justify-between rounded border border-[#1d2432] bg-[#0c1017] px-2.5 py-2">
                  <span className="text-[11px] text-[#6b7688]">{t('priceLabel')}</span>
                  <span className="font-mono text-xs text-[#9aa5b5] tabular-nums">
                    {t('bestMarketPrice')} (${formatPrice(lastPrice)})
                  </span>
                </div>
              )}

              {orderType === 'LIMIT' && (
                <div className="flex items-center justify-between rounded border border-[#1d2432] bg-[#0c1017] px-2.5 py-2">
                  <span className="text-[11px] text-[#6b7688]">{t('limitPriceLabel')}</span>
                  <input
                    type="number"
                    step="any"
                    value={limitPrice}
                    onChange={(e) => setLimitPrice(e.target.value)}
                    placeholder={t('limitPricePh')}
                    className="w-32 bg-transparent text-right font-mono text-xs text-white focus:outline-none tabular-nums"
                  />
                </div>
              )}

              {orderType === 'TRIGGER' && (
                <div className="flex items-center justify-between rounded border border-[#1d2432] bg-[#0c1017] px-2.5 py-2">
                  <span className="text-[11px] text-[#6b7688]">{t('triggerPriceLabel')}</span>
                  <input
                    type="number"
                    step="any"
                    value={triggerPrice}
                    onChange={(e) => setTriggerPrice(e.target.value)}
                    placeholder={t('triggerPricePh')}
                    className="w-32 bg-transparent text-right font-mono text-xs text-white focus:outline-none tabular-nums"
                  />
                </div>
              )}

              {!isSpot && orderType === 'TRAILING' && (
                <div className="flex items-center justify-between rounded border border-[#1d2432] bg-[#0c1017] px-2.5 py-2">
                  <span className="text-[11px] text-[#6b7688]">{t('callbackPctLabel')}</span>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    max="50"
                    value={trailingPct}
                    onChange={(e) => setTrailingPct(e.target.value)}
                    className="w-24 bg-transparent text-right font-mono text-xs text-white focus:outline-none tabular-nums"
                  />
                </div>
              )}

              {/* USDT / Qty Dual-Mode Input */}
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#848e9c]">
                    {sizeUnit === 'USDT'
                      ? isSpot
                        ? t('amountUsdtLabel')
                        : t('marginUsdtLabel')
                      : t('sizeQtyLabel')}
                  </span>
                  <div className="flex items-center rounded border border-[#1f2633] bg-[#0c1017] p-0.5 font-mono text-[10px]">
                    <button
                      type="button"
                      onClick={() => switchUnit('USDT')}
                      className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                        sizeUnit === 'USDT'
                          ? 'bg-[#16c784]/20 text-[#16c784]'
                          : 'text-[#6b7688] hover:text-white'
                      }`}
                    >
                      {t('unitUsdt')}
                    </button>
                    <button
                      type="button"
                      onClick={() => switchUnit('QTY')}
                      className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                        sizeUnit === 'QTY'
                          ? 'bg-[#16c784]/20 text-[#16c784]'
                          : 'text-[#6b7688] hover:text-white'
                      }`}
                    >
                      {t('unitQty')}
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between rounded border border-[#242c3b] bg-[#0c1017] px-2.5 py-2 focus-within:border-[#16c784]/70">
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={amountInput}
                    onChange={(e) => setAmountInput(e.target.value)}
                    placeholder={
                      sizeUnit === 'USDT' ? '1000' : assetType === 'crypto' ? '0.5' : '10'
                    }
                    className="w-full bg-transparent font-mono text-sm font-semibold text-white placeholder-[#4c5666] focus:outline-none tabular-nums"
                  />
                  <span className="ml-2 shrink-0 rounded bg-[#141a24] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#9aa5b5]">
                    {sizeUnit === 'USDT' ? 'USDT' : unitTicker}
                  </span>
                </div>

                <div className="flex items-center justify-between px-0.5 font-mono text-[10px] text-[#7c8798] tabular-nums">
                  {sizeUnit === 'USDT' ? (
                    <>
                      <span>
                        {t('estQtyPrefix')}{' '}
                        <span className="text-[#d6dde6]">
                          ≈ {formatQtyDisplay(qtyNum)} {unitTicker}
                        </span>
                      </span>
                      {!isSpot && (
                        <span>
                          {t('positionValuePrefix')}{' '}
                          <span className="text-amber-400">{formatCurrency(notional)}</span>
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span>
                        {t('positionValuePrefix')}{' '}
                        <span className="text-[#d6dde6]">{formatCurrency(notional)}</span>
                      </span>
                      {!isSpot && (
                        <span>
                          {t('colMargin')}{' '}
                          <span className="text-[#16c784]">{formatCurrency(estMargin)}</span>
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* Quick % Buttons */}
              <div className="grid grid-cols-5 gap-1">
                {[0.1, 0.25, 0.5, 0.75, 1].map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => applyPct(p)}
                    className="rounded border border-[#1a202c] bg-[#0d1118] py-1 font-mono text-[10px] font-medium text-[#848e9c] transition-colors hover:border-[#16c784]/50 hover:text-white"
                  >
                    {p * 100}%
                  </button>
                ))}
              </div>

              {/* Perp TP / SL */}
              {!isSpot && (
                <div>
                  <label className="flex cursor-pointer items-center gap-1.5 text-[11px] text-[#9aa5b5]">
                    <input
                      type="checkbox"
                      checked={enableTpSl}
                      onChange={(e) => setEnableTpSl(e.target.checked)}
                      className="h-3.5 w-3.5 rounded accent-[#16c784]"
                    />
                    <span>{t('tpSlCheck')}</span>
                  </label>
                  {enableTpSl && (
                    <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                      <input
                        type="number"
                        step="any"
                        value={takeProfit}
                        onChange={(e) => setTakeProfit(e.target.value)}
                        placeholder={t('tpPh')}
                        className="rounded border border-[#1d2432] bg-[#0c1017] px-2 py-1.5 font-mono text-[11px] text-[#16c784] placeholder-[#4c5666] focus:outline-none"
                      />
                      <input
                        type="number"
                        step="any"
                        value={stopLoss}
                        onChange={(e) => setStopLoss(e.target.value)}
                        placeholder={t('slPh')}
                        className="rounded border border-[#1d2432] bg-[#0c1017] px-2 py-1.5 font-mono text-[11px] text-[#ea3943] placeholder-[#4c5666] focus:outline-none"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Live Summary Readout */}
              <div className="space-y-1 rounded border border-[#151b26] bg-[#0a0d13] px-2.5 py-2 font-mono text-[10px] tabular-nums">
                {isSpot ? (
                  <>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('estOrderValue')}</span>
                      <span className="font-semibold text-white">{formatCurrency(notional)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('estFeeLabel')} (0.05%)</span>
                      <span className="text-[#9aa5b5]">${estFee.toFixed(2)}</span>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('reqMarginNotional')}</span>
                      <span className="text-[#d6dde6]">
                        {formatCurrency(estMargin)} / {formatCurrency(notional)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('estLiqFee')}</span>
                      <span>
                        <span className="text-amber-400">${formatPrice(estLiq)}</span>
                        <span className="text-[#5e6a7c]"> · ${estFee.toFixed(2)}</span>
                      </span>
                    </div>
                  </>
                )}
              </div>
            </>
          )}
        </div>

        {/* Feedback & Submit */}
        <div className="space-y-2 pt-2">
          {feedback && (
            <div
              className={`truncate rounded px-2.5 py-1.5 text-[11px] ${
                feedback.ok
                  ? 'bg-[#16c784]/15 text-[#16c784]'
                  : 'bg-[#ea3943]/15 text-[#ea3943]'
              }`}
              title={feedback.msg}
            >
              {feedback.msg}
            </div>
          )}
          <button
            type="submit"
            disabled={submitting || assetType === 'index' || (isOption && !activeOption)}
            className={`w-full rounded-md py-2.5 text-xs font-bold tracking-wide transition-opacity disabled:cursor-not-allowed disabled:opacity-40 ${
              isGreenAction
                ? 'bg-[#16c784] text-[#04110b] hover:bg-[#19dc92]'
                : 'bg-[#ea3943] text-white hover:bg-[#f54953]'
            }`}
          >
            {assetType === 'index'
              ? t('indexNotTradable')
              : submitting
                ? t('submittingOrder')
                : isOption
                  ? `${optSide === 'BUY' ? t('optBuy') : t('optSell')} ${activeOption?.contract_symbol ?? `${symbol} ${optType}`}`
                  : isSpot
                    ? `${spotSide === 'BUY' ? t('spotBuy') : t('spotSell')} ${symbol}`
                    : `${perpSide === 'LONG' ? t('perpLong') : t('perpShort')} ${symbol} (${leverage}x)`}
          </button>
        </div>
      </form>

      {/* Full Institutional Options Chain & Payoff Native <dialog> Modal */}
      <OptionsChainDialog
        open={chainDialogOpen}
        symbol={assetType === 'index' ? 'SPY' : symbol}
        spotPrice={assetType === 'index' ? undefined : lastPrice}
        availableCash={cash}
        onClose={() => setChainDialogOpen(false)}
        onOrderSuccess={onOrderSuccess}
        onOpenChart={
          onSelectSymbol
            ? (sym) => {
                setChainDialogOpen(false);
                onSelectSymbol(sym);
              }
            : undefined
        }
        onSelectContract={(contract, side) => {
          if (contract.underlying !== symbol && onSelectSymbol) {
            onSelectSymbol(contract.underlying);
          }
          setMarketType('OPTION');
          setOptSide(side);
          setOptType(contract.option_type);
          setOptExpiry(contract.expiry_date);
          setOptStrike(contract.strike);
        }}
      />

      {/* Built-in Futures P&L / Liquidation Calculator Native <dialog> Modal */}
      <dialog
        ref={calcDialogRef}
        aria-labelledby={calcTitleId}
        className="gerrards-dialog w-[min(448px,94vw)]"
        {...({ closedby: 'any' } as Record<string, string>)}
      >
        <div className="w-full rounded-xl border border-[#242c3b] bg-[#0b0f16] p-5 text-[#e6edf3] shadow-2xl">
          <div className="mb-4 flex items-center justify-between border-b border-[#191f2a] pb-3">
            <div className="flex items-center gap-2">
              <Calculator aria-hidden="true" className="h-4 w-4 text-[#16c784]" />
              <h1 id={calcTitleId} className="text-sm font-bold text-white">
                {t('calcTitle')} ({symbol})
              </h1>
            </div>
            <button
              type="button"
              aria-label="Close"
              onClick={() => calcDialogRef.current?.close()}
              className="rounded p-1 text-[#7c8798] hover:bg-[#171f2c] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-1.5 rounded bg-[#0e131b] p-1">
                <button
                  type="button"
                  onClick={() => setCalcSide('LONG')}
                  className={`rounded py-1.5 text-xs font-bold ${
                    calcSide === 'LONG' ? 'bg-[#16c784] text-[#04110b]' : 'text-[#848e9c]'
                  }`}
                >
                  {t('longShort')}
                </button>
                <button
                  type="button"
                  onClick={() => setCalcSide('SHORT')}
                  className={`rounded py-1.5 text-xs font-bold ${
                    calcSide === 'SHORT' ? 'bg-[#ea3943] text-white' : 'text-[#848e9c]'
                  }`}
                >
                  {t('shortShort')}
                </button>
              </div>

              <div>
                <div className="mb-1 flex justify-between text-xs">
                  <span className="text-[#848e9c]">{t('perpLeverageMax')}</span>
                  <span className="font-mono font-bold text-[#16c784]">{calcLev}x</span>
                </div>
                <input
                  type="range"
                  min={1}
                  max={150}
                  value={calcLev}
                  onChange={(e) => setCalcLev(Number(e.target.value))}
                  className="w-full accent-[#16c784]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2 font-mono text-xs">
                <label className="space-y-1">
                  <span className="text-[11px] text-[#7c8798]">{t('entryPriceLabel')}</span>
                  <input
                    type="number"
                    step="any"
                    value={calcEntry}
                    onChange={(e) => setCalcEntry(e.target.value)}
                    className="w-full rounded border border-[#242c3b] bg-[#0e131c] px-2 py-1.5 text-white focus:border-[#16c784] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#7c8798]">{t('exitPriceLabel')}</span>
                  <input
                    type="number"
                    step="any"
                    value={calcExit}
                    onChange={(e) => setCalcExit(e.target.value)}
                    className="w-full rounded border border-[#242c3b] bg-[#0e131c] px-2 py-1.5 text-white focus:border-[#16c784] focus:outline-none"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[#7c8798]">{t('sizeQtyLabel')}</span>
                  <input
                    type="number"
                    step="any"
                    value={calcQty}
                    onChange={(e) => setCalcQty(e.target.value)}
                    className="w-full rounded border border-[#242c3b] bg-[#0e131c] px-2 py-1.5 text-white focus:border-[#16c784] focus:outline-none"
                  />
                </label>
              </div>

              <div className="rounded-lg border border-[#1d2432] bg-[#080b10] p-3 font-mono text-xs space-y-2 tabular-nums">
                <div className="flex justify-between">
                  <span className="text-[#7c8798]">{t('initialMarginLabel')}</span>
                  <span className="font-bold text-white">{formatCurrency(cMargin)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#7c8798]">{t('estPnlLabel')}</span>
                  <span className={`font-bold ${cPnl >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'}`}>
                    {cPnl >= 0 ? '+' : ''}
                    {formatCurrency(cPnl)}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#7c8798]">{t('estRoeLabel')}</span>
                  <span className={`font-bold ${cRoe >= 0 ? 'text-[#16c784]' : 'text-[#ea3943]'}`}>
                    {cRoe >= 0 ? '+' : ''}
                    {cRoe.toFixed(2)}%
                  </span>
                </div>
                <div className="flex justify-between border-t border-[#191f2a] pt-2">
                  <span className="text-[#7c8798]">{t('estLiqPriceLabel')}</span>
                  <span className="font-bold text-amber-400">${formatPrice(cLiq)}</span>
                </div>
              </div>
            </div>
          </div>
      </dialog>
    </div>
  );
};
