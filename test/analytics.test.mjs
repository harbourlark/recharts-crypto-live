import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import {
  computeOrderBookImbalance,
  median,
  rankHyperliquidFundingExtremes,
  summariseCrossExchangeSpread,
} from '../dist/server/analytics.js';
import { createApp } from '../dist/server/app.js';

// Any outbound socket connection during the unit suite is a failure: npm test must stay zero-network.
let outboundConnections = 0;
const originalConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function patchedConnect(...args) {
  // Node normalises connect arguments into an array whose first entry holds the target.
  const target = Array.isArray(args[0]) ? args[0][0] : args[0];
  let host;
  if (typeof target === 'object' && target !== null) host = target.host;
  else if (typeof args[1] === 'string') host = args[1];
  const isPipe = typeof target === 'string' && !/^\d+$/.test(target);
  const isLocal = isPipe || host === undefined || host === '127.0.0.1' || host === 'localhost' || host === '::1';
  if (!isLocal) outboundConnections += 1;
  return originalConnect.apply(this, args);
};

function level(price, size) {
  return { price, size };
}

const book = {
  exchange: 'hyperliquid',
  market: 'BTC-PERP',
  symbol: 'BTC',
  bids: [level(99, 2), level(98, 3), level(97, 5)],
  asks: [level(101, 1), level(102, 1), level(103, 2)],
  timestampMs: 1_700_000_000_000,
};

test('computeOrderBookImbalance returns depth, mid, spread, ratio, and imbalance', () => {
  const result = computeOrderBookImbalance(book);
  assert.equal(result.bestBid, 99);
  assert.equal(result.bestAsk, 101);
  assert.equal(result.midPrice, 100);
  assert.equal(result.spreadBps, 200);
  assert.equal(result.bidDepth, 10);
  assert.equal(result.askDepth, 4);
  assert.equal(result.bidDepthUsd, 99 * 2 + 98 * 3 + 97 * 5);
  assert.equal(result.askDepthUsd, 101 + 102 + 103 * 2);
  assert.equal(result.bidAskRatio, Number((result.bidDepthUsd / result.askDepthUsd).toFixed(4)));
  const expected = (result.bidDepthUsd - result.askDepthUsd) / (result.bidDepthUsd + result.askDepthUsd);
  assert.equal(result.imbalance, Number(expected.toFixed(4)));
  assert.equal(result.pressure, 'bid-heavy');
  assert.deepEqual(result.levelsUsed, { bids: 3, asks: 3 });
  assert.equal(result.timestampMs, book.timestampMs);
});

test('computeOrderBookImbalance builds an ascending Recharts cumulative depth series', () => {
  const { series } = computeOrderBookImbalance(book);
  assert.deepEqual(
    series.map((p) => p.price),
    [97, 98, 99, 101, 102, 103],
  );
  assert.deepEqual(
    series.map((p) => p.bidCumulative),
    [10, 5, 2, null, null, null],
  );
  assert.deepEqual(
    series.map((p) => p.askCumulative),
    [null, null, null, 1, 2, 4],
  );
  assert.equal(series[0].side, 'bid');
  assert.equal(series[5].side, 'ask');
  assert.equal(series[0].cumulativeNotionalUsd, 97 * 5 + 98 * 3 + 99 * 2);
});

test('computeOrderBookImbalance sorts unsorted levels and drops invalid ones', () => {
  const unsorted = {
    ...book,
    bids: [level(97, 5), level(99, 2), level(98, 3), level(-1, 4), level(96, 0), level(Number.NaN, 2)],
    asks: [level(103, 2), level(101, 1), level(102, 1), level(104, -3)],
  };
  const result = computeOrderBookImbalance(unsorted);
  assert.equal(result.bestBid, 99);
  assert.equal(result.bestAsk, 101);
  assert.deepEqual(result.levelsUsed, { bids: 3, asks: 3 });
  assert.deepEqual(
    result.series.map((p) => p.price),
    [97, 98, 99, 101, 102, 103],
  );
});

test('computeOrderBookImbalance respects the depth option', () => {
  const result = computeOrderBookImbalance(book, { depth: 1 });
  assert.equal(result.depth, 1);
  assert.deepEqual(result.levelsUsed, { bids: 1, asks: 1 });
  assert.equal(result.bidDepth, 2);
  assert.equal(result.askDepth, 1);
  assert.equal(result.series.length, 2);
});

test('computeOrderBookImbalance handles empty books', () => {
  const result = computeOrderBookImbalance({ ...book, bids: [], asks: [] });
  assert.equal(result.bestBid, null);
  assert.equal(result.bestAsk, null);
  assert.equal(result.midPrice, null);
  assert.equal(result.spreadBps, null);
  assert.equal(result.imbalance, null);
  assert.equal(result.bidAskRatio, null);
  assert.equal(result.pressure, 'unknown');
  assert.deepEqual(result.series, []);
});

test('computeOrderBookImbalance handles a one-sided book', () => {
  const result = computeOrderBookImbalance({ ...book, asks: [] });
  assert.equal(result.bestAsk, null);
  assert.equal(result.midPrice, null);
  assert.equal(result.spreadBps, null);
  assert.equal(result.imbalance, 1);
  assert.equal(result.bidAskRatio, null);
  assert.equal(result.pressure, 'bid-heavy');
  assert.ok(result.series.every((p) => p.side === 'bid'));

  const asksOnly = computeOrderBookImbalance({ ...book, bids: [] });
  assert.equal(asksOnly.imbalance, -1);
  assert.equal(asksOnly.pressure, 'ask-heavy');
});

test('computeOrderBookImbalance reports balanced pressure for near-equal depth', () => {
  const result = computeOrderBookImbalance({ ...book, bids: [level(99, 1)], asks: [level(101, 1)] });
  assert.equal(result.pressure, 'balanced');
});

test('computeOrderBookImbalance does not mutate its input', () => {
  const bids = [level(97, 5), level(99, 2)];
  const copy = structuredClone(bids);
  computeOrderBookImbalance({ ...book, bids });
  assert.deepEqual(bids, copy);
});

function ticker(exchange, midPrice, spreadBps = 1) {
  return {
    exchange,
    market: exchange + '-BTC',
    symbol: 'BTC',
    bestBid: midPrice - 0.5,
    bestAsk: midPrice + 0.5,
    midPrice,
    spreadBps,
    latencyMs: 10,
  };
}

function snapshot(tickers, errors = []) {
  return { symbol: 'BTC', tickers, errors, fetchedAt: '2026-12-21T00:00:00.000Z' };
}

test('median handles odd, even, empty, and unsorted inputs', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([4, 1, 3, 2]), 2.5);
  assert.equal(median([]), null);
  assert.equal(median([7]), 7);
});

test('summariseCrossExchangeSpread computes min, max, median, spread, and bpsFromMin rows', () => {
  const result = summariseCrossExchangeSpread(
    snapshot([ticker('binance', 100.2), ticker('hyperliquid', 100), ticker('okx', 100.1)]),
  );
  assert.equal(result.venueCount, 3);
  assert.equal(result.minMidPrice, 100);
  assert.equal(result.minMidExchange, 'hyperliquid');
  assert.equal(result.maxMidPrice, 100.2);
  assert.equal(result.maxMidExchange, 'binance');
  assert.equal(result.medianMidPrice, 100.1);
  assert.equal(result.spreadBps, 20);
  assert.deepEqual(
    result.rows.map((r) => r.exchange),
    ['hyperliquid', 'okx', 'binance'],
  );
  assert.deepEqual(
    result.rows.map((r) => r.bpsFromMin),
    [0, 10, 20],
  );
  assert.deepEqual(
    result.rows.map((r) => r.bpsFromMedian),
    [-9.99, 0, 9.99],
  );
  assert.equal(result.bestBidExchange, 'binance');
  assert.equal(result.bestAskExchange, 'hyperliquid');
});

test('summariseCrossExchangeSpread averages the two middle mids for an even venue count', () => {
  const result = summariseCrossExchangeSpread(
    snapshot([ticker('binance', 104), ticker('okx', 100), ticker('kraken', 102), ticker('htx', 106)]),
  );
  assert.equal(result.medianMidPrice, 103);
});

test('summariseCrossExchangeSpread handles a single venue', () => {
  const result = summariseCrossExchangeSpread(snapshot([ticker('coinbase', 50)]));
  assert.equal(result.venueCount, 1);
  assert.equal(result.minMidPrice, 50);
  assert.equal(result.maxMidPrice, 50);
  assert.equal(result.medianMidPrice, 50);
  assert.equal(result.spreadBps, 0);
  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].bpsFromMin, 0);
});

test('summariseCrossExchangeSpread handles empty input and passes errors through', () => {
  const errors = [{ exchange: 'htx', message: 'timed out' }];
  const result = summariseCrossExchangeSpread(snapshot([], errors));
  assert.equal(result.venueCount, 0);
  assert.equal(result.minMidPrice, null);
  assert.equal(result.maxMidPrice, null);
  assert.equal(result.medianMidPrice, null);
  assert.equal(result.spreadBps, null);
  assert.deepEqual(result.rows, []);
  assert.deepEqual(result.errors, errors);
});

test('summariseCrossExchangeSpread ignores invalid mid prices', () => {
  const result = summariseCrossExchangeSpread(
    snapshot([ticker('binance', 100), ticker('okx', Number.NaN), ticker('htx', 0)]),
  );
  assert.equal(result.venueCount, 1);
  assert.equal(result.rows[0].exchange, 'binance');
});

function perp(coin, fundingAprPercent, openInterestUsd = 1_000_000) {
  return {
    coin,
    markPrice: 1,
    oraclePrice: 1,
    fundingRateHourly: fundingAprPercent / (24 * 365 * 100),
    fundingAprPercent,
    openInterestUsd,
    dayVolumeUsd: 5_000_000,
  };
}

const perps = [
  perp('AAA', 12),
  perp('BBB', -30),
  perp('CCC', 0),
  perp('DDD', 45.5),
  perp('EEE', -5),
  perp('FFF', 3),
  perp('GGG', -80),
  perp('HHH', Number.NaN),
];

test('rankHyperliquidFundingExtremes ranks top positive and negative markets by annualised rate', () => {
  const result = rankHyperliquidFundingExtremes(perps, { limit: 2 });
  assert.equal(result.limit, 2);
  assert.equal(result.marketsConsidered, 7);
  assert.equal(result.positiveCount, 3);
  assert.equal(result.negativeCount, 3);
  assert.equal(result.zeroCount, 1);
  assert.deepEqual(
    result.topPositive.map((p) => [p.rank, p.coin, p.fundingAprPercent]),
    [
      [1, 'DDD', 45.5],
      [2, 'AAA', 12],
    ],
  );
  assert.deepEqual(
    result.topNegative.map((p) => [p.rank, p.coin, p.fundingAprPercent]),
    [
      [1, 'GGG', -80],
      [2, 'BBB', -30],
    ],
  );
});

test('rankHyperliquidFundingExtremes builds a diverging Recharts series from negative to positive', () => {
  const { series } = rankHyperliquidFundingExtremes(perps, { limit: 2 });
  assert.deepEqual(
    series.map((r) => r.coin),
    ['GGG', 'BBB', 'AAA', 'DDD'],
  );
  assert.deepEqual(
    series.map((r) => r.direction),
    ['negative', 'negative', 'positive', 'positive'],
  );
});

test('rankHyperliquidFundingExtremes defaults to 5 per side and clamps the limit', () => {
  assert.equal(rankHyperliquidFundingExtremes(perps).limit, 5);
  assert.equal(rankHyperliquidFundingExtremes(perps, { limit: 0 }).limit, 1);
  assert.equal(rankHyperliquidFundingExtremes(perps, { limit: 999 }).limit, 50);
});

test('rankHyperliquidFundingExtremes handles empty input', () => {
  const result = rankHyperliquidFundingExtremes([]);
  assert.equal(result.marketsConsidered, 0);
  assert.deepEqual(result.topPositive, []);
  assert.deepEqual(result.topNegative, []);
  assert.deepEqual(result.series, []);
});

test('rankHyperliquidFundingExtremes handles all-zero, only-positive, and only-negative funding', () => {
  const zeros = rankHyperliquidFundingExtremes([perp('AAA', 0), perp('BBB', 0)]);
  assert.equal(zeros.zeroCount, 2);
  assert.deepEqual(zeros.series, []);

  const positiveOnly = rankHyperliquidFundingExtremes([perp('AAA', 1), perp('BBB', 2)]);
  assert.deepEqual(positiveOnly.topNegative, []);
  assert.deepEqual(
    positiveOnly.series.map((r) => r.coin),
    ['AAA', 'BBB'],
  );

  const negativeOnly = rankHyperliquidFundingExtremes([perp('AAA', -1), perp('BBB', -2)]);
  assert.deepEqual(negativeOnly.topPositive, []);
  assert.deepEqual(
    negativeOnly.series.map((r) => r.coin),
    ['BBB', 'AAA'],
  );
});

test('rankHyperliquidFundingExtremes breaks ties by coin name and does not mutate input', () => {
  const input = [perp('ZZZ', 5), perp('AAA', 5)];
  const copy = structuredClone(input);
  const result = rankHyperliquidFundingExtremes(input);
  assert.deepEqual(
    result.topPositive.map((p) => p.coin),
    ['AAA', 'ZZZ'],
  );
  assert.deepEqual(input, copy);
});

async function withServer(run) {
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((resolve) => server.once('listening', resolve));
  try {
    const { port } = server.address();
    await run('http://127.0.0.1:' + port);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function getJson(url) {
  const res = await fetch(url);
  return { status: res.status, body: await res.json() };
}

test('analytics endpoints reject invalid input with HTTP 400 before any exchange call', async () => {
  await withServer(async (base) => {
    const cases = [
      '/api/analytics/spread/BTC?exchanges=hyperliquid,not-an-exchange',
      '/api/analytics/spread/BTC?timeoutMs=5',
      '/api/analytics/spread/BTC?timeoutMs=abc',
      '/api/analytics/spread/' + encodeURIComponent('bad symbol!'),
      '/api/analytics/orderbook/not-an-exchange/BTC',
      '/api/analytics/orderbook/binance/BTC?depth=0',
      '/api/analytics/orderbook/binance/BTC?depth=51',
      '/api/analytics/orderbook/binance/BTC?depth=2.5',
      '/api/analytics/hyperliquid/funding?limit=0',
      '/api/analytics/hyperliquid/funding?limit=51',
      '/api/analytics/hyperliquid/funding?limit=abc',
    ];
    for (const path of cases) {
      const { status, body } = await getJson(base + path);
      assert.equal(status, 400, path + ' should return 400');
      assert.equal(typeof body.error, 'string', path + ' should return a JSON error');
    }
  });
});

test('unknown analytics routes return HTTP 404 JSON', async () => {
  await withServer(async (base) => {
    for (const path of ['/api/analytics', '/api/analytics/unknown', '/api/analytics/spread']) {
      const { status, body } = await getJson(base + path);
      assert.equal(status, 404, path);
      assert.deepEqual(body, { error: 'Not found' });
    }
  });
});

test('health endpoint still works and reports all 10 exchanges', async () => {
  await withServer(async (base) => {
    const { status, body } = await getJson(base + '/api/health');
    assert.equal(status, 200);
    assert.equal(body.exchanges.length, 10);
    assert.equal(body.cachedClients, 0);
  });
});

test('unit suite made no outbound network connections', () => {
  assert.equal(outboundConnections, 0);
});
