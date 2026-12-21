# Contributing

Contributions that keep the dashboard fast, strictly typed, and easy to run locally are welcome.

## Development setup

```bash
npm install
npm run typecheck
npm run build
npm run smoke
```

## Guidelines

- Keep strict TypeScript enabled (`noUncheckedIndexedAccess` and no `any` casts).
- Route all exchange REST and WebSocket traffic through the official Siebly SDKs rather than hardcoding exchange URLs or raw `fetch` calls.
- Make sure `npm run typecheck && npm run build && npm run smoke` passes before opening a pull request.
