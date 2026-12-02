// Input rules shared by the quote form (as HTML patterns) and the server.

// A dollar amount: whole dollars with optional cents (one or two digits), and
// optional thousands commas and dollar sign. e.g. 1299, 1299.5, $1,299.50
// (HTML pattern attributes are matched against the whole value.)
export const PRICE_PATTERN = String.raw`\$?(\d{1,3}(,\d{3})+|\d+)(\.\d{1,2})?`;
const PRICE_RE = new RegExp(`^${PRICE_PATTERN}$`);

// Parses a price to cents, working on the text so nothing is lost to
// floating-point rounding. Returns null if it isn't a valid amount above zero.
export function parsePriceCents(value: string): number | null {
    const trimmed = value.trim();
    if (!PRICE_RE.test(trimmed)) return null;
    const [dollars, cents = ""] = trimmed.replace("$", "").replaceAll(",", "").split(".");
    const total = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
    return Number.isSafeInteger(total) && total > 0 ? total : null;
}

// A price breakdown line: a dollar amount as above, or a negative one for a
// discount, e.g. -150 or -$150.00.
export const AMOUNT_PATTERN = String.raw`-?${PRICE_PATTERN}`;
const AMOUNT_RE = new RegExp(`^${AMOUNT_PATTERN}$`);

// An amount as typed or pasted, without what copying from a booking page
// can bring along: spaces (including non-breaking and zero-width ones),
// full-width digits, and a typographic minus or dash for "-".
export function normalizeAmount(value: string): string {
    return value
        .normalize("NFKC")
        .replace(/[\s\u200b-\u200d\ufeff]/g, "")
        .replace(/^[\u2010-\u2015\u2212]/, "-");
}

// Parses a breakdown amount to cents (zero and negatives allowed), or null.
export function parseAmountCents(value: string): number | null {
    const trimmed = normalizeAmount(value);
    if (!AMOUNT_RE.test(trimmed)) return null;
    const negative = trimmed.startsWith("-");
    const [dollars, cents = ""] = trimmed.replace(/^-/, "").replace("$", "").replaceAll(",", "").split(".");
    const total = Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
    if (!Number.isSafeInteger(total)) return null;
    return negative ? -total : total;
}

// ClientBase profile numbers: exactly six digits.
export const PROFILE_NUM_PATTERN = String.raw`\d{6}`;
export const isProfileNum = (value: string) => /^\d{6}$/.test(value);
