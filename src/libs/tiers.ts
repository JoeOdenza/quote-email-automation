import type { LegKind } from "./types";

// The three quote layers in an email. The keys match QuoteEmailData and the
// quote_type column; the labels are what agents see.
export const quoteTypes = ["promo", "upgrade", "hailMary"] as const;
export type QuoteType = (typeof quoteTypes)[number];

export const tierLabels: Record<QuoteType, string> = {
    promo: "Base",
    upgrade: "Upgrade",
    hailMary: "Premium",
};

export const currencies = ["USD", "CAD"] as const;
export type Currency = (typeof currencies)[number];

export const legKinds = ["hotel", "cruise", "flight", "transfer", "activity", "other"] as const satisfies readonly LegKind[];

export const legKindLabels: Record<LegKind, string> = {
    hotel: "Hotel",
    cruise: "Cruise",
    flight: "Flight",
    transfer: "Transfer",
    activity: "Activity",
    other: "Other",
};

// Kinds that happen on one day (a flight, a transfer) take a single date;
// the others run from a start date to a later end date.
export const singleDayKinds: readonly LegKind[] = ["flight", "transfer", "activity"];

// The price lines a new part of the trip starts with, for the agent to fill in.
export const legPriceLabels: Record<LegKind, string[]> = {
    hotel: ["Accommodation", "Taxes & fees"],
    cruise: ["Cruise fare", "Taxes & port fees"],
    flight: ["Airfare", "Taxes & fees"],
    transfer: ["Transfer"],
    activity: ["Activity"],
    other: ["Price"],
};

// Placeholders for the parts of a quote the form doesn't ask for yet.
export const tierPlaceholders: Record<QuoteType, { authFormLink: string }> = {
    promo: { authFormLink: "https://example.com/auth/promo" },
    upgrade: { authFormLink: "https://example.com/auth/upgrade" },
    hailMary: { authFormLink: "https://example.com/auth/hail-mary" },
};

// The picture in a theme that each tier shows (see libs/themes.ts).
export const tierImageSlots = { promo: "base", upgrade: "upgrade", hailMary: "premium" } as const;

// Example text shown in the empty quote fields.
export const tierExamples: Record<QuoteType, { title: string; details: string }> = {
    promo: { title: "Ocean Breeze Resort & Spa, Cancún", details: "Studio with a king bed" },
    upgrade: { title: "Ocean Breeze Resort & Spa, Cancún", details: "1-bedroom ocean view suite" },
    hailMary: { title: "Ocean Breeze Resort & Spa, Cancún", details: "2-bedroom presidential suite" },
};

export const logoSrc = "/OdenzaLogo.png";
