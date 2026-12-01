export type AssetType = 'stock' | 'crypto' | 'commodity' | 'index';
export type MarketType = 'SPOT' | 'PERP' | 'OPTION';
export type OptionType = 'CALL' | 'PUT';

export type IntervalKey =
  | '1m'
  | '2m'
  | '5m'
  | '10m'
  | '15m'
  | '30m'
  | '60m'
  | '4h'
  | '12h'
  | '24h'
  | '5D'
  | 'ALL';

export const QUICK_INTERVALS: { key: IntervalKey; label: string }[] = [
  { key: '15m', label: '15分' },
  { key: '60m', label: '60分' },
  { key: '4h', label: '4小时' },
  { key: '24h', label: '1天' },
  { key: 'ALL', label: '发售至今' },
];

export const ALL_INTERVALS: { key: IntervalKey; label: string }[] = [
  { key: '1m', label: '1分钟' },
  { key: '2m', label: '2分钟' },
  { key: '5m', label: '5分钟' },
  { key: '10m', label: '10分钟' },
  { key: '15m', label: '15分钟' },
  { key: '30m', label: '30分钟' },
  { key: '60m', label: '60分钟' },
  { key: '4h', label: '4小时' },
  { key: '12h', label: '12小时' },
  { key: '24h', label: '24小时' },
  { key: '5D', label: '5天' },
  { key: 'ALL', label: '发售至今' },
];

export const COMMODITY_SYMBOLS = new Set([
  'XAUUSD',
  'XBRUSD',
  'XTIUSD',
  'XAGUSD',
  'XNGUSD',
  'XCUUSD',
  'XPTUSD',
  'XPDUSD',
  'SOYUSD',
  'WHTUSD',
  'CRNUSD',
  'COFUSD',
]);

export function inferAssetType(symbol: string): AssetType {
  const s = symbol.toUpperCase().trim();
  if (s.endsWith('USDT') || s.endsWith('USDC') || s.endsWith('BUSD')) return 'crypto';
  if (COMMODITY_SYMBOLS.has(s) || s.endsWith('=F')) return 'commodity';
  if (s.startsWith('^') || s === '000001.SS') return 'index';
  return 'stock';
}

export interface TradingHoursInfo {
  status: 'OPEN' | 'PRE' | 'POST' | 'CLOSED';
  status_label: string;
  status_label_en?: string;
  schedule: string;
  schedule_en?: string;
  session: string;
}

export interface Quote {
  rank?: number;
  market_cap?: string;
  symbol: string;
  display?: string;
  en_sub?: string;
  page?: number;
  name: string;
  cn_name: string;
  asset_type: AssetType;
  exchange: string;
  price: number;
  prev_close?: number;
  change: number;
  change_pct: number;
  high_24h: number;
  low_24h: number;
  volume_24h: number;
  quote_volume_24h?: number;
  sparkline?: number[];
  trading_hours?: TradingHoursInfo;
  source?: string;
}

export interface PortalPayload {
  indices: Quote[];
  stocks: {
    popular?: Quote[];
    gainers: Quote[];
    losers: Quote[];
    all: Quote[];
  };
  crypto: {
    popular?: Quote[];
    gainers: Quote[];
    losers: Quote[];
    all: Quote[];
  };
  commodities?: {
    popular?: Quote[];
    gainers: Quote[];
    losers: Quote[];
    all: Quote[];
  };
  updated_at: number;
}

export interface SearchResult {
  symbol: string;
  name: string;
  cn_name: string;
  asset_type: AssetType;
  exchange: string;
}

export interface Candle {
  time: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface KlinesResponse {
  symbol: string;
  interval: IntervalKey;
  asset_type: AssetType;
  candles: Candle[];
  source: string;
  has_more?: boolean;
  earliest_time?: number | null;
  count?: number;
}

export interface OrderBookLevel {
  price: number;
  qty: number;
}

export interface OrderBook {
  symbol: string;
  source: string;
  asks: OrderBookLevel[];
  bids: OrderBookLevel[];
  total_ask_vol: number;
  total_bid_vol: number;
  buy_ratio: number;
  sell_ratio: number;
  spread: number;
  spread_pct: number;
}

export interface EtfHolding {
  symbol: string;
  name: string;
  cn_name?: string;
  weight_pct: number;
}

export interface CompanyProfileData {
  symbol: string;
  name: string;
  cn_name: string;
  is_etf?: boolean;
  fund_issuer?: string;
  fund_category?: string;
  fund_category_zh?: string;
  benchmark_index?: string;
  expense_ratio?: string;
  holdings_count?: number;
  aum?: string;
  top_holdings?: EtfHolding[];
  asset_type: AssetType;
  exchange: string;
  sector: string;
  sector_en?: string;
  industry: string;
  industry_en?: string;
  website: string;
  headquarters: string;
  founded: string;
  ceo: string;
  employees: string;
  market_cap: string;
  pe_ratio: string;
  dividend_yield: string;
  description: string;
  description_en?: string;
  highlights: string[];
  highlights_en?: string[];
  trading_hours?: TradingHoursInfo;
  price?: number;
  change_pct?: number;
  high_24h?: number;
  low_24h?: number;
  volume_24h?: number;
}

export type PositionSide = 'LONG' | 'SHORT' | 'BUY' | 'SELL';
export type MarginMode = 'ISOLATED' | 'CROSS';
export type OrderType = 'MARKET' | 'LIMIT' | 'TRIGGER' | 'TRAILING';

export interface SpotPosition {
  symbol: string;
  asset_type: AssetType;
  quantity: number;
  avg_cost: number;
  last_price: number;
  market_value: number;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
}

export interface Position {
  id: number;
  symbol: string;
  asset_type: AssetType;
  side: PositionSide;
  margin_mode: MarginMode;
  leverage: number;
  quantity: number;
  entry_price: number;
  avg_cost: number;
  last_price: number;
  margin: number;
  notional: number;
  market_value: number;
  liquidation_price: number;
  take_profit: number | null;
  stop_loss: number | null;
  unrealized_pnl: number;
  unrealized_pnl_pct: number;
  roe_pct: number;
}

export interface OpenOrder {
  id: number;
  market_type?: MarketType;
  symbol: string;
  asset_type: AssetType;
  side: PositionSide;
  order_type: OrderType;
  margin_mode: MarginMode;
  leverage: number;
  quantity: number;
  limit_price: number | null;
  trigger_price: number | null;
  trailing_pct: number | null;
  take_profit: number | null;
  stop_loss: number | null;
  margin_reserved: number;
  status: string;
  created_at: number;
}

export interface TradeRecord {
  id: number;
  order_id: number;
  market_type?: MarketType;
  symbol: string;
  asset_type: AssetType;
  side: PositionSide;
  action:
    | 'OPEN'
    | 'CLOSE'
    | 'TP_CLOSE'
    | 'SL_CLOSE'
    | 'LIQUIDATION'
    | 'SPOT_BUY'
    | 'SPOT_SELL'
    | 'OPT_BUY'
    | 'OPT_SELL'
    | 'OPT_CLOSE'
    | 'OPT_EXPIRE';
  leverage: number;
  quantity: number;
  price: number;
  notional: number;
  fee: number;
  realized_pnl: number;
  executed_at: number;
}

export interface OptionExpiration {
  code: string;
  expiry_date: string;
  expiry_ts: number;
  dte_days: number;
}

export interface OptionQuote {
  contract_symbol: string;
  underlying: string;
  asset_type: AssetType;
  option_type: OptionType;
  strike: number;
  expiry_date: string;
  expiry_ts: number;
  dte_days: number;
  multiplier: number;
  mark_price: number;
  bid: number;
  ask: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  intrinsic: number;
  time_value: number;
  itm: boolean;
  breakeven: number;
  effective_leverage: number;
}

export interface OptionChainRow {
  strike: number;
  is_atm: boolean;
  call: OptionQuote;
  put: OptionQuote;
}

export interface OptionChainResponse {
  symbol: string;
  asset_type: AssetType;
  spot_price: number;
  multiplier: number;
  atm_strike: number;
  base_iv: number;
  expirations: OptionExpiration[];
  selected_expiry: OptionExpiration;
  chain: OptionChainRow[];
  updated_at: number;
}

export interface OptionPosition {
  id: number;
  contract_symbol: string;
  underlying: string;
  asset_type: AssetType;
  option_type: OptionType;
  side: 'LONG' | 'SHORT';
  strike: number;
  expiry_date: string;
  dte_days: number;
  multiplier: number;
  contracts: number;
  entry_price: number;
  mark_price: number;
  spot_price: number;
  margin: number;
  market_value: number;
  unrealized_pnl: number;
  roi_pct: number;
  iv: number;
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  breakeven: number;
}

export interface EquityPoint {
  time: number;
  equity: number;
  cash: number;
}

export interface TradingBot {
  id: number;
  bot_type: 'GRID' | 'DCA';
  symbol: string;
  direction: 'NEUTRAL' | 'LONG' | 'SHORT';
  leverage: number;
  lower_price: number;
  upper_price: number;
  grid_count: number;
  investment: number;
  entry_price: number;
  live_price: number;
  live_pnl: number;
  live_roi_pct: number;
  status: 'RUNNING' | 'STOPPED';
  realized_profit: number;
  matched_trades: number;
  created_at: number;
}

export interface VaultPool {
  pool_id: string;
  pool_name: string;
  protocol: string;
  contract_address: string;
  token: string;
  apy: number;
  risk: string;
  tvl: string;
  desc: string;
}

export interface VaultPosition {
  pool_id: string;
  pool_name: string;
  protocol: string;
  token: string;
  apy: number;
  principal: number;
  accrued_yield: number;
  deposited_at: number;
}

export interface FundingRate {
  symbol: string;
  mark_price: number;
  index_price: number;
  funding_rate_pct: number;
  annualized_pct: number;
  next_funding_time: number;
  source: string;
}

export interface PortfolioSnapshot {
  cash: number;
  reserved_cash: number;
  used_margin: number;
  spot_value: number;
  options_value?: number;
  initial_cash: number;
  market_value: number;
  bots_equity: number;
  vault_equity: number;
  total_equity: number;
  unrealized_pnl: number;
  realized_pnl: number;
  total_return: number;
  total_return_pct: number;
  spot_positions: SpotPosition[];
  positions: Position[];
  option_positions?: OptionPosition[];
  open_orders: OpenOrder[];
  trades: TradeRecord[];
  bots: TradingBot[];
  vaults: VaultPosition[];
  vault_pools: VaultPool[];
  equity_history: EquityPoint[];
}

// ─── Quantitative Backtesting, Portfolio Risk, Skills & BYOK AI Copilot ───────

export interface StrategyParamSpec {
  key: string;
  label: string;
  type: 'int' | 'float' | 'str';
  default: number | string;
  min?: number;
  max?: number;
}

export interface QuantStrategySpec {
  id: string;
  name: string;
  name_zh: string;
  category: string;
  description: string;
  description_zh: string;
  params: StrategyParamSpec[];
}

export interface BacktestMetrics {
  final_equity: number;
  benchmark_final_equity: number;
  total_return_pct: number;
  benchmark_return_pct: number;
  excess_return_pct: number;
  cagr_pct: number;
  benchmark_cagr_pct: number;
  annualized_volatility_pct: number;
  sharpe_ratio: number;
  sortino_ratio: number;
  calmar_ratio: number;
  max_drawdown_pct: number;
  max_drawdown_duration_bars: number;
  win_rate_pct: number;
  profit_factor: number;
  total_trades: number;
  avg_trade_return_pct: number;
  exposure_pct: number;
  total_fees_paid: number;
}

export interface BacktestCurvePoint {
  time: number;
  equity: number;
  benchmark_equity: number;
  drawdown_pct: number;
}

export interface BacktestTrade {
  entry_time: number;
  exit_time: number;
  entry_price: number;
  exit_price: number;
  quantity: number;
  pnl: number;
  pnl_pct: number;
  fees: number;
  status: 'CLOSED' | 'OPEN_MTM';
}

export interface BacktestResult {
  symbol: string;
  asset_type: AssetType;
  interval: IntervalKey;
  strategy: string;
  params: Record<string, number | string>;
  bars_analyzed: number;
  start_time: number;
  end_time: number;
  initial_capital: number;
  commission_bps: number;
  slippage_bps: number;
  execution_ms: number;
  metrics: BacktestMetrics;
  equity_curve: BacktestCurvePoint[];
  trades: BacktestTrade[];
}

export interface StrategyComparisonRow {
  strategy: string;
  params: Record<string, number | string>;
  metrics: BacktestMetrics;
  execution_ms: number;
  delta_vs_best: {
    sharpe_diff: number;
    cagr_diff_pct: number;
    max_dd_diff_pct: number;
    return_diff_pct: number;
  };
}

export interface StrategyComparisonResponse {
  symbol: string;
  interval: IntervalKey;
  bars_analyzed: number;
  best_by_sharpe: string | null;
  total_execution_ms: number;
  comparisons: StrategyComparisonRow[];
}

export interface RiskStressScenario {
  id: string;
  label: string;
  label_zh: string;
  spot_shock_pct: number;
  vol_shock_pct: number;
  pnl: number;
  pnl_pct: number;
  post_shock_equity: number;
  estimated_liquidations: number;
}

export interface PortfolioRiskReport {
  computed_at: number;
  execution_ms: number;
  account_equity: number;
  cash: number;
  exposure: {
    gross_exposure: number;
    net_exposure: number;
    long_exposure: number;
    short_exposure: number;
    leverage_ratio: number;
    cash_ratio_pct: number;
    concentration_hhi: number;
    by_asset_class: Record<string, number>;
    by_symbol: Array<{
      symbol: string;
      asset_type: string;
      dollar_delta: number;
      gross_notional: number;
      weight_pct: number;
      option_delta: number;
      option_gamma: number;
      option_vega: number;
      option_theta: number;
    }>;
  };
  greeks: {
    total_dollar_delta: number;
    net_option_delta: number;
    net_option_gamma: number;
    net_option_vega: number;
    net_option_theta: number;
    open_option_contracts: number;
  };
  var: {
    method: 'historical' | 'parametric';
    sample_days: number;
    var_95_1d: number;
    var_95_1d_pct: number;
    cvar_95_1d: number;
    cvar_95_1d_pct: number;
    var_99_1d: number;
    var_99_1d_pct: number;
    cvar_99_1d: number;
    cvar_99_1d_pct: number;
    var_95_10d: number;
    var_99_10d: number;
    portfolio_annual_vol_pct: number;
  };
  attribution: {
    equity_sharpe: number;
    equity_sortino: number;
    equity_max_drawdown_pct: number;
    equity_volatility_pct: number;
    return_since_inception_pct: number;
  };
  stress_tests: RiskStressScenario[];
}

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  category: string;
  tools: string[];
  version: string;
  attribution?: string;
  source: 'builtin' | 'custom';
  enabled: boolean;
  raw_markdown?: string;
  body?: string;
}

export interface AiProviderPreset {
  label: string;
  base_url: string;
  default_model: string;
}

export interface AiSettingsPublic {
  provider: string;
  base_url: string;
  model: string;
  has_api_key: boolean;
  api_key_masked: string;
  allow_ai_trading: boolean;
  max_order_notional: number;
  presets: Record<string, AiProviderPreset>;
}

export interface BrokerSettingsPublic {
  mode: 'local' | 'alpaca_paper';
  alpaca_configured: boolean;
  alpaca_key_masked: string;
  alpaca_paper_endpoint: string;
}

export interface AiToolEvent {
  tool: string;
  args: Record<string, unknown>;
  result: Record<string, unknown>;
}

export interface AiChatResponse {
  reply: string;
  tool_events: AiToolEvent[];
  active_skills: string[];
  provider: string;
  model: string;
  latency_ms: number;
}

export interface NewsPlatformLink {
  id: string;
  name: string;
  url: string;
  category: string;
}

export interface NewsHeadline {
  title: string;
  publisher: string;
  published_at: number;
  url: string;
  feed: string;
}

export interface AssetNewsResponse {
  symbol: string;
  asset_type: AssetType;
  updated_at: number;
  attribution_notice: string;
  attribution_notice_zh: string;
  platform_links: NewsPlatformLink[];
  headlines: NewsHeadline[];
}
