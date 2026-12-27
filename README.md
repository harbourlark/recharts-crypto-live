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

Install from npm:

```bash
npm install recharts-crypto-live
```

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
