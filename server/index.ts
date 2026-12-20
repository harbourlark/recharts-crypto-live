import type { AddressInfo } from 'node:net';
import { createApp } from './app.js';

let port = Number.parseInt(process.env['PORT'] ?? '3090', 10) || 3090;
let host = process.env['HOST'] ?? '127.0.0.1';

const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 1) {
  const arg = argv[i];
  const next = argv[i + 1];
  if (arg === '--port' && next) {
    port = Number.parseInt(next, 10) || port;
    i += 1;
  } else if (arg === '--host' && next) {
    host = next;
    i += 1;
  } else if (arg === '--help' || arg === '-h') {
    console.log(
      [
        'Usage: recharts-crypto-live [options]',
        '',
        'Serve the React 19 + Recharts live crypto dashboard and its REST and SSE API.',
        'No API keys required.',
        '',
        'Options:',
        '  --port <n>    HTTP port to listen on (default: 3090, or PORT env)',
        '  --host <ip>   Bind host (default: 127.0.0.1, or HOST env)',
        '  -h, --help    Show this help message',
        '',
      ].join('\n'),
    );
    process.exit(0);
  }
}

const server = createApp().listen(port, host, () => {
  const address = server.address() as AddressInfo;
  console.log('recharts-crypto-live dashboard on http://' + host + ':' + address.port);
});

function shutdown(signal: string): void {
  console.log('Received ' + signal + ', shutting down...');
  server.closeAllConnections();
  server.close(() => {
    process.exit(0);
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
