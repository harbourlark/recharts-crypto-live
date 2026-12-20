import type { CandleInterval } from '@siebly/hyperliquid-api';

export const ALL_EXCHANGES = [
  'hyperliquid',
  'binance',
  'bybit',
  'okx',
  'bitget',
  'kucoin',
  'gateio',
  'coinbase',
  'kraken',
  'htx',
] as const;

export type ExchangeId = (typeof ALL_EXCHANGES)[number];

export const VALID_CANDLE_INTERVALS: readonly CandleInterval[] = [
  '1m',
  '3m',
  '5m',
  '15m',
  '30m',
  '1h',
  '2h',
  '4h',
  '8h',
  '12h',
  '1d',
  '3d',
  '1w',
  '1M',
] as const;

export interface ExchangeInfo {
  readonly id: ExchangeId;
  readonly name: string;
  readonly sdk: string;
  readonly marketFormat: string;
}

export interface BookLevel {
  readonly price: number;
  readonly size: number;
}

export interface NormalizedOrderBook {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly bids: ReadonlyArray<BookLevel>;
  readonly asks: ReadonlyArray<BookLevel>;
  readonly spreadBps: number | null;
  readonly topBidDepthUsd: number;
  readonly topAskDepthUsd: number;
  readonly latencyMs: number;
  readonly timestampMs: number;
}

export interface ExchangeTicker {
  readonly exchange: ExchangeId;
  readonly market: string;
  readonly symbol: string;
  readonly bestBid: number;
  readonly bestAsk: number;
  readonly midPrice: number;
  readonly spreadBps: number;
  readonly latencyMs: number;
}

export interface ExchangeFailure {
  readonly exchange: ExchangeId;
  readonly message: string;
}

export interface CrossExchangeSpreadSnapshot {
  readonly symbol: string;
  readonly tickers: ReadonlyArray<ExchangeTicker>;
  readonly errors: ReadonlyArray<ExchangeFailure>;
  readonly bestBidExchange: ExchangeId | null;
  readonly bestBidPrice: number | null;
  readonly bestAskExchange: ExchangeId | null;
  readonly bestAskPrice: number | null;
  readonly crossExchangeSpreadBps: number | null;
  readonly fetchedAt: string;
}

export interface HyperliquidPerp {
  readonly coin: string;
  readonly markPrice: number;
  readonly oraclePrice: number;
  readonly fundingRateHourly: number;
  readonly fundingAprPercent: number;
  readonly openInterestUsd: number;
  readonly dayVolumeUsd: number;
}

export interface Candle {
  readonly openTime: number;
  readonly closeTime: number;
  readonly open: number;
  readonly high: number;
  readonly low: number;
  readonly close: number;
  readonly volume: number;
  readonly trades: number;
}

export interface HyperliquidPosition {
  readonly coin: string;
  readonly size: number;
  readonly entryPrice: number | null;
  readonly positionValue: number;
  readonly unrealizedPnl: number;
}

export interface HyperliquidAccount {
  readonly address: string;
  readonly accountValue: number;
  readonly totalNotional: number;
  readonly withdrawable: number;
  readonly positions: ReadonlyArray<HyperliquidPosition>;
}

export interface MidPriceEvent {
  readonly eventId: number;
  readonly mids: Readonly<Record<string, number>>;
  readonly receivedAt: string;
}

export interface L2BookStreamEvent {
  readonly eventId: number;
  readonly coin: string;
  readonly bestBid: number | null;
  readonly bestAsk: number | null;
  readonly spreadBps: number | null;
  readonly bids: ReadonlyArray<BookLevel>;
  readonly asks: ReadonlyArray<BookLevel>;
  readonly receivedAt: string;
}
