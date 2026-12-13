// The chart as an MCP server: POST /mcp speaks the Model Context Protocol (Streamable HTTP, no session),
// so an AI client such as Claude or Cursor can add this address and ask about any market.
//
// It is a thin wrapper: every tool calls the same functions as /agent, /symbols and /news. No chart
// logic lives here, and it has no dependencies; the protocol is a few JSON-RPC messages.
const PROTOCOL = '2025-06-18';
const SUPPORTED = ['2025-06-18', '2025-03-26', '2024-11-05'];

export interface McpSources {
  /** The /agent answer for these query parameters. */
  chart(params: Record<string, string>): Promise<{ status: number; body: unknown }>;
  symbols(): unknown;
  headlines(symbol: string): Promise<unknown>;
}

const str = (description: string, extra: object = {}) => ({ type: 'string', description, ...extra });
export const TOOLS = [
  {
    name: 'read_chart',
    title: 'Read a price chart',
    description:
      'What a person would read off the live chart for one market: price, change, high, low, average, trend, ' +
      'moving averages, Bollinger bands, RSI, missing-data gaps, recent headlines, and one plain sentence. ' +
      'Says honestly when prices are old (market closed) and lists gaps instead of filling them.',
    inputSchema: {
      type: 'object',
      properties: {
        symbol: str('Market symbol, e.g. BTC/USD, EUR/USD, AAPL. Call list_symbols for the full list.'),
        timeframe: str('Candle size. Default 1m.', { enum: ['1m', '5m', '15m', '1h', '4h', '1d', '1w'] }),
        candles: { type: 'integer', description: 'How many candles to read, newest last. Default 120.', minimum: 2, maximum: 5000 },
        since: { type: 'integer', description: 'Optional time in milliseconds. Adds "since here" numbers: the move from that moment to the newest price.' },
      },
      required: ['symbol'],
    },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
  {
    name: 'list_symbols',
    title: 'List markets',
    description: 'The markets this server can chart, with their kind (crypto, forex, metal, stock, etf) and whether they trade all week.',
    inputSchema: { type: 'object', properties: {} },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'get_headlines',
    title: 'Recent headlines',
    description: 'Recent news headlines for one market, newest first, with the publisher\'s own timestamps (milliseconds). Pass a headline time as `since` to read_chart to see the move after that story.',
    inputSchema: { type: 'object', properties: { symbol: str('Market symbol, e.g. BTC/USD.') }, required: ['symbol'] },
    annotations: { readOnlyHint: true, openWorldHint: true },
  },
];

type Msg = { jsonrpc?: string; id?: unknown; method?: string; params?: Record<string, unknown> };
const ok = (id: unknown, result: unknown) => ({ jsonrpc: '2.0', id, result });
const fail = (id: unknown, code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } });
const text = (value: unknown, isError = false) => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  ...(isError ? { isError: true } : {}),
});

async function call(name: unknown, args: Record<string, unknown>, src: McpSources): Promise<unknown> {
  if (name === 'list_symbols') return text(src.symbols());
  if (name === 'get_headlines') {
    if (typeof args.symbol !== 'string') return text('"symbol" is required.', true);
    return text(await src.headlines(args.symbol));
  }
  if (name === 'read_chart') {
    if (typeof args.symbol !== 'string') return text('"symbol" is required.', true);
    const params: Record<string, string> = { symbol: args.symbol };
    for (const k of ['timeframe', 'candles', 'since']) if (args[k] != null) params[k] = String(args[k]);
    const r = await src.chart(params);
    return text(r.body, r.status !== 200);
  }
  return null;
}

/** One JSON-RPC message in, one answer out (or null for a notification, which gets no answer). */
export async function handle(m: Msg, src: McpSources): Promise<unknown | null> {
  if (!m || m.jsonrpc !== '2.0' || typeof m.method !== 'string') return fail(m?.id, -32600, 'Not a JSON-RPC 2.0 request');
  if (m.id === undefined) return null;
  switch (m.method) {
    case 'initialize': {
      const asked = m.params?.protocolVersion;
      return ok(m.id, {
        protocolVersion: typeof asked === 'string' && SUPPORTED.includes(asked) ? asked : PROTOCOL,
        capabilities: { tools: {} },
        serverInfo: { name: 'eleven-eleven', title: 'Eleven Eleven charts', version: '0.1.0' },
        instructions: 'Live market charts as data. Call list_symbols, then read_chart. Prices come from Twelve Data; gaps and stale prices are reported, never filled in.',
      });
    }
    case 'ping': return ok(m.id, {});
    case 'tools/list': return ok(m.id, { tools: TOOLS });
    case 'tools/call': {
      try {
        const out = await call(m.params?.name, (m.params?.arguments ?? {}) as Record<string, unknown>, src);
        return out ? ok(m.id, out) : fail(m.id, -32602, `Unknown tool: ${String(m.params?.name)}`);
      } catch {
        return ok(m.id, text('The price source did not answer. Try again.', true));
      }
    }
    default: return fail(m.id, -32601, `Method not found: ${m.method}`);
  }
}

/** The HTTP side: a POST carries one message or a batch; the answer is plain JSON. */
export async function mcp(body: unknown, src: McpSources): Promise<{ status: number; body?: unknown }> {
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m as Msg, src)))).filter((r) => r !== null);
    return out.length ? { status: 200, body: out } : { status: 202 };
  }
  const out = await handle(body as Msg, src);
  return out === null ? { status: 202 } : { status: 200, body: out };
}
