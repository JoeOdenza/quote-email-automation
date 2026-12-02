export type Agent = {
    name: string;
    agentNum: string;
    email: string;
    phone: string;
    schedule: string;
}

export type Incentive = {
    id: string;
    title: string;
    description: string;
    srcImg: string;
}

// The kinds of travel a trip can be made of (libs/tiers.ts labels them).
export type LegKind = "hotel" | "cruise" | "flight" | "transfer" | "activity" | "other";

// One part of a trip, as shown in the email: a hotel stay, a cruise, a flight
// home. A quote with one leg is the plain resort stay quotes started as.
export type TripLeg = {
    kind: LegKind;
    // e.g. "Ocean Breeze Resort & Spa, Cancún" or "Air Canada AC 1234, CUN → YYZ".
    title: string;
    // As shown, e.g. "3 nights · Mar 12–15, 2027" or "Mar 19, 2027".
    dates: string;
    // e.g. "1-bedroom ocean view suite". May span lines.
    details: string;
    // What this part costs, e.g. "Accommodation" and "Taxes & fees": shown in
    // the price breakdown as the part with its subtotal, these under it.
    // Missing on quotes made before parts had their own prices.
    priceLines?: PriceLine[];
};

// One line of a quote's price breakdown, e.g. "Taxes & fees" 212.40. Shown
// in the email above the total, which is their sum: the breakdown is
// required for legal reasons, so a quote always has at least one line.
export type PriceLine = {
    label: string;
    // In the quote's currency. Negative for a discount.
    amount: number;
    // For a line charged in the other currency: what it was charged, and the
    // rate it was converted at (1 USD = usdToCad CAD).
    original?: { amount: number; currency: string; usdToCad: number };
};

export type QuoteLayer = {
    // The total: the sum of every leg's price lines and priceLines.
    price: Quote;
    // Charges not tied to one part of the trip, e.g. travel insurance or a
    // discount (all of the breakdown on quotes made before parts had prices).
    priceLines: PriceLine[];
    // The card's headline, e.g. "Ocean Breeze Resort & Spa, Cancún" or
    // "Caribbean cruise & Miami stay".
    title: string;
    // Length and dates of the whole trip, e.g. "7 nights · Mar 12–19, 2027".
    duration: string;
    // The parts of the trip in order. At least one.
    legs: TripLeg[];
    incentives: Incentive[];
    authformLink: string;
    // A photo of the resort or room, shown at the top of the quote's card.
    imageUrl?: string;
}

export type QuoteEmailData = {
    guestName: string;
    guestEmail: string;
    agent: Agent;
    // A few sentences about the trip, shown right under the banner. Empty
    // for none.
    summary: string;
    promo: QuoteLayer;
    upgrade: QuoteLayer;
    hailMary: QuoteLayer;
}

export type Quote = {
    price: number;
    currency: string;
}