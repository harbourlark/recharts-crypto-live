# Changelog

## Unreleased

- Hyperliquid coin names are resolved through the `@siebly/hyperliquid-api` `nameToCoin()` method on candles, order books, perpetuals and both SSE streams. Lower-case tickers (`kpepe`), `kPEPE`, spot pairs (`PURR/USDC`, `HYPE/USDC`, `@107`) and HIP-3 coins (`xyz:TSLA`) now load instead of being rejected with HTTP 400, upper-cased, or silently mapped to a perpetual (`PURR/USDC` previously returned the PURR perpetual book).
- Unknown Hyperliquid coins return HTTP 400 with a message listing the accepted name formats, including on the SSE streams, which previously opened and never sent an event.
- The mids SSE stream subscribes to each HIP-3 DEX feed, so `coins=xyz:TSLA` streams prices.
- `/api/hyperliquid/perps` and `/api/analytics/hyperliquid/funding` include HIP-3 perpetuals and exclude delisted markets.
- Exchange errors are readable: plain error objects no longer show as `[object Object]` or `Internal server error`, and Bybit and KuCoin unknown symbols no longer raise `rows is not iterable` or `Cannot read properties of null`. Single-exchange failures return HTTP 502 with the exchange message.
- Invalid candle intervals return HTTP 400 listing the valid intervals. Symbols without a base asset, such as `USD`, return HTTP 400 instead of querying every exchange with an empty symbol.
- Candle responses report the resolved coin (for example `kPEPE` or `@107`).
- Dashboard: the comparison symbol input keeps `/`, `:`, `@` and mixed case, and small prices such as kPEPE show significant digits.
- README: configuration, symbols and Hyperliquid coin names, candle intervals, live streams, captured examples from public read-only mainnet endpoints, error responses, deployment and troubleshooting. llms.txt: configuration, endpoints, symbols, examples and troubleshooting.

## 0.2.0 - 2026-12-21

- Added `server/analytics.ts`, a pure, zero-network analytics module with Recharts-ready series transforms:
  - `computeOrderBookImbalance()` sorts levels defensively and returns top-N cumulative bid and ask depth, a Recharts `AreaChart` depth series (`bidCumulative` / `askCumulative`), bid/ask depth ratio, imbalance in [-1, 1], pressure label, mid price, and spread in bps.
  - `summariseCrossExchangeSpread()` returns min, max, and median venue mid prices, the cross-venue spread in bps, and Recharts `BarChart` rows with `bpsFromMin` and `bpsFromMedian`.
  - `rankHyperliquidFundingExtremes()` ranks Hyperliquid perpetual markets by annualised funding into top positive and top negative extremes, plus a combined diverging `BarChart` series.
- Added three Express 5 analytics endpoints with Zod validation, backed by the existing lazy Siebly SDK client cache: `GET /api/analytics/spread/:symbol`, `GET /api/analytics/orderbook/:exchange/:symbol`, and `GET /api/analytics/hyperliquid/funding`.
- Added a zero-network `node:test` unit suite (`test/analytics.test.mjs`) covering all pure analytics functions, edge cases, and endpoint validation, runnable with `npm test`, and added `npm test` to CI on Node.js 20 and 22.
- Extended the live mainnet `npm run smoke` suite from 12 to 16 checks, covering the three analytics endpoints and their HTTP 400/404 validation guards.

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly SDK REST client cache (`server/clients.ts`) wired across all 10 active exchanges, exposed via `cachedClients` in `GET /api/health`.
- Added `CrossExchangeSpreadOptions` with per-venue `timeoutMs` isolation and order-preserving exchange deduplication on `fetchCrossExchangeSpread()` and `GET /api/prices/:symbol?exchanges=...&timeoutMs=...`.
- Hardened symbol/coin validation in `server/app.ts` and CLI flag parsing in `server/index.ts` (`--port=`, `--host=`, `--version`, exit code 2 on invalid flags or ports).
- Expanded live mainnet `npm run smoke` from 10 to 12 checks covering cold-to-warm client cache reuse, exchange deduplication, `timeoutMs`, and HTTP 400/404 validation guards.
- Expanded `README.md` with architecture diagram, all 10 active Siebly SDK links, and security guidance, plus added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 - 2026-12-20

- Initial release with React 19, Recharts 3, Vite, Express 5, Hyperliquid SSE streams (`allMids` and `l2Book`), and 10-exchange REST adapters.
