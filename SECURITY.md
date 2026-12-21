# Security Policy

## Scope

`recharts-crypto-live` reads public market data across 10 crypto exchanges and requires no API keys out of the box.

If you extend the Express server to call authenticated endpoints on any exchange:

- Keep all API keys and secrets strictly on the server (never pass them into Vite `VITE_*` variables or browser code).
- Apply strict IP whitelists to every exchange API key.
- Grant only the minimum permissions needed for your use case, and never enable withdrawal permissions on trading or dashboard keys.
- On Hyperliquid, generate a dedicated API wallet authorised only for trading instead of using your master wallet private key.

## Reporting a vulnerability

Please report security issues by opening a private security advisory on GitHub or an issue with minimal reproduction details (without including live credentials or private keys).
