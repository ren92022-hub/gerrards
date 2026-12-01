import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AlertCircle, Check, Loader2, Search, X } from 'lucide-react';
import { fetchTicker, searchSymbols } from '../api';
import { useI18n } from '../i18n';
import type { SearchResult } from '../types';

interface OptionsSymbolSearchProps {
  currentSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  compact?: boolean;
}

const QUICK_GROUPS: {
  key: 'stocks' | 'crypto' | 'commodities';
  symbols: { symbol: string; tag: string }[];
}[] = [
  {
    key: 'stocks',
    symbols: [
      { symbol: 'NVDA', tag: 'US' },
      { symbol: 'TSLA', tag: 'US' },
      { symbol: 'AAPL', tag: 'US' },
      { symbol: 'MU', tag: 'US' },
      { symbol: 'GOOGL', tag: 'US' },
      { symbol: 'AMD', tag: 'US' },
      { symbol: 'PLTR', tag: 'US' },
      { symbol: 'SPY', tag: 'ETF' },
      { symbol: 'QQQ', tag: 'ETF' },
      { symbol: 'COIN', tag: 'US' },
    ],
  },
  {
    key: 'crypto',
    symbols: [
      { symbol: 'BTCUSDT', tag: 'BTC' },
      { symbol: 'ETHUSDT', tag: 'ETH' },
      { symbol: 'SOLUSDT', tag: 'SOL' },
      { symbol: 'DOGEUSDT', tag: 'DOGE' },
      { symbol: 'XRPUSDT', tag: 'XRP' },
      { symbol: 'BNBUSDT', tag: 'BNB' },
      { symbol: 'SUIUSDT', tag: 'SUI' },
      { symbol: 'PEPEUSDT', tag: 'PEPE' },
    ],
  },
  {
    key: 'commodities',
    symbols: [
      { symbol: 'XAUUSD', tag: 'GOLD' },
      { symbol: 'XBRUSD', tag: 'BRENT' },
      { symbol: 'XTIUSD', tag: 'WTI' },
      { symbol: 'XAGUSD', tag: 'SILVER' },
      { symbol: 'XNGUSD', tag: 'NATGAS' },
      { symbol: 'XCUUSD', tag: 'COPPER' },
    ],
  },
];

const CRYPTO_SHORTCUTS = new Set([
  'BTC',
  'ETH',
  'SOL',
  'BNB',
  'XRP',
  'DOGE',
  'ADA',
  'AVAX',
  'LINK',
  'DOT',
  'SUI',
  'LTC',
  'UNI',
  'AAVE',
  'ARB',
  'NEAR',
  'PEPE',
  'SHIB',
  'WIF',
  'APT',
  'OP',
  'TON',
  'TRX',
  'HBAR',
]);

const COMMODITY_SHORTCUTS: Record<string, string> = {
  GOLD: 'XAUUSD',
  XAU: 'XAUUSD',
  'GC=F': 'XAUUSD',
  BRENT: 'XBRUSD',
  'BZ=F': 'XBRUSD',
  WTI: 'XTIUSD',
  'CL=F': 'XTIUSD',
  SILVER: 'XAGUSD',
  XAG: 'XAGUSD',
  'SI=F': 'XAGUSD',
  NATGAS: 'XNGUSD',
  'NG=F': 'XNGUSD',
  COPPER: 'XCUUSD',
  'HG=F': 'XCUUSD',
  PLATINUM: 'XPTUSD',
  PALLADIUM: 'XPDUSD',
};

export const OptionsSymbolSearch: React.FC<OptionsSymbolSearchProps> = ({
  currentSymbol,
  onSelectSymbol,
  compact = false,
}) => {
  const { t, formatAssetName } = useI18n();
  const inputId = useId();
  const listboxId = useId();
  const errorId = useId();

  const containerRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rawResults, setRawResults] = useState<SearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Separate tradable underlyings from view-only indices
  const tradableResults = useMemo(
    () => rawResults.filter((r) => r.asset_type !== 'index'),
    [rawResults],
  );
  const onlyIndexMatched = rawResults.length > 0 && tradableResults.length === 0;

  useEffect(() => {
    const onOutsideClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onOutsideClick);
    return () => document.removeEventListener('mousedown', onOutsideClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setRawResults([]);
      setActiveIndex(-1);
      setLoading(false);
      return;
    }

    let active = true;
    setErrorMsg(null);
    setLoading(true);
    const timer = window.setTimeout(async () => {
      try {
        const list = await searchSymbols(trimmed);
        if (active) {
          setRawResults(list);
          setActiveIndex(list.some((r) => r.asset_type !== 'index') ? 0 : -1);
        }
      } catch {
        if (active) {
          setRawResults([]);
          setActiveIndex(-1);
        }
      } finally {
        if (active) setLoading(false);
      }
    }, 180);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const commitSymbol = (sym: string) => {
    setOpen(false);
    setQuery('');
    setRawResults([]);
    setActiveIndex(-1);
    setErrorMsg(null);
    onSelectSymbol(sym);
  };

  const resolveAndSelect = async () => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const up = trimmed.toUpperCase();
    setOpen(true);

    if (!loading && activeIndex >= 0 && activeIndex < tradableResults.length) {
      commitSymbol(tradableResults[activeIndex].symbol);
      return;
    }

    if (!loading && tradableResults.length > 0) {
      const mapped = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
      const exact = tradableResults.find((r) => r.symbol === up || r.symbol === mapped);
      commitSymbol(exact ? exact.symbol : tradableResults[0].symbol);
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const list = await searchSymbols(trimmed);
      setRawResults(list);
      const tradable = list.filter((r) => r.asset_type !== 'index');
      if (tradable.length > 0) {
        const mapped = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
        const exact = tradable.find((r) => r.symbol === up || r.symbol === mapped);
        commitSymbol(exact ? exact.symbol : tradable[0].symbol);
        return;
      }
      if (list.length > 0 && list.every((r) => r.asset_type === 'index')) {
        setErrorMsg(t('optIndexNotSupported'));
        return;
      }

      // Direct ticker lookup fallback (supports ANY valid US stock/ETF or Binance USDT pair)
      const candidate = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
      try {
        const qRes = await fetchTicker(candidate);
        if (qRes.asset_type === 'index') {
          setErrorMsg(t('optIndexNotSupported'));
          return;
        }
        commitSymbol(qRes.symbol || candidate);
        return;
      } catch {
        // Also retry as Binance USDT pair if short alphanumeric coin name
        if (/^[A-Z0-9]{2,10}$/.test(up) && !up.endsWith('USDT')) {
          const usdtRes = await fetchTicker(`${up}USDT`);
          if (usdtRes.asset_type !== 'index') {
            commitSymbol(usdtRes.symbol || `${up}USDT`);
            return;
          }
        }
        throw new Error('not_found');
      }
    } catch {
      setErrorMsg(`${up}: ${t('symbolNotFound')}`);
    } finally {
      setLoading(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      if (open) {
        // Keep parent native <dialog> open when dismissing only the search dropdown
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown' && open && tradableResults.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % tradableResults.length);
      return;
    }

    if (e.key === 'ArrowUp' && open && tradableResults.length > 0) {
      e.preventDefault();
      setActiveIndex((prev) => (prev <= 0 ? tradableResults.length - 1 : prev - 1));
      return;
    }

    if (e.key === 'Enter') {
      e.preventDefault();
      // IME-safe check (modern-web-guidance: ime-safe-enter-submit, incl. Safari WebKit 165004 keyCode 229 fallback)
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      if (query.trim()) {
        void resolveAndSelect();
      }
    }
  };

  const hasError = Boolean(errorMsg || onlyIndexMatched);
  const activeOptionId =
    open && activeIndex >= 0 && activeIndex < tradableResults.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <search ref={containerRef} className={`relative ${compact ? 'w-full' : 'w-64 sm:w-80 lg:w-96'}`}>
      <label htmlFor={inputId} className="sr-only">
        {t('optSearchLabel')}
      </label>

      <div className="relative flex items-center">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#6b7688]"
        />
        <input
          ref={inputRef}
          id={inputId}
          type="search"
          role="combobox"
          aria-expanded={open}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          aria-invalid={hasError ? 'true' : undefined}
          aria-describedby={hasError ? errorId : undefined}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          enterKeyHint="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setErrorMsg(null);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={compact ? t('optSearchCompactPh') : t('optSearchPlaceholder')}
          className={`w-full rounded-md border border-[#242c3b] bg-[#0c1017] pl-8 pr-16 text-xs text-white placeholder-[#5e6a7c] transition-colors focus:border-[#16c784] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#16c784] [&::-webkit-search-cancel-button]:hidden ${
            compact ? 'h-8' : 'h-8'
          }`}
        />

        {/* Active underlying badge + clear button */}
        <div className="absolute right-1.5 flex items-center gap-1">
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setRawResults([]);
                setActiveIndex(-1);
                setErrorMsg(null);
                inputRef.current?.focus();
              }}
              aria-label={t('clearAll')}
              className="flex h-5 w-5 items-center justify-center rounded text-[#6b7688] hover:bg-[#19202e] hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : (
            <span className="pointer-events-none rounded bg-[#151d2b] px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#16c784]">
              {currentSymbol}
            </span>
          )}
        </div>
      </div>

      {/* Dropdown Popover: Live All-Market Search Results OR Categorized Quick-Pick */}
      {open && (
        <div
          id={listboxId}
          role={query.trim().length > 0 && (loading || hasError || tradableResults.length === 0) ? undefined : 'listbox'}
          aria-label={t('optSearchLabel')}
          className={`absolute top-full z-50 mt-1.5 max-h-[340px] overflow-y-auto rounded-lg border border-[#283245] bg-[#0b0f17] shadow-[0_18px_48px_rgba(0,0,0,0.85)] ${
            compact ? 'left-0 right-0' : 'left-0 right-0 sm:min-w-[380px]'
          }`}
        >
          {query.trim().length > 0 ? (
            loading ? (
              <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-[#848e9c]">
                <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin text-[#16c784]" />
                <span>{t('searchingAllMarkets')}</span>
              </div>
            ) : errorMsg || onlyIndexMatched || tradableResults.length === 0 ? (
              <div
                id={errorId}
                role="status"
                aria-live="polite"
                className="flex items-start gap-2 px-3.5 py-3 text-xs text-[#ea3943]"
              >
                <AlertCircle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>
                  {errorMsg ??
                    (onlyIndexMatched
                      ? t('optIndexNotSupported')
                      : `${query.trim().toUpperCase()}: ${t('symbolNotFound')}`)}
                </span>
              </div>
            ) : (
              <div className="divide-y divide-[#151c28]">
                {tradableResults.map((item, idx) => {
                  const isActive = idx === activeIndex;
                  const isCurrent = item.symbol === currentSymbol;
                  return (
                    <button
                      key={item.symbol}
                      id={`${listboxId}-opt-${idx}`}
                      type="button"
                      role="option"
                      aria-selected={isCurrent}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => commitSymbol(item.symbol)}
                      className={`flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors ${
                        isActive ? 'bg-[#162030]' : 'hover:bg-[#131a26]'
                      }`}
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-mono text-xs font-bold text-white">
                          {item.symbol}
                        </span>
                        <span className="truncate text-xs text-[#9aa5b5]">
                          {formatAssetName(item)}
                        </span>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <span
                          className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-medium ${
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
                        {isCurrent && (
                          <Check aria-hidden="true" className="h-3.5 w-3.5 text-[#16c784]" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            )
          ) : (
            /* Empty input -> Instant Quick-Pick grid across Stocks/ETFs, Crypto, and Commodities */
            <div className="p-3 space-y-2.5">
              <div className="flex items-center justify-between text-[10px] text-[#6b7688]">
                <span className="font-semibold uppercase tracking-wider text-[#848e9c]">
                  {t('optPopularQuickPick')}
                </span>
                <span className="font-mono">US · ETF · CRYPTO · FUTURES</span>
              </div>

              {QUICK_GROUPS.map((grp) => (
                <div key={grp.key} className="space-y-1">
                  <div className="text-[10px] font-medium text-[#6b7688]">
                    {grp.key === 'stocks'
                      ? t('marketStocks')
                      : grp.key === 'crypto'
                        ? t('marketCrypto')
                        : t('marketCommodities')}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {grp.symbols.map((s) => {
                      const selected = s.symbol === currentSymbol;
                      return (
                        <button
                          key={s.symbol}
                          type="button"
                          role="option"
                          aria-selected={selected}
                          onClick={() => commitSymbol(s.symbol)}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#16c784] ${
                            selected
                              ? 'border-[#16c784] bg-[#16c784]/15 text-[#16c784]'
                              : 'border-[#1e2636] bg-[#0e141f] text-[#d6dde6] hover:border-[#374662] hover:bg-[#151d2b] hover:text-white'
                          }`}
                        >
                          <span>{s.symbol}</span>
                          {grp.key === 'commodities' && (
                            <span className="text-[9px] font-normal text-[#6b7688]">{s.tag}</span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </search>
  );
};
