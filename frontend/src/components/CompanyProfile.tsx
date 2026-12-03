import React from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Building2,
  Clock,
  ExternalLink,
  Globe,
  Layers,
  MapPin,
  Newspaper,
  PieChart,
  ShieldCheck,
  TrendingUp,
  Users,
} from 'lucide-react';
import { useI18n } from '../i18n';
import type { CompanyProfileData } from '../types';
import { formatCompactNumber, formatPct, formatPrice } from '../utils/format';

interface CompanyProfileProps {
  profile: CompanyProfileData | null;
  loading: boolean;
  onBackToTrade: () => void;
  onSelectSymbol?: (symbol: string) => void;
  onOpenNews?: () => void;
}

const NON_CLICKABLE_HOLDINGS = new Set(['CASH', 'US30Y', 'US25Y', 'OTHER']);

export const CompanyProfile: React.FC<CompanyProfileProps> = ({
  profile,
  loading,
  onBackToTrade,
  onSelectSymbol,
  onOpenNews,
}) => {
  const { lang, t } = useI18n();

  if (loading && !profile) {
    return (
      <div className="flex flex-1 items-center justify-center bg-[#05070a] text-sm text-[#7c8798]">
        {t('loadingProfile')}
      </div>
    );
  }

  if (!profile) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 bg-[#05070a] text-sm text-[#7c8798]">
        <span>{t('noProfile')}</span>
        <button
          type="button"
          onClick={onBackToTrade}
          className="rounded border border-[#242c3b] bg-[#10141c] px-4 py-1.5 text-xs text-white hover:border-[#16c784]"
        >
          {t('backToChart')}
        </button>
      </div>
    );
  }

  const isZh = lang === 'zh';
  const isEtf = Boolean(profile.is_etf);
  const isCrypto = profile.asset_type === 'crypto';
  const isCommodity = profile.asset_type === 'commodity';
  const positive = (profile.change_pct ?? 0) >= 0;

  const displayName = isZh
    ? profile.cn_name !== profile.name
      ? `${profile.cn_name} (${profile.name})`
      : profile.name
    : profile.name;
  const shortTitle = isZh ? profile.cn_name : profile.name;
  const sectorText = isZh ? profile.sector : profile.sector_en || profile.sector;
  const industryText = isZh ? profile.industry : profile.industry_en || profile.industry;
  const descriptionText = isZh
    ? profile.description
    : profile.description_en || profile.description;
  const highlightsList = isZh
    ? profile.highlights
    : profile.highlights_en?.length
      ? profile.highlights_en
      : profile.highlights;
  const thLabel = isZh
    ? profile.trading_hours?.status_label
    : profile.trading_hours?.status_label_en || profile.trading_hours?.status_label;
  const thSchedule = isZh
    ? profile.trading_hours?.schedule
    : profile.trading_hours?.schedule_en || profile.trading_hours?.schedule;

  // Dedicated ETF / Index Fund Composition View (no corporate Exchange / CEO / Employees / HQ noise)
  if (isEtf) {
    const holdings = profile.top_holdings || [];
    const topSum = holdings.reduce((acc, h) => acc + (h.weight_pct || 0), 0);
    const otherWeight = Math.max(0, Number((100 - topSum).toFixed(1)));
    const maxWeight = Math.max(...holdings.map((h) => h.weight_pct || 0), 1);

    return (
      <div className="gerrards-aurora-canvas flex-1 overflow-y-auto p-6">
        <div className="mx-auto max-w-5xl space-y-5">
          {/* ETF Liquid Glass Hero Card */}
          <div className="liquid-glass rounded-3xl p-6">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[#16c784]/40 bg-[#16c784]/12 px-2 font-mono text-base font-bold text-[#34e3a0] shadow-[inset_0_1px_0_rgba(145,255,211,0.25)]">
                  {profile.symbol.slice(0, 4)}
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-metallic">
                      {displayName}
                    </h1>
                    <span className="rounded-full border border-[#16c784]/35 bg-[#16c784]/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#34e3a0]">
                      {isZh ? '指数基金 · ETF' : 'Index Fund · ETF'}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#8f9eb4]">
                    <span className="font-mono text-[#d4deed]">{profile.symbol}</span>
                    {profile.benchmark_index && (
                      <>
                        <span>·</span>
                        <span>
                          {isZh ? '追踪基准：' : 'Benchmark: '}
                          {profile.benchmark_index}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                {profile.price !== undefined && (
                  <div className="mr-2 text-right tabular-nums">
                    <div className="font-display text-3xl font-semibold tracking-tight text-metallic">
                      ${formatPrice(profile.price)}
                    </div>
                    <div
                      className={`font-mono text-xs font-semibold ${
                        positive ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                      }`}
                    >
                      {formatPct(profile.change_pct)} (24H)
                    </div>
                  </div>
                )}

                {onOpenNews && (
                  <button
                    type="button"
                    onClick={onOpenNews}
                    className="liquid-pill-emerald flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[#5bf4bb] hover:text-white"
                  >
                    <Newspaper className="h-3.5 w-3.5" />
                    <span>{isZh ? '公开新闻' : 'News'}</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={onBackToTrade}
                  className="liquid-pill flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-white hover:border-[#16c784]/50 hover:text-[#34e3a0]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  <span>{t('backToChart')}</span>
                </button>
              </div>
            </div>

            {highlightsList && highlightsList.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-2">
                {highlightsList.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-xs text-[#c2cde0]"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>

          {/* Fund-Specific Metadata Cards (Issuer / Benchmark / Expense Ratio / Scale) */}
          <div className="grid grid-cols-2 gap-3.5 lg:grid-cols-4">
            <div className="liquid-card rounded-2xl p-4">
              <div className="flex items-center gap-1.5 text-xs text-[#8f9eb4]">
                <Layers className="h-3.5 w-3.5 text-[#34e3a0]" />
                <span>{isZh ? '基金管理人' : 'Fund Issuer'}</span>
              </div>
              <div className="mt-2 font-display text-base font-semibold text-white">
                {profile.fund_issuer || '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8896aa]">
                {isZh ? profile.fund_category_zh || '交易所交易基金' : profile.fund_category || 'ETF'}
              </div>
            </div>

            <div className="liquid-card rounded-2xl p-4">
              <div className="flex items-center gap-1.5 text-xs text-[#8f9eb4]">
                <TrendingUp className="h-3.5 w-3.5 text-[#34e3a0]" />
                <span>{isZh ? '年化费率 (Expense Ratio)' : 'Expense Ratio'}</span>
              </div>
              <div className="mt-2 font-mono text-lg font-bold text-[#34e3a0]">
                {profile.expense_ratio || '—'}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8896aa]">
                {isZh ? `参考股息率 ${profile.dividend_yield || '—'}` : `Div Yield ${profile.dividend_yield || '—'}`}
              </div>
            </div>

            <div className="liquid-card rounded-2xl p-4">
              <div className="flex items-center gap-1.5 text-xs text-[#8f9eb4]">
                <PieChart className="h-3.5 w-3.5 text-[#34e3a0]" />
                <span>{isZh ? '基金规模 & 成分数' : 'AUM & Constituents'}</span>
              </div>
              <div className="mt-2 font-mono text-lg font-bold text-white">
                {profile.aum || profile.market_cap}
              </div>
              <div className="mt-0.5 text-[11px] text-[#8896aa]">
                {profile.holdings_count
                  ? isZh
                    ? `共约 ${profile.holdings_count} 项底层成分`
                    : `~${profile.holdings_count} underlying holdings`
                  : isZh
                    ? '一篮子分散配置'
                    : 'Diversified fund basket'}
              </div>
            </div>

            <div className="liquid-card rounded-2xl p-4">
              <div className="flex items-center gap-1.5 text-xs text-[#8f9eb4]">
                <Globe className="h-3.5 w-3.5 text-[#34e3a0]" />
                <span>{isZh ? '基金官方页面' : 'Official Fund Page'}</span>
              </div>
              <a
                href={profile.website}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-flex items-center gap-1.5 font-mono text-xs font-medium text-[#34e3a0] hover:underline break-all"
              >
                <span>{profile.website.replace(/^https?:\/\//, '').slice(0, 32)}</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </a>
              <div className="mt-1 text-[11px] text-[#8896aa]">{t('openNewTab')}</div>
            </div>
          </div>

          {/* Holdings Composition Breakdown + Fund Overview */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
            {/* Primary: Constituent Weights */}
            <div className="liquid-glass lg:col-span-2 rounded-3xl p-6">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] pb-3.5">
                <div className="flex items-center gap-2">
                  <PieChart className="h-4 w-4 text-[#34e3a0]" />
                  <h2 className="font-display text-base font-semibold text-white">
                    {isZh
                      ? `${profile.symbol} 基金组成部分与参考权重`
                      : `${profile.symbol} Fund Composition & Representative Weights`}
                  </h2>
                </div>
                <span className="font-mono text-[11px] text-[#8f9eb4]">
                  {holdings.length > 0
                    ? isZh
                      ? `展示前 ${holdings.length} 大成分（占比约 ${Math.min(100, topSum).toFixed(1)}%）`
                      : `Top ${holdings.length} (~${Math.min(100, topSum).toFixed(1)}% weight)`
                    : isZh
                      ? '可点右上角「公开新闻」直达 SEC / 官网查看最新持仓'
                      : 'Use Official Links / SEC EDGAR for full periodic holdings'}
                </span>
              </div>

              {holdings.length > 0 ? (
                <div className="space-y-3">
                  {holdings.map((h) => {
                    const clickable = Boolean(onSelectSymbol) && !NON_CLICKABLE_HOLDINGS.has(h.symbol);
                    const pctBar = Math.min(100, (h.weight_pct / maxWeight) * 100);
                    return (
                      <div
                        key={h.symbol}
                        className="rounded-2xl border border-white/[0.07] bg-white/[0.025] px-4 py-3 transition-colors hover:border-white/[0.15] hover:bg-white/[0.045]"
                      >
                        <div className="flex items-center justify-between gap-3 text-xs">
                          <div className="flex min-w-0 items-center gap-2.5">
                            {clickable ? (
                              <button
                                type="button"
                                onClick={() => onSelectSymbol?.(h.symbol)}
                                className="inline-flex items-center gap-1 rounded-full border border-[#16c784]/30 bg-[#16c784]/12 px-2.5 py-0.5 font-mono text-xs font-semibold text-[#34e3a0] hover:bg-[#16c784]/25"
                                title={isZh ? `查看 ${h.symbol} K线` : `Open ${h.symbol} chart`}
                              >
                                <span>{h.symbol}</span>
                                <ArrowUpRight className="h-3 w-3" />
                              </button>
                            ) : (
                              <span className="rounded-full border border-white/[0.10] bg-white/[0.05] px-2.5 py-0.5 font-mono text-xs font-semibold text-[#cfd9e8]">
                                {h.symbol}
                              </span>
                            )}
                            <span className="truncate font-medium text-[#e6edf6]">
                              {isZh && h.cn_name ? `${h.cn_name} (${h.name})` : h.name}
                            </span>
                          </div>
                          <span className="shrink-0 font-mono text-sm font-bold text-white tabular-nums">
                            {h.weight_pct.toFixed(1)}%
                          </span>
                        </div>
                        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-white/[0.07]">
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-[#16c784] via-[#34e3a0] to-[#38bdf8]"
                            style={{ width: `${pctBar}%` }}
                          />
                        </div>
                      </div>
                    );
                  })}

                  {otherWeight > 0.5 && (
                    <div className="flex items-center justify-between rounded-2xl border border-dashed border-white/[0.12] bg-white/[0.02] px-4 py-3 text-xs text-[#95a4ba]">
                      <span>
                        {isZh
                          ? `其余 ${Math.max(1, (profile.holdings_count || holdings.length + 1) - holdings.length)} 项分散成分及现金`
                          : `Remaining ${Math.max(1, (profile.holdings_count || holdings.length + 1) - holdings.length)} constituents & cash`}
                      </span>
                      <span className="font-mono font-semibold text-[#c5d1e3]">
                        {otherWeight.toFixed(1)}%
                      </span>
                    </div>
                  )}

                  <p className="pt-1 text-[11px] text-[#8896aa]">
                    {isZh
                      ? '* 成分股权重为周期性参考占比，随市值波动动态再平衡；点击任一成分股代码可直接跳转查看其全历史 K 线。'
                      : '* Constituent weights are indicative periodic allocations that drift with market cap. Click any ticker to open its K-line chart.'}
                  </p>
                </div>
              ) : (
                <p className="text-xs leading-6 text-[#9aa8be]">{descriptionText}</p>
              )}
            </div>

            {/* Right Column: Fund Overview & Live Trading Stats */}
            <div className="space-y-4">
              <div className="liquid-glass rounded-3xl p-5">
                <div className="mb-2.5 flex items-center gap-2 border-b border-white/[0.07] pb-2.5">
                  <ShieldCheck className="h-4 w-4 text-[#34e3a0]" />
                  <h3 className="font-display text-sm font-semibold text-white">
                    {isZh ? '基金简介' : 'Fund Overview'}
                  </h3>
                </div>
                <p className="text-xs leading-6 text-[#c9d3e3]">{descriptionText}</p>
              </div>

              <div className="liquid-glass rounded-3xl p-5">
                <div className="mb-2.5 flex items-center gap-2 border-b border-white/[0.07] pb-2.5">
                  <Clock className="h-4 w-4 text-[#34e3a0]" />
                  <h3 className="font-display text-sm font-semibold text-white">
                    {isZh ? '实时盘口快照' : 'Trading Snapshot'}
                  </h3>
                </div>
                <div className="divide-y divide-white/[0.06] text-xs">
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#7c8798]">{t('highLow24hRow')}</span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      ${formatPrice(profile.high_24h)} / ${formatPrice(profile.low_24h)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#7c8798]">{t('vol24h')}</span>
                    <span className="font-mono font-semibold text-white tabular-nums">
                      {formatCompactNumber(profile.volume_24h)}
                    </span>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <span className="text-[#7c8798]">{t('tradingHoursCard')}</span>
                    <span className="font-mono text-white">{thLabel ?? 'US Market'}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="gerrards-aurora-canvas flex-1 overflow-y-auto p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Top Hero Card */}
        <div className="liquid-glass rounded-3xl p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2">
              <div className="flex items-center gap-3.5">
                <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-white/[0.12] bg-white/[0.05] px-2 font-mono text-base font-bold text-[#34e3a0] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
                  {profile.symbol.replace('USDT', '').slice(0, 4)}
                </div>
                <div>
                  <div className="flex items-center gap-2.5">
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-metallic">
                      {displayName}
                    </h1>
                    <span className="rounded-full border border-[#16c784]/35 bg-[#16c784]/12 px-2.5 py-0.5 font-mono text-[11px] font-semibold text-[#34e3a0]">
                      {profile.exchange}
                    </span>
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-[#8f9eb4]">
                    <span className="font-mono text-[#d4deed]">{profile.symbol}</span>
                    <span>·</span>
                    <span>{sectorText}</span>
                    <span>·</span>
                    <span>{industryText}</span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {profile.price !== undefined && (
                <div className="mr-2 text-right tabular-nums">
                  <div className="font-display text-3xl font-semibold tracking-tight text-metallic">
                    ${formatPrice(profile.price)}
                  </div>
                  <div
                    className={`font-mono text-xs font-semibold ${
                      positive ? 'text-[#34e3a0]' : 'text-[#ff6b74]'
                    }`}
                  >
                    {formatPct(profile.change_pct)} (24H)
                  </div>
                </div>
              )}

              {onOpenNews && (
                <button
                  type="button"
                  onClick={onOpenNews}
                  className="liquid-pill-emerald flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-semibold text-[#5bf4bb] hover:text-white"
                >
                  <Newspaper className="h-3.5 w-3.5" />
                  <span>{isZh ? '公开新闻' : 'News'}</span>
                </button>
              )}

              <button
                type="button"
                onClick={onBackToTrade}
                className="liquid-pill flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium text-white hover:border-[#16c784]/50 hover:text-[#34e3a0]"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>{t('backToChart')}</span>
              </button>
            </div>
          </div>

          {/* Highlights Tags */}
          {highlightsList && highlightsList.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2">
              {highlightsList.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-white/[0.08] bg-white/[0.04] px-3 py-1 text-xs text-[#c2cde0]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Core Metadata Grid */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="rounded-lg border border-[#1c222e] bg-[#0a0d12] p-4">
            <div className="flex items-center gap-1.5 text-xs text-[#7c8798]">
              <Building2 className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{t('exchangeCard')}</span>
            </div>
            <div className="mt-2 font-mono text-base font-bold text-white">
              {profile.exchange}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6b7688]">
              {isCrypto
                ? t('cryptoMarketSub')
                : isCommodity
                  ? t('commodityMarketSub')
                  : t('equityMarketSub')}
            </div>
          </div>

          <div className="rounded-lg border border-[#1c222e] bg-[#0a0d12] p-4">
            <div className="flex items-center gap-1.5 text-xs text-[#7c8798]">
              <Layers className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{t('sectorCard')}</span>
            </div>
            <div className="mt-2 text-sm font-semibold text-white">{sectorText}</div>
            <div className="mt-0.5 truncate text-[11px] text-[#6b7688]" title={industryText}>
              {industryText}
            </div>
          </div>

          <div className="rounded-lg border border-[#1c222e] bg-[#0a0d12] p-4">
            <div className="flex items-center gap-1.5 text-xs text-[#7c8798]">
              <Globe className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{isCrypto ? t('projectSiteCard') : t('websiteCard')}</span>
            </div>
            <a
              href={profile.website}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 font-mono text-xs font-medium text-[#16c784] hover:underline break-all"
            >
              <span>{profile.website.replace(/^https?:\/\//, '')}</span>
              <ExternalLink className="h-3 w-3 shrink-0" />
            </a>
            <div className="mt-1 text-[11px] text-[#6b7688]">{t('openNewTab')}</div>
          </div>

          <div className="rounded-lg border border-[#1c222e] bg-[#0a0d12] p-4">
            <div className="flex items-center gap-1.5 text-xs text-[#7c8798]">
              <Clock className="h-3.5 w-3.5 text-[#16c784]" />
              <span>{t('tradingHoursCard')}</span>
            </div>
            <div className="mt-2 text-sm font-semibold text-white">
              {thLabel ?? (isCrypto ? '24/7' : 'US Market')}
            </div>
            <div className="mt-0.5 text-[11px] text-[#6b7688]">
              {thSchedule ?? 'US ET 09:30–16:00'}
            </div>
          </div>
        </div>

        {/* Main Business Description & Fundamentals Side-by-Side */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
          <div className="lg:col-span-2 rounded-xl border border-[#1c222e] bg-[#0a0d12] p-6">
            <div className="mb-3 flex items-center gap-2 border-b border-[#191f2a] pb-3">
              <ShieldCheck className="h-4 w-4 text-[#16c784]" />
              <h2 className="text-sm font-bold text-white">
                {t('aboutPrefix')} {shortTitle} —{' '}
                {isCrypto ? t('aboutCryptoSub') : t('aboutCompanySub')}
              </h2>
            </div>
            <p className="text-sm leading-7 text-[#c5cedb]">{descriptionText}</p>

            <div className="mt-6 grid grid-cols-2 gap-4 border-t border-[#191f2a] pt-4 text-xs sm:grid-cols-3">
              <div>
                <div className="flex items-center gap-1 text-[#6b7688]">
                  <MapPin className="h-3 w-3" />
                  <span>{isCrypto ? t('governanceLabel') : t('headquartersLabel')}</span>
                </div>
                <div className="mt-1 font-medium text-[#e2e8f0]">{profile.headquarters}</div>
              </div>
              <div>
                <div className="flex items-center gap-1 text-[#6b7688]">
                  <Users className="h-3 w-3" />
                  <span>{isCrypto ? t('founderLabel') : t('ceoLabel')}</span>
                </div>
                <div className="mt-1 font-medium text-[#e2e8f0]">{profile.ceo}</div>
              </div>
              <div>
                <div className="text-[#6b7688]">
                  {isCrypto ? t('launchedLabel') : t('foundedLabel')}
                </div>
                <div className="mt-1 font-mono font-medium text-[#e2e8f0]">{profile.founded}</div>
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-[#1c222e] bg-[#0a0d12] p-6">
            <div className="mb-3 flex items-center gap-2 border-b border-[#191f2a] pb-3">
              <TrendingUp className="h-4 w-4 text-[#16c784]" />
              <h2 className="text-sm font-bold text-white">{t('valuationSnapshot')}</h2>
            </div>
            <div className="divide-y divide-[#151b26] text-xs">
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">{t('marketCapRow')}</span>
                <span className="font-mono font-semibold text-white">{profile.market_cap}</span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">
                  {isCrypto ? t('supplyRow') : t('peRatioRow')}
                </span>
                <span className="font-mono font-semibold text-white">{profile.pe_ratio}</span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">
                  {isCrypto ? t('stakingRow') : t('dividendRow')}
                </span>
                <span className="font-mono font-semibold text-white">{profile.dividend_yield}</span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">
                  {isCrypto || isCommodity ? t('consensusRow') : t('employeesRow')}
                </span>
                <span className="font-mono font-semibold text-white">{profile.employees}</span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">{t('highLow24hRow')}</span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  ${formatPrice(profile.high_24h)} / ${formatPrice(profile.low_24h)}
                </span>
              </div>
              <div className="flex items-center justify-between py-2.5">
                <span className="text-[#7c8798]">{t('vol24h')}</span>
                <span className="font-mono font-semibold text-white tabular-nums">
                  {formatCompactNumber(profile.volume_24h)}
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
