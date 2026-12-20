# recharts-crypto-live

Dark-mode live crypto market dashboard built with **React 19**, **Recharts 3**, **Vite**, and **strict TypeScript** (including noUncheckedIndexedAccess). A small Node.js **Express 5** server serves the built Vite app, exposes REST endpoints, and bridges live Hyperliquid WebSocket streams to the browser over Server-Sent Events (SSE).

Runs locally on Node.js 20+ with no API keys required.

## What it shows

1. **Live Hyperliquid mid-price LineChart** streaming BTC, ETH, SOL, and HYPE mids from /api/stream/hyperliquid/mids (the allMids WebSocket channel bridged to SSE).
2. **Live Hyperliquid L2 cumulative order book depth AreaChart** with bid and ask liquidity curves from /api/stream/hyperliquid/l2book/:coin (the l2Book WebSocket channel bridged to SSE).
3. **10-exchange live price and spread comparison BarChart** across Hyperliquid, Binance, Bybit, OKX, Bitget, KuCoin, Gate.io, Coinbase, Kraken, and HTX.
4. **Hyperliquid perpetuals funding APR and open interest BarChart** for the top perps by open interest.
5. **Hyperliquid OHLCV close and volume ComposedChart** (Area + Bar) for hourly candles.

Every SSE connection opens its own Hyperliquid WebSocket through the @siebly/hyperliquid-api WebsocketClient and closes it automatically as soon as the browser disconnects.

## Quick start

```bash
git clone https://github.com/harbourlark/recharts-crypto-live.git
cd recharts-crypto-live
npm install
npm run build
npm start
```

Open http://127.0.0.1:3090 in your browser.

### CLI options

```bash
node dist/server/index.js --port 3090 --host 127.0.0.1
```

### Frontend development

Run the API server with npm start, then run npm run dev to start Vite with hot reload (it proxies /api to port 3090).

### Live mainnet smoke check

Builds the frontend and backend, starts the server on an ephemeral port, and runs 10 live mainnet checks covering the dashboard HTML, all REST endpoints, all 10 exchange prices, and both live SSE streams (no API keys required):

```bash
npm run smoke
```

## HTTP & SSE endpoints

- GET / - the built React + Recharts dashboard
- GET /api/health - service health and the list of supported exchanges
- GET /api/exchanges - all 10 exchanges with their Siebly SDK package names
- GET /api/prices/:symbol - live best bid, best ask, mid price, and spread in bps across all 10 exchanges, plus min, max, and cross-exchange spread
- GET /api/orderbook/:exchange/:symbol?depth=10 - normalised L2 order book for one exchange
- GET /api/hyperliquid/perps?coins=BTC,ETH,SOL,HYPE - Hyperliquid perp mark price, hourly funding, funding APR, and open interest
- GET /api/hyperliquid/candles/:coin?interval=1h&limit=48 - Hyperliquid OHLCV candles
- GET /api/hyperliquid/account/:address - read-only Hyperliquid account summary (invalid addresses return 400)
- GET /api/stream/hyperliquid/mids?coins=BTC,ETH,SOL,HYPE - SSE stream of live Hyperliquid mid prices
- GET /api/stream/hyperliquid/l2book/:coin?depth=20 - SSE stream of the live Hyperliquid L2 order book

## Project layout

- client/ - React 19 + Recharts frontend built by Vite into dist/client
- server/ - Express 5 TypeScript server, 10-exchange adapters, and SSE bridges compiled into dist/server
- server/smoke.ts - live mainnet smoke check

## Exchange SDKs used

All exchange REST and WebSocket connections are handled server-side by the typed TypeScript SDKs from [Siebly](https://siebly.io) ([siebly.com](https://siebly.com) | [docs.siebly.com](https://docs.siebly.com/)):

| Exchange | Package | GitHub |
| --- | --- | --- |
| Hyperliquid | @siebly/hyperliquid-api | [sieblyio/hyperliquid-api](https://github.com/sieblyio/hyperliquid-api) ([docs](https://docs.siebly.com/hyperliquid/)) |
| Binance | binance | [sieblyio/binance](https://github.com/sieblyio/binance) |
| Bybit | bybit-api | [sieblyio/bybit-api](https://github.com/sieblyio/bybit-api) |
| OKX | okx-api | [sieblyio/okx-api](https://github.com/sieblyio/okx-api) |
| Bitget | bitget-api | [sieblyio/bitget-api](https://github.com/sieblyio/bitget-api) |
| KuCoin | kucoin-api | [sieblyio/kucoin-api](https://github.com/sieblyio/kucoin-api) |
| Gate.io | gateio-api | [sieblyio/gateio-api](https://github.com/sieblyio/gateio-api) |
| Coinbase | coinbase-api | [sieblyio/coinbase-api](https://github.com/sieblyio/coinbase-api) |
| Kraken | @siebly/kraken-api | [sieblyio/kraken-api](https://github.com/sieblyio/kraken-api) |
| HTX | @siebly/htx-api | [sieblyio/htx-api](https://github.com/sieblyio/htx-api) |

## API key security note

This dashboard uses public market data endpoints only and does not require API keys. If you extend the server with private account or trading endpoints, keep API keys on the server only and never put them in browser bundles or frontend environment variables exposed by Vite. Always configure strict IP whitelists on your exchange API keys, grant only the minimum permissions required for your use case, and use dedicated API/agent wallets for Hyperliquid rather than your main wallet key.

## Licence

MIT
