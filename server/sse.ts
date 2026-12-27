import type { Request, Response } from 'express';
import {
  WebsocketClient as HyperliquidWsClient,
  type DefaultLogger,
  type WebsocketMessageEvent,
} from '@siebly/hyperliquid-api';
import { round } from './exchanges.js';
import type { BookLevel, L2BookStreamEvent, MidPriceEvent } from './types.js';

const quietLogger: DefaultLogger = {
  trace: () => {},
  info: () => {},
  error: () => {},
};

function initSse(res: Response): void {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
}

function sendSseEvent(res: Response, event: string, id: number, data: unknown): void {
  res.write(`id: ${id}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function streamHyperliquidMidsSse(
  req: Request,
  res: Response,
  options: { coins: ReadonlyArray<string>; maxEvents: number },
): void {
  // Coins arrive already resolved to canonical Hyperliquid names (see resolveHyperliquidCoin).
  const coins = options.coins;
  const ws = new HyperliquidWsClient({ connectionTimeout: 10_000 }, quietLogger);

  initSse(res);

  let closed = false;
  let eventId = 0;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    ws.closeAll();
    if (!res.writableEnded) {
      res.end();
    }
  };

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 15_000);

  req.on('close', cleanup);

  ws.on('message', (event: WebsocketMessageEvent) => {
    if (closed || event.channel !== 'allMids') return;

    const mids: Record<string, number> = {};
    for (const coin of coins) {
      const raw = event.data.mids[coin];
      if (raw !== undefined) {
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) {
          mids[coin] = parsed;
        }
      }
    }

    if (Object.keys(mids).length === 0) return;

    eventId += 1;
    const payload: MidPriceEvent = {
      eventId,
      mids,
      receivedAt: new Date().toISOString(),
    };
    sendSseEvent(res, 'mids', eventId, payload);

    if (options.maxEvents > 0 && eventId >= options.maxEvents) {
      cleanup();
    }
  });

  ws.on('exception', (err: unknown) => {
    if (closed) return;
    const message = err instanceof Error ? err.message : String(err);
    sendSseEvent(res, 'error', eventId + 1, { message });
    cleanup();
  });

  // HIP-3 coins (xyz:TSLA) are published on their own DEX's allMids feed, not the default one.
  const dexes = new Set<string>();
  if (coins.some((coin) => !coin.includes(':'))) dexes.add('');
  for (const coin of coins) {
    const colon = coin.indexOf(':');
    if (colon > 0) dexes.add(coin.slice(0, colon));
  }
  const subscriptions = [...dexes].map((dex) =>
    dex ? { type: 'allMids' as const, dex } : { type: 'allMids' as const },
  );

  void ws.subscribe(subscriptions.length > 0 ? subscriptions : [{ type: 'allMids' }]).catch((err: unknown) => {
    if (closed) return;
    const message = err instanceof Error ? err.message : String(err);
    sendSseEvent(res, 'error', eventId + 1, { message });
    cleanup();
  });
}

export function streamHyperliquidL2BookSse(
  req: Request,
  res: Response,
  options: { coin: string; depth: number; maxEvents: number },
): void {
  // The coin arrives already resolved to its canonical Hyperliquid name.
  const coin = options.coin;
  const depth = Math.max(1, Math.min(options.depth, 20));
  const ws = new HyperliquidWsClient({ connectionTimeout: 10_000 }, quietLogger);

  initSse(res);

  let closed = false;
  let eventId = 0;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    clearInterval(heartbeat);
    ws.closeAll();
    if (!res.writableEnded) {
      res.end();
    }
  };

  const heartbeat = setInterval(() => {
    if (!closed && !res.writableEnded) {
      res.write(': keepalive\n\n');
    }
  }, 15_000);

  req.on('close', cleanup);

  ws.on('message', (event: WebsocketMessageEvent) => {
    if (closed || event.channel !== 'l2Book') return;

    const [rawBids, rawAsks] = event.data.levels;
    const bids: BookLevel[] = rawBids
      .slice(0, depth)
      .map((l) => ({ price: Number(l.px), size: Number(l.sz) }));
    const asks: BookLevel[] = rawAsks
      .slice(0, depth)
      .map((l) => ({ price: Number(l.px), size: Number(l.sz) }));

    const bestBid = bids[0]?.price ?? null;
    const bestAsk = asks[0]?.price ?? null;
    const spreadBps =
      bestBid !== null && bestAsk !== null && bestBid > 0
        ? round(((bestAsk - bestBid) / ((bestAsk + bestBid) / 2)) * 10_000, 3)
        : null;

    eventId += 1;
    const payload: L2BookStreamEvent = {
      eventId,
      coin: event.data.coin,
      bestBid,
      bestAsk,
      spreadBps,
      bids,
      asks,
      receivedAt: new Date().toISOString(),
    };
    sendSseEvent(res, 'l2book', eventId, payload);

    if (options.maxEvents > 0 && eventId >= options.maxEvents) {
      cleanup();
    }
  });

  ws.on('exception', (err: unknown) => {
    if (closed) return;
    const message = err instanceof Error ? err.message : String(err);
    sendSseEvent(res, 'error', eventId + 1, { message });
    cleanup();
  });

  void ws.subscribe({ type: 'l2Book', coin }).catch((err: unknown) => {
    if (closed) return;
    const message = err instanceof Error ? err.message : String(err);
    sendSseEvent(res, 'error', eventId + 1, { message });
    cleanup();
  });
}
