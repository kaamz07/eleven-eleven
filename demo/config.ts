// Where the demo gets its prices. This is the public address of the relay in `feed/`.
// The Twelve Data key lives on the relay, never here.
export const RELAY_URL = 'https://eleven-eleven-feed.mohamedkamil2000.workers.dev';

export type Kind = 'crypto' | 'forex' | 'metal' | 'stock' | 'etf';
export interface Market {
  symbol: string;
  name: string;
  kind: Kind;
  /** Trades around the clock, weekends included. The others shut overnight or at weekends. */
  always: boolean;
  /** Decimal places a price is shown with, everywhere on the page. */
  decimals: number;
}

// The same list the relay serves at /symbols, kept here so the picker opens without waiting for the network.
export const MARKETS: Market[] = [
  { symbol: 'BTC/USD', name: 'Bitcoin', kind: 'crypto', always: true, decimals: 2 },
  { symbol: 'ETH/USD', name: 'Ethereum', kind: 'crypto', always: true, decimals: 2 },
  { symbol: 'SOL/USD', name: 'Solana', kind: 'crypto', always: true, decimals: 2 },
  { symbol: 'XRP/USD', name: 'XRP', kind: 'crypto', always: true, decimals: 4 },
  { symbol: 'DOGE/USD', name: 'Dogecoin', kind: 'crypto', always: true, decimals: 5 },
  { symbol: 'BNB/USD', name: 'BNB', kind: 'crypto', always: true, decimals: 2 },
  { symbol: 'EUR/USD', name: 'Euro / US dollar', kind: 'forex', always: false, decimals: 5 },
  { symbol: 'GBP/USD', name: 'British pound / US dollar', kind: 'forex', always: false, decimals: 5 },
  { symbol: 'USD/JPY', name: 'US dollar / Japanese yen', kind: 'forex', always: false, decimals: 3 },
  { symbol: 'XAU/USD', name: 'Gold', kind: 'metal', always: false, decimals: 2 },
  { symbol: 'AAPL', name: 'Apple', kind: 'stock', always: false, decimals: 2 },
  { symbol: 'NVDA', name: 'Nvidia', kind: 'stock', always: false, decimals: 2 },
  { symbol: 'TSLA', name: 'Tesla', kind: 'stock', always: false, decimals: 2 },
  { symbol: 'MSFT', name: 'Microsoft', kind: 'stock', always: false, decimals: 2 },
  { symbol: 'SPY', name: 'S&P 500 ETF', kind: 'etf', always: false, decimals: 2 },
  { symbol: 'QQQ', name: 'Nasdaq 100 ETF', kind: 'etf', always: false, decimals: 2 },
];
export const KIND_NAME: Record<Kind, string> = { crypto: 'Crypto', forex: 'Currencies', metal: 'Metals', stock: 'Stocks', etf: 'Funds' };
export const DEFAULT_SYMBOL = 'BTC/USD';
