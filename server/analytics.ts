import { round } from './exchanges.js';
import type {
  BookLevel,
  CrossExchangeSpreadSnapshot,
  ExchangeFailure,
  ExchangeId,
  ExchangeTicker,
  HyperliquidPerp,
  NormalizedOrderBook,
} from './types.js';

/*
 * Pure, zero-network analytics helpers that turn normalised Siebly SDK market data into
 * Recharts-ready series. Nothing in this module performs I/O, so it is fully unit testable
 * without touching the network.
 */

export const MAX_ANALYTICS_DEPTH = 50;
export const DEFAULT_FUNDING_LIMIT = 5;
export const MAX_FUNDING_LIMIT = 50;

const BALANCED_THRESHOLD = 0.05;

export type BookPressure = 'bid-heavy' | 'ask-heavy' | 'balanced' | 'unknown';

/** One Recharts row for a cumulative depth AreaChart (keys match the dashboard's live depth chart). */
export interface DepthSeriesPoint {
  readonly price: number;
  readonly side: 'bid' | 'ask';
  readonly size: number;
  readonly cumulativeSize: number;
  readonly cumulativeNotionalUsd: number;
  /** Cumulative bid size at this price, or null on the ask side. */
  readonly bidCumulative: number | null;
  /** Cumulative ask size at this price, or null on the bid side. */
  readonly askCumulative: number | null;
}

export interface OrderBookImbalance {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly depth: number;
  readonly levelsUsed: { readonly bids: number; readonly asks: number };
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
  readonly midPrice: number | null;
  readonly spreadBps: number | null;
  /** Top-N size on each side in base asset units. */
  readonly bidDepth: number;
  readonly askDepth: number;
  /** Top-N value on each side in quote (USD) terms. */
  readonly bidDepthUsd: number;
  readonly askDepthUsd: number;
  /** bidDepthUsd / askDepthUsd, or null when the ask side is empty. */
  readonly bidAskRatio: number | null;
  /** (bidDepthUsd - askDepthUsd) / (bidDepthUsd + askDepthUsd), in [-1, 1], or null for an empty book. */
  readonly imbalance: number | null;
  readonly pressure: BookPressure;
  /** Cumulative depth rows ordered by ascending price, ready for a Recharts AreaChart. */
  readonly series: ReadonlyArray<DepthSeriesPoint>;
  readonly timestampMs: number;
}

export interface SpreadBarRow {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly midPrice: number;
  readonly spreadBps: number;
  /** Distance of this venue's mid price above the lowest venue mid, in basis points (>= 0). */
  readonly bpsFromMin: number;
  /** Deviation of this venue's mid price from the median venue mid, in basis points. */
  readonly bpsFromMedian: number;
}

export interface CrossExchangeSpreadSummary {
  readonly symbol: string;
  readonly venueCount: number;
  readonly minMidPrice: number | null;
  readonly minMidExchange: ExchangeId | null;
  readonly maxMidPrice: number | null;
  readonly maxMidExchange: ExchangeId | null;
  readonly medianMidPrice: number | null;
  /** (max mid - min mid) / min mid, in basis points. */
  readonly spreadBps: number | null;
  readonly bestBidExchange: ExchangeId | null;
  readonly bestBidPrice: number | null;
  readonly bestAskExchange: ExchangeId | null;
  readonly bestAskPrice: number | null;
  /** Recharts BarChart rows sorted from the lowest to the highest venue mid price. */
  readonly rows: ReadonlyArray<SpreadBarRow>;
  readonly errors: ReadonlyArray<ExchangeFailure>;
  readonly fetchedAt: string;
}

export interface FundingExtreme {
  readonly rank: number;
  readonly coin: string;
  readonly fundingRateHourly: number;
  /** Hourly funding annualised (x 24 x 365) and expressed as a percentage. */
  readonly fundingAprPercent: number;
  readonly markPrice: number;
  readonly openInterestUsd: number;
  readonly dayVolumeUsd: number;
}

/** Recharts BarChart row. `direction` lets a chart colour positive and negative bars differently. */
export interface FundingBarRow {
  readonly coin: string;
  readonly fundingAprPercent: number;
  readonly direction: 'positive' | 'negative';
  readonly openInterestUsd: number;
}

export interface HyperliquidFundingExtremes {
  readonly limit: number;
  readonly marketsConsidered: number;
  readonly positiveCount: number;
  readonly negativeCount: number;
  readonly zeroCount: number;
  /** Highest positive annualised funding first. */
  readonly topPositive: ReadonlyArray<FundingExtreme>;
  /** Most negative annualised funding first. */
  readonly topNegative: ReadonlyArray<FundingExtreme>;
  /** topNegative (ascending by APR) followed by topPositive (ascending by APR), for one diverging BarChart. */
  readonly series: ReadonlyArray<FundingBarRow>;
}

function isValidLevel(level: BookLevel): boolean {
  return (
    Number.isFinite(level.price) && Number.isFinite(level.size) && level.price > 0 && level.size > 0
  );
}

function clampInteger(value: number, min: number, max: number, fallback: number): number {
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

/** Median of a list of numbers, or null for an empty list. Does not mutate the input. */
export function median(values: ReadonlyArray<number>): number | null {
  const sorted = values.filter((v) => Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const mid = Math.floor(sorted.length / 2);
  const upper = sorted[mid];
  if (upper === undefined) return null;
  if (sorted.length % 2 === 1) return upper;
  const lower = sorted[mid - 1];
  return lower === undefined ? upper : (lower + upper) / 2;
}

interface CumulativeSide {
  readonly levels: BookLevel[];
  readonly points: DepthSeriesPoint[];
}

function cumulativeSide(levels: ReadonlyArray<BookLevel>, side: 'bid' | 'ask'): CumulativeSide {
  let cumulativeSize = 0;
  let cumulativeNotionalUsd = 0;
  const points: DepthSeriesPoint[] = [];
  for (const level of levels) {
    cumulativeSize += level.size;
    cumulativeNotionalUsd += level.price * level.size;
    points.push({
      price: level.price,
      side,
      size: level.size,
      cumulativeSize: round(cumulativeSize, 8),
      cumulativeNotionalUsd: round(cumulativeNotionalUsd, 2),
      bidCumulative: side === 'bid' ? round(cumulativeSize, 8) : null,
      askCumulative: side === 'ask' ? round(cumulativeSize, 8) : null,
    });
  }
  return { levels: [...levels], points };
}

/**
 * Computes top-N order book imbalance, mid price, spread in bps, and a cumulative depth series
 * ready for a Recharts AreaChart. Levels are sorted defensively (bids descending, asks ascending),
 * so unsorted input is handled. Pure and zero-network.
 */
export function computeOrderBookImbalance(
  book: Pick<NormalizedOrderBook, 'exchange' | 'market' | 'symbol' | 'bids' | 'asks' | 'timestampMs'>,
  options: { readonly depth?: number } = {},
): OrderBookImbalance {
  const validBids = book.bids.filter(isValidLevel).sort((a, b) => b.price - a.price);
  const validAsks = book.asks.filter(isValidLevel).sort((a, b) => a.price - b.price);
  const available = Math.max(validBids.length, validAsks.length, 1);
  const depth =
    options.depth !== undefined
      ? clampInteger(options.depth, 1, MAX_ANALYTICS_DEPTH, available)
      : Math.min(available, MAX_ANALYTICS_DEPTH);

  const bidSide = cumulativeSide(validBids.slice(0, depth), 'bid');
  const askSide = cumulativeSide(validAsks.slice(0, depth), 'ask');

  const bestBid = bidSide.levels[0]?.price ?? null;
  const bestAsk = askSide.levels[0]?.price ?? null;
  const midPrice = bestBid !== null && bestAsk !== null ? (bestBid + bestAsk) / 2 : null;
  const spreadBps =
    midPrice !== null && bestBid !== null && bestAsk !== null && midPrice > 0
      ? round(((bestAsk - bestBid) / midPrice) * 10_000, 3)
      : null;

  const bidDepth = bidSide.levels.reduce((sum, l) => sum + l.size, 0);
  const askDepth = askSide.levels.reduce((sum, l) => sum + l.size, 0);
  const bidDepthUsd = bidSide.levels.reduce((sum, l) => sum + l.price * l.size, 0);
  const askDepthUsd = askSide.levels.reduce((sum, l) => sum + l.price * l.size, 0);
  const totalUsd = bidDepthUsd + askDepthUsd;
  const imbalance =
    totalUsd > 0 ? Math.min(1, Math.max(-1, (bidDepthUsd - askDepthUsd) / totalUsd)) : null;

  let pressure: BookPressure = 'unknown';
  if (imbalance !== null) {
    if (imbalance > BALANCED_THRESHOLD) pressure = 'bid-heavy';
    else if (imbalance < -BALANCED_THRESHOLD) pressure = 'ask-heavy';
    else pressure = 'balanced';
  }

  // Plot bids from the lowest price up to the best bid, then asks from the best ask outwards.
  const series = [...bidSide.points].reverse().concat(askSide.points);

  return {
    exchange: book.exchange,
    market: book.market,
    symbol: book.symbol,
    depth,
    levelsUsed: { bids: bidSide.levels.length, asks: askSide.levels.length },
    bestBid,
    bestAsk,
    midPrice: midPrice !== null ? round(midPrice, 6) : null,
    spreadBps,
    bidDepth: round(bidDepth, 8),
    askDepth: round(askDepth, 8),
    bidDepthUsd: round(bidDepthUsd, 2),
    askDepthUsd: round(askDepthUsd, 2),
    bidAskRatio: askDepthUsd > 0 ? round(bidDepthUsd / askDepthUsd, 4) : null,
    imbalance: imbalance !== null ? round(imbalance, 4) : null,
    pressure,
    series,
    timestampMs: book.timestampMs,
  };
}

/**
 * Summarises a cross-exchange spread snapshot into min, max, and median venue mid prices, the
 * cross-venue spread in bps, and Recharts BarChart rows with each venue's distance from the lowest
 * mid (`bpsFromMin`). Tickers with non-finite or non-positive mid prices are ignored. Pure and zero-network.
 */
export function summariseCrossExchangeSpread(
  snapshot: Pick<CrossExchangeSpreadSnapshot, 'symbol' | 'tickers' | 'errors' | 'fetchedAt'>,
): CrossExchangeSpreadSummary {
  const tickers: ExchangeTicker[] = snapshot.tickers
    .filter((t) => Number.isFinite(t.midPrice) && t.midPrice > 0)
    .sort((a, b) => a.midPrice - b.midPrice || a.exchange.localeCompare(b.exchange));

  const lowest = tickers[0];
  const highest = tickers[tickers.length - 1];
  const medianMid = median(tickers.map((t) => t.midPrice));

  let bestBidExchange: ExchangeId | null = null;
  let bestBidPrice: number | null = null;
  let bestAskExchange: ExchangeId | null = null;
  let bestAskPrice: number | null = null;
  for (const ticker of tickers) {
    if (Number.isFinite(ticker.bestBid) && ticker.bestBid > 0 && (bestBidPrice === null || ticker.bestBid > bestBidPrice)) {
      bestBidPrice = ticker.bestBid;
      bestBidExchange = ticker.exchange;
    }
    if (Number.isFinite(ticker.bestAsk) && ticker.bestAsk > 0 && (bestAskPrice === null || ticker.bestAsk < bestAskPrice)) {
      bestAskPrice = ticker.bestAsk;
      bestAskExchange = ticker.exchange;
    }
  }

  const rows: SpreadBarRow[] = tickers.map((ticker) => ({
    exchange: ticker.exchange,
    market: ticker.market,
    midPrice: ticker.midPrice,
    spreadBps: ticker.spreadBps,
    bpsFromMin:
      lowest && lowest.midPrice > 0
        ? round(((ticker.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
        : 0,
    bpsFromMedian:
      medianMid !== null && medianMid > 0
        ? round(((ticker.midPrice - medianMid) / medianMid) * 10_000, 3)
        : 0,
  }));

  return {
    symbol: snapshot.symbol,
    venueCount: tickers.length,
    minMidPrice: lowest ? lowest.midPrice : null,
    minMidExchange: lowest ? lowest.exchange : null,
    maxMidPrice: highest ? highest.midPrice : null,
    maxMidExchange: highest ? highest.exchange : null,
    medianMidPrice: medianMid !== null ? round(medianMid, 6) : null,
    spreadBps:
      lowest && highest && lowest.midPrice > 0
        ? round(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
        : null,
    bestBidExchange,
    bestBidPrice,
    bestAskExchange,
    bestAskPrice,
    rows,
    errors: snapshot.errors,
    fetchedAt: snapshot.fetchedAt,
  };
}

function toFundingExtreme(perp: HyperliquidPerp, index: number): FundingExtreme {
  return {
    rank: index + 1,
    coin: perp.coin,
    fundingRateHourly: perp.fundingRateHourly,
    fundingAprPercent: perp.fundingAprPercent,
    markPrice: perp.markPrice,
    openInterestUsd: perp.openInterestUsd,
    dayVolumeUsd: perp.dayVolumeUsd,
  };
}

function toFundingBarRow(extreme: FundingExtreme): FundingBarRow {
  return {
    coin: extreme.coin,
    fundingAprPercent: extreme.fundingAprPercent,
    direction: extreme.fundingAprPercent >= 0 ? 'positive' : 'negative',
    openInterestUsd: extreme.openInterestUsd,
  };
}

/**
 * Ranks Hyperliquid perpetual markets by annualised funding into the top positive and top negative
 * extremes (up to `limit` each), plus a combined Recharts BarChart series ordered from the most
 * negative to the most positive rate. Zero-funding and non-finite rows are counted but not ranked.
 * Pure and zero-network.
 */
export function rankHyperliquidFundingExtremes(
  perps: ReadonlyArray<HyperliquidPerp>,
  options: { readonly limit?: number } = {},
): HyperliquidFundingExtremes {
  const limit =
    options.limit !== undefined
      ? clampInteger(options.limit, 1, MAX_FUNDING_LIMIT, DEFAULT_FUNDING_LIMIT)
      : DEFAULT_FUNDING_LIMIT;

  const valid = perps.filter(
    (p) => Number.isFinite(p.fundingAprPercent) && Number.isFinite(p.fundingRateHourly),
  );
  const byAprDesc = (a: HyperliquidPerp, b: HyperliquidPerp): number =>
    b.fundingAprPercent - a.fundingAprPercent || a.coin.localeCompare(b.coin);
  const byAprAsc = (a: HyperliquidPerp, b: HyperliquidPerp): number =>
    a.fundingAprPercent - b.fundingAprPercent || a.coin.localeCompare(b.coin);

  const positives = valid.filter((p) => p.fundingAprPercent > 0);
  const negatives = valid.filter((p) => p.fundingAprPercent < 0);

  const topPositive = positives.sort(byAprDesc).slice(0, limit).map(toFundingExtreme);
  const topNegative = negatives.sort(byAprAsc).slice(0, limit).map(toFundingExtreme);

  const series = [...topNegative]
    .reverse()
    .map(toFundingBarRow)
    .concat(topPositive.map(toFundingBarRow))
    .sort((a, b) => a.fundingAprPercent - b.fundingAprPercent || a.coin.localeCompare(b.coin));

  return {
    limit,
    marketsConsidered: valid.length,
    positiveCount: positives.length,
    negativeCount: negatives.length,
    zeroCount: valid.length - positives.length - negatives.length,
    topPositive,
    topNegative,
    series,
  };
}
