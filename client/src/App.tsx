import { useEffect, useMemo, useState, type ReactElement, type ReactNode } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  Candle,
  CrossExchangeSpreadSnapshot,
  HealthPayload,
  HyperliquidPerp,
  L2BookStreamEvent,
  MidPriceEvent,
} from './types';

const COINS = ['BTC', 'ETH', 'SOL', 'HYPE'] as const;
type Coin = (typeof COINS)[number];

const POLL_MS = 15_000;
const MAX_MID_POINTS = 240;

const COLOURS = {
  grid: '#1f2a3d',
  axis: '#8b9bb4',
  line: '#4f9cf9',
  bid: '#22c55e',
  ask: '#ef4444',
  bar: '#8b5cf6',
  volume: '#334155',
  tooltipBg: '#0f1624',
};

const tooltipStyle = {
  backgroundColor: COLOURS.tooltipBg,
  border: '1px solid #1f2a3d',
  borderRadius: 8,
  color: '#e6edf7',
};

interface MidPoint {
  time: string;
  price: number;
}

interface DepthPoint {
  price: number;
  bidCumulative: number | null;
  askCumulative: number | null;
}

type StreamStatus = 'connecting' | 'live' | 'error';

async function getJson<T>(url: string, signal: AbortSignal): Promise<T> {
  const res = await fetch(url, { signal });
  if (!res.ok) {
    throw new Error(url + ' returned HTTP ' + res.status);
  }
  return (await res.json()) as T;
}

function formatPrice(value: number | undefined | null): string {
  if (value === undefined || value === null || !Number.isFinite(value)) return '-';
  if (value >= 1000) return value.toLocaleString('en-GB', { maximumFractionDigits: 2 });
  if (value >= 1) return value.toLocaleString('en-GB', { maximumFractionDigits: 4 });
  // Small prices such as kPEPE (about 0.0038) need significant digits, not fixed decimals.
  return value.toLocaleString('en-GB', { maximumSignificantDigits: 5 });
}

function formatUsdCompact(value: number): string {
  return '$' + Intl.NumberFormat('en-GB', { notation: 'compact', maximumFractionDigits: 1 }).format(value);
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { hour12: false });
}

/** Polls a REST endpoint on an interval and aborts in-flight requests on cleanup. */
function usePolled<T>(url: string, intervalMs: number): { data: T | null; error: string | null } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;

    const load = async () => {
      try {
        const next = await getJson<T>(url, controller.signal);
        if (active) {
          setData(next);
          setError(null);
        }
      } catch (err) {
        if (active && !(err instanceof DOMException && err.name === 'AbortError')) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    };

    void load();
    const timer = window.setInterval(() => void load(), intervalMs);
    return () => {
      active = false;
      window.clearInterval(timer);
      controller.abort();
    };
  }, [url, intervalMs]);

  return { data, error };
}

function buildDepthPoints(book: L2BookStreamEvent | null): DepthPoint[] {
  if (!book) return [];
  const bids = [...book.bids].sort((a, b) => b.price - a.price);
  const asks = [...book.asks].sort((a, b) => a.price - b.price);

  const bidPoints: DepthPoint[] = [];
  let bidCumulative = 0;
  for (const level of bids) {
    bidCumulative += level.size;
    bidPoints.push({ price: level.price, bidCumulative: Number(bidCumulative.toFixed(6)), askCumulative: null });
  }
  // Plot bids from the lowest price up to the best bid.
  bidPoints.reverse();

  const askPoints: DepthPoint[] = [];
  let askCumulative = 0;
  for (const level of asks) {
    askCumulative += level.size;
    askPoints.push({ price: level.price, bidCumulative: null, askCumulative: Number(askCumulative.toFixed(6)) });
  }
  return [...bidPoints, ...askPoints];
}

function Panel(props: { title: string; subtitle: string; wide?: boolean; children: ReactNode }) {
  return (
    <section className={props.wide ? 'panel wide' : 'panel'}>
      <h2>{props.title}</h2>
      <p className="sub">{props.subtitle}</p>
      <ResponsiveContainer width="100%" height={300}>
        {props.children as ReactElement}
      </ResponsiveContainer>
    </section>
  );
}

export function App() {
  const [coin, setCoin] = useState<Coin>('BTC');
  const [symbol, setSymbol] = useState('BTC');
  const [midSeries, setMidSeries] = useState<Record<string, MidPoint[]>>({});
  const [midsStatus, setMidsStatus] = useState<StreamStatus>('connecting');
  const [book, setBook] = useState<L2BookStreamEvent | null>(null);
  const [bookStatus, setBookStatus] = useState<StreamStatus>('connecting');

  const health = usePolled<HealthPayload>('/api/health', 60_000);
  const prices = usePolled<CrossExchangeSpreadSnapshot>('/api/prices/' + encodeURIComponent(symbol), POLL_MS);
  const perps = usePolled<{ perps: HyperliquidPerp[] }>(
    '/api/hyperliquid/perps?sort=openInterest&limit=12',
    POLL_MS,
  );
  const candles = usePolled<{ candles: Candle[] }>(
    '/api/hyperliquid/candles/' + coin + '?interval=1h&limit=48',
    POLL_MS,
  );

  // Live Hyperliquid allMids stream over Server-Sent Events.
  useEffect(() => {
    const source = new EventSource('/api/stream/hyperliquid/mids?coins=' + COINS.join(','));
    setMidsStatus('connecting');
    source.addEventListener('mids', (event: MessageEvent<string>) => {
      const payload = JSON.parse(event.data) as MidPriceEvent;
      const time = formatTime(payload.receivedAt);
      setMidSeries((prev) => {
        const next: Record<string, MidPoint[]> = { ...prev };
        for (const [name, price] of Object.entries(payload.mids)) {
          const series = next[name] ?? [];
          next[name] = [...series, { time, price }].slice(-MAX_MID_POINTS);
        }
        return next;
      });
      setMidsStatus('live');
    });
    source.onerror = () => setMidsStatus('error');
    return () => source.close();
  }, []);

  // Live Hyperliquid L2 order book stream for the selected coin.
  useEffect(() => {
    setBook(null);
    setBookStatus('connecting');
    const source = new EventSource('/api/stream/hyperliquid/l2book/' + coin + '?depth=20');
    source.addEventListener('l2book', (event: MessageEvent<string>) => {
      setBook(JSON.parse(event.data) as L2BookStreamEvent);
      setBookStatus('live');
    });
    source.onerror = () => setBookStatus('error');
    return () => source.close();
  }, [coin]);

  const coinMids = midSeries[coin] ?? [];
  const latestMid = coinMids[coinMids.length - 1]?.price;
  const depthPoints = useMemo(() => buildDepthPoints(book), [book]);

  const priceRows = (prices.data?.tickers ?? []).map((t) => ({
    exchange: t.exchange,
    midPrice: t.midPrice,
    spreadBps: t.spreadBps,
  }));

  const perpRows = (perps.data?.perps ?? []).map((p) => ({
    coin: p.coin,
    fundingAprPercent: p.fundingAprPercent,
    openInterestUsd: p.openInterestUsd,
    markPrice: p.markPrice,
  }));

  const candleRows = (candles.data?.candles ?? []).map((c) => ({
    time: new Date(c.openTime).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', hour12: false }),
    close: c.close,
    volume: c.volume,
  }));

  const statusClass = (status: StreamStatus) => 'dot ' + (status === 'live' ? 'live' : status === 'error' ? 'error' : '');

  return (
    <div className="page">
      <header className="top">
        <div>
          <h1>Recharts Crypto Live</h1>
          <p>
            React 19 + Recharts dashboard streaming Hyperliquid over SSE, with live prices across{' '}
            {health.data?.exchanges.length ?? 10} exchanges via the Siebly TypeScript SDKs.
          </p>
        </div>
        <div className="controls">
          <label htmlFor="coin">Hyperliquid coin</label>
          <select id="coin" value={coin} onChange={(e) => setCoin(e.target.value as Coin)}>
            {COINS.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <label htmlFor="symbol">Comparison symbol</label>
          <input
            id="symbol"
            value={symbol}
            size={8}
            onChange={(e) => setSymbol(e.target.value.replace(/[^A-Za-z0-9/:@#_-]/g, '') || 'BTC')}
          />
        </div>
      </header>

      <div className="stats">
        <div className="stat">
          <div className="label"><span className={statusClass(midsStatus)} />{coin} Hyperliquid mid</div>
          <div className="value">${formatPrice(latestMid)}</div>
        </div>
        <div className="stat">
          <div className="label"><span className={statusClass(bookStatus)} />{coin} best bid / ask</div>
          <div className="value">{formatPrice(book?.bestBid)} / {formatPrice(book?.bestAsk)}</div>
        </div>
        <div className="stat">
          <div className="label">{coin} book spread</div>
          <div className="value">{book?.spreadBps ?? '-'} bps</div>
        </div>
        <div className="stat">
          <div className="label">{prices.data?.symbol ?? symbol} cross-exchange spread</div>
          <div className="value">{prices.data?.crossExchangeSpreadBps ?? '-'} bps</div>
        </div>
        <div className="stat">
          <div className="label">Exchanges reporting</div>
          <div className="value">
            {prices.data ? prices.data.tickers.length + '/10' : '-'}
            {prices.data && prices.data.errors.length > 0 ? ' (' + prices.data.errors.length + ' errors)' : ''}
          </div>
        </div>
      </div>

      <div className="grid">
        <Panel title={coin + ' live mid price (Hyperliquid)'} subtitle="Streamed from /api/stream/hyperliquid/mids (allMids WebSocket bridged to SSE)">
          <LineChart data={coinMids} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={COLOURS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="time" stroke={COLOURS.axis} minTickGap={40} />
            <YAxis stroke={COLOURS.axis} domain={['auto', 'auto']} tickFormatter={(v: number) => formatPrice(v)} width={80} />
            <Tooltip contentStyle={tooltipStyle} />
            <Line type="monotone" dataKey="price" name="Mid" stroke={COLOURS.line} dot={false} isAnimationActive={false} strokeWidth={2} />
          </LineChart>
        </Panel>

        <Panel
          title={coin + ' L2 cumulative depth (Hyperliquid)'}
          subtitle="Streamed from /api/stream/hyperliquid/l2book/:coin, top 20 levels each side"
        >
          <AreaChart data={depthPoints} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={COLOURS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="price" type="number" domain={['dataMin', 'dataMax']} stroke={COLOURS.axis} tickFormatter={(v: number) => formatPrice(v)} />
            <YAxis stroke={COLOURS.axis} width={70} />
            <Tooltip contentStyle={tooltipStyle} labelFormatter={(v) => 'Price ' + formatPrice(Number(v))} />
            <Legend />
            <Area type="stepAfter" dataKey="bidCumulative" name="Bids (cumulative)" stroke={COLOURS.bid} fill={COLOURS.bid} fillOpacity={0.3} connectNulls isAnimationActive={false} />
            <Area type="stepBefore" dataKey="askCumulative" name="Asks (cumulative)" stroke={COLOURS.ask} fill={COLOURS.ask} fillOpacity={0.3} connectNulls isAnimationActive={false} />
          </AreaChart>
        </Panel>

        <Panel
          title={(prices.data?.symbol ?? symbol) + ' price and spread across 10 exchanges'}
          subtitle="Live order book mid prices and venue spread (bps) from /api/prices/:symbol"
          wide
        >
          <BarChart data={priceRows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={COLOURS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="exchange" stroke={COLOURS.axis} />
            <YAxis yAxisId="price" stroke={COLOURS.axis} domain={['auto', 'auto']} tickFormatter={(v: number) => formatPrice(v)} width={80} />
            <YAxis yAxisId="spread" orientation="right" stroke={COLOURS.axis} unit=" bps" width={70} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend />
            <Bar yAxisId="price" dataKey="midPrice" name="Mid price" fill={COLOURS.line} isAnimationActive={false} />
            <Bar yAxisId="spread" dataKey="spreadBps" name="Spread (bps)" fill={COLOURS.bar} isAnimationActive={false} />
          </BarChart>
        </Panel>

        <Panel title="Hyperliquid perpetuals: funding APR and open interest" subtitle="Top 12 perps by open interest from /api/hyperliquid/perps">
          <BarChart data={perpRows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <CartesianGrid stroke={COLOURS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="coin" stroke={COLOURS.axis} interval={0} angle={-35} textAnchor="end" height={50} />
            <YAxis yAxisId="apr" stroke={COLOURS.axis} unit="%" width={60} />
            <YAxis yAxisId="oi" orientation="right" stroke={COLOURS.axis} tickFormatter={formatUsdCompact} width={70} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend />
            <Bar yAxisId="oi" dataKey="openInterestUsd" name="Open interest (USD)" fill={COLOURS.volume} isAnimationActive={false} />
            <Bar yAxisId="apr" dataKey="fundingAprPercent" name="Funding APR %" isAnimationActive={false}>
              {perpRows.map((row) => (
                <Cell key={row.coin} fill={row.fundingAprPercent >= 0 ? COLOURS.bid : COLOURS.ask} />
              ))}
            </Bar>
          </BarChart>
        </Panel>

        <Panel title={coin + ' OHLCV close and volume (Hyperliquid, 1h)'} subtitle="Last 48 hourly bars from /api/hyperliquid/candles/:coin">
          <ComposedChart data={candleRows} margin={{ top: 8, right: 16, bottom: 4, left: 8 }}>
            <defs>
              <linearGradient id="closeFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor={COLOURS.line} stopOpacity={0.6} />
                <stop offset="95%" stopColor={COLOURS.line} stopOpacity={0.05} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={COLOURS.grid} strokeDasharray="3 3" />
            <XAxis dataKey="time" stroke={COLOURS.axis} minTickGap={30} />
            <YAxis yAxisId="close" stroke={COLOURS.axis} domain={['auto', 'auto']} tickFormatter={(v: number) => formatPrice(v)} width={80} />
            <YAxis yAxisId="volume" orientation="right" stroke={COLOURS.axis} tickFormatter={formatUsdCompact} width={60} />
            <Tooltip contentStyle={tooltipStyle} />
            <Legend />
            <Bar yAxisId="volume" dataKey="volume" name="Volume" fill={COLOURS.bar} fillOpacity={0.5} isAnimationActive={false} />
            <Area yAxisId="close" type="monotone" dataKey="close" name="Close" stroke={COLOURS.line} fill="url(#closeFill)" isAnimationActive={false} />
          </ComposedChart>
        </Panel>
      </div>

      <footer className="bottom">
        Market data is fetched server-side through the Siebly TypeScript SDKs:{' '}
        <a href="https://docs.siebly.com/hyperliquid/">Hyperliquid docs</a>, <a href="https://docs.siebly.com/">docs.siebly.com</a>,{' '}
        <a href="https://siebly.io">siebly.io</a> and <a href="https://siebly.com">siebly.com</a>. No API keys are used or needed.
      </footer>
    </div>
  );
}
