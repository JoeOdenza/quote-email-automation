// A tier's fields while the agent is filling in the quote form. Plain data
// with no server imports, so the form (in the browser) can use it.

import { convertCents } from "./exchange";
import { parseAmountCents } from "./validation";
import { currencies, legKinds, legPriceLabels, quoteTypes, type Currency, type QuoteType } from "./tiers";
import type { LegKind } from "./types";

// A breakdown line; its currency is usually the quote's, or the other one
// for a charge converted at the quote's rate.
export type LineDraft = { id: number; label: string; amount: string; currency: Currency };
export type LegDraft = {
    id: number;
    kind: LegKind;
    title: string;
    start: string;
    end: string;
    details: string;
    // What this part costs; they add up to its subtotal.
    lines: LineDraft[];
    // Its price is part of another part's, e.g. the flight home of a
    // round-trip fare: it then has no price of its own (its lines are kept,
    // unused, in case it's unticked).
    included: boolean;
};
export type TierDraft = {
    title: string;
    currency: Currency;
    legs: LegDraft[];
    // Charges not tied to one part, e.g. travel insurance or a discount.
    lines: LineDraft[];
    // 1 USD in CAD, as typed, for lines in the other currency. "" means the
    // rate set in Settings.
    rate: string;
    // What Claude said it left blank or wasn't sure of, shown above the tier.
    note: string;
};

// The shape Claude's fill comes back in (libs/claude.ts's TierFill).
export type TierFillData = {
    title: string;
    currency: string;
    legs: {
        kind: LegKind;
        title: string;
        startDate: string;
        endDate: string;
        details: string;
        priceLines: { label: string; amount: string; currency: string }[];
        priceIncluded: boolean;
    }[];
    // Charges not tied to one part.
    priceLines: { label: string; amount: string; currency: string }[];
    note: string;
};

const isCurrency = (value: unknown): value is Currency => (currencies as readonly unknown[]).includes(value);

// React keys for legs and lines, which are added, removed and replaced.
let nextId = 1;
const newId = () => nextId++;

export const emptyLine = (currency: Currency, label = ""): LineDraft => ({ id: newId(), label, amount: "", currency });
// The price lines a part of this kind starts with (e.g. a hotel's
// "Accommodation" and "Taxes & fees"), to be filled in.
export const defaultLines = (kind: LegKind, currency: Currency): LineDraft[] =>
    legPriceLabels[kind].map((label) => emptyLine(currency, label));
export const emptyLeg = (currency: Currency, kind: LegKind = "hotel"): LegDraft => ({
    id: newId(),
    kind,
    title: "",
    start: "",
    end: "",
    details: "",
    lines: defaultLines(kind, currency),
    included: false,
});

export function emptyTier(): TierDraft {
    return { title: "", currency: "USD", legs: [emptyLeg("USD")], lines: [], rate: "", note: "" };
}

const copyLines = (lines: LineDraft[]): LineDraft[] => lines.map((line) => ({ ...line, id: newId() }));

// "Copy from Base" in ① Trip: Base's title and parts, keeping this tier's
// own prices for the parts it already had (by position); a part it didn't
// have starts with the usual lines.
export function copyTrip(base: TierDraft, draft: TierDraft): Pick<TierDraft, "title" | "legs"> {
    return {
        title: base.title,
        legs: base.legs.map((leg, i) => {
            const own = draft.legs[i];
            return {
                ...leg,
                id: newId(),
                lines: own ? own.lines : defaultLines(leg.kind, draft.currency),
                included: own ? own.included : leg.included,
            };
        }),
    };
}

// "Copy from Base" in ② Price: Base's currency, rate, other charges, and
// each part's price for the parts both have (by position).
export function copyPrices(base: TierDraft, draft: TierDraft): Pick<TierDraft, "currency" | "rate" | "lines" | "legs"> {
    return {
        currency: base.currency,
        rate: base.rate,
        lines: copyLines(base.lines),
        legs: draft.legs.map((leg, i) =>
            base.legs[i] ? { ...leg, lines: copyLines(base.legs[i].lines), included: base.legs[i].included } : leg,
        ),
    };
}

// Every price line that counts toward a tier's total: each part's (unless
// it's included in another's), then the other charges.
export const allLines = (draft: TierDraft): LineDraft[] => [
    ...draft.legs.flatMap((leg) => (leg.included ? [] : leg.lines)),
    ...draft.lines,
];

// Puts what Claude read into a tier. Only what Claude found replaces what's
// there: anything it left blank keeps the agent's own value, so filling
// never erases work. Legs and price lines are replaced as a whole when Claude
// found any, since they only make sense together.
export function applyFill(draft: TierDraft, fill: TierFillData): TierDraft {
    const currency = isCurrency(fill.currency) ? fill.currency : draft.currency;
    const lines = (filled: TierFillData["priceLines"]) =>
        filled.map((line) => ({
            id: newId(),
            label: line.label,
            amount: line.amount,
            currency: isCurrency(line.currency) ? line.currency : currency,
        }));
    // The other charges go with the legs they were read alongside.
    const found = fill.legs.length > 0 || fill.priceLines.length > 0;
    return {
        title: fill.title || draft.title,
        currency,
        legs: fill.legs.length
            ? fill.legs.map((leg) => ({
                  id: newId(),
                  kind: leg.kind,
                  title: leg.title,
                  start: leg.startDate,
                  end: leg.endDate,
                  details: leg.details,
                  // A part Claude found no price for starts with the usual
                  // lines, for the agent to fill in.
                  lines: leg.priceLines.length ? lines(leg.priceLines) : defaultLines(leg.kind, currency),
                  included: leg.priceIncluded && leg.priceLines.length === 0,
              }))
            : draft.legs,
        lines: found ? lines(fill.priceLines) : draft.lines,
        rate: draft.rate,
        note: fill.note,
    };
}

// The breakdown's total in cents in the quote's currency, or null while any
// line's amount (or the rate, when a line needs it) isn't a number yet.
// Mirrors the server's parsing closely enough for display.
export function draftTotalCents(lines: LineDraft[], currency: Currency, usdToCad: number | null): number | null {
    let total = 0;
    for (const line of lines) {
        const cents = lineCents(line);
        if (cents === undefined) continue;
        if (cents === null) return null;
        if (line.currency !== currency && usdToCad === null) return null;
        total += convertCents(cents, line.currency, currency, usdToCad ?? 1);
    }
    return total;
}

// A line's amount in cents in its own currency: undefined for an empty line
// (skipped), null while it isn't a number.
export function lineCents(line: LineDraft): number | null | undefined {
    if (!line.amount.trim() && !line.label.trim()) return undefined;
    return parseAmountCents(line.amount);
}

// Everything on the quote form, as "Save progress" keeps it (the quote_draft
// table) and puts it back.
export type SavedQuote = {
    guestName: string;
    guestEmail: string;
    guestProfileNum: string;
    themeId: string;
    tiers: Record<QuoteType, TierDraft>;
    // Each tier's ticked incentive ids.
    incentives: Record<QuoteType, string[]>;
    // What was pasted into "Fill in with Claude"'s tabs.
    pasted: Record<QuoteType, string>;
    summary: string;
};

const str = (value: unknown, max = 50_000) => (typeof value === "string" ? value.slice(0, max) : "");
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, 50) : []);

// A saved form read back, with anything missing or malformed replaced by an
// empty value, and fresh keys for its legs and lines (keys only have to be
// unique on the page, and the counter starts again on every page load). The
// server runs it on what it's sent too, so only this shape is ever stored.
export function reviveSavedQuote(raw: unknown): SavedQuote {
    const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const perTier = <T>(value: unknown, read: (v: unknown) => T): Record<QuoteType, T> => {
        const byTier = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
        return Object.fromEntries(quoteTypes.map((type) => [type, read(byTier[type])])) as Record<QuoteType, T>;
    };
    const tier = (value: unknown): TierDraft => {
        const t = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
        const empty = emptyTier();
        const currency = isCurrency(t.currency) ? t.currency : empty.currency;
        const lines = (value: unknown) =>
            list(value).map((l) => {
                const line = (l ?? {}) as Record<string, unknown>;
                // Lines saved before lines had currencies are in the quote's.
                const lineCurrency = isCurrency(line.currency) ? line.currency : currency;
                return { id: newId(), label: str(line.label, 200), amount: str(line.amount, 30), currency: lineCurrency };
            });
        const legs = list(t.legs).map((l) => {
            const leg = (l ?? {}) as Record<string, unknown>;
            const kind = (legKinds as readonly unknown[]).includes(leg.kind) ? (leg.kind as LegKind) : "hotel";
            // Parts saved before parts had prices start with the usual lines.
            const legLines = Array.isArray(leg.lines) ? lines(leg.lines) : defaultLines(kind, currency);
            return {
                id: newId(),
                kind,
                title: str(leg.title),
                start: str(leg.start, 10),
                end: str(leg.end, 10),
                details: str(leg.details),
                lines: legLines,
                included: leg.included === true,
            };
        });
        return {
            title: str(t.title, 500),
            currency,
            legs: legs.length ? legs : [emptyLeg(currency)],
            lines: lines(t.lines),
            rate: str(t.rate, 10),
            note: str(t.note, 2000),
        };
    };
    return {
        guestName: str(data.guestName, 500),
        guestEmail: str(data.guestEmail, 500),
        guestProfileNum: str(data.guestProfileNum, 20),
        themeId: str(data.themeId, 20),
        tiers: perTier(data.tiers, tier),
        incentives: perTier(data.incentives, (v) => list(v).map((id) => str(id, 100)).filter(Boolean)),
        pasted: perTier(data.pasted, (v) => str(v, 30_000)),
        summary: str(data.summary, 1000),
    };
}

export function emptySavedQuote(): SavedQuote {
    return reviveSavedQuote({});
}
