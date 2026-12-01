import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Clock,
  ExternalLink,
  FileText,
  Globe2,
  Newspaper,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { fetchAssetNews } from '../api';
import { useI18n } from '../i18n';
import type { AssetNewsResponse } from '../types';

interface AssetNewsPanelProps {
  symbol: string;
  displayName?: string;
  onBackToTrade: () => void;
}

function formatNewsTime(ts: number, isZh: boolean): string {
  if (!ts) return '';
  const diffSec = Math.max(0, Math.floor(Date.now() / 1000) - ts);
  if (diffSec < 3600) {
    const mins = Math.max(1, Math.floor(diffSec / 60));
    return isZh ? `${mins} 分钟前` : `${mins}m ago`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return isZh ? `${hrs} 小时前` : `${hrs}h ago`;
  }
  try {
    return new Date(ts * 1000).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

export const AssetNewsPanel: React.FC<AssetNewsPanelProps> = ({
  symbol,
  displayName,
  onBackToTrade,
}) => {
  const { lang, t } = useI18n();
  const isZh = lang === 'zh';
  const [data, setData] = useState<AssetNewsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadNews = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchAssetNews(symbol, 14);
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadNews();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  return (
    <div className="flex-1 overflow-y-auto bg-[#05070a] p-6">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Top Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#1c222e] bg-[#0a0d12] p-5">
          <div className="flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#16c784]/35 bg-[#16c784]/10 text-[#16c784]">
              <Newspaper className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-white">
                {symbol} {displayName && displayName !== symbol ? `· ${displayName}` : ''}{' '}
                <span className="text-sm font-medium text-[#16c784]">
                  {isZh ? '公开资讯与各大平台直达' : 'Live Public News & Platform Hubs'}
                </span>
              </h1>
              <p className="mt-0.5 text-xs text-[#7c8798]">
                {isZh
                  ? '基于公开 RSS 聚合标题与官方出处直连，点击直接跳转至原平台阅读，零正文抓取。'
                  : 'Metadata-only headlines from open RSS feeds + direct links to major news & regulatory portals.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadNews}
              disabled={loading}
              className="flex items-center gap-1.5 rounded-md border border-[#252e3f] bg-[#111620] px-3 py-1.5 text-xs text-[#c3ccd8] hover:border-[#16c784] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{isZh ? '刷新资讯' : 'Refresh'}</span>
            </button>
            <button
              type="button"
              onClick={onBackToTrade}
              className="flex items-center gap-1.5 rounded-md border border-[#252e3f] bg-[#111620] px-3.5 py-1.5 text-xs font-medium text-white hover:border-[#16c784] hover:text-[#16c784]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>{t('backToChart')}</span>
            </button>
          </div>
        </div>

        {/* One-Click Official Platform Deep Links */}
        {data && data.platform_links.length > 0 && (
          <section className="rounded-xl border border-[#1c222e] bg-[#0a0d12] p-5">
            <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-white">
              <Globe2 className="h-4 w-4 text-[#16c784]" aria-hidden="true" />
              <span>
                {isZh
                  ? `一键跳转至各大平台查看 ${symbol} 新闻与公告`
                  : `Jump Directly to ${symbol} News & Official Filings`}
              </span>
            </div>
            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
              {data.platform_links.map((item) => (
                <a
                  key={item.id}
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="group flex items-center justify-between gap-2 rounded-lg border border-[#1f2837] bg-[#0e131d] px-3 py-2.5 text-xs font-medium text-[#d5deeb] transition-colors hover:border-[#16c784]/60 hover:bg-[#131b29] hover:text-white"
                >
                  <span className="flex items-center gap-1.5 truncate">
                    {item.category === 'filings' ? (
                      <FileText className="h-3.5 w-3.5 shrink-0 text-amber-400" aria-hidden="true" />
                    ) : (
                      <Newspaper className="h-3.5 w-3.5 shrink-0 text-[#16c784]" aria-hidden="true" />
                    )}
                    <span className="truncate">{item.name}</span>
                  </span>
                  <ExternalLink
                    className="h-3 w-3 shrink-0 text-[#667387] transition-colors group-hover:text-[#16c784]"
                    aria-hidden="true"
                  />
                </a>
              ))}
            </div>
          </section>
        )}

        {/* Live RSS Headlines Feed */}
        <section className="rounded-xl border border-[#1c222e] bg-[#0a0d12] p-5">
          <div className="mb-3 flex items-center justify-between border-b border-[#161d29] pb-3">
            <h2 className="text-sm font-bold text-white">
              {isZh ? '最新公开 RSS 资讯头条' : 'Latest Public RSS Headlines'}
            </h2>
            {data && (
              <span className="font-mono text-[11px] text-[#7c8798]">
                {data.headlines.length} {isZh ? '条' : 'items'}
              </span>
            )}
          </div>

          {loading && !data && (
            <div className="divide-y divide-[#151b26]" aria-busy="true" aria-label="Loading headlines">
              {Array.from({ length: 5 }).map((_, i) => (
                <div key={i} className="space-y-2 py-3.5">
                  <div className="h-4 w-4/5 rounded gerrards-skeleton" />
                  <div className="flex items-center gap-2">
                    <div className="h-4 w-20 rounded gerrards-skeleton" />
                    <div className="h-3.5 w-16 rounded gerrards-skeleton" />
                  </div>
                </div>
              ))}
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-[#ea3943]/40 bg-[#ea3943]/10 p-3 text-xs text-[#ffb3b8]">
              {error}
            </div>
          )}

          {data && data.headlines.length === 0 && !loading && (
            <div className="py-10 text-center text-xs text-[#7c8798]">
              {isZh
                ? '当前暂无实时 RSS 条目返回，请直接使用上方各大平台按钮直达对应新闻页。'
                : 'No RSS headlines returned right now — use the direct platform buttons above to open live news.'}
            </div>
          )}

          {data && data.headlines.length > 0 && (
            <ul className="divide-y divide-[#151b26]">
              {data.headlines.map((item, idx) => (
                <li key={`${item.url}-${idx}`}>
                  <a
                    href={item.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="group flex items-start justify-between gap-4 py-3.5 transition-colors hover:bg-[#0e1420]/70 px-2 -mx-2 rounded-lg"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-sm font-medium leading-snug text-[#e6edf5] group-hover:text-[#16c784]">
                        {item.title}
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#7c8798]">
                        <span className="rounded bg-[#141c29] px-2 py-0.5 font-medium text-[#b3c0d1]">
                          {item.publisher}
                        </span>
                        {item.published_at > 0 && (
                          <span className="flex items-center gap-1 font-mono">
                            <Clock className="h-3 w-3" aria-hidden="true" />
                            {formatNewsTime(item.published_at, isZh)}
                          </span>
                        )}
                      </div>
                    </div>
                    <ExternalLink
                      className="mt-1 h-4 w-4 shrink-0 text-[#5e6a7c] transition-colors group-hover:text-[#16c784]"
                      aria-hidden="true"
                    />
                  </a>
                </li>
              ))}
            </ul>
          )}

          {/* Copyright-Safe Attribution Footer */}
          <div className="mt-4 flex items-start gap-2 rounded-lg border border-[#182130] bg-[#070a10] p-3 text-[11px] text-[#7c8798]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#16c784]" aria-hidden="true" />
            <span>
              {isZh
                ? data?.attribution_notice_zh ||
                  '所有资讯标题与链接均来自公开 RSS 聚合源（仅展示标题、来源与原文跳转），点击直达原发布平台，不抓取或转载任何受版权保护的文章正文。'
                : data?.attribution_notice ||
                  'Headlines and links are fetched live from public RSS feeds (metadata only). All articles open directly on their original publishers.'}
            </span>
          </div>
        </section>
      </div>
    </div>
  );
};
