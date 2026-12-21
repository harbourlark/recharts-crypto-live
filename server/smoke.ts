import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';
import type {
  CrossExchangeSpreadSummary,
  HyperliquidFundingExtremes,
  OrderBookImbalance,
} from './analytics.js';
import { clearClientCache, publicClientCacheSize } from './clients.js';
import type {
  CrossExchangeSpreadSnapshot,
  HyperliquidAccount,
  HyperliquidPerp,
  L2BookStreamEvent,
  MidPriceEvent,
  NormalizedOrderBook,
} from './types.js';

const TOTAL = 16;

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
  clearClientCache();
  assert.equal(publicClientCacheSize(), 0);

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

    // 2. Health (cold cache)
    const health = await getJson<{
      status: string;
      exchanges: string[];
      exchangesConfigured: number;
      cachedClients: number;
    }>(baseUrl + '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.body.status, 'ok');
    assert.equal(health.body.exchanges.length, 10);
    assert.equal(health.body.cachedClients, 0);
    console.log('[2/' + TOTAL + '] PASS /api/health: ' + health.body.exchanges.length + ' exchanges, cold cache=0');

    // 3. Exchanges
    const exRes = await getJson<{ count: number; exchanges: Array<{ id: string; sdk: string }> }>(
      baseUrl + '/api/exchanges',
    );
    assert.equal(exRes.status, 200);
    assert.equal(exRes.body.count, 10);
    assert.equal(exRes.body.exchanges.length, 10);
    console.log(
      '[3/' + TOTAL + '] PASS /api/exchanges: ' + exRes.body.exchanges.length + '/10 (' +
        exRes.body.exchanges.map((e) => e.sdk).join(', ') + ')',
    );

    // 4. Prices across all 10 active Siebly SDKs (warms all 10 cached clients)
    const pricesRes = await getJson<CrossExchangeSpreadSnapshot>(baseUrl + '/api/prices/BTC');
    assert.equal(pricesRes.status, 200);
    assert.equal(pricesRes.body.tickers.length, 10, 'Expected 10/10 exchanges ok, got ' + pricesRes.body.tickers.length);
    assert.equal(pricesRes.body.errors.length, 0);
    assert.equal(publicClientCacheSize(), 10);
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

    // 5. Deduplication + per-venue timeoutMs + warm client cache reuse
    const subsetRes = await getJson<CrossExchangeSpreadSnapshot>(
      baseUrl + '/api/prices/BTC?exchanges=hyperliquid,binance,hyperliquid&timeoutMs=15000',
    );
    assert.equal(subsetRes.status, 200);
    assert.equal(subsetRes.body.tickers.length, 2);
    assert.equal(subsetRes.body.errors.length, 0);
    const warmHealth = await getJson<{ cachedClients: number }>(baseUrl + '/api/health');
    assert.equal(warmHealth.body.cachedClients, 10);
    console.log(
      '[5/' + TOTAL + '] PASS /api/prices/BTC dedupe + timeoutMs + cache reuse: 3->2 exchanges, cachedClients=10',
    );

    // 6. Order book
    const bookRes = await getJson<NormalizedOrderBook>(baseUrl + '/api/orderbook/hyperliquid/ETH?depth=5');
    assert.equal(bookRes.status, 200);
    assert.equal(bookRes.body.bids.length, 5);
    assert.equal(bookRes.body.asks.length, 5);
    console.log(
      '[6/' + TOTAL + '] PASS /api/orderbook/hyperliquid/ETH: bid ' + bookRes.body.bids[0]?.price + ' / ask ' +
        bookRes.body.asks[0]?.price + ', spread ' + bookRes.body.spreadBps + ' bps',
    );

    // 7. Hyperliquid perps
    const perpsRes = await getJson<{ count: number; perps: HyperliquidPerp[] }>(
      baseUrl + '/api/hyperliquid/perps?coins=BTC,ETH,SOL,HYPE&sort=openInterest&limit=4',
    );
    assert.equal(perpsRes.status, 200);
    assert.equal(perpsRes.body.perps.length, 4);
    console.log(
      '[7/' + TOTAL + '] PASS /api/hyperliquid/perps: ' +
        perpsRes.body.perps.map((p) => p.coin + ' ' + p.fundingAprPercent.toFixed(2) + '% APR').join(', '),
    );

    // 8. Hyperliquid candles
    const candlesRes = await getJson<{ count: number; candles: Array<{ close: number }> }>(
      baseUrl + '/api/hyperliquid/candles/BTC?interval=1h&limit=12',
    );
    assert.equal(candlesRes.status, 200);
    assert.ok(candlesRes.body.candles.length >= 10);
    console.log(
      '[8/' + TOTAL + '] PASS /api/hyperliquid/candles/BTC: ' + candlesRes.body.candles.length +
        ' 1h candles, latest close ' + candlesRes.body.candles[candlesRes.body.candles.length - 1]?.close,
    );

    // 9. Hyperliquid account + strict 400/404 validation checks
    const acctRes = await getJson<HyperliquidAccount>(
      baseUrl + '/api/hyperliquid/account/0xdfc24b077bc1425ad1dea75bcb6f8158e10df303',
    );
    assert.equal(acctRes.status, 200);
    assert.ok(acctRes.body.accountValue > 0);
    console.log(
      '[9/' + TOTAL + '] PASS /api/hyperliquid/account: HLP vault accountValue $' + acctRes.body.accountValue.toFixed(2),
    );

    // 10. Strict HTTP 400 / 404 validation guards
    const [badAddr, badEx, badTimeout, badInterval, notFound] = await Promise.all([
      getJson<{ error: string }>(baseUrl + '/api/hyperliquid/account/not-an-address'),
      getJson<{ error: string }>(baseUrl + '/api/prices/BTC?exchanges=hyperliquid,bogus'),
      getJson<{ error: string }>(baseUrl + '/api/prices/BTC?timeoutMs=5'),
      getJson<{ error: string }>(baseUrl + '/api/hyperliquid/candles/BTC?interval=99x'),
      getJson<{ error: string }>(baseUrl + '/api/does-not-exist'),
    ]);
    assert.equal(badAddr.status, 400);
    assert.equal(badEx.status, 400);
    assert.equal(badTimeout.status, 400);
    assert.equal(badInterval.status, 400);
    assert.equal(notFound.status, 404);
    console.log('[10/' + TOTAL + '] PASS validation guards: 4x HTTP 400 + 1x HTTP 404 JSON');

    // 11. Live mids SSE
    const mids = await readFirstSseThenDisconnect<MidPriceEvent>(
      baseUrl + '/api/stream/hyperliquid/mids?coins=BTC,ETH,SOL,HYPE',
    );
    assert.equal(mids.event.eventId, 1);
    assert.ok(Object.keys(mids.event.mids).length >= 1);
    console.log(
      '[11/' + TOTAL + '] PASS SSE /api/stream/hyperliquid/mids: ' + JSON.stringify(mids.event.mids) +
        ', client disconnected cleanly',
    );

    // 12. Live l2Book SSE
    const l2 = await readFirstSseThenDisconnect<L2BookStreamEvent>(
      baseUrl + '/api/stream/hyperliquid/l2book/BTC?depth=20',
    );
    assert.equal(l2.event.eventId, 1);
    assert.equal(l2.event.coin, 'BTC');
    assert.ok(l2.event.bids.length > 0 && l2.event.asks.length > 0);
    console.log(
      '[12/' + TOTAL + '] PASS SSE /api/stream/hyperliquid/l2book/BTC: bid ' + l2.event.bestBid + ' / ask ' +
        l2.event.bestAsk + ', spread ' + l2.event.spreadBps + ' bps, ' + l2.event.bids.length + 'b/' +
        l2.event.asks.length + 'a levels, client disconnected cleanly',
    );

    // 13. Analytics: cross-exchange spread summary with Recharts bar rows
    const spreadRes = await getJson<CrossExchangeSpreadSummary>(
      baseUrl + '/api/analytics/spread/BTC?timeoutMs=15000',
    );
    assert.equal(spreadRes.status, 200);
    assert.equal(spreadRes.body.venueCount, 10, 'Expected 10/10 venues, got ' + spreadRes.body.venueCount);
    assert.equal(spreadRes.body.rows.length, 10);
    assert.ok(spreadRes.body.minMidPrice !== null && spreadRes.body.maxMidPrice !== null);
    assert.ok(spreadRes.body.minMidPrice <= spreadRes.body.maxMidPrice);
    assert.ok(spreadRes.body.medianMidPrice !== null);
    assert.ok(spreadRes.body.spreadBps !== null && spreadRes.body.spreadBps >= 0);
    assert.equal(spreadRes.body.rows[0]?.bpsFromMin, 0);
    for (let i = 1; i < spreadRes.body.rows.length; i += 1) {
      const prev = spreadRes.body.rows[i - 1];
      const cur = spreadRes.body.rows[i];
      assert.ok(prev && cur && cur.midPrice >= prev.midPrice, 'Spread rows must be sorted by mid price');
      assert.ok(cur.bpsFromMin >= 0);
    }
    console.log(
      '[13/' + TOTAL + '] PASS /api/analytics/spread/BTC: ' + spreadRes.body.venueCount + '/10 venues, min ' +
        spreadRes.body.minMidExchange + ' ' + spreadRes.body.minMidPrice + ', median ' + spreadRes.body.medianMidPrice +
        ', max ' + spreadRes.body.maxMidExchange + ' ' + spreadRes.body.maxMidPrice + ', spread ' +
        spreadRes.body.spreadBps + ' bps, ' + spreadRes.body.rows.length + ' Recharts rows',
    );

    // 14. Analytics: order book imbalance with cumulative depth series
    const imbalanceRes = await getJson<OrderBookImbalance>(
      baseUrl + '/api/analytics/orderbook/binance/ETH?depth=10',
    );
    assert.equal(imbalanceRes.status, 200);
    assert.equal(imbalanceRes.body.exchange, 'binance');
    assert.equal(imbalanceRes.body.depth, 10);
    assert.ok(imbalanceRes.body.bestBid !== null && imbalanceRes.body.bestAsk !== null);
    assert.ok(imbalanceRes.body.bestBid < imbalanceRes.body.bestAsk);
    assert.ok(imbalanceRes.body.imbalance !== null && imbalanceRes.body.imbalance >= -1 && imbalanceRes.body.imbalance <= 1);
    assert.equal(
      imbalanceRes.body.series.length,
      imbalanceRes.body.levelsUsed.bids + imbalanceRes.body.levelsUsed.asks,
    );
    for (let i = 1; i < imbalanceRes.body.series.length; i += 1) {
      const prev = imbalanceRes.body.series[i - 1];
      const cur = imbalanceRes.body.series[i];
      assert.ok(prev && cur && cur.price >= prev.price, 'Depth series must be sorted by ascending price');
    }
    console.log(
      '[14/' + TOTAL + '] PASS /api/analytics/orderbook/binance/ETH: mid ' + imbalanceRes.body.midPrice + ', spread ' +
        imbalanceRes.body.spreadBps + ' bps, imbalance ' + imbalanceRes.body.imbalance + ' (' +
        imbalanceRes.body.pressure + '), bid/ask ratio ' + imbalanceRes.body.bidAskRatio + ', ' +
        imbalanceRes.body.series.length + ' depth series points',
    );

    // 15. Analytics: Hyperliquid funding extremes
    const fundingRes = await getJson<HyperliquidFundingExtremes>(
      baseUrl + '/api/analytics/hyperliquid/funding?limit=3',
    );
    assert.equal(fundingRes.status, 200);
    assert.equal(fundingRes.body.limit, 3);
    assert.ok(fundingRes.body.marketsConsidered > 50, 'Expected many Hyperliquid perp markets');
    assert.ok(fundingRes.body.topPositive.length <= 3 && fundingRes.body.topNegative.length <= 3);
    assert.ok(fundingRes.body.topPositive.every((p) => p.fundingAprPercent > 0));
    assert.ok(fundingRes.body.topNegative.every((p) => p.fundingAprPercent < 0));
    for (let i = 1; i < fundingRes.body.topPositive.length; i += 1) {
      const prev = fundingRes.body.topPositive[i - 1];
      const cur = fundingRes.body.topPositive[i];
      assert.ok(prev && cur && cur.fundingAprPercent <= prev.fundingAprPercent);
    }
    for (let i = 1; i < fundingRes.body.topNegative.length; i += 1) {
      const prev = fundingRes.body.topNegative[i - 1];
      const cur = fundingRes.body.topNegative[i];
      assert.ok(prev && cur && cur.fundingAprPercent >= prev.fundingAprPercent);
    }
    assert.equal(fundingRes.body.series.length, fundingRes.body.topPositive.length + fundingRes.body.topNegative.length);
    console.log(
      '[15/' + TOTAL + '] PASS /api/analytics/hyperliquid/funding: ' + fundingRes.body.marketsConsidered +
        ' markets (' + fundingRes.body.positiveCount + ' positive, ' + fundingRes.body.negativeCount + ' negative, ' +
        fundingRes.body.zeroCount + ' zero), top positive ' +
        fundingRes.body.topPositive.map((p) => p.coin + ' ' + p.fundingAprPercent.toFixed(2) + '%').join(', ') +
        '; top negative ' +
        fundingRes.body.topNegative.map((p) => p.coin + ' ' + p.fundingAprPercent.toFixed(2) + '%').join(', '),
    );

    // 16. Analytics validation guards
    const [badSpreadEx, badBookEx, badBookDepth, badFundingLimit, analyticsMissing] = await Promise.all([
      getJson<{ error: string }>(baseUrl + '/api/analytics/spread/BTC?exchanges=bogus'),
      getJson<{ error: string }>(baseUrl + '/api/analytics/orderbook/bogus/BTC'),
      getJson<{ error: string }>(baseUrl + '/api/analytics/orderbook/okx/BTC?depth=0'),
      getJson<{ error: string }>(baseUrl + '/api/analytics/hyperliquid/funding?limit=99'),
      getJson<{ error: string }>(baseUrl + '/api/analytics/unknown'),
    ]);
    assert.equal(badSpreadEx.status, 400);
    assert.equal(badBookEx.status, 400);
    assert.equal(badBookDepth.status, 400);
    assert.equal(badFundingLimit.status, 400);
    assert.equal(analyticsMissing.status, 404);
    console.log('[16/' + TOTAL + '] PASS analytics validation guards: 4x HTTP 400 + 1x HTTP 404 JSON');

    console.log('All ' + TOTAL + ' live mainnet checks passed.');
  } finally {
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
