# Changelog

## 0.1.1 - 2026-12-21

- Added lazy per-exchange public Siebly SDK REST client cache (`server/clients.ts`) wired across all 10 active exchanges, exposed via `cachedClients` in `GET /api/health`.
- Added `CrossExchangeSpreadOptions` with per-venue `timeoutMs` isolation and order-preserving exchange deduplication on `fetchCrossExchangeSpread()` and `GET /api/prices/:symbol?exchanges=...&timeoutMs=...`.
- Hardened symbol/coin validation in `server/app.ts` and CLI flag parsing in `server/index.ts` (`--port=`, `--host=`, `--version`, exit code 2 on invalid flags or ports).
- Expanded live mainnet `npm run smoke` from 10 to 12 checks covering cold-to-warm client cache reuse, exchange deduplication, `timeoutMs`, and HTTP 400/404 validation guards.
- Expanded `README.md` with architecture diagram, all 10 active Siebly SDK links, and security guidance, plus added `SECURITY.md`, `CONTRIBUTING.md`, and `CHANGELOG.md`.

## 0.1.0 - 2026-12-20

- Initial release with React 19, Recharts 3, Vite, Express 5, Hyperliquid SSE streams (`allMids` and `l2Book`), and 10-exchange REST adapters.
