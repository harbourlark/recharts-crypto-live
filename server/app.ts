import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
} from 'express';
import { z, ZodError } from 'zod';
import {
  computeOrderBookImbalance,
  MAX_FUNDING_LIMIT,
  rankHyperliquidFundingExtremes,
  summariseCrossExchangeSpread,
} from './analytics.js';
import { publicClientCacheSize } from './clients.js';
import {
  EXCHANGE_INFOS,
  fetchCrossExchangeSpread,
  fetchHyperliquidAccount,
  fetchHyperliquidCandles,
  fetchHyperliquidPerps,
  fetchOrderBook,
  formatExchangeError,
  isCandleInterval,
  MarketRequestError,
  resolveHyperliquidCoin,
  isExchangeId,
} from './exchanges.js';
import { streamHyperliquidL2BookSse, streamHyperliquidMidsSse } from './sse.js';
import { ALL_EXCHANGES, VALID_CANDLE_INTERVALS, type ExchangeId } from './types.js';

export class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SYMBOL_CHARS_MESSAGE = 'Symbol must contain only letters, digits, or . _ / - : @ #';

const symbolTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^[A-Za-z0-9._/:@#-]+$/, SYMBOL_CHARS_MESSAGE);

// Hyperliquid coin names may contain /, @, : and # (PURR/USDC, @107, xyz:TSLA).
const coinTokenSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9._/:@#-]+$/, 'Coin must contain only letters, digits, or . _ / - : @ #');

const symbolParamSchema = z.object({
  symbol: symbolTokenSchema,
});

const coinParamSchema = z.object({
  coin: coinTokenSchema,
});

const orderbookSymbolSchema = z
  .string()
  .trim()
  .min(1)
  .max(32)
  .regex(/^[A-Za-z0-9._/:@#-]+$/, SYMBOL_CHARS_MESSAGE);

const orderbookParamsSchema = z.object({
  exchange: z.enum(ALL_EXCHANGES),
  symbol: orderbookSymbolSchema,
});

const orderbookQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(50).default(10),
});

const pricesQuerySchema = z.object({
  exchanges: z.string().optional(),
  timeoutMs: z.coerce.number().int().min(100).max(60_000).optional(),
});

const fundingQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_FUNDING_LIMIT).default(5),
});

const perpsQuerySchema = z.object({
  coins: z.string().optional(),
  sort: z.enum(['openInterest', 'funding', 'volume']).default('openInterest'),
  limit: z.coerce.number().int().min(1).max(500).default(20),
});

const candlesQuerySchema = z.object({
  interval: z
    .string()
    .default('1h')
    .refine(isCandleInterval, (value) => ({
      message:
        'Invalid Hyperliquid candle interval "' + value + '". Valid intervals: ' + VALID_CANDLE_INTERVALS.join(', '),
    })),
  limit: z.coerce.number().int().min(1).max(500).default(24),
});

const addressParamsSchema = z.object({
  address: z
    .string()
    .trim()
    .regex(/^0x[a-fA-F0-9]{40}$/, 'Address must be a 42-character 0x hex string'),
});

const midsStreamQuerySchema = z.object({
  coins: z.string().default('BTC,ETH,SOL,HYPE'),
  maxEvents: z.coerce.number().int().min(0).max(1000).default(0),
});

const l2BookStreamQuerySchema = z.object({
  depth: z.coerce.number().int().min(1).max(20).default(20),
  maxEvents: z.coerce.number().int().min(0).max(1000).default(0),
});

function parseCsvExchanges(raw: unknown): ExchangeId[] {
  if (typeof raw !== 'string' || raw.trim().length === 0 || raw.trim().toLowerCase() === 'all') {
    return [...ALL_EXCHANGES];
  }
  const parsed: ExchangeId[] = [];
  for (const part of raw.split(',')) {
    const id = part.trim().toLowerCase();
    if (!id) continue;
    if (!isExchangeId(id)) {
      throw new HttpError(400, 'Unsupported exchange: ' + id + '. Valid exchanges: ' + ALL_EXCHANGES.join(', '));
    }
    if (!parsed.includes(id)) {
      parsed.push(id);
    }
  }
  return parsed.length > 0 ? parsed : [...ALL_EXCHANGES];
}

function splitCsv(raw: string): string[] {
  return raw
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c.length > 0);
}

/** Directory holding the Vite production build (dist/client). */
export function defaultClientDistDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '../client');
}

export function createApp(clientDistDir: string = defaultClientDistDir()): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      framework: 'express@5',
      frontend: 'react@19 + recharts@3',
      exchanges: ALL_EXCHANGES,
      exchangesConfigured: EXCHANGE_INFOS.length,
      cachedClients: publicClientCacheSize(),
      timestamp: new Date().toISOString(),
    });
  });

  app.get('/api/exchanges', (_req: Request, res: Response) => {
    res.json({
      count: EXCHANGE_INFOS.length,
      exchanges: EXCHANGE_INFOS,
    });
  });

  // Express 5 forwards rejected promises from async handlers straight to error middleware.
  app.get('/api/prices/:symbol', async (req: Request, res: Response) => {
    const { symbol } = symbolParamSchema.parse(req.params);
    const { exchanges, timeoutMs } = pricesQuerySchema.parse(req.query);
    const exchangeList = parseCsvExchanges(exchanges);
    const snapshot = await fetchCrossExchangeSpread(symbol, {
      exchanges: exchangeList,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    res.json(snapshot);
  });

  app.get('/api/orderbook/:exchange/:symbol', async (req: Request, res: Response) => {
    const { exchange, symbol } = orderbookParamsSchema.parse(req.params);
    const { depth } = orderbookQuerySchema.parse(req.query);
    const book = await fetchOrderBook(exchange, symbol, depth);
    res.json(book);
  });

  app.get('/api/hyperliquid/perps', async (req: Request, res: Response) => {
    const { coins, sort, limit } = perpsQuerySchema.parse(req.query);
    const coinList = coins ? splitCsv(coins) : undefined;
    const perps = await fetchHyperliquidPerps({
      ...(coinList && coinList.length > 0 ? { coins: coinList } : {}),
      sort,
      limit,
    });
    res.json({ count: perps.length, perps });
  });

  app.get('/api/hyperliquid/candles/:coin', async (req: Request, res: Response) => {
    const { coin } = coinParamSchema.parse(req.params);
    const { interval, limit } = candlesQuerySchema.parse(req.query);
    if (!isCandleInterval(interval)) {
      throw new HttpError(
        400,
        'Invalid Hyperliquid candle interval: ' + interval + '. Valid intervals: ' + VALID_CANDLE_INTERVALS.join(', '),
      );
    }
    const result = await fetchHyperliquidCandles(coin, interval, limit);
    res.json({ coin: result.coin, interval, count: result.candles.length, candles: result.candles });
  });

  app.get('/api/hyperliquid/account/:address', async (req: Request, res: Response) => {
    const { address } = addressParamsSchema.parse(req.params);
    const account = await fetchHyperliquidAccount(address);
    res.json(account);
  });

  // Coins are resolved before the SSE headers are sent, so unknown coins get a JSON HTTP 400
  // instead of a stream that never emits an event.
  app.get('/api/stream/hyperliquid/mids', async (req: Request, res: Response) => {
    const { coins, maxEvents } = midsStreamQuerySchema.parse(req.query);
    const coinList = splitCsv(coins);
    const requested = coinList.length > 0 ? coinList : ['BTC', 'ETH', 'SOL', 'HYPE'];
    const resolved: string[] = [];
    for (const coin of requested) {
      const canonical = await resolveHyperliquidCoin(coin);
      if (!resolved.includes(canonical)) resolved.push(canonical);
    }
    streamHyperliquidMidsSse(req, res, { coins: resolved, maxEvents });
  });

  app.get('/api/stream/hyperliquid/l2book/:coin', async (req: Request, res: Response) => {
    const { coin } = coinParamSchema.parse(req.params);
    const { depth, maxEvents } = l2BookStreamQuerySchema.parse(req.query);
    const canonical = await resolveHyperliquidCoin(coin);
    streamHyperliquidL2BookSse(req, res, { coin: canonical, depth, maxEvents });
  });

  // Analytics endpoints: fetch through the lazy Siebly SDK clients, then apply pure transforms.
  app.get('/api/analytics/spread/:symbol', async (req: Request, res: Response) => {
    const { symbol } = symbolParamSchema.parse(req.params);
    const { exchanges, timeoutMs } = pricesQuerySchema.parse(req.query);
    const exchangeList = parseCsvExchanges(exchanges);
    const snapshot = await fetchCrossExchangeSpread(symbol, {
      exchanges: exchangeList,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    });
    res.json(summariseCrossExchangeSpread(snapshot));
  });

  app.get('/api/analytics/orderbook/:exchange/:symbol', async (req: Request, res: Response) => {
    const { exchange, symbol } = orderbookParamsSchema.parse(req.params);
    const { depth } = orderbookQuerySchema.parse(req.query);
    const book = await fetchOrderBook(exchange, symbol, depth);
    res.json(computeOrderBookImbalance(book, { depth }));
  });

  app.get('/api/analytics/hyperliquid/funding', async (req: Request, res: Response) => {
    const { limit } = fundingQuerySchema.parse(req.query);
    const perps = await fetchHyperliquidPerps();
    res.json(rankHyperliquidFundingExtremes(perps, { limit }));
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'Not found' });
  });

  // Serve the built Vite dashboard, falling back to index.html for client routes.
  app.use(express.static(clientDistDir, { index: 'index.html' }));
  app.get('/{*splat}', (_req: Request, res: Response) => {
    res.sendFile(path.join(clientDistDir, 'index.html'), (err) => {
      if (err && !res.headersSent) {
        res.status(503).type('text/plain').send('Dashboard build not found. Run npm run build first.');
      }
    });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: 'Validation error',
        issues: err.issues.map((issue) => ({
          path: issue.path.join('.'),
          message: issue.message,
        })),
      });
      return;
    }

    if (err instanceof HttpError) {
      res.status(err.status).json({ error: err.message });
      return;
    }

    if (err instanceof MarketRequestError) {
      res.status(400).json({ error: err.message });
      return;
    }

    // Exchange or network failure upstream: report it as 502 with a readable message.
    res.status(502).json({ error: formatExchangeError(err) });
  });

  return app;
}
