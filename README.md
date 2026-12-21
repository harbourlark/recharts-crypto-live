# recharts-crypto-live

[![CI](https://github.com/harbourlark/recharts-crypto-live/actions/workflows/ci.yml/badge.svg)](https://github.com/harbourlark/recharts-crypto-live/actions/workflows/ci.yml)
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

### Live mainnet smoke check

Builds the frontend and backend, starts the server on an ephemeral port, and runs 12 live mainnet checks covering the dashboard HTML, cold-to-warm client cache reuse, exchange deduplication and per-venue `timeoutMs` isolation, all 10 exchange prices, REST endpoints, HTTP 400/404 validation guards, and both live SSE streams (no API keys required):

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

## Powered by all 10 active Siebly SDKs

Every exchange connection uses the official Siebly TypeScript SDK rather than hand-rolled REST or WebSocket URLs:

| Exchange | npm package | GitHub |
| --- | --- | --- |
| Hyperliquid | [`@siebly/hyperliquid-api`](https://www.npmjs.com/package/@siebly/hyperliquid-api) | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) |
| Binance | [`binance`](https://www.npmjs.com/package/binance) | [tiagosiebler/binance](https://github.com/tiagosiebler/binance) |
| Bybit | [`bybit-api`](https://www.npmjs.com/package/bybit-api) | [tiagosiebler/bybit-api](https://github.com/tiagosiebler/bybit-api) |
| OKX | [`okx-api`](https://www.npmjs.com/package/okx-api) | [tiagosiebler/okx-api](https://github.com/tiagosiebler/okx-api) |
| Bitget | [`bitget-api`](https://www.npmjs.com/package/bitget-api) | [tiagosiebler/bitget-api](https://github.com/tiagosiebler/bitget-api) |
| KuCoin | [`kucoin-api`](https://www.npmjs.com/package/kucoin-api) | [tiagosiebler/kucoin-api](https://github.com/tiagosiebler/kucoin-api) |
| Gate.io | [`gateio-api`](https://www.npmjs.com/package/gateio-api) | [tiagosiebler/gateio-api](https://github.com/tiagosiebler/gateio-api) |
| Coinbase | [`coinbase-api`](https://www.npmjs.com/package/coinbase-api) | [tiagosiebler/coinbase-api](https://github.com/tiagosiebler/coinbase-api) |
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
- `server/` - Express 5 TypeScript server, lazy client cache, 10-exchange adapters, and SSE bridges compiled into `dist/server`
- `server/smoke.ts` - 12-check live mainnet smoke suite

## License

[MIT](./LICENSE)
