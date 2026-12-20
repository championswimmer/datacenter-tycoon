/**
 * The one place money is turned into text for the HUDs of both clients.
 *
 * Rule: **the sign goes before the currency symbol** (`-$9,888.79`, never `$-9,888.79`), and an explicit `+` goes there too.
 * `Intl.NumberFormat` currency formatters already do this; the hand-rolled `` `$${n.toLocaleString()}` `` patterns this module
 * replaces did not, which showed up as `$-9,888.79` for a loss.
 */

export interface MoneyFormatOptions {
  /** Prefix non-negative amounts with `+` (net / revenue deltas). */
  showSign?: boolean;
}

function signOf(n: number, body: string, showSign: boolean): string {
  // A value that rounds to zero ("0") carries no minus sign.
  if (n < 0 && body !== "0") return "-";
  return showSign && n >= 0 ? "+" : "";
}

/** `$1.23M` / `$12.3K` / `$950`, with a leading `-` (or `+`) before the `$`. Thresholds apply to the magnitude. */
export function formatMoney(n: number, options: MoneyFormatOptions = {}): string {
  const showSign = options.showSign ?? false;
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${signOf(n, "M", showSign)}$${(abs / 1_000_000).toFixed(2)}M`;
  if (abs >= 1_000) return `${signOf(n, "K", showSign)}$${(abs / 1_000).toFixed(1)}K`;
  const body = abs.toLocaleString();
  return `${signOf(n, body, showSign)}$${body}`;
}

/** The full amount with thousands separators, `$12,345.6` / `-$9,888.79`, never abbreviated. */
export function formatMoneyExact(n: number, options: MoneyFormatOptions = {}): string {
  const body = Math.abs(n).toLocaleString();
  return `${signOf(n, body, options.showSign ?? false)}$${body}`;
}
