import type {
  AgentSkill,
  AiChatResponse,
  AiSettingsPublic,
  AssetNewsResponse,
  BacktestResult,
  BrokerSettingsPublic,
  CompanyProfileData,
  FundingRate,
  IntervalKey,
  KlinesResponse,
  MarginMode,
  MarketType,
  OptionChainResponse,
  OptionType,
  OrderBook,
  OrderType,
  PortalPayload,
  PortfolioRiskReport,
  PortfolioSnapshot,
  PositionSide,
  QuantStrategySpec,
  Quote,
  SearchResult,
  StrategyComparisonResponse,
} from './types';

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (${res.status})`);
  }
  return data as T;
}

export function fetchPortal(): Promise<PortalPayload> {
  return request<PortalPayload>('/api/portal');
}

export async function fetchBatchQuotes(symbols: string[], sparkline = true): Promise<Quote[]> {
  if (!symbols.length) return [];
  const params = new URLSearchParams({
    symbols: symbols.join(','),
    sparkline: sparkline ? '1' : '0',
  });
  const data = await request<{ quotes: Quote[] }>(`/api/quotes?${params.toString()}`);
  return data.quotes;
}

export async function searchSymbols(query: string): Promise<SearchResult[]> {
  const q = query.trim();
  if (!q) return [];
  const data = await request<{ results: SearchResult[] }>(`/api/search?q=${encodeURIComponent(q)}`);
  return data.results;
}

export function fetchTicker(symbol: string): Promise<Quote> {
  return request<Quote>(`/api/ticker/${encodeURIComponent(symbol)}`);
}

export function fetchKlines(
  symbol: string,
  interval: IntervalKey,
  before?: number,
): Promise<KlinesResponse> {
  const params = new URLSearchParams({ interval });
  if (before && before > 0) params.set('before', String(before));
  return request<KlinesResponse>(
    `/api/klines/${encodeURIComponent(symbol)}?${params.toString()}`,
  );
}

export function fetchOrderBook(symbol: string, price?: number): Promise<OrderBook> {
  const qs = price ? `?price=${encodeURIComponent(String(price))}` : '';
  return request<OrderBook>(`/api/orderbook/${encodeURIComponent(symbol)}${qs}`);
}

export function fetchCompanyProfile(symbol: string): Promise<CompanyProfileData> {
  return request<CompanyProfileData>(`/api/profile/${encodeURIComponent(symbol)}`);
}

export function fetchAssetNews(symbol: string, limit = 12): Promise<AssetNewsResponse> {
  return request<AssetNewsResponse>(`/api/news/${encodeURIComponent(symbol)}?limit=${limit}`);
}

export async function fetchFundingRates(): Promise<FundingRate[]> {
  const data = await request<{ rates: FundingRate[] }>('/api/funding');
  return data.rates;
}

export function fetchPortfolio(): Promise<PortfolioSnapshot> {
  return request<PortfolioSnapshot>('/api/portfolio');
}

export function placeOrder(payload: {
  symbol: string;
  market_type: MarketType;
  side: PositionSide;
  order_type: OrderType;
  margin_mode?: MarginMode;
  leverage?: number;
  quantity: number;
  limit_price?: number;
  trigger_price?: number;
  trailing_pct?: number;
  take_profit?: number;
  stop_loss?: number;
  market_price?: number;
}) {
  return request('/api/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function closePosition(positionId: number, symbol: string, closeRatio = 1.0, marketPrice?: number) {
  return request(`/api/positions/${positionId}/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, close_ratio: closeRatio, market_price: marketPrice }),
  });
}

export function cancelOrder(orderId: number) {
  return request(`/api/orders/${orderId}`, { method: 'DELETE' });
}

export function createTradingBot(payload: {
  bot_type: 'GRID' | 'DCA';
  symbol: string;
  direction: 'NEUTRAL' | 'LONG' | 'SHORT';
  leverage: number;
  lower_price?: number;
  upper_price?: number;
  grid_count?: number;
  investment: number;
}) {
  return request('/api/bots', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function stopTradingBot(botId: number, symbol: string, marketPrice?: number) {
  return request(`/api/bots/${botId}/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ symbol, market_price: marketPrice }),
  });
}

export function depositVault(poolId: string, amount: number) {
  return request('/api/vaults/deposit', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pool_id: poolId, amount }),
  });
}

export function redeemVault(poolId: string) {
  return request(`/api/vaults/${encodeURIComponent(poolId)}/redeem`, {
    method: 'POST',
  });
}

export function resetAccount() {
  return request('/api/account/reset', { method: 'POST' });
}

export function fetchOptionsChain(
  symbol: string,
  expiry?: string,
  spot?: number,
): Promise<OptionChainResponse> {
  const params = new URLSearchParams();
  if (expiry) params.set('expiry', expiry);
  if (spot && spot > 0) params.set('spot', String(spot));
  const qs = params.toString() ? `?${params.toString()}` : '';
  return request<OptionChainResponse>(`/api/options/chain/${encodeURIComponent(symbol)}${qs}`);
}

export function placeOptionOrder(payload: {
  symbol: string;
  option_type: OptionType;
  side: 'BUY' | 'SELL';
  strike: number;
  expiry_date: string;
  contracts: number;
  spot_price?: number;
}) {
  return request('/api/options/orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function closeOptionPosition(
  positionId: number,
  underlying: string,
  closeRatio = 1.0,
  spotPrice?: number,
) {
  return request(`/api/options/positions/${positionId}/close`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ underlying, close_ratio: closeRatio, spot_price: spotPrice }),
  });
}

// ─── Quant Backtest, Portfolio Risk, Open Skills & BYOK AI Copilot ────────────

export async function fetchQuantStrategies(): Promise<QuantStrategySpec[]> {
  const data = await request<{ strategies: QuantStrategySpec[] }>('/api/quant/strategies');
  return data.strategies;
}

export function runQuantBacktest(payload: {
  symbol: string;
  strategy: string;
  interval?: IntervalKey;
  params?: Record<string, number | string>;
  initial_capital?: number;
  commission_bps?: number;
  slippage_bps?: number;
}): Promise<BacktestResult> {
  return request<BacktestResult>('/api/quant/backtest', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function compareQuantStrategies(payload: {
  symbol: string;
  interval?: IntervalKey;
  initial_capital?: number;
  commission_bps?: number;
  slippage_bps?: number;
}): Promise<StrategyComparisonResponse> {
  return request<StrategyComparisonResponse>('/api/quant/compare', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function fetchPortfolioRisk(): Promise<PortfolioRiskReport> {
  return request<PortfolioRiskReport>('/api/portfolio/risk');
}

export async function fetchSkills(includeBody = true): Promise<AgentSkill[]> {
  const data = await request<{ skills: AgentSkill[] }>(
    `/api/skills?include_body=${includeBody ? '1' : '0'}`,
  );
  return data.skills;
}

export function toggleSkill(skillId: string, enabled: boolean): Promise<{ skills: AgentSkill[] }> {
  return request<{ skills: AgentSkill[] }>(`/api/skills/${encodeURIComponent(skillId)}/toggle`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled }),
  });
}

export function importCustomSkill(id: string, markdown: string): Promise<AgentSkill> {
  return request<AgentSkill>('/api/skills/import', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, markdown }),
  });
}

export function deleteCustomSkill(skillId: string): Promise<{ deleted: string }> {
  return request<{ deleted: string }>(`/api/skills/${encodeURIComponent(skillId)}`, {
    method: 'DELETE',
  });
}

export function fetchAiSettings(): Promise<AiSettingsPublic> {
  return request<AiSettingsPublic>('/api/ai/settings');
}

export function updateAiSettings(payload: {
  provider?: string;
  base_url?: string;
  model?: string;
  api_key?: string;
  allow_ai_trading?: boolean;
  max_order_notional?: number;
}): Promise<AiSettingsPublic> {
  return request<AiSettingsPublic>('/api/ai/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function sendAiChat(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  context?: { page?: string; symbol?: string; paper_trading_mode?: boolean; lang?: string },
): Promise<AiChatResponse> {
  return request<AiChatResponse>('/api/ai/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages, context }),
  });
}

export function fetchBrokerSettings(): Promise<BrokerSettingsPublic> {
  return request<BrokerSettingsPublic>('/api/broker/settings');
}

export function updateBrokerSettings(payload: {
  mode?: 'local' | 'alpaca_paper';
  alpaca_key_id?: string;
  alpaca_secret_key?: string;
}): Promise<BrokerSettingsPublic> {
  return request<BrokerSettingsPublic>('/api/broker/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

export function testAlpacaConnection(payload?: {
  alpaca_key_id?: string;
  alpaca_secret_key?: string;
}): Promise<{ connected: boolean; account: Record<string, unknown>; positions_count: number }> {
  return request('/api/broker/alpaca/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload || {}),
  });
}
