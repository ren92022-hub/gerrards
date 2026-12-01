import type { Candle } from '../types';

export interface LinePoint {
  time: number;
  value: number;
}

export interface BollData {
  upper: LinePoint[];
  middle: LinePoint[];
  lower: LinePoint[];
}

export function calculateSMA(candles: Candle[], period: number): LinePoint[] {
  const result: LinePoint[] = [];
  if (candles.length < period) return result;

  let sum = 0;
  for (let i = 0; i < candles.length; i++) {
    sum += candles[i].close;
    if (i >= period) {
      sum -= candles[i - period].close;
    }
    if (i >= period - 1) {
      result.push({
        time: candles[i].time,
        value: Number((sum / period).toFixed(6)),
      });
    }
  }
  return result;
}

export function calculateBOLL(candles: Candle[], period = 20, multiplier = 2): BollData {
  const upper: LinePoint[] = [];
  const middle: LinePoint[] = [];
  const lower: LinePoint[] = [];

  if (candles.length < period) return { upper, middle, lower };

  // O(N) sliding-window mean & variance so 15,000+ historical candles compute in <1ms
  let sum = 0;
  let sumSq = 0;
  for (let i = 0; i < candles.length; i++) {
    const val = candles[i].close;
    sum += val;
    sumSq += val * val;
    if (i >= period) {
      const drop = candles[i - period].close;
      sum -= drop;
      sumSq -= drop * drop;
    }
    if (i >= period - 1) {
      const mean = sum / period;
      const variance = Math.max(0, sumSq / period - mean * mean);
      const std = Math.sqrt(variance);
      const t = candles[i].time;
      middle.push({ time: t, value: Number(mean.toFixed(6)) });
      upper.push({ time: t, value: Number((mean + multiplier * std).toFixed(6)) });
      lower.push({ time: t, value: Number((mean - multiplier * std).toFixed(6)) });
    }
  }

  return { upper, middle, lower };
}

export function computeNormalizedSeries(candles: Candle[]): LinePoint[] {
  if (!candles.length) return [];
  const base = candles[0].close || 1;
  return candles.map((c) => ({
    time: c.time,
    value: Number((((c.close - base) / base) * 100).toFixed(3)),
  }));
}

export function computeCorrelationMatrix(
  seriesMap: Record<string, Candle[]>,
  symbols: string[],
): number[][] {
  // Align percentage returns by nearest index from the tail
  const returnsMap: Record<string, number[]> = {};
  let minLen = Infinity;

  for (const sym of symbols) {
    const arr = seriesMap[sym] || [];
    const rets: number[] = [];
    for (let i = 1; i < arr.length; i++) {
      const prev = arr[i - 1].close;
      rets.push(prev > 0 ? (arr[i].close - prev) / prev : 0);
    }
    returnsMap[sym] = rets;
    if (rets.length > 0 && rets.length < minLen) {
      minLen = rets.length;
    }
  }

  const n = symbols.length;
  const matrix: number[][] = Array.from({ length: n }, () => Array(n).fill(0));
  if (!Number.isFinite(minLen) || minLen < 3) {
    for (let i = 0; i < n; i++) matrix[i][i] = 1;
    return matrix;
  }

  const tailReturns = symbols.map((sym) => {
    const r = returnsMap[sym];
    return r.length >= minLen ? r.slice(r.length - minLen) : [];
  });

  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i === j) {
        matrix[i][j] = 1;
        continue;
      }
      const x = tailReturns[i];
      const y = tailReturns[j];
      if (!x.length || !y.length || x.length !== y.length) {
        matrix[i][j] = 0;
        continue;
      }
      const len = x.length;
      let mx = 0;
      let my = 0;
      for (let k = 0; k < len; k++) {
        mx += x[k];
        my += y[k];
      }
      mx /= len;
      my /= len;

      let num = 0;
      let dx = 0;
      let dy = 0;
      for (let k = 0; k < len; k++) {
        const vx = x[k] - mx;
        const vy = y[k] - my;
        num += vx * vy;
        dx += vx * vx;
        dy += vy * vy;
      }
      const denom = Math.sqrt(dx * dy);
      matrix[i][j] = denom > 1e-12 ? Number((num / denom).toFixed(2)) : 0;
    }
  }
  return matrix;
}
