// Response shapes returned by the local REST and SSE API. Kept in sync with server/types.ts.

export interface BookLevel {
  readonly price: number;
  readonly size: number;
}

export interface ExchangeTicker {
  readonly exchange: string;
  readonly market: string;
  readonly symbol: string;
  readonly bestBid: number;
  readonly bestAsk: number;
  readonly midPrice: number;
  readonly spreadBps: number;
  readonly latencyMs: number;
}

export interface CrossExchangeSpreadSnapshot {
  readonly symbol: string;
  readonly tickers: ReadonlyArray<ExchangeTicker>;
  readonly errors: ReadonlyArray<{ readonly exchange: string; readonly message: string }>;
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

export interface HealthPayload {
  readonly status: string;
  readonly exchanges: ReadonlyArray<string>;
}
