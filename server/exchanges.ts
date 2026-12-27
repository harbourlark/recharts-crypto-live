import type { CandleInterval } from '@siebly/hyperliquid-api';
import { getHyperliquidClient, getPublicClient } from './clients.js';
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

export interface CrossExchangeSpreadOptions {
  readonly exchanges?: ReadonlyArray<ExchangeId>;
  readonly timeoutMs?: number;
}

const EXCHANGE_SET = new Set<string>(ALL_EXCHANGES);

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

/** Raised for a request the caller can fix (unknown coin, empty symbol). Mapped to HTTP 400. */
export class MarketRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketRequestError';
  }
}

/**
 * Reduce a spot symbol to its base asset for the centralised exchanges, which are
 * queried as BASE/USDT (BASE/USD on Coinbase and Kraken). Accepts BTC, btc,
 * BTCUSDT, BTC/USDT, BTC-USDT and BTC_USDT.
 */
export function normalizeBase(symbol: string): string {
  const base = symbol
    .trim()
    .toUpperCase()
    .replace(/[-/_]?(USDT|USDC|USD|PERP)$/, '')
    .replace(/[-/_]+$/, '');
  if (!/[A-Z0-9]/.test(base)) {
    throw new MarketRequestError(
      'Symbol "' + symbol.trim() + '" has no base asset. Use a base asset such as BTC or a pair such as BTC/USDT.',
    );
  }
  return base;
}

/**
 * Clean a Hyperliquid coin name while keeping the characters coin names use (/, @, : and #).
 * Names written entirely in lower case are upper-cased, so btc -> BTC and kpepe -> KPEPE;
 * mixed-case names such as kPEPE are kept as typed.
 */
export function cleanHyperliquidCoin(raw: string): string {
  const cleaned = raw.trim();
  if (!/[A-Za-z0-9]/.test(cleaned)) {
    throw new MarketRequestError('Coin must contain at least one letter or digit');
  }
  return cleaned === cleaned.toLowerCase() ? cleaned.toUpperCase() : cleaned;
}

/**
 * Resolve a Hyperliquid coin name through the SDK nameToCoin(), so KPEPE -> kPEPE,
 * HYPE/USDC -> @107 and XYZ:TSLA -> xyz:TSLA. Unknown coins raise MarketRequestError.
 */
export async function resolveHyperliquidCoin(requested: string): Promise<string> {
  const cleaned = cleanHyperliquidCoin(requested);
  try {
    return await getHyperliquidClient().nameToCoin(cleaned);
  } catch (err) {
    if (err instanceof RangeError) {
      throw new MarketRequestError(
        'Unknown Hyperliquid coin "' + requested.trim() +
          '". Use a perpetual ticker such as BTC or kPEPE, a spot pair such as PURR/USDC or HYPE/USDC, a spot index such as @107, or a HIP-3 coin such as xyz:TSLA.',
      );
    }
    // Metadata could not be loaded; try the request with the cleaned name.
    return cleaned;
  }
}

/** Human label for a resolved Hyperliquid coin: spot markets keep their name, perps get -PERP. */
export function hyperliquidMarketLabel(coin: string): string {
  return coin.startsWith('@') || coin.includes('/') || coin.startsWith('#') ? coin : coin + '-PERP';
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() && value !== 'OK' && value !== 'Bad Request' && value !== 'Not Found'
    ? value.trim()
    : undefined;
}

function pickMessage(obj: object): string | undefined {
  for (const key of ['body', 'response']) {
    const nested = Reflect.get(obj, key);
    if (typeof nested === 'object' && nested !== null) {
      const data = key === 'response' ? (Reflect.get(nested, 'data') ?? nested) : nested;
      if (typeof data === 'object' && data !== null) {
        const inner =
          text(Reflect.get(data, 'msg')) ??
          text(Reflect.get(data, 'message')) ??
          text(Reflect.get(data, 'err-msg')) ??
          text(Reflect.get(data, 'err_msg')) ??
          text(Reflect.get(data, 'retMsg'));
        if (inner) return inner;
        const list = Reflect.get(data, 'error');
        if (Array.isArray(list) && typeof list[0] === 'string') return list[0];
      }
    }
  }
  for (const key of ['msg', 'retMsg', 'err_msg', 'err-msg', 'message', 'error']) {
    const value = Reflect.get(obj, key);
    const direct = text(value);
    if (direct) return direct;
    if (Array.isArray(value) && typeof value[0] === 'string') return value[0];
    if (typeof value === 'object' && value !== null) {
      const nested = text(Reflect.get(value, 'message')) ?? text(Reflect.get(value, 'msg'));
      if (nested) return nested;
    }
  }
  return undefined;
}

/**
 * Turn any rejection reason into a readable message. The Siebly SDKs reject with Error
 * instances for network failures, but exchange API errors can be plain response objects
 * such as { code: "51001", msg: "Instrument ID does not exist." } (OKX) or
 * { message: "Bad Request", body: { msg } } (Bitget). String(reason) prints "[object Object]".
 */
export function formatExchangeError(reason: unknown): string {
  if (reason instanceof Error && reason.message) return reason.message;
  if (typeof reason === 'string' && reason.trim()) return reason;
  if (typeof reason === 'object' && reason !== null) {
    const found = pickMessage(reason);
    if (found) return found;
    try {
      const json = JSON.stringify(reason);
      if (json && json !== '{}') return json.length > 300 ? json.slice(0, 300) + '...' : json;
    } catch {
      // Circular structure; fall through.
    }
  }
  return String(reason);
}

export function isExchangeId(value: string): value is ExchangeId {
  return EXCHANGE_SET.has(value);
}

export function isCandleInterval(value: string): value is CandleInterval {
  return (VALID_CANDLE_INTERVALS as readonly string[]).includes(value);
}

export function dedupeExchanges(exchanges: ReadonlyArray<ExchangeId>): ExchangeId[] {
  const seen = new Set<ExchangeId>();
  const result: ExchangeId[] = [];
  for (const exchange of exchanges) {
    if (!seen.has(exchange)) {
      seen.add(exchange);
      result.push(exchange);
    }
  }
  return result;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number | undefined, label: string): Promise<T> {
  if (timeoutMs === undefined) {
    return promise;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${label} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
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
  const base = exchange === 'hyperliquid' ? rawSymbol.trim() : normalizeBase(rawSymbol);
  const depth = Math.max(1, Math.min(rawDepth, 50));
  const started = performance.now();

  switch (exchange) {
    case 'hyperliquid': {
      const client = getHyperliquidClient();
      const coin = await resolveHyperliquidCoin(rawSymbol);
      const book = await client.getOrderBook({ coin });
      if (!book?.levels) {
        throw new Error(`No order book returned for ${coin} on Hyperliquid`);
      }
      const [rawBids, rawAsks] = book.levels;
      return finalizeBook(
        exchange,
        hyperliquidMarketLabel(coin),
        coin,
        rawBids.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        rawAsks.slice(0, depth).map((l) => ({ price: Number(l.px), size: Number(l.sz) })),
        started,
      );
    }

    case 'binance': {
      const client = getPublicClient('binance');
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
      const client = getPublicClient('bybit');
      const market = `${base}USDT`;
      const res = await client.getOrderbook({
        category: 'spot',
        symbol: market,
        limit: Math.min(depth, 100),
      });
      if (res.retCode !== 0 || !Array.isArray(res.result?.b) || !Array.isArray(res.result?.a)) {
        throw new Error(
          'Bybit returned no order book for ' + market + (res.retMsg && res.retMsg !== 'OK' ? ': ' + res.retMsg : ''),
        );
      }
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
      const client = getPublicClient('okx');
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
      const client = getPublicClient('bitget');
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
      const client = getPublicClient('kucoin');
      const market = `${base}-USDT`;
      const res = await client.getOrderBookLevel100({ symbol: market });
      if (!res.data || !Array.isArray(res.data.bids) || !Array.isArray(res.data.asks)) {
        throw new Error('KuCoin returned no order book for ' + market + '. Check that the spot pair exists.');
      }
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
      const client = getPublicClient('gateio');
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
      const client = getPublicClient('coinbase');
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
      const client = getPublicClient('kraken');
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
      const client = getPublicClient('htx');
      const market = `${base.toLowerCase()}usdt`;
      const res = await client.getMarketDepth({ symbol: market, type: 'step0', depth: 20 });
      if (!res.tick || !Array.isArray(res.tick.bids) || !Array.isArray(res.tick.asks)) {
        throw new Error('HTX returned no order book for ' + market.toUpperCase() + '. Check that the spot pair exists.');
      }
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
  exchangesOrOptions: ReadonlyArray<ExchangeId> | CrossExchangeSpreadOptions = ALL_EXCHANGES,
): Promise<CrossExchangeSpreadSnapshot> {
  const symbol = normalizeBase(rawSymbol);
  // Hyperliquid keeps spot pair names (PURR/USDC) and mixed-case coins (kPEPE).
  const hyperliquidSymbol = rawSymbol.trim();
  const rawExchanges = Array.isArray(exchangesOrOptions)
    ? exchangesOrOptions
    : ((exchangesOrOptions as CrossExchangeSpreadOptions).exchanges ?? ALL_EXCHANGES);
  const timeoutMs = Array.isArray(exchangesOrOptions)
    ? undefined
    : (exchangesOrOptions as CrossExchangeSpreadOptions).timeoutMs;

  const exchanges = dedupeExchanges(rawExchanges.length > 0 ? rawExchanges : ALL_EXCHANGES);
  const settled = await Promise.allSettled(
    exchanges.map((exchange) =>
      withTimeout(
        fetchOrderBook(exchange, exchange === 'hyperliquid' ? hyperliquidSymbol : symbol, 5),
        timeoutMs,
        exchange,
      ),
    ),
  );

  const tickers: ExchangeTicker[] = [];
  const errors: ExchangeFailure[] = [];

  settled.forEach((result, index) => {
    const exchange = exchanges[index];
    if (!exchange) return;

    if (result.status === 'rejected') {
      errors.push({ exchange, message: formatExchangeError(result.reason) });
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

async function listPerpDexNames(): Promise<string[]> {
  const dexes = await getHyperliquidClient().getPerpDexs();
  return dexes.slice(1).flatMap((dex) => (dex?.name ? [dex.name] : []));
}

export async function fetchHyperliquidPerps(options?: {
  coins?: ReadonlyArray<string>;
  sort?: 'openInterest' | 'funding' | 'volume';
  limit?: number;
}): Promise<HyperliquidPerp[]> {
  const requested = (options?.coins ?? []).map((c) => c.trim()).filter((c) => c.length > 0);
  const wanted = new Set<string>();
  for (const coin of requested) {
    // Perpetual names only; fall back to the cleaned name so spot pairs simply match nothing.
    try {
      wanted.add(await resolveHyperliquidCoin(coin));
    } catch (err) {
      if (!(err instanceof MarketRequestError)) throw err;
      wanted.add(cleanHyperliquidCoin(coin));
    }
  }
  const client = getHyperliquidClient();
  // HIP-3 builder-deployed perps (xyz:TSLA) live on separate DEXes; include them.
  const dexNames = await listPerpDexNames().catch(() => [] as string[]);
  const books = await Promise.all([
    client.getPerpAssetContexts(),
    ...dexNames.map((dex) => client.getPerpAssetContexts({ dex }).catch(() => null)),
  ]);
  const rows: HyperliquidPerp[] = [];

  for (const book of books) {
    if (!book) continue;
    const [meta, contexts] = book;
    meta.universe.forEach((asset, index) => {
      const ctx = contexts[index];
      // Delisted markets stay in the metadata with zero open interest; leave them out.
      if (!ctx || asset.isDelisted || (wanted.size > 0 && !wanted.has(asset.name))) return;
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
  }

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
): Promise<{ coin: string; candles: Candle[] }> {
  const coin = await resolveHyperliquidCoin(rawCoin);
  const limit = Math.max(1, Math.min(rawLimit, 500));
  const endTime = Date.now();
  const startTime = endTime - INTERVAL_MS[interval] * (limit + 2);
  const rows = await getHyperliquidClient().getCandles({ coin, interval, startTime, endTime });

  const candles = rows.slice(-limit).map((bar) => ({
    openTime: bar.t,
    closeTime: bar.T,
    open: Number(bar.o),
    high: Number(bar.h),
    low: Number(bar.l),
    close: Number(bar.c),
    volume: Number(bar.v),
    trades: bar.n,
  }));
  return { coin, candles };
}

export async function fetchHyperliquidAccount(address: string): Promise<HyperliquidAccount> {
  const summary = await getHyperliquidClient().getPerpAccountSummary({ user: address });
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
