import { readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.js';

function readVersion(): string {
  try {
    const here = path.dirname(fileURLToPath(import.meta.url));
    const pkgPath = path.resolve(here, '../../package.json');
    const raw = JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown };
    return typeof raw.version === 'string' ? raw.version : '0.1.1';
  } catch {
    return '0.1.1';
  }
}

function parsePort(raw: string, source: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    console.error(`Invalid port from ${source}: "${raw}". Expected an integer between 1 and 65535.`);
    process.exit(2);
  }
  return parsed;
}

const HELP_TEXT = [
  'Usage: recharts-crypto-live [options]',
  '',
  'Serve the React 19 + Recharts live crypto dashboard and its REST and SSE API.',
  'No API keys required.',
  '',
  'Options:',
  '  --port <n>, --port=<n>    HTTP port to listen on (default: 3090, or PORT env)',
  '  --host <ip>, --host=<ip>  Bind host (default: 127.0.0.1, or HOST env)',
  '  -v, --version             Print version and exit',
  '  -h, --help                Show this help message',
  '',
].join('\n');

let port = process.env['PORT'] ? parsePort(process.env['PORT'], 'PORT') : 3090;
let host = process.env['HOST'] ?? '127.0.0.1';

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  if (!arg) continue;

  if (arg === '--help' || arg === '-h') {
    console.log(HELP_TEXT);
    process.exit(0);
  } else if (arg === '--version' || arg === '-v') {
    console.log(readVersion());
    process.exit(0);
  } else if (arg === '--port') {
    const next = argv[i + 1];
    if (!next) {
      console.error('Missing value for --port.');
      process.exit(2);
    }
    port = parsePort(next, '--port');
    i += 1;
  } else if (arg.startsWith('--port=')) {
    port = parsePort(arg.slice('--port='.length), '--port');
  } else if (arg === '--host') {
    const next = argv[i + 1];
    if (!next) {
      console.error('Missing value for --host.');
      process.exit(2);
    }
    host = next;
    i += 1;
  } else if (arg.startsWith('--host=')) {
    const val = arg.slice('--host='.length);
    if (!val) {
      console.error('Missing value for --host.');
      process.exit(2);
    }
    host = val;
  } else {
    console.error(`Unknown option: ${arg}. Run with --help for usage.`);
    process.exit(2);
  }
}

const server = createApp().listen(port, host, () => {
  const address = server.address() as AddressInfo;
  console.log('recharts-crypto-live dashboard on http://' + host + ':' + address.port);
});

let shuttingDown = false;
function shutdown(signal: string): void {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('Received ' + signal + ', shutting down...');
  server.closeAllConnections();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
