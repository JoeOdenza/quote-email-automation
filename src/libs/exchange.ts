// Converting a price breakdown line charged in the other currency into the
// quote's own. A quote has one currency, so its total is one amount the guest
// can pay; a line charged in the other one (a USD hotel on a CAD quote) is
// converted at the quote's rate, and the email shows the original amount and
// the rate beside it. No server imports, so the form can use it too.

import type { Currency } from "./tiers";

// What new quotes start with until it's changed in Settings (app_setting's
// usdToCad), as "1 USD = 1.30 CAD".
export const DEFAULT_USD_TO_CAD = 1.3;

// A rate as typed: a plain number with up to four decimals, e.g. 1.3 or 1.3725.
export const RATE_PATTERN = String.raw`\d+(\.\d{1,4})?`;
const RATE_RE = new RegExp(`^${RATE_PATTERN}$`);

// The CAD for one USD, or null if it isn't a believable rate. The range only
// catches typos (e.g. 13 for 1.3, or 130).
export function parseRate(value: string): number | null {
    const trimmed = value.trim();
    if (!RATE_RE.test(trimmed)) return null;
    const rate = Number(trimmed);
    return rate >= 0.5 && rate <= 3 ? rate : null;
}

// "1.30": how rates are shown.
export const formatRate = (rate: number) => rate.toFixed(Math.max(2, (String(rate).split(".")[1] ?? "").length));

// An amount in cents converted between USD and CAD at `usdToCad`, rounded to
// the nearest cent. The same currency comes back unchanged.
export function convertCents(cents: number, from: Currency, to: Currency, usdToCad: number): number {
    if (from === to) return cents;
    return Math.round(from === "USD" ? cents * usdToCad : cents / usdToCad);
}
