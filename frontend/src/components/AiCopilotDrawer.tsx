import React, { useEffect, useId, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Cpu,
  KeyRound,
  Layers,
  Loader2,
  Play,
  Plus,
  Send,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteCustomSkill,
  fetchAiSettings,
  fetchBrokerSettings,
  fetchSkills,
  importCustomSkill,
  sendAiChat,
  testAlpacaConnection,
  toggleSkill,
  updateAiSettings,
  updateBrokerSettings,
} from '../api';
import { useI18n } from '../i18n';
import type {
  AgentSkill,
  AiSettingsPublic,
  AiToolEvent,
  BrokerSettingsPublic,
} from '../types';
import { LiquidSegmentedTabs } from './LiquidPrimitives';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  tool_events?: AiToolEvent[];
  provider?: string;
  model?: string;
  latency_ms?: number;
  error?: boolean;
}

interface AiCopilotDrawerProps {
  open: boolean;
  onClose: () => void;
  activeSymbol?: string;
  activePage: string;
  paperTradingMode: boolean;
  pendingPrompt?: string | null;
  onClearPendingPrompt?: () => void;
  onOpenQuantLab?: () => void;
}

function ToolEventCard({ ev }: { ev: AiToolEvent }) {
  const [expanded, setExpanded] = useState(false);
  const res = ev.result || {};
  const isError = Boolean(res.error || res.blocked);

  // Render compact structured KPI preview for quant & risk tools
  let summaryLine = '';
  if (ev.tool === 'run_quant_backtest' && res.metrics && typeof res.metrics === 'object') {
    const m = res.metrics as Record<string, number>;
    summaryLine = `${String(res.symbol || '')} · ${String(res.strategy || '')} | Ret ${Number(m.total_return_pct ?? 0).toFixed(2)}% | Sharpe ${Number(m.sharpe_ratio ?? 0).toFixed(2)} | MaxDD ${Number(m.max_drawdown_pct ?? 0).toFixed(2)}%`;
  } else if (ev.tool === 'compare_quant_strategies') {
    summaryLine = `${String(res.symbol || '')} · Best by Sharpe: ${String(res.best_by_sharpe || '—')}`;
  } else if (ev.tool === 'run_portfolio_risk_audit' && res.var && typeof res.var === 'object') {
    const v = res.var as Record<string, number | string>;
    summaryLine = `VaR(95%) $${Number(v.var_95_1d ?? 0).toLocaleString()} | CVaR $${Number(v.cvar_95_1d ?? 0).toLocaleString()} (${String(v.method || 'parametric')})`;
  } else if (ev.tool === 'get_live_quote') {
    summaryLine = `${String(res.symbol || '')} $${String(res.price ?? '—')} (${Number(res.change_pct ?? 0).toFixed(2)}%)`;
  } else if (ev.tool === 'get_options_chain_summary') {
    summaryLine = `${String(res.symbol || '')} Spot $${String(res.spot ?? '—')} · Exp ${String(res.selected_expiry || '')} · IV ${String(res.base_iv_pct ?? '')}%`;
  } else if (ev.tool === 'get_technical_analysis') {
    const mom = (res.momentum || {}) as Record<string, unknown>;
    summaryLine = `${String(res.symbol || '')} · ${String(res.trend_regime || '')} | RSI ${String(mom.rsi_14 ?? '—')} (${String(mom.rsi_state ?? '')})`;
  } else if (ev.tool === 'get_asset_profile') {
    summaryLine = res.is_etf
      ? `${String(res.symbol || '')} ETF · ${String(res.benchmark_index || '')} · Fee ${String(res.expense_ratio || '—')}`
      : `${String(res.symbol || '')} · ${String(res.sector || '')} · MCap ${String(res.market_cap || '—')}`;
  } else if (ev.tool === 'get_asset_news') {
    const hl = Array.isArray(res.headlines) ? res.headlines.length : 0;
    summaryLine = `${String(res.symbol || '')} · ${hl} public RSS headlines + direct platform links`;
  } else if (ev.tool === 'get_market_overview') {
    const idxCount = Array.isArray(res.indices) ? res.indices.length : 0;
    summaryLine = `Global Market Pulse · ${idxCount} benchmark indices & top movers`;
  } else if (res.blocked) {
    summaryLine = String(res.reason || 'Blocked by safety guard');
  } else if (res.error) {
    summaryLine = String(res.error);
  }

  return (
    <div
      className={`rounded-lg border px-2.5 py-2 text-[11px] ${
        isError
          ? 'border-[#ea3943]/40 bg-[#ea3943]/10 text-[#ffb3b8]'
          : 'border-[#1f2937] bg-[#0a0f18] text-[#c3ccd8]'
      }`}
    >
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="flex w-full items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-1.5 font-mono font-semibold text-[#16c784]">
          <Cpu className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>{ev.tool}</span>
        </span>
        <span className="flex items-center gap-1 text-[10px] text-[#7c8799]">
          {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        </span>
      </button>
      {summaryLine && (
        <div className="mt-1 font-mono text-[10.5px] text-[#d9e1ec]">{summaryLine}</div>
      )}
      {expanded && (
        <pre className="mt-2 max-h-48 overflow-auto rounded bg-[#05080f] p-2 font-mono text-[10px] text-[#9aa5b5]">
          {JSON.stringify({ args: ev.args, result: ev.result }, null, 2)}
        </pre>
      )}
    </div>
  );
}

export const AiCopilotDrawer: React.FC<AiCopilotDrawerProps> = ({
  open,
  onClose,
  activeSymbol,
  activePage,
  paperTradingMode,
  pendingPrompt,
  onClearPendingPrompt,
  onOpenQuantLab,
}) => {
  const { lang } = useI18n();
  const isZh = lang === 'zh';
  const [tab, setTab] = useState<'chat' | 'skills' | 'settings'>('chat');

  // Chat state
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // Skills state
  const [skills, setSkills] = useState<AgentSkill[]>([]);
  const [expandedSkill, setExpandedSkill] = useState<string | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [importId, setImportId] = useState('');
  const [importMd, setImportMd] = useState('');
  const [skillNotice, setSkillNotice] = useState<string | null>(null);

  // Settings (BYOK AI + Alpaca Broker)
  const [aiCfg, setAiCfg] = useState<AiSettingsPublic | null>(null);
  const [provider, setProvider] = useState('openai');
  const [baseUrl, setBaseUrl] = useState('https://api.openai.com/v1');
  const [model, setModel] = useState('gpt-4o-mini');
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [allowTrading, setAllowTrading] = useState(false);
  const [maxNotional, setMaxNotional] = useState('10000');

  const [brokerCfg, setBrokerCfg] = useState<BrokerSettingsPublic | null>(null);
  const [brokerMode, setBrokerMode] = useState<'local' | 'alpaca_paper'>('local');
  const [alpacaKey, setAlpacaKey] = useState('');
  const [alpacaSecret, setAlpacaSecret] = useState('');
  const [settingsMsg, setSettingsMsg] = useState<string | null>(null);
  const [testingAlpaca, setTestingAlpaca] = useState(false);

  const fileInputId = useId();
  const sym = (activeSymbol || 'NVDA').toUpperCase();

  const loadConfigAndSkills = async () => {
    try {
      const [sk, ai, br] = await Promise.all([
        fetchSkills(true),
        fetchAiSettings(),
        fetchBrokerSettings(),
      ]);
      setSkills(sk);
      setAiCfg(ai);
      setProvider(ai.provider);
      setBaseUrl(ai.base_url);
      setModel(ai.model);
      setApiKeyInput(ai.api_key_masked || '');
      setAllowTrading(ai.allow_ai_trading);
      setMaxNotional(String(ai.max_order_notional || 10000));

      setBrokerCfg(br);
      setBrokerMode(br.mode);
      setAlpacaKey(br.alpaca_key_masked || '');
      setAlpacaSecret(br.alpaca_configured ? '••••••••••••' : '');
    } catch {
      // ignore offline load errors
    }
  };

  useEffect(() => {
    if (open) {
      loadConfigAndSkills();
      window.setTimeout(() => inputRef.current?.focus(), 80);
    }
  }, [open]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    if (open && pendingPrompt) {
      setTab('chat');
      setDraft(pendingPrompt);
      onClearPendingPrompt?.();
      window.setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open, pendingPrompt, onClearPendingPrompt]);

  // Close drawer on Escape when open
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, onClose]);

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? draft).trim();
    if (!text || sending) return;
    setTab('chat');
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: text,
    };
    const nextHistory = [...messages, userMsg];
    setMessages(nextHistory);
    if (!overrideText) setDraft('');
    setSending(true);

    try {
      const resp = await sendAiChat(
        nextHistory.map((m) => ({ role: m.role, content: m.content })),
        {
          page: activePage,
          symbol: activeSymbol,
          paper_trading_mode: paperTradingMode,
          lang,
        },
      );
      setMessages((prev) => [
        ...prev,
        {
          id: `a-${Date.now()}`,
          role: 'assistant',
          content: resp.reply || '(Empty response)',
          tool_events: resp.tool_events,
          provider: resp.provider,
          model: resp.model,
          latency_ms: resp.latency_ms,
        },
      ]);
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          id: `e-${Date.now()}`,
          role: 'assistant',
          content: err instanceof Error ? err.message : String(err),
          error: true,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleToggleSkill = async (sk: AgentSkill) => {
    try {
      const res = await toggleSkill(sk.id, !sk.enabled);
      setSkills(res.skills.map((item) => {
        const old = skills.find((o) => o.id === item.id);
        return { ...old, ...item };
      }));
    } catch {
      // ignore
    }
  };

  const handleImportSkill = async (e: React.FormEvent) => {
    e.preventDefault();
    setSkillNotice(null);
    try {
      await importCustomSkill(importId, importMd);
      setImportId('');
      setImportMd('');
      setShowImport(false);
      setSkillNotice(isZh ? '已成功导入自定义 Skill 并启用。' : 'Custom SKILL.md imported and enabled.');
      toast.success(isZh ? '自定义 Skill 已导入' : 'Custom SKILL.md imported');
      await loadConfigAndSkills();
    } catch (err) {
      setSkillNotice(err instanceof Error ? err.message : String(err));
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = String(reader.result || '');
      setImportMd(content);
      if (!importId.trim()) {
        const guess = file.name.replace(/\.md$/i, '').replace(/[^a-z0-9_-]+/gi, '-').toLowerCase();
        if (guess && guess !== 'skill') setImportId(guess);
      }
    };
    reader.readAsText(file);
  };

  const handleDeleteSkill = async (id: string) => {
    try {
      await deleteCustomSkill(id);
      await loadConfigAndSkills();
    } catch {
      // ignore
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSettingsMsg(null);
    try {
      const [aiRes, brRes] = await Promise.all([
        updateAiSettings({
          provider,
          base_url: baseUrl,
          model,
          api_key: apiKeyInput,
          allow_ai_trading: allowTrading,
          max_order_notional: Number(maxNotional) || 10000,
        }),
        updateBrokerSettings({
          mode: brokerMode,
          alpaca_key_id: alpacaKey,
          alpaca_secret_key: alpacaSecret,
        }),
      ]);
      setAiCfg(aiRes);
      setBrokerCfg(brRes);
      setApiKeyInput(aiRes.api_key_masked || '');
      setAlpacaKey(brRes.alpaca_key_masked || '');
      const savedNotice = isZh
        ? '配置已安全保存至本地 SQLite 数据库（仅存本机，不上传云端）。'
        : 'Saved locally to SQLite on your device (never uploaded or committed).';
      setSettingsMsg(savedNotice);
      toast.success(isZh ? 'API & 券商配置已保存' : 'Settings saved locally');
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : String(err));
    }
  };

  const handleTestAlpaca = async () => {
    setTestingAlpaca(true);
    setSettingsMsg(null);
    try {
      const res = await testAlpacaConnection({
        alpaca_key_id: alpacaKey,
        alpaca_secret_key: alpacaSecret,
      });
      const eq = Number((res.account as Record<string, unknown>)?.equity || 0);
      setSettingsMsg(
        isZh
          ? `Alpaca Paper 连接成功！净值 $${eq.toLocaleString()}，持仓数 ${res.positions_count}。`
          : `Connected to Alpaca Paper! Equity $${eq.toLocaleString()} (${res.positions_count} open positions).`,
      );
    } catch (err) {
      setSettingsMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setTestingAlpaca(false);
    }
  };

  const enabledCount = skills.filter((s) => s.enabled).length;

  if (!open) return null;

  return (
    <>
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 z-30 bg-black/55 backdrop-blur-[3px] xl:hidden"
      />
      <aside
        aria-label={isZh ? 'AI 量化助手与技能侧栏' : 'AI Quant Copilot & Skills'}
        className="gerrards-drawer liquid-drawer fixed inset-y-0 right-0 z-40 flex w-full max-w-[430px] flex-col text-[#eef2f8]"
      >
      {/* Subtle luminous aurora hairline across top edge */}
      <div aria-hidden="true" className="liquid-aurora-line h-[1.5px] w-full shrink-0" />

      {/* Top Bar */}
      <div className="flex items-center justify-between border-b border-white/[0.08] px-4 py-3.5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-[#16c784]/40 bg-[#16c784]/15 text-[#34e3a0] shadow-[inset_0_1px_0_rgba(145,255,211,0.22)]">
            <Bot className="h-4 w-4" aria-hidden="true" />
          </div>
          <div>
            <div className="flex items-center gap-2 font-display text-sm font-semibold tracking-tight text-white">
              <span>{isZh ? 'AI 量化技能助手' : 'Quant AI Copilot'}</span>
              <span className="rounded-full border border-[#16c784]/30 bg-[#16c784]/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-[#34e3a0]">
                {enabledCount} Skills
              </span>
            </div>
            <div className="text-[10.5px] text-[#8896aa]">
              {aiCfg?.has_api_key || aiCfg?.provider === 'ollama'
                ? `${aiCfg.provider.toUpperCase()} · ${aiCfg.model}`
                : isZh
                  ? '本地技能模式（接入你的 API Key 解锁自由对话）'
                  : 'Local Skills Mode · Add BYOK Key for full Agent'}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          {onOpenQuantLab && (
            <button
              type="button"
              onClick={onOpenQuantLab}
              title={isZh ? '打开量化回测与风控实验室' : 'Open Quant & Risk Lab'}
              className="liquid-pill rounded-full px-2.5 py-1 text-[11px] font-medium text-[#b8c5d8] hover:text-white"
            >
              {isZh ? '实验室' : 'Lab'}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={isZh ? '关闭侧栏' : 'Close Copilot'}
            className="liquid-pill flex h-7 w-7 items-center justify-center rounded-full text-[#95a4ba] hover:text-white"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Mode Tabs — Apple Spring Capsule Glide */}
      <div className="border-b border-white/[0.07] bg-white/[0.02] px-3 py-2">
        <LiquidSegmentedTabs
          layoutId="copilot-mode-tabs"
          ariaLabel="Copilot sections"
          fullWidth
          value={tab}
          onChange={setTab}
          options={[
            {
              value: 'chat',
              accent: 'emerald',
              icon: <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />,
              label: isZh ? '对话 & 执行' : 'Chat',
            },
            {
              value: 'skills',
              accent: 'emerald',
              icon: <Layers className="h-3.5 w-3.5" aria-hidden="true" />,
              label: `Skills (${enabledCount})`,
            },
            {
              value: 'settings',
              accent: 'emerald',
              icon: <Settings2 className="h-3.5 w-3.5" aria-hidden="true" />,
              label: isZh ? 'API & 券商' : 'API & Broker',
            },
          ]}
        />
      </div>

      {/* TAB 1: CHAT */}
      {tab === 'chat' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Context + Quick Skill Commands */}
          <div className="border-b border-white/[0.06] bg-white/[0.015] px-3.5 py-2.5">
            <div className="mb-2 flex items-center justify-between text-[10.5px] text-[#8896aa]">
              <span className="font-mono">
                {isZh ? '当前标的' : 'Context'}: <strong className="text-white">{sym}</strong>
              </span>
              <span className="rounded-full border border-[#16c784]/25 bg-[#16c784]/10 px-2 py-0.5 font-mono text-[10px] text-[#34e3a0]">
                {brokerCfg?.mode === 'alpaca_paper' ? 'Alpaca Paper' : 'Local Paper'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: `/analyze ${sym}`, cmd: `/analyze ${sym}` },
                { label: `/news ${sym}`, cmd: `/news ${sym}` },
                { label: '/market', cmd: '/market' },
                { label: `/backtest ${sym}`, cmd: `/backtest ${sym} sma_cross` },
                { label: '/risk', cmd: '/risk' },
                { label: `/options ${sym}`, cmd: `/options ${sym}` },
              ].map((chip) => (
                <button
                  key={chip.label}
                  type="button"
                  onClick={() => handleSend(chip.cmd)}
                  disabled={sending}
                  className="liquid-pill flex items-center gap-1 rounded-full px-2.5 py-1 font-mono text-[10.5px] text-[#c7d3e4] hover:border-[#16c784]/50 hover:text-[#34e3a0] disabled:opacity-50"
                >
                  <Play className="h-2.5 w-2.5 text-[#34e3a0]" aria-hidden="true" />
                  {chip.label}
                </button>
              ))}
            </div>
          </div>

          {/* Messages */}
          <div aria-live="polite" className="flex-1 space-y-3 overflow-y-auto px-3.5 py-3.5">
            {messages.length === 0 && (
              <div className="liquid-card rounded-2xl p-4 text-xs text-[#9aa8be]">
                <div className="mb-1.5 flex items-center gap-2 font-display text-sm font-semibold text-white">
                  <Activity className="h-4 w-4 text-[#34e3a0]" />
                  <span>{isZh ? '本地量化 Skill 引擎已就绪' : 'Local Quant Skills Ready'}</span>
                </div>
                <p className="leading-relaxed text-[11.5px]">
                  {isZh
                    ? '你可以直接点击上方快捷指令（无需 API Key 即刻运行本地回测、策略对比、组合 VaR 风控与期权 Greeks），或在「API & 券商」填入自己的 OpenAI / DeepSeek / Claude / Gemini / Ollama 密钥，让 AI 自动调用所有 SKILL.md 技能为你研究和教学。'
                    : 'Run deterministic local skills right away via slash commands (/backtest, /compare, /risk, /options) with zero API key — or add your own OpenAI / DeepSeek / Claude / Gemini / Ollama key in API & Broker to let the AI orchestrate all loaded SKILL.md modules.'}
                </p>
                <div className="mt-3 space-y-1.5">
                  {[
                    isZh
                      ? `全面分析 ${sym}：结合基本面/基金成分、技术面指标（均线/RSI/MACD）、最新公开新闻和隐含波动率给出多空视角`
                      : `Run a full equity/ETF analysis on ${sym}: fundamentals or ETF holdings, technicals (MA/RSI/MACD), live RSS news, and bull vs bear thesis`,
                    isZh
                      ? '帮我复盘今天全球 12 大指数和美股/加密/期货领涨领跌板块，总结市场主线'
                      : 'Review today’s global indices and top movers across US equities, crypto, and futures',
                    isZh
                      ? `对比 ${sym} 上所有量化策略的全历史回测，并对我的模拟盘持仓做 VaR 与压力测试`
                      : `Compare all quant strategies on ${sym} and audit my portfolio VaR & stress tests`,
                    isZh
                      ? '用苏格拉底式教学考考我 Black-Scholes 期权 Greeks 与 Delta 对冲'
                      : 'Teach me Black-Scholes Greeks & Delta hedging via Socratic drills using live options data',
                  ].map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => handleSend(prompt)}
                      className="block w-full rounded-xl border border-white/[0.07] bg-white/[0.03] px-3 py-2 text-left text-[11px] text-[#cfd9e8] transition-colors hover:border-[#16c784]/45 hover:bg-white/[0.06] hover:text-white"
                    >
                      “{prompt}”
                    </button>
                  ))}
                </div>
              </div>
            )}

            {messages.map((m) => (
              <div
                key={m.id}
                className={`flex flex-col gap-1.5 ${m.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                {m.tool_events && m.tool_events.length > 0 && (
                  <div className="w-full space-y-1.5">
                    {m.tool_events.map((ev, idx) => (
                      <ToolEventCard key={`${m.id}-t-${idx}`} ev={ev} />
                    ))}
                  </div>
                )}
                <div
                  className={`max-w-[92%] whitespace-pre-wrap break-words rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                    m.role === 'user'
                      ? 'border border-[#16c784]/35 bg-[#16c784]/18 text-white shadow-[inset_0_1px_0_rgba(145,255,211,0.18)]'
                      : m.error
                        ? 'border border-[#ea3943]/40 bg-[#ea3943]/12 text-[#ffb3b8]'
                        : 'border border-white/[0.08] bg-white/[0.04] text-[#e2e9f3]'
                  }`}
                >
                  {m.content}
                </div>
                {m.role === 'assistant' && m.model && (
                  <span className="px-1 font-mono text-[10px] text-[#8896aa]">
                    {m.provider} · {m.model} {m.latency_ms ? `· ${m.latency_ms}ms` : ''}
                  </span>
                )}
              </div>
            ))}

            {sending && (
              <div className="flex items-center gap-2 rounded-2xl border border-white/[0.08] bg-white/[0.035] px-3.5 py-2.5 text-xs text-[#a8b6cb]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#34e3a0]" />
                <span>{isZh ? '正在调用本地量化技能与工具...' : 'Executing quant skills & tools...'}</span>
              </div>
            )}
            <div ref={endRef} />
          </div>

          {/* Floating Liquid Glass Capsule Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="border-t border-white/[0.07] bg-white/[0.015] p-3"
          >
            <div className="flex items-end gap-2 rounded-2xl border border-white/[0.11] bg-[#06080f]/80 px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)] transition-[border-color,box-shadow] duration-200 focus-within:border-[#16c784]/65 focus-within:shadow-[inset_0_1px_0_rgba(255,255,255,0.1),0_0_0_3px_rgba(22,199,132,0.12)]">
              <textarea
                ref={inputRef}
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    handleSend();
                  }
                }}
                placeholder={
                  isZh
                    ? '输入问题，或用 /analyze QQQ、/backtest NVDA、/risk 零密钥直跑...'
                    : 'Ask anything, or run /analyze QQQ, /backtest NVDA, /risk locally...'
                }
                className="max-h-28 flex-1 resize-none bg-transparent text-xs text-white placeholder-[#8896aa] focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label={isZh ? '发送' : 'Send'}
                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#34e3a0] to-[#16c784] text-[#040609] shadow-[0_6px_16px_-4px_rgba(22,199,132,0.55)] transition-opacity hover:opacity-95 disabled:opacity-35"
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: SKILLS MANAGER */}
      {tab === 'skills' && (
        <div className="flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-semibold text-white">
                {isZh ? '开放 SKILL.md 技能库' : 'Open SKILL.md Registry'}
              </h3>
              <p className="text-[11px] text-[#7c8799]">
                {isZh
                  ? '兼容 janestreet/agent_skills 等标准 SKILL.md 协议，按需开关或导入。'
                  : 'Compatible with standard SKILL.md specs (e.g., janestreet/agent_skills).'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowImport((v) => !v)}
              className="flex items-center gap-1 rounded-md border border-[#16c784]/50 bg-[#16c784]/15 px-2.5 py-1 text-[11px] font-medium text-[#16c784] hover:bg-[#16c784]/25"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>{isZh ? '导入 Skill' : 'Import'}</span>
            </button>
          </div>

          {skillNotice && (
            <div className="rounded-lg border border-[#16c784]/35 bg-[#16c784]/10 px-3 py-2 text-[11px] text-[#b4f5da]">
              {skillNotice}
            </div>
          )}

          {showImport && (
            <form
              onSubmit={handleImportSkill}
              className="space-y-2.5 rounded-xl border border-[#243044] bg-[#0b1019] p-3"
            >
              <div className="flex items-center justify-between">
                <span className="font-semibold text-white">
                  {isZh ? '导入自定义 SKILL.md' : 'Import Custom SKILL.md'}
                </span>
                <label
                  htmlFor={fileInputId}
                  className="flex cursor-pointer items-center gap-1 rounded border border-[#273247] bg-[#101724] px-2 py-1 text-[10.5px] text-[#c3ccd8] hover:text-white"
                >
                  <Upload className="h-3 w-3" />
                  <span>{isZh ? '选择 .md 文件' : 'Load .md'}</span>
                  <input
                    id={fileInputId}
                    type="file"
                    accept=".md,.markdown,.txt"
                    onChange={handleFileUpload}
                    className="sr-only"
                  />
                </label>
              </div>
              <input
                type="text"
                value={importId}
                onChange={(e) => setImportId(e.target.value)}
                required
                placeholder="skill-id (e.g. socratic-tutor)"
                className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5f6b7e] focus:border-[#16c784] focus:outline-none"
              />
              <textarea
                rows={6}
                value={importMd}
                onChange={(e) => setImportMd(e.target.value)}
                required
                placeholder={'---\nname: "my-quant-skill"\ndescription: "..."\n---\n\n# Instructions...'}
                className="w-full rounded-md border border-[#1f2939] bg-[#06090f] p-2 font-mono text-[11px] text-white placeholder-[#5f6b7e] focus:border-[#16c784] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowImport(false)}
                  className="rounded-md border border-[#232d3f] px-3 py-1 text-[11px] text-[#9aa5b5] hover:text-white"
                >
                  {isZh ? '取消' : 'Cancel'}
                </button>
                <button
                  type="submit"
                  className="rounded-md bg-[#16c784] px-3 py-1 text-[11px] font-semibold text-[#040507]"
                >
                  {isZh ? '保存并启用' : 'Save & Enable'}
                </button>
              </div>
            </form>
          )}

          <div className="space-y-2">
            {skills.map((sk) => {
              const isOpen = expandedSkill === sk.id;
              return (
                <div
                  key={sk.id}
                  className={`rounded-xl border p-3 transition-colors ${
                    sk.enabled
                      ? 'border-[#1d293a] bg-[#0b1018]'
                      : 'border-[#151b26] bg-[#080b11] opacity-70'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-xs font-semibold text-white">{sk.name}</span>
                        <span className="rounded bg-[#141c29] px-1.5 py-0.5 text-[9.5px] uppercase text-[#8ea0b8]">
                          {sk.category}
                        </span>
                        {sk.source === 'custom' && (
                          <span className="rounded bg-[#3b82f6]/20 px-1.5 py-0.5 text-[9.5px] text-[#60a5fa]">
                            custom
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#9aa5b5]">
                        {sk.description}
                      </p>
                      {sk.tools.length > 0 && (
                        <div className="mt-1.5 flex flex-wrap gap-1">
                          {sk.tools.map((toolName) => (
                            <span
                              key={toolName}
                              className="rounded border border-[#1d2736] bg-[#070b12] px-1.5 py-0.5 font-mono text-[9.5px] text-[#16c784]"
                            >
                              {toolName}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={sk.enabled}
                        aria-label={`Toggle ${sk.name}`}
                        onClick={() => handleToggleSkill(sk)}
                        className={`relative h-5 w-9 rounded-full transition-colors ${
                          sk.enabled ? 'bg-[#16c784]' : 'bg-[#232c3d]'
                        }`}
                      >
                        <span
                          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition-transform ${
                            sk.enabled ? 'left-[18px]' : 'left-0.5'
                          }`}
                        />
                      </button>
                      {sk.source === 'custom' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteSkill(sk.id)}
                          aria-label={`Delete ${sk.name}`}
                          className="rounded p-1 text-[#7c8799] hover:bg-[#ea3943]/15 hover:text-[#ea3943]"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setExpandedSkill(isOpen ? null : sk.id)}
                    className="mt-2 flex items-center gap-1 text-[10.5px] text-[#7c8799] hover:text-white"
                  >
                    {isOpen ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
                    <span>{isZh ? '查看 SKILL.md 协议原文' : 'Inspect SKILL.md'}</span>
                  </button>

                  {isOpen && (
                    <pre className="mt-2 max-h-56 overflow-auto rounded-lg border border-[#161e2c] bg-[#05080e] p-2.5 font-mono text-[10px] leading-relaxed text-[#a6b2c4] whitespace-pre-wrap">
                      {sk.raw_markdown || sk.body || '(Empty)'}
                    </pre>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* TAB 3: SETTINGS (BYOK AI + ALPACA PAPER) */}
      {tab === 'settings' && (
        <form onSubmit={handleSaveSettings} className="flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
          {settingsMsg && (
            <div className="rounded-lg border border-[#16c784]/40 bg-[#16c784]/10 px-3 py-2 text-[11px] text-[#b4f5da]">
              {settingsMsg}
            </div>
          )}

          {/* Section A: BYOK AI Provider */}
          <div className="space-y-2.5 rounded-xl border border-[#1b2433] bg-[#0b1018] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-white">
              <KeyRound className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{isZh ? '自带 AI API Key（BYOK 本地存储）' : 'AI Provider (Bring Your Own Key)'}</span>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#9aa5b5]">{isZh ? '模型服务商' : 'Provider'}</span>
              <select
                value={provider}
                onChange={(e) => {
                  const p = e.target.value;
                  setProvider(p);
                  const preset = aiCfg?.presets?.[p];
                  if (preset) {
                    setBaseUrl(preset.base_url);
                    setModel(preset.default_model);
                  }
                }}
                className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 text-xs text-white focus:border-[#16c784] focus:outline-none"
              >
                {Object.entries(aiCfg?.presets || {}).map(([k, info]) => (
                  <option key={k} value={k}>
                    {info.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#9aa5b5]">API Key</span>
              <input
                type="password"
                autoComplete="off"
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder={
                  provider === 'ollama'
                    ? isZh
                      ? 'Ollama 本地模型无需 API Key'
                      : 'Not required for local Ollama'
                    : 'sk-... / AIza... / sk-ant-...'
                }
                className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 font-mono text-xs text-white placeholder-[#5f6b7e] focus:border-[#16c784] focus:outline-none"
              />
            </label>

            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1">
                <span className="text-[11px] text-[#9aa5b5]">Model</span>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2 py-1.5 font-mono text-[11px] text-white focus:border-[#16c784] focus:outline-none"
                />
              </label>
              <label className="block space-y-1">
                <span className="text-[11px] text-[#9aa5b5]">
                  {isZh ? 'AI 单笔限额 ($)' : 'AI Order Cap ($)'}
                </span>
                <input
                  type="number"
                  min={100}
                  max={200000}
                  step={500}
                  value={maxNotional}
                  onChange={(e) => setMaxNotional(e.target.value)}
                  className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2 py-1.5 font-mono text-[11px] text-white focus:border-[#16c784] focus:outline-none"
                />
              </label>
            </div>

            <label className="block space-y-1">
              <span className="text-[11px] text-[#9aa5b5]">Base URL</span>
              <input
                type="url"
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 font-mono text-[11px] text-white focus:border-[#16c784] focus:outline-none"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between rounded-lg border border-[#1c2536] bg-[#070b12] px-2.5 py-2">
              <div className="flex items-center gap-2">
                {allowTrading ? (
                  <ShieldAlert className="h-4 w-4 text-amber-400" />
                ) : (
                  <ShieldCheck className="h-4 w-4 text-[#16c784]" />
                )}
                <div>
                  <div className="text-[11.5px] font-medium text-white">
                    {isZh ? '允许 AI 提交模拟盘订单' : 'Allow AI Paper Order Execution'}
                  </div>
                  <div className="text-[10px] text-[#7c8799]">
                    {isZh
                      ? '默认关闭（纯研究只读模式）；开启后受单笔限额保护'
                      : 'Off by default (read-only research). Protected by single-order cap.'}
                  </div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={allowTrading}
                onChange={(e) => setAllowTrading(e.target.checked)}
                className="h-4 w-4 accent-[#16c784]"
              />
            </label>
          </div>

          {/* Section B: Optional Alpaca Paper Broker Adapter */}
          <div className="space-y-2.5 rounded-xl border border-[#1b2433] bg-[#0b1018] p-3">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">
                {isZh ? '执行引擎适配器（Broker Adapter）' : 'Execution Broker Adapter'}
              </span>
              <span className="rounded bg-[#141d2b] px-1.5 py-0.5 font-mono text-[9.5px] text-[#16c784]">
                Paper Only
              </span>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  { id: 'local', label: isZh ? '本地零配置模拟盘' : 'Local Paper Engine' },
                  { id: 'alpaca_paper', label: 'Alpaca Paper API' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBrokerMode(opt.id)}
                  className={`rounded-md border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                    brokerMode === opt.id
                      ? 'border-[#16c784] bg-[#16c784]/15 text-[#16c784]'
                      : 'border-[#1f2939] bg-[#06090f] text-[#848e9c] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {brokerMode === 'alpaca_paper' && (
              <div className="space-y-2 pt-1">
                <p className="text-[10.5px] text-[#848e9c]">
                  {isZh
                    ? '强制仅连接 https://paper-api.alpaca.markets（免费沙盒，绝不触碰实盘）。'
                    : 'Hard-locked to https://paper-api.alpaca.markets (free sandbox, never live).'}
                </p>
                <input
                  type="text"
                  autoComplete="off"
                  value={alpacaKey}
                  onChange={(e) => setAlpacaKey(e.target.value)}
                  placeholder="APCA-API-KEY-ID (PK...)"
                  className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-[#5f6b7e]"
                />
                <input
                  type="password"
                  autoComplete="off"
                  value={alpacaSecret}
                  onChange={(e) => setAlpacaSecret(e.target.value)}
                  placeholder="APCA-API-SECRET-KEY"
                  className="w-full rounded-md border border-[#1f2939] bg-[#06090f] px-2.5 py-1.5 font-mono text-[11px] text-white placeholder-[#5f6b7e]"
                />
                <button
                  type="button"
                  onClick={handleTestAlpaca}
                  disabled={testingAlpaca}
                  className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#243145] bg-[#101826] py-1.5 text-[11px] font-medium text-[#d9e1ec] hover:border-[#16c784]/60 hover:text-white disabled:opacity-50"
                >
                  {testingAlpaca ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Check className="h-3.5 w-3.5 text-[#16c784]" />
                  )}
                  <span>{isZh ? '测试 Alpaca Paper 连通性' : 'Test Alpaca Paper Connection'}</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="submit"
            className="w-full rounded-lg bg-[#16c784] py-2 text-xs font-semibold text-[#040507] transition-opacity hover:opacity-90"
          >
            {isZh ? '保存本地配置' : 'Save Settings Locally'}
          </button>
        </form>
      )}
      </aside>
    </>
  );
};
