# recharts-crypto-live

[![CI](https://github.com/harbourlark/recharts-crypto-live/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/recharts-crypto-live/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/recharts-crypto-live.svg)](https://www.npmjs.com/package/recharts-crypto-live)
[![Node.js >= 20](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

Dark-mode live crypto market dashboard built with **React 19**, **Recharts 3**, **Vite**, and **strict TypeScript** (including `noUncheckedIndexedAccess`). A lightweight Node.js **Express 5** server serves the built Vite app, exposes typed REST endpoints backed by a lazy per-exchange Siebly SDK client cache, and bridges live Hyperliquid WebSocket streams to the browser over Server-Sent Events (SSE).

Runs locally on Node.js 20+ with no API keys required.

## Architecture

```text
  Browser (React 19 + Recharts 3 + Vite)
     |
     |-- GET /api/prices/:symbol?exchanges=...&timeoutMs=...  ---> Express 5 + Zod
     |-- GET /api/orderbook/:exchange/:symbol?depth=...       ---> Lazy client cache (10 Siebly SDKs)
     |-- GET /api/hyperliquid/perps | candles | account       ---> @siebly/hyperliquid-api RestClient
     |-- GET /api/analytics/spread | orderbook | hyperliquid/funding
     |        `-- Pure Recharts series transforms (server/analytics.ts)
     |
     +-- EventSource /api/stream/hyperliquid/mids             <--- SSE bridge
     +-- EventSource /api/stream/hyperliquid/l2book/:coin     <--- @siebly/hyperliquid-api WebsocketClient
                                                                   (closes socket on browser disconnect)
```

## What it shows

1. **Live Hyperliquid mid-price `LineChart`** streaming BTC, ETH, SOL, and HYPE mids from `/api/stream/hyperliquid/mids` (the `allMids` WebSocket channel bridged to SSE).
2. **Live Hyperliquid L2 cumulative order book depth `AreaChart`** with bid and ask liquidity curves from `/api/stream/hyperliquid/l2book/:coin` (the `l2Book` WebSocket channel bridged to SSE).
3. **10-exchange live price and spread comparison `BarChart`** across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX.
4. **Hyperliquid perpetuals funding APR and open interest `BarChart`** for the top perps by open interest.
5. **Hyperliquid OHLCV close and volume `ComposedChart`** (Area + Bar) for hourly candles.

Every SSE connection opens its own Hyperliquid WebSocket through the `@siebly/hyperliquid-api` `WebsocketClient` and closes it automatically as soon as the browser disconnects.

## Quick start

Clone the repository, install, build and start (the npm package [recharts-crypto-live](https://www.npmjs.com/package/recharts-crypto-live) ships the same compiled server and dashboard):

```bash
git clone https://github.com/harbourlark/recharts-crypto-live.git
cd recharts-crypto-live
npm install
npm run build
npm start
```

Open `http://127.0.0.1:3090` in your browser.

### CLI options

```bash
node dist/server/index.js --port 3090 --host 127.0.0.1
node dist/server/index.js --port=4000 --host=0.0.0.0
node dist/server/index.js --version
node dist/server/index.js --help
```

Invalid flags or out-of-range ports exit immediately with status code `2`.

### Frontend development

Run the API server with `npm start`, then run `npm run dev` to start Vite with hot reload (it proxies `/api` to port `3090`).

### Unit tests

Runs the zero-network `node:test` suite in `test/analytics.test.mjs`, which covers every pure analytics function, edge cases (empty inputs, unsorted order book levels, a single venue, zero and negative funding), and Express validation and 404 handling. The suite fails if any outbound network connection is attempted:

```bash
npm test
```

### Live mainnet smoke check

Builds the frontend and backend, starts the server on an ephemeral port, and runs 16 live mainnet checks covering the dashboard HTML, cold-to-warm client cache reuse, exchange deduplication and per-venue `timeoutMs` isolation, all 10 exchange prices, REST endpoints, HTTP 400/404 validation guards, the analytics endpoints, and both live SSE streams (no API keys required):

```bash
npm run smoke
```

## HTTP and SSE endpoints

| Method | Endpoint | Description |
| --- | --- | --- |
| `GET` | `/` | Built React 19 + Recharts 3 dashboard |
| `GET` | `/api/health` | Service health, supported exchanges, and `cachedClients` count |
| `GET` | `/api/exchanges` | All 10 exchanges with their Siebly SDK package names |
| `GET` | `/api/prices/:symbol` | Live best bid, best ask, mid price, and spread in bps across all 10 exchanges (supports `?exchanges=hyperliquid,binance&timeoutMs=10000`) |
| `GET` | `/api/orderbook/:exchange/:symbol?depth=10` | Normalised L2 order book for one exchange |
| `GET` | `/api/hyperliquid/perps?coins=BTC,ETH,SOL,HYPE` | Hyperliquid perp mark price, hourly funding, funding APR, and open interest |
| `GET` | `/api/hyperliquid/candles/:coin?interval=1h&limit=48` | Hyperliquid OHLCV candles |
| `GET` | `/api/hyperliquid/account/:address` | Read-only Hyperliquid account summary (invalid addresses return 400) |
| `GET` | `/api/stream/hyperliquid/mids?coins=BTC,ETH,SOL,HYPE` | SSE stream of live Hyperliquid mid prices |
| `GET` | `/api/stream/hyperliquid/l2book/:coin?depth=20` | SSE stream of the live Hyperliquid L2 order book |
| `GET` | `/api/analytics/spread/:symbol` | Cross-exchange spread summary: min, max, and median venue mid, spread in bps, and Recharts `BarChart` rows with `bpsFromMin` (supports `?exchanges=...&timeoutMs=...`) |
| `GET` | `/api/analytics/orderbook/:exchange/:symbol?depth=10` | Order book imbalance: cumulative depth, bid/ask ratio, imbalance, pressure, mid, spread in bps, and a Recharts `AreaChart` depth series |
| `GET` | `/api/analytics/hyperliquid/funding?limit=5` | Top positive and top negative Hyperliquid funding markets by annualised rate, plus a combined diverging Recharts `BarChart` series |

## Analytics and Recharts-ready series

`server/analytics.ts` contains pure functions with no network or I/O. Each one takes data already normalised from the Siebly SDKs and returns numbers plus arrays shaped for Recharts, so you can pass `series` or `rows` straight to a chart's `data` prop:

- **`computeOrderBookImbalance(book, { depth })`** sorts bids descending and asks ascending, sums cumulative depth on each side, and returns `series`: depth points ordered by ascending price with `bidCumulative` on the bid side and `askCumulative` on the ask side (the same keys the dashboard's live depth `AreaChart` uses). It also returns the bid/ask depth ratio, an imbalance between -1 and 1, a `bid-heavy`, `ask-heavy`, or `balanced` pressure label, the mid price, and the spread in bps.
- **`summariseCrossExchangeSpread(snapshot)`** returns the lowest, highest, and median venue mid price, the cross-venue spread in bps, and `rows` sorted from the cheapest to the most expensive venue, each with `bpsFromMin` (distance above the lowest mid) and `bpsFromMedian`, ready for a `BarChart`.
- **`rankHyperliquidFundingExtremes(perps, { limit })`** ranks Hyperliquid perpetual markets by annualised funding rate and returns `topPositive`, `topNegative`, and a combined `series` ordered from the most negative to the most positive rate, with a `direction` field you can use to colour `Bar` cells.

Example requests:

```bash
curl "http://127.0.0.1:3090/api/analytics/spread/BTC?exchanges=hyperliquid,binance,okx"
curl "http://127.0.0.1:3090/api/analytics/orderbook/hyperliquid/ETH?depth=20"
curl "http://127.0.0.1:3090/api/analytics/hyperliquid/funding?limit=5"
```

Invalid exchanges, depths outside 1 to 50, limits outside 1 to 50, or timeouts outside 100 to 60000 ms return HTTP 400 with a JSON error.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `--port <n>`, `PORT` | `3090` | HTTP port for the dashboard and API |
| `--host <ip>`, `HOST` | `127.0.0.1` | Bind address. Use `0.0.0.0` inside Docker or on a server that should accept remote connections |

Command-line flags override environment variables. No other configuration is needed, because every exchange call uses public, read-only endpoints.

## Symbols and Hyperliquid coin names

**Cross-exchange endpoints** (`/api/prices/:symbol`, `/api/analytics/spread/:symbol`, and `/api/orderbook/:exchange/:symbol` on the centralised exchanges) compare the spot market for a base asset: `BASE/USDT` on Binance, Bybit, OKX, Bitget, KuCoin, Gate.io and HTX, and `BASE/USD` on Coinbase and Kraken (Kraken `BTC` maps to `XBT`). You can pass a base asset (`BTC`, `eth`) or a pair (`BTCUSDT`, `BTC/USDT`, `BTC-USDT`, `BTC_USDT`). On Hyperliquid the same endpoints use the perpetual market for that coin, except when you pass a spot pair such as `PURR/USDC`.

**Hyperliquid endpoints** (`/api/hyperliquid/candles/:coin`, `/api/orderbook/hyperliquid/:symbol`, `/api/hyperliquid/perps?coins=`, and both SSE streams) resolve coin names through the [`@siebly/hyperliquid-api`](https://github.com/sieblyio/hyperliquid-api) `nameToCoin()` method, so aliases map to the canonical name Hyperliquid expects:

| You pass | Resolved coin | Market |
| --- | --- | --- |
| `BTC`, `btc` | `BTC` | Perpetual |
| `kPEPE`, `KPEPE`, `kpepe` | `kPEPE` | Perpetual (the `k` prefix means 1000 units) |
| `PURR/USDC` | `PURR/USDC` | Spot |
| `HYPE/USDC`, `@107` | `@107` | Spot (most spot pairs are addressed by `@index`) |
| `xyz:TSLA`, `XYZ:TSLA` | `xyz:TSLA` | HIP-3 perpetual on the `xyz` builder DEX |

URL-encode `/` as `%2F` and `@` as `%40` when you build URLs by hand (`/api/hyperliquid/candles/HYPE%2FUSDC`). Responses report the resolved coin, for example `"coin": "@107"`.

`/api/hyperliquid/perps` and `/api/analytics/hyperliquid/funding` cover the default perpetual DEX and every HIP-3 DEX, and skip delisted markets.

## Candle intervals

`/api/hyperliquid/candles/:coin?interval=` accepts `1m`, `3m`, `5m`, `15m`, `30m`, `1h`, `2h`, `4h`, `8h`, `12h`, `1d`, `3d`, `1w` and `1M` (month). Intervals are case-sensitive. `limit` defaults to 24 and is capped at 500.

## Live streams

- `/api/stream/hyperliquid/mids?coins=BTC,ETH` sends a `mids` event whenever Hyperliquid publishes `allMids`. HIP-3 coins are read from their own DEX feed, so `coins=BTC,xyz:TSLA` streams both. Event keys are canonical coin names (`kPEPE`, `@107`, `xyz:TSLA`).
- `/api/stream/hyperliquid/l2book/:coin?depth=20` sends an `l2book` event for every order book update, with best bid, best ask, spread in bps and up to `depth` levels per side.
- Both streams send `: keepalive` comments every 15 seconds and `X-Accel-Buffering: no`, and accept `maxEvents=N` to close after N events (handy for `curl`).
- Unknown coins are rejected with a JSON HTTP 400 before the stream opens. If the upstream subscription fails, the stream sends an `error` event and closes.

Browser example:

```js
const source = new EventSource('/api/stream/hyperliquid/l2book/kPEPE?depth=20');
source.addEventListener('l2book', (event) => {
  const book = JSON.parse(event.data);
  console.log(book.coin, book.bestBid, book.bestAsk, book.spreadBps);
});
source.addEventListener('error', () => console.warn('stream error'));
```

## Examples (public read-only mainnet endpoints)

Captured from a local server on 27 December 2026. Prices move constantly, so your values will differ.

Cross-exchange ETH prices on four venues:

```bash
curl "http://127.0.0.1:3090/api/prices/ETH?exchanges=hyperliquid,binance,okx,kraken"
```

```json
{
  "symbol": "ETH",
  "tickers": [
    { "exchange": "kraken", "market": "XETHZUSD", "symbol": "ETH", "bestBid": 1597.05, "bestAsk": 1597.06, "midPrice": 1597.055, "spreadBps": 0.063, "latencyMs": 139 },
    { "exchange": "hyperliquid", "market": "ETH-PERP", "symbol": "ETH", "bestBid": 1597.4, "bestAsk": 1597.5, "midPrice": 1597.45, "spreadBps": 0.626, "latencyMs": 1099 },
    { "exchange": "binance", "market": "ETHUSDT", "symbol": "ETH", "bestBid": 1598.27, "bestAsk": 1598.28, "midPrice": 1598.275, "spreadBps": 0.063, "latencyMs": 349 },
    { "exchange": "okx", "market": "ETH-USDT", "symbol": "ETH", "bestBid": 1598.48, "bestAsk": 1598.49, "midPrice": 1598.485, "spreadBps": 0.063, "latencyMs": 238 }
  ],
  "errors": [],
  "bestBidExchange": "okx",
  "bestBidPrice": 1598.48,
  "bestAskExchange": "kraken",
  "bestAskPrice": 1597.06,
  "crossExchangeSpreadBps": 8.954,
  "fetchedAt": "2026-12-27T17:35:21.599Z"
}
```

Hyperliquid order book for `kPEPE`:

```bash
curl "http://127.0.0.1:3090/api/orderbook/hyperliquid/kPEPE?depth=2"
```

```json
{
  "exchange": "hyperliquid",
  "market": "kPEPE-PERP",
  "symbol": "kPEPE",
  "bids": [{ "price": 0.003799, "size": 906858 }, { "price": 0.003798, "size": 5434826 }],
  "asks": [{ "price": 0.0038, "size": 608943 }, { "price": 0.003801, "size": 5149968 }],
  "spreadBps": 2.632,
  "topBidDepthUsd": 24086.62,
  "topAskDepthUsd": 21889.01,
  "latencyMs": 332,
  "timestampMs": 1798392921941
}
```

Hourly candles for the HYPE/USDC spot market:

```bash
curl "http://127.0.0.1:3090/api/hyperliquid/candles/HYPE%2FUSDC?interval=1h&limit=2"
```

```json
{
  "coin": "@107",
  "interval": "1h",
  "count": 2,
  "candles": [
    { "openTime": 1798387200000, "closeTime": 1798390799999, "open": 69.564, "high": 69.788, "low": 69.246, "close": 69.556, "volume": 17005.67, "trades": 1251 },
    { "openTime": 1798390800000, "closeTime": 1798394399999, "open": 69.565, "high": 69.65, "low": 69.495, "close": 69.631, "volume": 3160.42, "trades": 498 }
  ]
}
```

Perpetuals on the default DEX and a HIP-3 DEX:

```bash
curl "http://127.0.0.1:3090/api/hyperliquid/perps?coins=BTC,xyz:TSLA&sort=volume"
```

```json
{
  "count": 2,
  "perps": [
    { "coin": "BTC", "markPrice": 49925, "oraclePrice": 49942.6, "fundingRateHourly": 0.0000125, "fundingAprPercent": 10.95, "openInterestUsd": 2522555267.82, "dayVolumeUsd": 1627468847.02 },
    { "coin": "xyz:TSLA", "markPrice": 392.63, "oraclePrice": 392.65, "fundingRateHourly": 0.00000625, "fundingAprPercent": 5.475, "openInterestUsd": 55700834.23, "dayVolumeUsd": 1275951.64 }
  ]
}
```

Live spot order book over SSE:

```bash
curl -N "http://127.0.0.1:3090/api/stream/hyperliquid/l2book/PURR%2FUSDC?depth=2&maxEvents=1"
```

```text
id: 1
event: l2book
data: {"eventId":1,"coin":"PURR/USDC","bestBid":0.075724,"bestAsk":0.075794,"spreadBps":9.24,"bids":[{"price":0.075724,"size":1000},{"price":0.0756,"size":532}],"asks":[{"price":0.075794,"size":3000},{"price":0.075838,"size":298}],"receivedAt":"2026-12-27T17:35:25.226Z"}
```

Errors are JSON and say what went wrong:

```bash
curl "http://127.0.0.1:3090/api/hyperliquid/candles/BTC?interval=2H"
# 400 {"error":"Validation error","issues":[{"path":"interval","message":"Invalid Hyperliquid candle interval \"2H\". Valid intervals: 1m, 3m, 5m, 15m, 30m, 1h, 2h, 4h, 8h, 12h, 1d, 3d, 1w, 1M"}]}

curl "http://127.0.0.1:3090/api/hyperliquid/candles/NOPECOIN"
# 400 {"error":"Unknown Hyperliquid coin \"NOPECOIN\". Use a perpetual ticker such as BTC or kPEPE, a spot pair such as PURR/USDC or HYPE/USDC, a spot index such as @107, or a HIP-3 coin such as xyz:TSLA."}

curl "http://127.0.0.1:3090/api/orderbook/okx/NOPEXYZ"
# 502 {"error":"Instrument ID does not exist."}
```

## Error responses

| Status | When | Body |
| --- | --- | --- |
| `400` | Invalid symbol characters, unknown exchange, depth, limit or timeout out of range, invalid interval, invalid address, symbol without a base asset, unknown Hyperliquid coin | `{ "error": "Validation error", "issues": [...] }` or `{ "error": "..." }` |
| `404` | Unknown `/api` route | `{ "error": "Not found" }` |
| `502` | An exchange rejected the request (for example an unknown spot pair) or could not be reached | `{ "error": "<exchange message>" }` |

On `/api/prices/:symbol` and `/api/analytics/spread/:symbol`, a venue that fails does not fail the whole request. It is listed in `errors` with a readable message such as `Invalid symbol.` (Binance) or `Not supported symbols` (Bybit), and the other venues are still returned.

## Deployment

- The API and SSE streams need a running Node.js process. Static hosting alone can serve the built dashboard files but not `/api`.
- Bind to `0.0.0.0` with `HOST=0.0.0.0` or `--host 0.0.0.0` when running in a container.
- If you put Nginx in front, SSE responses already include `X-Accel-Buffering: no`. Also disable `proxy_buffering` for `/api/stream/` on proxies that ignore that header, and allow long read timeouts.
- The server shuts down cleanly on `SIGINT` and `SIGTERM`.

## Troubleshooting

- **Dashboard says "Dashboard build not found".** Run `npm run build` so `dist/client` exists.
- **Port already in use.** Start on another port: `npm start -- --port 4000`.
- **Vite dev page shows no data.** Start the API with `npm start` first. `npm run dev` proxies `/api` to port `3090`.
- **A Hyperliquid coin returns HTTP 400.** Check the spelling in the symbols table above. Mixed-case names such as `kPEPE` are accepted in any case, and spot pairs need the quote asset (`HYPE/USDC`).
- **An exchange is missing from the comparison chart.** Look at the `errors` array in `/api/prices/:symbol`. Some assets are not listed on every exchange, and `kPEPE` style Hyperliquid coins usually only trade on Hyperliquid.
- **Streams stay on "connecting" behind a proxy.** Make sure the proxy does not buffer `text/event-stream` responses.
- **Charts stop updating after the laptop sleeps.** The browser reconnects `EventSource` automatically. Reload the page if a panel stays in the error state.

## Powered by all 10 active Siebly SDKs

Every exchange connection uses the leading community maintained open-source Siebly TypeScript SDK rather than hand-rolled REST or WebSocket URLs:

| Exchange | npm package | GitHub |
| --- | --- | --- |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | [`@siebly/kraken-api`](https://www.npmjs.com/package/@siebly/kraken-api) | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | [`@siebly/htx-api`](https://www.npmjs.com/package/@siebly/htx-api) | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

Documentation: [docs.siebly.com](https://docs.siebly.com/) (Hyperliquid guide at [docs.siebly.com/hyperliquid/](https://docs.siebly.com/hyperliquid/)) | Sites: [siebly.io](https://siebly.io) and [siebly.com](https://siebly.com)

## Related React and charting starters

- [chartjs-crypto-live](https://github.com/harbourlark/chartjs-crypto-live) - Live Chart.js v4 order book depth curve and 10-exchange spread dashboard
- [echarts-crypto-live](https://github.com/harbourlark/echarts-crypto-live) - Apache ECharts 5 live candlesticks, L2 depth, and funding dashboard
- [tanstack-crypto-query](https://github.com/harbourlark/tanstack-crypto-query) - TanStack Query v5 query factories and React hooks for 10 crypto exchanges
- [zustand-crypto-market-store](https://github.com/harbourlark/zustand-crypto-market-store) - Zustand v5 store and React hooks with live Hyperliquid WebSocket state

## Security

This dashboard uses public, read-only market data and requires no API keys. If you extend it with authenticated exchange endpoints:

- Store credentials in environment variables or a secrets manager, never in frontend bundles or source control.
- Restrict every exchange API key with a strict IP whitelist and grant only the minimum permissions required for the capabilities you use (leave withdrawal permissions disabled).
- On Hyperliquid, use a dedicated API wallet authorised only for trading rather than exposing your master wallet private key.

See [SECURITY.md](./SECURITY.md) for vulnerability reporting.

## Project layout

- `client/` - React 19 + Recharts 3 frontend built by Vite into `dist/client`
- `server/` - Express 5 TypeScript server, lazy client cache, 10-exchange adapters, pure analytics transforms, and SSE bridges compiled into `dist/server`
- `server/analytics.ts` - pure, zero-network analytics and Recharts series transforms
- `server/smoke.ts` - 16-check live mainnet smoke suite
- `test/analytics.test.mjs` - zero-network `node:test` unit suite (`npm test`)

## License

[MIT](./LICENSE)
