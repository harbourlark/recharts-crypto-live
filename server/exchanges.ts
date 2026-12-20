import {
  RestClient as HyperliquidClient,
  type CandleInterval,
} from '@siebly/hyperliquid-api';
import { MainClient as BinanceClient } from 'binance';
import { RestClientV5 as BybitClient } from 'bybit-api';
import { RestClient as OkxClient } from 'okx-api';
import { RestClientV2 as BitgetClient } from 'bitget-api';
import { SpotClient as KucoinSpotClient } from 'kucoin-api';
import { RestClient as GateClient } from 'gateio-api';
import { CBAdvancedTradeClient } from 'coinbase-api';
import { SpotClient as KrakenSpotClient } from '@siebly/kraken-api';
import { SpotClient as HtxSpotClient } from '@siebly/htx-api';
import {
  ALL_EXCHANGES,
  VALID_CANDLE_INTERVALS,
  type BookLevel,
  type Candle,
  type CrossExchangeSpreadSnapshot,
  type ExchangeFailure,
  type ExchangeId,
  type ExchangeInfo,
  type ExchangeTicker,
  type HyperliquidAccount,
  type HyperliquidPerp,
  type NormalizedOrderBook,
} from './types.js';

export const EXCHANGE_INFOS: ReadonlyArray<ExchangeInfo> = [
  { id: 'hyperliquid', name: 'Hyperliquid', sdk: '@siebly/hyperliquid-api', marketFormat: 'BTC-PERP' },
  { id: 'binance', name: 'Binance', sdk: 'binance', marketFormat: 'BTCUSDT' },
  { id: 'bybit', name: 'Bybit', sdk: 'bybit-api', marketFormat: 'BTCUSDT' },
  { id: 'okx', name: 'OKX', sdk: 'okx-api', marketFormat: 'BTC-USDT' },
  { id: 'bitget', name: 'Bitget', sdk: 'bitget-api', marketFormat: 'BTCUSDT' },
  { id: 'kucoin', name: 'KuCoin', sdk: 'kucoin-api', marketFormat: 'BTC-USDT' },
  { id: 'gateio', name: 'Gate.io', sdk: 'gateio-api', marketFormat: 'BTC_USDT' },
  { id: 'coinbase', name: 'Coinbase', sdk: 'coinbase-api', marketFormat: 'BTC-USD' },
  { id: 'kraken', name: 'Kraken', sdk: '@siebly/kraken-api', marketFormat: 'XBTUSD' },
  { id: 'htx', name: 'HTX', sdk: '@siebly/htx-api', marketFormat: 'btcusdt' },
];

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);

const hlClient = new HyperliquidClient();

const INTERVAL_MS: Record<CandleInterval, number> = {
  '1m': 60_000,
  '3m': 180_000,
  '5m': 300_000,
  '15m': 900_000,
  '30m': 1_800_000,
  '1h': 3_600_000,
  '2h': 7_200_000,
  '4h': 14_400_000,
  '8h': 28_800_000,
  '12h': 43_200_000,
  '1d': 86_400_000,
  '3d': 259_200_000,
  '1w': 604_800_000,
  '1M': 2_592_000_000,
};

export function round(value: number, dp = 2): number {
  const factor = 10 ** dp;
  return Math.round(value * factor) / factor;
}

export function normalizeBase(symbol: string): string {
  return symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '');
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return (VALID_CANDLE_INTERVALS as readonly string[]).includes(value);
}

function parseTupleLevels(rows: ReadonlyArray<ReadonlyArray<string | number>>): BookLevel[] {
  const levels: BookLevel[] = [];
  for (const row of rows) {
    const price = Number(row[0]);
    const size = Number(row[1]);
    if (Number.isFinite(price) && Number.isFinite(size) && price > 0 && size > 0) {
      levels.push({ price, size });
    }
  }
  return levels;
}

export function finalizeBook(
  exchange: ExchangeId,
  market: string,
  symbol: string,
  bids: ReadonlyArray<BookLevel>,
  asks: ReadonlyArray<BookLevel>,
  started: number,
): NormalizedOrderBook {
  const bestBid = bids[0]?.price;
  const bestAsk = asks[0]?.price;
  const spreadBps =
    bestBid !== undefined && bestAsk !== undefined && bestBid > 0
      ? round(((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000, 3)
      : null;
  const topBidDepthUsd = round(bids.reduce((sum, l) => sum + l.price * l.size, 0), 2);
  const topAskDepthUsd = round(asks.reduce((sum, l) => sum + l.price * l.size, 0), 2);
  return {
    exchange,
    market,
    symbol,
    bids,
    asks,
    spreadBps,
    topBidDepthUsd,
    topAskDepthUsd,
    latencyMs: Math.round(performance.now() - started),
    timestampMs: Date.now(),
  };
}

export async function fetchOrderBook(
  exchange: ExchangeId,
  rawSymbol: string,
  rawDepth = 10,
): Promise<NormalizedOrderBook> {
  const base = normalizeBase(rawSymbol);
  const depth = Math.max(1, Math.min(rawDepth, 50));
  const started = performance.now();

  switch (exchange) {
    case 'hyperliquid': {
      const book = await hlClient.getOrderBook({ coin: base });
      if (!book?.levels) {
        throw new Error(`No order book returned for ${base} on Hyperliquid`);
      }
      const [rawBids, rawAsks] = book.levels;
      return finalizeBook(
        exchange,
        `${base}-PERP`,
        base,
        rawBids.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        rawAsks.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        started,
      );
    }

    case 'binance': {
      const client = new BinanceClient();
      const market = `${base}USDT`;
      const book = await client.getOrderBook({ symbol: market, limit: Math.min(depth, 100) });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'bybit': {
      const client = new BybitClient();
      const market = `${base}USDT`;
      const res = await client.getOrderbook({
        category: 'spot',
        symbol: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.result.b).slice(0, depth),
        parseTupleLevels(res.result.a).slice(0, depth),
        started,
      );
    }

    case 'okx': {
      const client = new OkxClient();
      const market = `${base}-USDT`;
      const books = await client.getOrderBook({ instId: market, sz: String(Math.min(depth, 100)) });
      const first = books[0];
      if (!first) {
        throw new Error(`No order book returned for ${market} on OKX`);
      }
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(first.bids).slice(0, depth),
        parseTupleLevels(first.asks).slice(0, depth),
        started,
      );
    }

    case 'bitget': {
      const client = new BitgetClient();
      const market = `${base}USDT`;
      const res = await client.getSpotOrderBookDepth({
        symbol: market,
        type: 'step0',
        limit: String(Math.min(depth, 100)),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.data.bids).slice(0, depth),
        parseTupleLevels(res.data.asks).slice(0, depth),
        started,
      );
    }

    case 'kucoin': {
      const client = new KucoinSpotClient();
      const market = `${base}-USDT`;
      const res = await client.getOrderBookLevel100({ symbol: market });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(res.data.bids).slice(0, depth),
        parseTupleLevels(res.data.asks).slice(0, depth),
        started,
      );
    }

    case 'gateio': {
      const client = new GateClient();
      const market = `${base}_USDT`;
      const book = await client.getSpotOrderBook({
        currency_pair: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'coinbase': {
      const client = new CBAdvancedTradeClient();
      const market = `${base}-USD`;
      const res = await client.getPublicProductBook({
        product_id: market,
        limit: Math.min(depth, 100),
      });
      return finalizeBook(
        exchange,
        market,
        base,
        res.pricebook.bids
          .slice(0, depth)
          .map((l) => ({ price: Number(l.price), size: Number(l.size) })),
        res.pricebook.asks
          .slice(0, depth)
          .map((l) => ({ price: Number(l.price), size: Number(l.size) })),
        started,
      );
    }

    case 'kraken': {
      const client = new KrakenSpotClient();
      const krakenBase = base === 'BTC' ? 'XBT' : base;
      const market = `${krakenBase}USD`;
      const res = await client.getOrderBook({ pair: market, count: Math.min(depth, 100) });
      const pairKey = Object.keys(res.result)[0];
      if (!pairKey) {
        throw new Error(`No order book returned for ${market} on Kraken`);
      }
      const book = res.result[pairKey];
      if (!book) {
        throw new Error(`No order book data for ${pairKey} on Kraken`);
      }
      return finalizeBook(
        exchange,
        pairKey,
        base,
        parseTupleLevels(book.bids).slice(0, depth),
        parseTupleLevels(book.asks).slice(0, depth),
        started,
      );
    }

    case 'htx': {
      const client = new HtxSpotClient();
      const market = `${base.toLowerCase()}usdt`;
      const res = await client.getMarketDepth({ symbol: market, type: 'step0', depth: 20 });
      return finalizeBook(
        exchange,
        market.toUpperCase(),
        base,
        parseTupleLevels(res.tick.bids).slice(0, depth),
        parseTupleLevels(res.tick.asks).slice(0, depth),
        started,
      );
    }
  }
}

export async function fetchCrossExchangeSpread(
  rawSymbol: string,
  exchanges: ReadonlyArray<ExchangeId> = ALL_EXCHANGES,
): Promise<CrossExchangeSpreadSnapshot> {
  const symbol = normalizeBase(rawSymbol);
  const settled = await Promise.allSettled(
    exchanges.map((exchange) => fetchOrderBook(exchange, symbol, 5)),
  );

  const tickers: ExchangeTicker[] = [];
  const errors: ExchangeFailure[] = [];

  settled.forEach((result, index) => {
    const exchange = exchanges[index];
    if (!exchange) return;

    if (result.status === 'rejected') {
      const reason = result.reason instanceof Error ? result.reason.message : String(result.reason);
      errors.push({ exchange, message: reason });
      return;
    }

    const book = result.value;
    const bestBid = book.bids[0]?.price;
    const bestAsk = book.asks[0]?.price;
    if (bestBid === undefined || bestAsk === undefined || bestBid <= 0 || bestAsk <= 0) {
      errors.push({ exchange, message: 'Empty top-of-book levels' });
      return;
    }

    const midPrice = round((bestBid + bestAsk) / 2, 4);
    const spreadBps = round(((bestAsk - bestBid) / midPrice) * 10_000, 3);
    tickers.push({
      exchange,
      market: book.market,
      symbol,
      bestBid,
      bestAsk,
      midPrice,
      spreadBps,
      latencyMs: book.latencyMs,
    });
  });

  tickers.sort((a, b) => a.midPrice - b.midPrice);

  let bestBidExchange: ExchangeId | null = null;
  let bestBidPrice: number | null = null;
  let bestAskExchange: ExchangeId | null = null;
  let bestAskPrice: number | null = null;

  for (const ticker of tickers) {
    if (bestBidPrice === null || ticker.bestBid > bestBidPrice) {
      bestBidPrice = ticker.bestBid;
      bestBidExchange = ticker.exchange;
    }
    if (bestAskPrice === null || ticker.bestAsk < bestAskPrice) {
      bestAskPrice = ticker.bestAsk;
      bestAskExchange = ticker.exchange;
    }
  }

  const lowest = tickers[0];
  const highest = tickers[tickers.length - 1];
  const crossExchangeSpreadBps =
    lowest && highest && lowest.midPrice > 0
      ? round(((highest.midPrice - lowest.midPrice) / lowest.midPrice) * 10_000, 3)
      : null;

  return {
    symbol,
    tickers,
    errors,
    bestBidExchange,
    bestBidPrice,
    bestAskExchange,
    bestAskPrice,
    crossExchangeSpreadBps,
    fetchedAt: new Date().toISOString(),
  };
}

export async function fetchHyperliquidPerps(options?: {
  coins?: ReadonlyArray<string>;
  sort?: 'openInterest' | 'funding' | 'volume';
  limit?: number;
}): Promise<HyperliquidPerp[]> {
  const normalized = (options?.coins ?? []).map((c) => normalizeBase(c)).filter((c) => c.length > 0);
  const wanted = new Set(normalized);
  const [meta, contexts] = await hlClient.getPerpAssetContexts();
  const rows: HyperliquidPerp[] = [];

  meta.universe.forEach((asset, index) => {
    const ctx = contexts[index];
    if (!ctx || (wanted.size > 0 && !wanted.has(asset.name))) return;
    const markPrice = Number(ctx.markPx);
    const fundingRateHourly = Number(ctx.funding);
    rows.push({
      coin: asset.name,
      markPrice,
      oraclePrice: Number(ctx.oraclePx),
      fundingRateHourly,
      fundingAprPercent: round(fundingRateHourly * 24 * 365 * 100, 4),
      openInterestUsd: round(Number(ctx.openInterest) * markPrice, 2),
      dayVolumeUsd: round(Number(ctx.dayNtlVlm), 2),
    });
  });

  const sortBy = options?.sort ?? 'openInterest';
  if (sortBy === 'funding') {
    rows.sort((a, b) => Math.abs(b.fundingAprPercent) - Math.abs(a.fundingAprPercent));
  } else if (sortBy === 'volume') {
    rows.sort((a, b) => b.dayVolumeUsd - a.dayVolumeUsd);
  } else {
    rows.sort((a, b) => b.openInterestUsd - a.openInterestUsd);
  }

  const limit = options?.limit;
  return limit !== undefined ? rows.slice(0, Math.max(1, Math.min(limit, 500))) : rows;
}

export async function fetchHyperliquidCandles(
  rawCoin: string,
  interval: CandleInterval = '1h',
  rawLimit = 24,
): Promise<Candle[]> {
  const coin = normalizeBase(rawCoin);
  const limit = Math.max(1, Math.min(rawLimit, 500));
  const endTime = Date.now();
  const startTime = endTime - INTERVAL_MS[interval] * (limit + 2);
  const rows = await hlClient.getCandles({ coin, interval, startTime, endTime });

  return rows.slice(-limit).map((bar) => ({
    openTime: bar.t,
    closeTime: bar.T,
    open: Number(bar.o),
    high: Number(bar.h),
    low: Number(bar.l),
    close: Number(bar.c),
    volume: Number(bar.v),
    trades: bar.n,
  }));
}

export async function fetchHyperliquidAccount(address: string): Promise<HyperliquidAccount> {
  const summary = await hlClient.getPerpAccountSummary({ user: address });
  return {
    address,
    accountValue: Number(summary.marginSummary.accountValue),
    totalNotional: Number(summary.marginSummary.totalNtlPos),
    withdrawable: Number(summary.withdrawable),
    positions: summary.assetPositions.map(({ position }) => ({
      coin: position.coin,
      size: Number(position.szi),
      entryPrice: position.entryPx ? Number(position.entryPx) : null,
      positionValue: Number(position.positionValue),
      unrealizedPnl: Number(position.unrealizedPnl),
    })),
  };
}
