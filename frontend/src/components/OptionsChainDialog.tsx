import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Activity, ExternalLink, Layers, RefreshCw, ShieldAlert, TrendingUp, X } from 'lucide-react';
import { fetchOptionsChain, placeOptionOrder } from '../api';
import { useI18n } from '../i18n';
import type { OptionChainResponse, OptionQuote, OptionType } from '../types';
import { formatCurrency, formatPrice } from '../utils/format';
import { OptionsSymbolSearch } from './OptionsSymbolSearch';

interface OptionsChainDialogProps {
  open: boolean;
  symbol: string;
  spotPrice?: number;
  availableCash: number;
  allowSymbolSwitch?: boolean;
  onClose: () => void;
  onOrderSuccess: () => void;
  onSelectContract?: (contract: OptionQuote, side: 'BUY' | 'SELL') => void;
  onOpenChart?: (symbol: string) => void;
}

function getContractPresets(assetType: string, spot: number): number[] {
  if (assetType === 'stock') return [1, 2, 5, 10];
  if (spot > 0 && spot < 0.001) return [100000, 500000, 1000000, 5000000];
  if (spot > 0 && spot < 0.1) return [100, 500, 1000, 5000];
  if (spot > 0 && spot < 5) return [10, 50, 100, 500];
  return [0.1, 0.5, 1, 5];
}

function estimateShortMargin(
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

export const OptionsChainDialog: React.FC<OptionsChainDialogProps> = ({
  open,
  symbol,
  spotPrice,
  availableCash,
  onClose,
  onOrderSuccess,
  onSelectContract,
  onOpenChart,
}) => {
  const { t } = useI18n();
  const titleId = useId();
  const captionId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);

  const [activeSymbol, setActiveSymbol] = useState(symbol);
  const [selectedExpiry, setSelectedExpiry] = useState<string | undefined>(undefined);
  const [chainData, setChainData] = useState<OptionChainResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [chainError, setChainError] = useState<string | null>(null);

  const [picked, setPicked] = useState<OptionQuote | null>(null);
  const [orderSide, setOrderSide] = useState<'BUY' | 'SELL'>('BUY');
  const [contractsInput, setContractsInput] = useState('1');
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const lastSymbolForDefaultQtyRef = useRef<string>('');

  useEffect(() => {
    setActiveSymbol(symbol);
    setSelectedExpiry(undefined);
    setPicked(null);
    setFeedback(null);
    setChainError(null);
  }, [symbol]);

  const handleSwitchSymbol = (nextSym: string) => {
    if (nextSym === activeSymbol) return;
    setActiveSymbol(nextSym);
    setSelectedExpiry(undefined);
    setChainData(null);
    setPicked(null);
    setFeedback(null);
    setChainError(null);
  };

  // Native <dialog> open/close lifecycle + Safari light-dismiss fallback (modern-web-guidance: dialog)
  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    if (open) {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open]);

  useEffect(() => {
    const dlg = dialogRef.current;
    if (!dlg) return;

    const handleNativeClose = () => {
      dlg.returnValue = '';
      onClose();
    };
    dlg.addEventListener('close', handleNativeClose);

    // Progressive-enhancement fallback for browsers lacking <dialog closedby="any">
    let pressedOutside = false;
    const isOutside = (e: PointerEvent) => {
      const r = dlg.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    const onPointerDown = (e: PointerEvent) => {
      pressedOutside = isOutside(e);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (pressedOutside && isOutside(e) && dlg.open) {
        dlg.close();
      }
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
  }, [onClose]);

  const loadChain = async (sym: string, exp?: string) => {
    setLoading(true);
    setChainError(null);
    try {
      const passSpot = sym === symbol && spotPrice && spotPrice > 0 ? spotPrice : undefined;
      const res = await fetchOptionsChain(sym, exp, passSpot);
      setChainData(res);
      setSelectedExpiry(res.selected_expiry.expiry_date);

      if (lastSymbolForDefaultQtyRef.current !== res.symbol) {
        lastSymbolForDefaultQtyRef.current = res.symbol;
        const presets = getContractPresets(res.asset_type, res.spot_price);
        setContractsInput(String(res.asset_type === 'stock' ? presets[0] : presets[1] ?? presets[0]));
      }

      setPicked((prev) => {
        if (prev && prev.underlying === res.symbol && prev.expiry_date === res.selected_expiry.expiry_date) {
          const row = res.chain.find((r) => Math.abs(r.strike - prev.strike) < 1e-6);
          if (row) return prev.option_type === 'CALL' ? row.call : row.put;
        }
        const atm = res.chain.find((r) => r.is_atm) ?? res.chain[Math.floor(res.chain.length / 2)];
        return atm ? atm.call : null;
      });
    } catch (err) {
      setChainError(err instanceof Error ? err.message : t('optChainLoadError'));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open) return;
    loadChain(activeSymbol, selectedExpiry);
    const timer = window.setInterval(() => loadChain(activeSymbol, selectedExpiry), 5000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, activeSymbol, selectedExpiry]);

  const contractsNum = Math.max(0, Number(contractsInput) || 0);
  const spot = chainData?.spot_price ?? spotPrice ?? 0;

  // Expiration payoff curve math (SVG coordinates)
  const payoffChart = useMemo(() => {
    if (!picked || spot <= 0 || contractsNum <= 0) return null;
    const minPx = Math.max(0.0001, spot * 0.72);
    const maxPx = spot * 1.28;
    const samples = 60;
    const pts: { px: number; pnl: number }[] = [];

    for (let i = 0; i <= samples; i++) {
      const px = minPx + ((maxPx - minPx) * i) / samples;
      const intrinsic =
        picked.option_type === 'CALL'
          ? Math.max(0, px - picked.strike)
          : Math.max(0, picked.strike - px);
      const pnlPerUnit =
        orderSide === 'BUY' ? intrinsic - picked.mark_price : picked.mark_price - intrinsic;
      pts.push({ px, pnl: pnlPerUnit * picked.multiplier * contractsNum });
    }

    const pnls = pts.map((p) => p.pnl);
    const maxPnl = Math.max(10, ...pnls);
    const minPnl = Math.min(-10, ...pnls);
    const pad = Math.max(Math.abs(maxPnl), Math.abs(minPnl)) * 0.14;
    const yMax = maxPnl + pad;
    const yMin = minPnl - pad;

    const W = 440;
    const H = 128;
    const mapX = (px: number) => ((px - minPx) / (maxPx - minPx)) * W;
    const mapY = (pnl: number) => H - ((pnl - yMin) / (yMax - yMin)) * H;
    const zeroY = mapY(0);

    const linePath = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'}${mapX(p.px).toFixed(1)},${mapY(p.pnl).toFixed(1)}`)
      .join(' ');

    const posPts = pts.map((p) => `${mapX(p.px).toFixed(1)},${mapY(Math.max(0, p.pnl)).toFixed(1)}`);
    const posArea = `M${mapX(minPx).toFixed(1)},${zeroY.toFixed(1)} L${posPts.join(' L')} L${mapX(maxPx).toFixed(1)},${zeroY.toFixed(1)} Z`;

    const negPts = pts.map((p) => `${mapX(p.px).toFixed(1)},${mapY(Math.min(0, p.pnl)).toFixed(1)}`);
    const negArea = `M${mapX(minPx).toFixed(1)},${zeroY.toFixed(1)} L${negPts.join(' L')} L${mapX(maxPx).toFixed(1)},${zeroY.toFixed(1)} Z`;

    const spotX = mapX(spot);
    const beX =
      picked.breakeven >= minPx && picked.breakeven <= maxPx ? mapX(picked.breakeven) : null;

    return { W, H, zeroY, linePath, posArea, negArea, spotX, beX, minPx, maxPx, maxPnl, minPnl };
  }, [picked, spot, contractsNum, orderSide]);

  const premiumTotal = picked ? picked.mark_price * picked.multiplier * contractsNum : 0;
  const shortMargin =
    picked && orderSide === 'SELL'
      ? estimateShortMargin(
          spot,
          picked.strike,
          picked.option_type,
          picked.mark_price,
          picked.multiplier,
          contractsNum,
        )
      : 0;
  const estFee = picked
    ? picked.asset_type === 'stock'
      ? Math.max(0.01, 0.65 * contractsNum)
      : Math.min(spot * picked.multiplier * contractsNum * 0.0003, premiumTotal * 0.125)
    : 0;
  const cashNeeded =
    orderSide === 'BUY'
      ? premiumTotal + estFee
      : Math.max(0, shortMargin - premiumTotal) + estFee;

  const handlePlaceOption = async () => {
    if (!picked || contractsNum <= 0) {
      setFeedback({ ok: false, msg: t('invalidAmountErr') });
      return;
    }
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = (await placeOptionOrder({
        symbol: picked.underlying,
        option_type: picked.option_type,
        side: orderSide,
        strike: picked.strike,
        expiry_date: picked.expiry_date,
        contracts: contractsNum,
        spot_price: spot,
      })) as { contract_symbol?: string; filled_price?: number };
      setFeedback({
        ok: true,
        msg: `${orderSide === 'BUY' ? t('actionOptBuy') : t('actionOptSell')} ${res.contract_symbol ?? picked.contract_symbol} @ $${formatPrice(res.filled_price ?? picked.mark_price)}`,
      });
      onOrderSuccess();
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : t('orderFailedErr') });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      className="gerrards-dialog w-[min(1180px,95vw)] max-h-[90vh]"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="flex min-h-[540px] max-h-[90vh] w-full flex-col overflow-hidden rounded-xl border border-[#242c3b] bg-[#080b10] text-[#e6edf3] shadow-[0_24px_80px_rgba(0,0,0,0.85)]">
        {/* Header (z-30 so full-market search dropdown renders cleanly over sticky chain headers) */}
        <div className="relative z-30 flex flex-wrap items-center justify-between gap-3 border-b border-[#191f2a] bg-[#0a0e15] px-5 py-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#16c784]/15 text-[#16c784]">
              <Layers className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <h1 id={titleId} className="truncate text-sm font-bold text-white">
                {t('optChainModalTitle')} · {activeSymbol}
              </h1>
              <div className="mt-0.5 flex flex-wrap items-center gap-3 font-mono text-[11px] text-[#848e9c] tabular-nums">
                <span>
                  {t('optSpotPrice')}:{' '}
                  <strong className="text-white">${formatPrice(spot)}</strong>
                </span>
                <span>
                  {t('optBaseIv')}:{' '}
                  <strong className="text-amber-400">{chainData?.base_iv ?? '—'}%</strong>
                </span>
                <span>
                  {t('optMultiplierNote')}{' '}
                  <strong className="text-[#c3ccd8]">
                    {chainData?.multiplier === 100
                      ? `100 ${t('optSharesUnit')}`
                      : `1 ${t('optUnitsUnit')}`}
                  </strong>
                </span>
                <span>
                  {t('availableCash')}:{' '}
                  <strong className="text-[#16c784]">{formatCurrency(availableCash)}</strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Full-market Options Underlying Search Combobox (US Stocks, ETFs, Crypto, Commodities) */}
            <OptionsSymbolSearch
              currentSymbol={activeSymbol}
              onSelectSymbol={handleSwitchSymbol}
            />

            {onOpenChart && (
              <button
                type="button"
                onClick={() => onOpenChart(activeSymbol)}
                className="flex h-8 items-center gap-1 rounded border border-[#242c3b] bg-[#0d1118] px-2.5 text-[11px] font-semibold text-[#c3ccd8] transition-colors hover:border-[#16c784] hover:text-[#16c784] focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
              >
                <span>{t('optOpenChartBtn')}</span>
                <ExternalLink aria-hidden="true" className="h-3 w-3" />
              </button>
            )}

            <button
              type="button"
              onClick={() => loadChain(activeSymbol, selectedExpiry)}
              title={t('refresh')}
              aria-label={t('refresh')}
              className="flex h-8 w-8 items-center justify-center rounded border border-[#1f2633] bg-[#0d1118] text-[#848e9c] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin text-[#16c784]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => dialogRef.current?.close()}
              aria-label="Close"
              className="flex h-8 w-8 items-center justify-center rounded border border-[#1f2633] bg-[#0d1118] text-[#848e9c] hover:border-[#ea3943]/50 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Expiration Tabs (modern-web-guidance: tabs — single horizontal row, aria-selected bottom underline) */}
        <div className="flex items-center justify-between gap-3 border-b border-[#161c26] bg-[#090d14] px-5 py-2 shrink-0">
          <div
            role="tablist"
            aria-label={t('optExpiryLabel')}
            className="flex items-center gap-1.5 overflow-x-auto"
          >
            {(chainData?.expirations ?? []).map((exp) => {
              const active = exp.expiry_date === chainData?.selected_expiry.expiry_date;
              return (
                <button
                  key={exp.expiry_date}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={(e) => {
                    setSelectedExpiry(exp.expiry_date);
                    e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
                  }}
                  className={`gerrards-tab flex-none rounded-md px-3 py-1.5 font-mono text-[11px] font-semibold transition-colors ${
                    active
                      ? 'bg-[#151e2c] text-[#16c784]'
                      : 'text-[#848e9c] hover:bg-[#111722] hover:text-white'
                  }`}
                >
                  <span>{exp.expiry_date.slice(5)}</span>
                  <span className="ml-1.5 text-[10px] opacity-75">({exp.code})</span>
                </button>
              );
            })}
          </div>

          <span className="hidden sm:inline font-mono text-[10px] text-[#5e6a7c]">
            Black-Scholes-Merton Live Greeks
          </span>
        </div>

        {/* Main Body: T-Quote Options Chain Table (top) + Live Payoff Simulator & Quick Trade Bar (bottom) */}
        <div className="flex flex-1 min-h-0 flex-col overflow-hidden">
          {/* T-Quote Table inside accessible scrollable region (modern-web-guidance: responsive-table) */}
          <div
            tabIndex={0}
            role="region"
            aria-labelledby={captionId}
            className="gerrards-chain-wrapper flex-1 min-h-[210px] border-b border-[#191f2a]"
          >
            <table className="gerrards-chain-table w-full text-right font-mono text-[11px] tabular-nums">
              <caption id={captionId} className="sr-only">
                {activeSymbol} {t('optChainModalTitle')}
              </caption>
              <thead>
                <tr className="bg-[#0b0f17] text-[10px] uppercase tracking-wider">
                  <th colSpan={5} className="border-b border-[#191f2a] px-3 py-1.5 text-left text-[#16c784]">
                    {t('optCallsHeader')}
                  </th>
                  <th className="border-x border-b border-[#1e2636] bg-[#101622] px-3 py-1.5 text-center text-white">
                    {t('optStrikeHeader')}
                  </th>
                  <th colSpan={5} className="border-b border-[#191f2a] px-3 py-1.5 text-right text-[#ea3943]">
                    {t('optPutsHeader')}
                  </th>
                </tr>
                <tr className="bg-[#0b0f17] text-[10px] text-[#6b7688]">
                  <th className="border-b border-[#191f2a] px-2 py-1.5 font-normal">{t('optDelta')}</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 font-normal">IV</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 font-normal">{t('optBid')}</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 font-normal">{t('optAsk')}</th>
                  <th className="border-b border-[#191f2a] px-2.5 py-1.5 font-semibold text-[#d6dde6]">
                    {t('optMark')}
                  </th>
                  <th className="border-x border-b border-[#1e2636] bg-[#101622] px-3 py-1.5 text-center font-semibold text-[#c3ccd8]">
                    USD
                  </th>
                  <th className="border-b border-[#191f2a] px-2.5 py-1.5 text-left font-semibold text-[#d6dde6]">
                    {t('optMark')}
                  </th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 text-left font-normal">{t('optBid')}</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 text-left font-normal">{t('optAsk')}</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 text-left font-normal">IV</th>
                  <th className="border-b border-[#191f2a] px-2 py-1.5 text-left font-normal">{t('optDelta')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#121721]">
                {(chainData?.chain ?? []).map((row) => {
                  const callSelected =
                    picked?.contract_symbol === row.call.contract_symbol;
                  const putSelected =
                    picked?.contract_symbol === row.put.contract_symbol;

                  return (
                    <tr
                      key={row.strike}
                      className={row.is_atm ? 'bg-amber-500/[0.06]' : undefined}
                    >
                      {/* CALL SIDE */}
                      <td
                        onClick={() => {
                          setPicked(row.call);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 transition-colors ${
                          callSelected
                            ? 'bg-[#16c784]/25 text-white'
                            : row.call.itm
                              ? 'bg-[#16c784]/[0.07] text-[#9aa5b5] hover:bg-[#16c784]/15'
                              : 'text-[#7c8798] hover:bg-[#121824]'
                        }`}
                      >
                        {row.call.delta.toFixed(2)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.call);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 transition-colors ${
                          callSelected
                            ? 'bg-[#16c784]/25 text-white'
                            : row.call.itm
                              ? 'bg-[#16c784]/[0.07] text-[#9aa5b5] hover:bg-[#16c784]/15'
                              : 'text-[#7c8798] hover:bg-[#121824]'
                        }`}
                      >
                        {row.call.iv.toFixed(1)}%
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.call);
                          setOrderSide('SELL');
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 transition-colors ${
                          callSelected
                            ? 'bg-[#16c784]/25 text-[#d6dde6]'
                            : row.call.itm
                              ? 'bg-[#16c784]/[0.07] text-[#16c784]/90 hover:bg-[#16c784]/15'
                              : 'text-[#16c784]/80 hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.call.bid)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.call);
                          setOrderSide('BUY');
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 transition-colors ${
                          callSelected
                            ? 'bg-[#16c784]/25 text-white'
                            : row.call.itm
                              ? 'bg-[#16c784]/[0.07] text-[#ea3943]/90 hover:bg-[#16c784]/15'
                              : 'text-[#ea3943]/80 hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.call.ask)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.call);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2.5 py-2 font-bold transition-colors ${
                          callSelected
                            ? 'bg-[#16c784]/30 text-white'
                            : row.call.itm
                              ? 'bg-[#16c784]/[0.10] text-white hover:bg-[#16c784]/20'
                              : 'text-white hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.call.mark_price)}
                      </td>

                      {/* CENTER STRIKE COLUMN (Semantic Row Header) */}
                      <th
                        scope="row"
                        className={`border-x border-[#1e2636] px-3 py-2 text-center font-bold ${
                          row.is_atm
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'bg-[#0d121b] text-white'
                        }`}
                      >
                        <div className="flex items-center justify-center gap-1.5">
                          <span>${formatPrice(row.strike)}</span>
                          {row.is_atm && (
                            <span className="rounded bg-amber-400/20 px-1 py-0.5 text-[9px] font-bold text-amber-300">
                              ATM
                            </span>
                          )}
                        </div>
                      </th>

                      {/* PUT SIDE */}
                      <td
                        onClick={() => {
                          setPicked(row.put);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2.5 py-2 text-left font-bold transition-colors ${
                          putSelected
                            ? 'bg-[#ea3943]/30 text-white'
                            : row.put.itm
                              ? 'bg-[#ea3943]/[0.10] text-white hover:bg-[#ea3943]/20'
                              : 'text-white hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.put.mark_price)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.put);
                          setOrderSide('SELL');
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 text-left transition-colors ${
                          putSelected
                            ? 'bg-[#ea3943]/25 text-[#d6dde6]'
                            : row.put.itm
                              ? 'bg-[#ea3943]/[0.07] text-[#16c784]/90 hover:bg-[#ea3943]/15'
                              : 'text-[#16c784]/80 hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.put.bid)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.put);
                          setOrderSide('BUY');
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 text-left transition-colors ${
                          putSelected
                            ? 'bg-[#ea3943]/25 text-white'
                            : row.put.itm
                              ? 'bg-[#ea3943]/[0.07] text-[#ea3943]/90 hover:bg-[#ea3943]/15'
                              : 'text-[#ea3943]/80 hover:bg-[#121824]'
                        }`}
                      >
                        ${formatPrice(row.put.ask)}
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.put);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 text-left transition-colors ${
                          putSelected
                            ? 'bg-[#ea3943]/25 text-white'
                            : row.put.itm
                              ? 'bg-[#ea3943]/[0.07] text-[#9aa5b5] hover:bg-[#ea3943]/15'
                              : 'text-[#7c8798] hover:bg-[#121824]'
                        }`}
                      >
                        {row.put.iv.toFixed(1)}%
                      </td>
                      <td
                        onClick={() => {
                          setPicked(row.put);
                          setFeedback(null);
                        }}
                        className={`cursor-pointer px-2 py-2 text-left transition-colors ${
                          putSelected
                            ? 'bg-[#ea3943]/25 text-white'
                            : row.put.itm
                              ? 'bg-[#ea3943]/[0.07] text-[#9aa5b5] hover:bg-[#ea3943]/15'
                              : 'text-[#7c8798] hover:bg-[#121824]'
                        }`}
                      >
                        {row.put.delta.toFixed(2)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Bottom Strip: Interactive Expiration Payoff Curve + Greeks + Direct Order Ticket */}
          <div className="grid grid-cols-1 gap-4 bg-[#0a0e15] p-4 lg:grid-cols-12 shrink-0">
            {picked ? (
              <>
                {/* Left: Payoff Diagram + Greeks */}
                <div className="lg:col-span-7 flex flex-col justify-between gap-2 rounded-lg border border-[#1a2230] bg-[#070a0f] p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="h-3.5 w-3.5 text-[#16c784]" />
                      <span className="text-xs font-bold text-white">{t('optPayoffTitle')}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                          picked.option_type === 'CALL'
                            ? 'bg-[#16c784]/15 text-[#16c784]'
                            : 'bg-[#ea3943]/15 text-[#ea3943]'
                        }`}
                      >
                        {picked.contract_symbol}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 font-mono text-[10px] text-[#848e9c] tabular-nums">
                      <span>
                        Δ <strong className="text-white">{picked.delta.toFixed(3)}</strong>
                      </span>
                      <span>
                        Γ <strong className="text-white">{picked.gamma.toFixed(4)}</strong>
                      </span>
                      <span>
                        Θ <strong className="text-[#ea3943]">{picked.theta.toFixed(3)}</strong>
                      </span>
                      <span>
                        ν <strong className="text-sky-400">{picked.vega.toFixed(3)}</strong>
                      </span>
                    </div>
                  </div>

                  {payoffChart && (
                    <div className="relative w-full">
                      <svg
                        viewBox={`0 0 ${payoffChart.W} ${payoffChart.H}`}
                        className="h-[115px] w-full overflow-visible"
                      >
                        {/* Profit / Loss shaded regions */}
                        <path d={payoffChart.posArea} fill="rgba(22, 199, 132, 0.22)" />
                        <path d={payoffChart.negArea} fill="rgba(234, 57, 67, 0.22)" />
                        {/* Zero P&L axis */}
                        <line
                          x1={0}
                          x2={payoffChart.W}
                          y1={payoffChart.zeroY}
                          y2={payoffChart.zeroY}
                          stroke="#2b3547"
                          strokeWidth="1"
                        />
                        {/* Current Spot vertical dashed line */}
                        <line
                          x1={payoffChart.spotX}
                          x2={payoffChart.spotX}
                          y1={0}
                          y2={payoffChart.H}
                          stroke="#f59e0b"
                          strokeDasharray="3 3"
                          strokeWidth="1"
                        />
                        {/* Payoff hockey-stick curve */}
                        <path
                          d={payoffChart.linePath}
                          fill="none"
                          stroke="#e6edf3"
                          strokeWidth="2"
                        />
                        {/* Breakeven marker dot */}
                        {payoffChart.beX !== null && (
                          <circle
                            cx={payoffChart.beX}
                            cy={payoffChart.zeroY}
                            r="3.5"
                            fill="#16c784"
                            stroke="#040507"
                            strokeWidth="1.5"
                          />
                        )}
                      </svg>
                      <div className="mt-1 flex items-center justify-between font-mono text-[10px] text-[#6b7688] tabular-nums">
                        <span>${formatPrice(payoffChart.minPx)}</span>
                        <span className="text-amber-400">
                          {t('optSpotPrice')} ${formatPrice(spot)}
                        </span>
                        <span className="text-[#16c784]">
                          {t('optBreakeven')} ${formatPrice(picked.breakeven)}
                        </span>
                        <span>${formatPrice(payoffChart.maxPx)}</span>
                      </div>
                    </div>
                  )}
                </div>

                {/* Right: Direct Buy/Sell Option Ticket */}
                <div className="lg:col-span-5 flex flex-col justify-between gap-2.5 rounded-lg border border-[#1a2230] bg-[#070a0f] p-3">
                  <div className="grid grid-cols-2 gap-1 rounded bg-[#0e131b] p-0.5 text-xs font-bold">
                    <button
                      type="button"
                      onClick={() => setOrderSide('BUY')}
                      className={`rounded py-1.5 transition-colors ${
                        orderSide === 'BUY'
                          ? 'bg-[#16c784] text-[#04110b]'
                          : 'text-[#848e9c] hover:text-white'
                      }`}
                    >
                      {t('optBuy')} {picked.option_type}
                    </button>
                    <button
                      type="button"
                      onClick={() => setOrderSide('SELL')}
                      className={`rounded py-1.5 transition-colors ${
                        orderSide === 'SELL'
                          ? 'bg-[#ea3943] text-white'
                          : 'text-[#848e9c] hover:text-white'
                      }`}
                    >
                      {t('optSell')} {picked.option_type}
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-[#848e9c]">{t('optContractsLabel')}</span>
                    <div className="flex items-center gap-1.5">
                      {getContractPresets(picked.asset_type, spot).map((preset) => (
                        <button
                          key={preset}
                          type="button"
                          onClick={() => setContractsInput(String(preset))}
                          className="rounded border border-[#1f2633] bg-[#0d1118] px-1.5 py-0.5 font-mono text-[10px] text-[#9aa5b5] hover:border-[#16c784] hover:text-white"
                        >
                          {preset >= 1000000
                            ? `${preset / 1000000}M`
                            : preset >= 1000
                              ? `${preset / 1000}K`
                              : preset}
                        </button>
                      ))}
                      <input
                        type="number"
                        step={picked.asset_type === 'stock' ? '1' : 'any'}
                        min={picked.asset_type === 'stock' ? '1' : '0.01'}
                        value={contractsInput}
                        onChange={(e) => setContractsInput(e.target.value)}
                        className="w-24 rounded border border-[#242c3b] bg-[#0d1118] px-2 py-1 text-right font-mono text-xs font-bold text-white focus:border-[#16c784] focus:outline-none tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-4 gap-y-1 rounded bg-[#0b0f17] px-2.5 py-2 font-mono text-[10px] tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('optTotalPremium')}</span>
                      <span className="font-semibold text-white">
                        {formatCurrency(premiumTotal)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('optNetCashNeeded')}</span>
                      <span className="font-semibold text-amber-400">
                        {formatCurrency(cashNeeded)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('optMaxProfit')}</span>
                      <span className="text-[#16c784]">
                        {orderSide === 'BUY'
                          ? picked.option_type === 'CALL'
                            ? t('optUnlimited')
                            : formatCurrency(Math.max(0, picked.strike - picked.mark_price) * picked.multiplier * contractsNum)
                          : formatCurrency(premiumTotal)}
                      </span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[#6b7688]">{t('optMaxLoss')}</span>
                      <span className="text-[#ea3943]">
                        {orderSide === 'BUY'
                          ? formatCurrency(premiumTotal)
                          : picked.option_type === 'CALL'
                            ? t('optUnlimited')
                            : formatCurrency(Math.max(0, picked.strike - picked.mark_price) * picked.multiplier * contractsNum)}
                      </span>
                    </div>
                  </div>

                  {feedback && (
                    <div
                      className={`truncate rounded px-2 py-1 text-[11px] ${
                        feedback.ok
                          ? 'bg-[#16c784]/15 text-[#16c784]'
                          : 'bg-[#ea3943]/15 text-[#ea3943]'
                      }`}
                    >
                      {feedback.msg}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={handlePlaceOption}
                      className={`flex-1 rounded-md py-2 text-xs font-bold transition-colors disabled:opacity-40 ${
                        orderSide === 'BUY'
                          ? 'bg-[#16c784] text-[#04110b] hover:bg-[#19dc92]'
                          : 'bg-[#ea3943] text-white hover:bg-[#f54953]'
                      }`}
                    >
                      {submitting
                        ? t('submittingOrder')
                        : `${orderSide === 'BUY' ? t('optBuy') : t('optSell')} ${picked.contract_symbol}`}
                    </button>
                    {onSelectContract && (
                      <button
                        type="button"
                        onClick={() => {
                          onSelectContract(picked, orderSide);
                          dialogRef.current?.close();
                        }}
                        className="rounded-md border border-[#242c3b] bg-[#101622] px-2.5 py-2 text-[11px] font-semibold text-[#c3ccd8] hover:border-[#16c784] hover:text-white"
                      >
                        <Activity className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </>
            ) : chainError ? (
              <div
                role="alert"
                className="col-span-12 flex items-center justify-center gap-2 py-6 text-xs text-[#ea3943]"
              >
                <ShieldAlert aria-hidden="true" className="h-4 w-4 shrink-0" />
                <span>{chainError}</span>
              </div>
            ) : (
              <div className="col-span-12 flex items-center justify-center gap-2 py-6 text-xs text-[#7c8798]">
                <ShieldAlert aria-hidden="true" className="h-4 w-4 text-amber-400" />
                <span>{t('optSelectToPreview')}</span>
              </div>
            )}
          </div>
        </div>
      </div>
    </dialog>
  );
};
