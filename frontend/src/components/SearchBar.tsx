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
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 h-3.5 w-3.5 text-[#8491a3]" />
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
          className={`w-full rounded-md border border-[#1f2633] bg-[#0b0e14] pl-8 pr-8 text-xs text-white placeholder-[#8491a3] transition-colors focus:border-[#16c784]/70 focus:bg-[#0e131b] focus:outline-none ${
            compact ? 'h-7' : 'h-9 text-[13px]'
          }`}
        />
        {query && (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => {
              setQuery('');
              setResults([]);
              setErrorMsg(null);
            }}
            className="absolute right-2.5 text-[#8491a3] hover:text-white"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {open && query.trim().length > 0 && (
        <div className="gerrards-popover origin-top absolute left-0 right-0 top-full z-50 mt-1.5 max-h-80 overflow-y-auto rounded-md border border-[#242c3b] bg-[#0b0f16] shadow-[0_14px_36px_rgba(0,0,0,0.75)]">
          {loading ? (
            <div className="px-3.5 py-3 text-xs text-[#7c8798]">{t('searchingAllMarkets')}</div>
          ) : errorMsg || results.length === 0 ? (
            <div className="flex items-center gap-2 px-3.5 py-3 text-xs text-[#ea3943]">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              <span>
                {errorMsg ?? `${query.trim().toUpperCase()}: ${t('symbolNotFound')}`}
              </span>
            </div>
          ) : (
            <div className="divide-y divide-[#161c27]">
              {results.map((item) => {
                const inWatchlist = watchlist.includes(item.symbol);
                return (
                  <div
                    key={item.symbol}
                    className="flex items-center justify-between px-3 py-2 transition-colors hover:bg-[#141a25]"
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
