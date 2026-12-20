import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import type {
  CrossExchangeSpreadSnapshot,
  HyperliquidAccount,
  HyperliquidPerp,
  L2BookStreamEvent,
  MidPriceEvent,
  NormalizedOrderBook,
} from './types.js';

const TOTAL = 10;

async function getJson<T>(url: string): Promise<{ status: number; body: T }> {
  const res = await fetch(url);
  const body = (await res.json()) as T;
  return { status: res.status, body };
}

/** Opens an SSE stream, reads the first data event, then disconnects from the client side. */
async function readFirstSseThenDisconnect<T>(
  url: string,
  timeoutMs = 15_000,
): Promise<{ event: T; disconnected: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    assert.equal(res.status, 200, 'Expected 200 from ' + url + ', got ' + res.status);
    const contentType = res.headers.get('content-type') ?? '';
    assert.ok(contentType.includes('text/event-stream'), 'Expected text/event-stream, got ' + contentType);
    assert.ok(res.body, 'SSE response has no body');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const frames = buffer.split('\n\n');
      buffer = frames.pop() ?? '';
      for (const frame of frames) {
        const dataLine = frame.split('\n').find((line) => line.startsWith('data: '));
        if (dataLine) {
          const event = JSON.parse(dataLine.slice('data: '.length)) as T;
          // Client-initiated disconnect: abort the request so the server tears down its socket.
          controller.abort();
          return { event, disconnected: true };
        }
      }
    }
    throw new Error('SSE stream ended before any data event from ' + url);
  } finally {
    clearTimeout(timer);
  }
}

async function main(): Promise<void> {
  const app = createApp();
  const server = await new Promise<ReturnType<typeof app.listen>>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  try {
    const address = server.address() as AddressInfo;
    const baseUrl = 'http://127.0.0.1:' + address.port;
    console.log('Smoke server listening on ephemeral port ' + address.port);

    // 1. Dashboard HTML
    const indexRes = await fetch(baseUrl + '/');
    const html = await indexRes.text();
    assert.equal(indexRes.status, 200);
    assert.ok((indexRes.headers.get('content-type') ?? '').includes('text/html'));
    assert.ok(html.includes('<title>Recharts Crypto Live'), 'Dashboard title missing from /');
    console.log('[1/' + TOTAL + '] PASS GET /: 200 HTML with dashboard title');

    // 2. Health
    const health = await getJson<{ status: string; exchanges: string[]; exchangesConfigured: number }>(
      baseUrl + '/api/health',
    );
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    assert.equal(health.body.exchanges.length, 10);
    console.log('[2/' + TOTAL + '] PASS /api/health: ' + health.body.exchanges.length + ' exchanges (' + health.body.exchanges.join(', ') + ')');

    // 3. Exchanges
    const exRes = await getJson<{ count: number; exchanges: Array<{ id: string; sdk: string }> }>(baseUrl + '/api/exchanges');
    assert.equal(exRes.status, 200);
    assert.equal(exRes.body.count, 10);
    assert.equal(exRes.body.exchanges.length, 10);
    console.log('[3/' + TOTAL + '] PASS /api/exchanges: ' + exRes.body.exchanges.length + '/10 (' + exRes.body.exchanges.map((e) => e.sdk).join(', ') + ')');

    // 4. Prices across all 10 active Siebly SDKs
    const pricesRes = await getJson<CrossExchangeSpreadSnapshot>(baseUrl + '/api/prices/BTC');
    assert.equal(pricesRes.status, 200);
    assert.equal(pricesRes.body.tickers.length, 10, 'Expected 10/10 exchanges ok, got ' + pricesRes.body.tickers.length);
    assert.equal(pricesRes.body.errors.length, 0);
    const lowest = pricesRes.body.tickers[0];
    const highest = pricesRes.body.tickers[pricesRes.body.tickers.length - 1];
    assert.ok(lowest && highest);
    const minMid = Math.min(...pricesRes.body.tickers.map((t) => t.midPrice));
    const maxMid = Math.max(...pricesRes.body.tickers.map((t) => t.midPrice));
    console.log(
      '[4/' + TOTAL + '] PASS /api/prices/BTC: ' + pricesRes.body.tickers.length + '/10 ok, ' + pricesRes.body.errors.length +
        ' errors, min ' + lowest.exchange + ' ' + minMid + ' -> max ' + highest.exchange + ' ' + maxMid +
        ', cross-exchange spread ' + pricesRes.body.crossExchangeSpreadBps + ' bps',
    );
    for (const t of pricesRes.body.tickers) {
      console.log('      - ' + t.exchange.padEnd(11) + ' ' + t.market.padEnd(10) + ' mid=' + t.midPrice + ' spread=' + t.spreadBps + ' bps');
    }

    // 5. Order book
    const bookRes = await getJson<NormalizedOrderBook>(baseUrl + '/api/orderbook/hyperliquid/ETH?depth=5');
    assert.equal(bookRes.status, 200);
    assert.equal(bookRes.body.bids.length, 5);
    assert.equal(bookRes.body.asks.length, 5);
    console.log(
      '[5/' + TOTAL + '] PASS /api/orderbook/hyperliquid/ETH: bid ' + bookRes.body.bids[0]?.price + ' / ask ' +
        bookRes.body.asks[0]?.price + ', spread ' + bookRes.body.spreadBps + ' bps',
    );

    // 6. Hyperliquid perps
    const perpsRes = await getJson<{ count: number; perps: HyperliquidPerp[] }>(
      baseUrl + '/api/hyperliquid/perps?coins=BTC,ETH,SOL,HYPE&sort=openInterest',
    );
    assert.equal(perpsRes.status, 200);
    assert.equal(perpsRes.body.count, 4);
    const summary = perpsRes.body.perps
      .map((p) => p.coin + ' mark ' + p.markPrice + ' ' + p.fundingAprPercent + '% APR OI $' + p.openInterestUsd)
      .join(', ');
    console.log('[6/' + TOTAL + '] PASS /api/hyperliquid/perps: ' + summary);

    // 7. Hyperliquid candles
    const candlesRes = await getJson<{ count: number; candles: Array<{ close: number; volume: number }> }>(
      baseUrl + '/api/hyperliquid/candles/BTC?interval=1h&limit=12',
    );
    assert.equal(candlesRes.status, 200);
    assert.equal(candlesRes.body.count, 12);
    assert.equal(candlesRes.body.candles.length, 12);
    console.log(
      '[7/' + TOTAL + '] PASS /api/hyperliquid/candles/BTC: ' + candlesRes.body.count + ' 1h bars, last close ' +
        candlesRes.body.candles[candlesRes.body.candles.length - 1]?.close,
    );

    // 8. Read-only account + invalid address
    const acctRes = await getJson<HyperliquidAccount>(
      baseUrl + '/api/hyperliquid/account/0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
    );
    assert.equal(acctRes.status, 200);
    assert.ok(acctRes.body.accountValue > 0);
    const badAcctRes = await getJson<{ error: string }>(baseUrl + '/api/hyperliquid/account/not-an-address');
    assert.equal(badAcctRes.status, 400);
    console.log(
      '[8/' + TOTAL + '] PASS /api/hyperliquid/account: HLP vault accountValue $' + acctRes.body.accountValue.toFixed(2) +
        ', invalid address rejected (400)',
    );

    // 9. Live mids SSE
    const mids = await readFirstSseThenDisconnect<MidPriceEvent>(baseUrl + '/api/stream/hyperliquid/mids?coins=BTC,ETH,SOL,HYPE');
    assert.equal(mids.event.eventId, 1);
    assert.ok(Object.keys(mids.event.mids).length >= 1);
    console.log('[9/' + TOTAL + '] PASS SSE /api/stream/hyperliquid/mids: ' + JSON.stringify(mids.event.mids) + ', client disconnected cleanly');

    // 10. Live l2Book SSE
    const l2 = await readFirstSseThenDisconnect<L2BookStreamEvent>(baseUrl + '/api/stream/hyperliquid/l2book/BTC?depth=20');
    assert.equal(l2.event.eventId, 1);
    assert.equal(l2.event.coin, 'BTC');
    assert.ok(l2.event.bids.length > 0 && l2.event.asks.length > 0);
    console.log(
      '[10/' + TOTAL + '] PASS SSE /api/stream/hyperliquid/l2book/BTC: bid ' + l2.event.bestBid + ' / ask ' + l2.event.bestAsk +
        ', spread ' + l2.event.spreadBps + ' bps, ' + l2.event.bids.length + 'b/' + l2.event.asks.length + 'a levels, client disconnected cleanly',
    );

    console.log('All ' + TOTAL + ' live mainnet checks passed.');
  } finally {
    // Give the server a moment to observe the aborted SSE requests and close its WebSockets.
    await new Promise((resolve) => setTimeout(resolve, 500));
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

main()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error('Smoke test failed:', err);
    process.exit(1);
  });
