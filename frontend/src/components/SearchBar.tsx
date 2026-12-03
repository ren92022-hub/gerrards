import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Search, Star, X } from 'lucide-react';
import { fetchTicker, searchSymbols } from '../api';
import { useI18n } from '../i18n';
import type { SearchResult } from '../types';

interface SearchBarProps {
  watchlist: string[];
  onToggleWatchlist: (symbol: string) => void;
  onSelectSymbol: (symbol: string) => void;
  placeholder?: string;
  compact?: boolean;
  inputRef?: React.RefObject<HTMLInputElement>;
}

export const SearchBar: React.FC<SearchBarProps> = ({
  watchlist,
  onToggleWatchlist,
  onSelectSymbol,
  placeholder,
  compact = false,
  inputRef,
}) => {
  const { t, formatAssetName } = useI18n();
  const resolvedPlaceholder = placeholder ?? (compact ? t('searchCompactPlaceholder') : t('searchPlaceholder'));
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults([]);
      return;
    }
    let active = true;
    setErrorMsg(null);
    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const list = await searchSymbols(trimmed);
        if (active) setResults(list);
      } catch {
        if (active) setResults([]);
      } finally {
        if (active) setLoading(false);
      }
    }, 180);

    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [query]);

  const handleSelect = (sym: string) => {
    setOpen(false);
    setQuery('');
    setErrorMsg(null);
    onSelectSymbol(sym);
  };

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
  };

  const handleKeyDown = async (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      if (open && query.trim().length > 0) {
        setOpen(false);
      } else {
        setOpen(false);
        e.currentTarget.blur();
      }
      return;
    }

    if (e.key === 'Enter' && query.trim()) {
      e.preventDefault();
      // IME-safe check (modern-web-guidance: ime-safe-enter-submit)
      if (e.nativeEvent.isComposing || e.keyCode === 229) {
        return;
      }
      const raw = query.trim();
      const up = raw.toUpperCase();
      setOpen(true);

      if (!loading && results.length > 0) {
        const mapped = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
        const exact = results.find((r) => r.symbol === up || r.symbol === mapped);
        handleSelect(exact ? exact.symbol : results[0].symbol);
        return;
      }

      setLoading(true);
      setErrorMsg(null);
      try {
        const list = await searchSymbols(raw);
        setResults(list);
        if (list.length > 0) {
          const mapped = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
          const exact = list.find((r) => r.symbol === up || r.symbol === mapped);
          handleSelect(exact ? exact.symbol : list[0].symbol);
          return;
        }
        const candidate = COMMODITY_SHORTCUTS[up] ?? (CRYPTO_SHORTCUTS.has(up) ? `${up}USDT` : up);
        const qRes = await fetchTicker(candidate);
        handleSelect(qRes.symbol || candidate);
      } catch {
        setErrorMsg(`${up}: ${t('symbolNotFound')}`);
      } finally {
        setLoading(false);
      }
    }
  };

  return (
    <div ref={containerRef} className={`relative ${compact ? 'w-60' : 'w-full max-w-lg'}`}>
      <div className="relative flex items-center">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3.5 h-3.5 w-3.5 text-[#8c9ab0]" />
        <input
          ref={inputRef}
          data-global-search="true"
          type="text"
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setErrorMsg(null);
            setOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder={resolvedPlaceholder}
          className={`w-full rounded-full border border-white/[0.10] bg-white/[0.045] pl-9 pr-14 text-xs text-white placeholder-[#8896aa] shadow-[inset_0_1px_0_rgba(255,255,255,0.09)] backdrop-blur-md transition-[border-color,background-color,box-shadow] duration-200 hover:border-white/[0.16] hover:bg-white/[0.06] focus:border-[#16c784]/70 focus:bg-[#0d121d]/90 focus:shadow-[inset_0_1px_0_rgba(255,255,255,0.12),0_0_0_3px_rgba(22,199,132,0.14)] focus:outline-none ${
            compact ? 'h-8' : 'h-10 text-[13px]'
          }`}
        />
        {!query && !compact && (
          <kbd
            aria-hidden="true"
            className="pointer-events-none absolute right-3 hidden sm:inline-flex items-center gap-0.5 rounded-full border border-white/[0.10] bg-white/[0.05] px-2 py-0.5 font-mono text-[10px] font-medium text-[#95a4ba]"
          >
            ⌘K
          </kbd>
        )}
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              setResults([]);
              setErrorMsg(null);
            }}
            className="absolute right-3 flex h-5 w-5 items-center justify-center rounded-full bg-white/[0.08] text-[#95a4ba] hover:bg-white/[0.16] hover:text-white"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && query.trim().length > 0 && (
        <div className="gerrards-popover liquid-popover origin-top absolute left-0 right-0 top-full z-50 mt-2 max-h-80 overflow-y-auto rounded-2xl">
          {loading ? (
            <div className="px-4 py-3 text-xs text-[#94a2b8]">{t('searchingAllMarkets')}</div>
          ) : errorMsg || results.length === 0 ? (
            <div className="flex items-center gap-2 px-4 py-3 text-xs text-[#ea3943]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {errorMsg ?? `${query.trim().toUpperCase()}: ${t('symbolNotFound')}`}
              </span>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.05] p-1">
              {results.map((item) => {
                const inWatchlist = watchlist.includes(item.symbol);
                return (
                  <div
                    key={item.symbol}
                    className="flex items-center justify-between rounded-xl px-3 py-2 transition-colors hover:bg-white/[0.06]"
                  >
                    <button
                      type="button"
                      onClick={() => handleSelect(item.symbol)}
                      className="flex flex-1 items-center gap-2.5 text-left min-w-0"
                    >
                      <span className="font-mono text-xs font-bold text-white shrink-0">
                        {item.symbol}
                      </span>
                      <span className="truncate text-xs text-[#9aa5b5]">
                        {formatAssetName(item)}
                      </span>
                    </button>

                    <div className="flex items-center gap-2 ml-2 shrink-0">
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
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleWatchlist(item.symbol);
                        }}
                        title={inWatchlist ? t('removeWatchlist') : t('addWatchlist')}
                        className={`flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] transition-colors ${
                          inWatchlist
                            ? 'border-amber-500/40 bg-amber-500/15 text-amber-400 hover:bg-amber-500/25'
                            : 'border-[#273040] bg-[#111620] text-[#9aa5b5] hover:border-[#16c784]/60 hover:text-white'
                        }`}
                      >
                        <Star className={`h-3 w-3 ${inWatchlist ? 'fill-amber-400' : ''}`} />
                        <span>{inWatchlist ? t('watchlisted') : t('watchAction')}</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
