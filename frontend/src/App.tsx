import React, { useEffect, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { Toaster, toast } from 'sonner';
import { AiCopilotDrawer } from './components/AiCopilotDrawer';
import { MultiChartPage } from './components/MultiChartPage';
import { PortalPage } from './components/PortalPage';
import { QuantLabPage } from './components/QuantLabPage';
import { ShortcutsDialog } from './components/ShortcutsDialog';
import { SimDashboardPage } from './components/SimDashboardPage';
import { TradingPage } from './components/TradingPage';
import { focusActiveSearchInput, hasOpenDialog, isEditableTarget } from './utils/keyboard';

type ViewState =
  | { page: 'portal' }
  | { page: 'sim' }
  | { page: 'trade'; symbol: string }
  | { page: 'multichart' }
  | { page: 'quant'; symbol?: string };

const WATCHLIST_STORAGE_KEY = 'gerrards_watchlist_v1';
const SIM_WATCHLIST_STORAGE_KEY = 'gerrards_sim_watchlist_v1';
const DEFAULT_WATCHLIST = ['NVDA', 'MU', 'TSLA', 'GOOGL', 'AAPL', 'BTCUSDT', 'ETHUSDT', 'SOLUSDT'];

function loadWatchlist(key: string, fallback: string[]): string[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.map((s) => String(s).toUpperCase().trim()).filter(Boolean);
    }
  } catch {
    // ignore storage errors
  }
  return fallback;
}

export default function App() {
  const [view, setView] = useState<ViewState>({ page: 'portal' });
  const [watchlist, setWatchlist] = useState<string[]>(() =>
    loadWatchlist(WATCHLIST_STORAGE_KEY, DEFAULT_WATCHLIST),
  );
  const [simWatchlist, setSimWatchlist] = useState<string[]>(() =>
    loadWatchlist(SIM_WATCHLIST_STORAGE_KEY, []),
  );
  // Paper trading is OFF by default — clean market viewing mode on launch
  const [paperTradingMode, setPaperTradingMode] = useState<boolean>(false);
  const [shortcutsOpen, setShortcutsOpen] = useState<boolean>(false);
  const [copilotOpen, setCopilotOpen] = useState<boolean>(false);
  const [copilotPendingPrompt, setCopilotPendingPrompt] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {
      // ignore
    }
  }, [watchlist]);

  const persistSimWatchlist = (list: string[]) => {
    setSimWatchlist(list);
    try {
      localStorage.setItem(SIM_WATCHLIST_STORAGE_KEY, JSON.stringify(list));
    } catch {
      // ignore
    }
  };

  const toggleWatchlist = (symbol: string) => {
    const s = symbol.toUpperCase().trim();
    if (!s) return;
    const exists = watchlist.includes(s);
    setWatchlist((prev) => (prev.includes(s) ? prev.filter((x) => x !== s) : [s, ...prev]));
    toast.success(exists ? `Removed ${s}` : `Watchlisted ${s}`, {
      description: exists ? 'Removed from watchlist' : 'Added to live watchlist',
      duration: 2000,
    });
  };

  const toggleSimWatchlist = (symbol: string) => {
    const s = symbol.toUpperCase().trim();
    if (!s) return;
    const exists = simWatchlist.includes(s);
    const next = exists
      ? simWatchlist.filter((x) => x !== s)
      : [s, ...simWatchlist];
    persistSimWatchlist(next);
    toast.success(exists ? `Removed ${s}` : `Added ${s}`, {
      description: exists ? 'Removed from paper watchlist' : 'Added to paper trading watchlist',
      duration: 2000,
    });
  };

  // First time opening Paper Trading Mode: sync viewing watchlist into simWatchlist!
  const ensureSimWatchlistSynced = () => {
    try {
      if (localStorage.getItem(SIM_WATCHLIST_STORAGE_KEY) === null) {
        persistSimWatchlist([...watchlist]);
      }
    } catch {
      if (simWatchlist.length === 0) {
        setSimWatchlist([...watchlist]);
      }
    }
  };

  const enterPaperTradingFromPortal = () => {
    ensureSimWatchlistSynced();
    setPaperTradingMode(true);
    setView({ page: 'sim' });
  };

  const togglePaperTradingInTrade = () => {
    if (!paperTradingMode) {
      ensureSimWatchlistSynced();
      setPaperTradingMode(true);
    } else {
      setPaperTradingMode(false);
    }
  };

  const exitPaperTrading = () => {
    setPaperTradingMode(false);
    setView({ page: 'portal' });
  };

  const openSymbol = (symbol: string) => {
    const s = symbol.toUpperCase().trim();
    if (!s) return;
    setView({ page: 'trade', symbol: s });
  };

  // Global keyboard shortcuts & header utility triggers
  useEffect(() => {
    const onOpenShortcuts = () => setShortcutsOpen(true);
    const onToggleCopilot = () => setCopilotOpen((v) => !v);
    const onOpenQuant = () =>
      setView((prev) => ({
        page: 'quant',
        symbol: prev.page === 'trade' ? prev.symbol : 'NVDA',
      }));
    window.addEventListener('gerrards:open-shortcuts', onOpenShortcuts);
    window.addEventListener('gerrards:toggle-copilot', onToggleCopilot);
    window.addEventListener('gerrards:open-quant', onOpenQuant);
    return () => {
      window.removeEventListener('gerrards:open-shortcuts', onOpenShortcuts);
      window.removeEventListener('gerrards:toggle-copilot', onToggleCopilot);
      window.removeEventListener('gerrards:open-quant', onOpenQuant);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // Cmd+J / Ctrl+J toggles right-side AI Quant Copilot
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'j') {
        if (hasOpenDialog()) return;
        e.preventDefault();
        setCopilotOpen((v) => !v);
        return;
      }

      // Cmd+K / Ctrl+K focuses search from anywhere (when no modal dialog is open)
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        if (hasOpenDialog()) return;
        if (focusActiveSearchInput()) {
          e.preventDefault();
        }
        return;
      }

      // Esc: hierarchical back/exit (runs only if no capture-phase popover and no native <dialog> handled it)
      if (e.key === 'Escape') {
        if (e.defaultPrevented || hasOpenDialog()) return;
        if (isEditableTarget(document.activeElement)) {
          (document.activeElement as HTMLElement).blur();
          return;
        }
        if (view.page === 'trade' || view.page === 'multichart' || view.page === 'quant') {
          e.preventDefault();
          setView({ page: paperTradingMode ? 'sim' : 'portal' });
        } else if (view.page === 'sim') {
          e.preventDefault();
          exitPaperTrading();
        }
        return;
      }

      // '?' toggles Shortcuts Cheat-Sheet even when ShortcutsDialog itself is open
      if (
        e.key === '?' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isEditableTarget(e.target) &&
        (shortcutsOpen || !hasOpenDialog())
      ) {
        e.preventDefault();
        setShortcutsOpen((v) => !v);
        return;
      }

      // Ignore single-key shortcuts when typing, using modifiers, or inside a modal dialog
      if (e.metaKey || e.ctrlKey || e.altKey || isEditableTarget(e.target) || hasOpenDialog()) {
        return;
      }

      if (e.key === '/') {
        if (focusActiveSearchInput()) {
          e.preventDefault();
        }
      } else if (e.key.toLowerCase() === 'a') {
        e.preventDefault();
        setCopilotOpen((v) => !v);
      } else if (e.key.toLowerCase() === 'q') {
        e.preventDefault();
        setView((prev) => ({
          page: 'quant',
          symbol: prev.page === 'trade' ? prev.symbol : 'NVDA',
        }));
      } else if (e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setView({ page: 'multichart' });
      } else if (e.key.toLowerCase() === 'p') {
        e.preventDefault();
        if (view.page === 'portal') {
          enterPaperTradingFromPortal();
        } else if (view.page === 'sim') {
          exitPaperTrading();
        } else if (view.page === 'trade') {
          togglePaperTradingInTrade();
        } else if (view.page === 'multichart' || view.page === 'quant') {
          if (paperTradingMode) {
            exitPaperTrading();
          } else {
            enterPaperTradingFromPortal();
          }
        }
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [view, paperTradingMode, shortcutsOpen, copilotOpen]);

  let content: React.ReactNode;
  if (view.page === 'sim') {
    content = (
      <SimDashboardPage
        simWatchlist={simWatchlist}
        onToggleSimWatchlist={toggleSimWatchlist}
        onSelectSymbol={openSymbol}
        onExitSim={exitPaperTrading}
        onOpenMultiChart={() => setView({ page: 'multichart' })}
      />
    );
  } else if (view.page === 'trade') {
    content = (
      <TradingPage
        symbol={view.symbol}
        watchlist={paperTradingMode ? simWatchlist : watchlist}
        paperTradingMode={paperTradingMode}
        onTogglePaperTrading={togglePaperTradingInTrade}
        onToggleWatchlist={paperTradingMode ? toggleSimWatchlist : toggleWatchlist}
        onSelectSymbol={openSymbol}
        onBackHome={() => setView({ page: paperTradingMode ? 'sim' : 'portal' })}
        onOpenMultiChart={() => setView({ page: 'multichart' })}
      />
    );
  } else if (view.page === 'multichart') {
    content = (
      <MultiChartPage
        watchlist={paperTradingMode ? simWatchlist : watchlist}
        onSelectSymbol={openSymbol}
        onBackHome={() => setView({ page: paperTradingMode ? 'sim' : 'portal' })}
      />
    );
  } else if (view.page === 'quant') {
    content = (
      <QuantLabPage
        initialSymbol={view.symbol || 'NVDA'}
        onBackHome={() => setView({ page: paperTradingMode ? 'sim' : 'portal' })}
        onSelectSymbol={openSymbol}
        onAskCopilot={(prompt) => {
          setCopilotPendingPrompt(prompt);
          setCopilotOpen(true);
        }}
      />
    );
  } else {
    content = (
      <PortalPage
        watchlist={watchlist}
        paperTradingMode={paperTradingMode}
        onTogglePaperTrading={enterPaperTradingFromPortal}
        onToggleWatchlist={toggleWatchlist}
        onSelectSymbol={openSymbol}
        onOpenMultiChart={() => setView({ page: 'multichart' })}
      />
    );
  }

  const activeSymbol =
    view.page === 'trade' ? view.symbol : view.page === 'quant' ? view.symbol : undefined;

  return (
    <MotionConfig reducedMotion="user">
      <div className={copilotOpen ? 'xl:pr-[430px]' : undefined}>
        {content}
        <AiCopilotDrawer
          open={copilotOpen}
          onClose={() => setCopilotOpen(false)}
          activeSymbol={activeSymbol}
          activePage={view.page}
          paperTradingMode={paperTradingMode}
          pendingPrompt={copilotPendingPrompt}
          onClearPendingPrompt={() => setCopilotPendingPrompt(null)}
          onOpenQuantLab={() => setView({ page: 'quant', symbol: activeSymbol || 'NVDA' })}
        />
        <ShortcutsDialog open={shortcutsOpen} onClose={() => setShortcutsOpen(false)} />
        <Toaster
          theme="dark"
          position="bottom-right"
          richColors
          toastOptions={{
            style: {
              background: 'rgba(11, 15, 23, 0.86)',
              backdropFilter: 'blur(22px) saturate(180%)',
              WebkitBackdropFilter: 'blur(22px) saturate(180%)',
              border: '1px solid rgba(255, 255, 255, 0.12)',
              boxShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.12), 0 18px 40px -12px rgba(0, 0, 0, 0.82)',
              color: '#eef2f8',
              borderRadius: '14px',
            },
          }}
        />
      </div>
    </MotionConfig>
  );
}
