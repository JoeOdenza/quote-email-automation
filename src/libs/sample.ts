import type { QuoteEmailData, Quote } from "./types";

// Placeholder photos (in public/images, cropped to each slot's size) and
// incentive icons until real resort photos and artwork exist.

const icon = (text: string, background = "e0b13a", color = "14304f") =>
    `https://placehold.co/88x88/${background}/${color}/png?font=roboto&text=${encodeURIComponent(text)}`;

const incentives = {
    travel: {
        id: "travel",
        title: "$150 future travel credit",
        description: "Put it toward your next trip booked with Odenza.",
        srcImg: icon("$150"),
    },
    hotel: {
        id: "hotel",
        title: "$500 hotel credit",
        description: "Use it at any Odenza partner hotel.",
        srcImg: icon("$500"),
    },
    event: {
        id: "event",
        title: "Event tickets",
        description: "Choose from a selection of sports and live event tickets.",
        srcImg: icon("VIP"),
    },
};

const promoQuote: Quote = {
    price: 499.32,
    currency: "USD",
}

const upgradeQuote: Quote = {
    price: 899.64,
    currency: "USD",
}

const hailMaryQuote: Quote = {
    price: 1499.18,
    currency: "USD",
}

export const sampleQuoteEmail: QuoteEmailData = {
    guestName: "Dana Watters",
    guestEmail: "dana@example.com",
    agent: {
        name: "Joe Lin",
        agentNum: "1042",
        email: "joe@odenza.com",
        phone: "1-800-555-0199",
        schedule: "Mon–Fri, 9am–5pm ET",
    },
    summary:
        "A week of sunshine on Mexico's Caribbean coast: beachfront stays at Ocean Breeze Resort & Spa in Cancún, March 12–19, 2027. The premium option adds a four-night Western Caribbean cruise from Miami before your resort stay.",
    promo: {
        price: promoQuote,
        priceLines: [],
        title: "Ocean Breeze Resort & Spa, Cancún",
        duration: "5 nights · Mar 12–17, 2027",
        legs: [
            {
                kind: "hotel",
                title: "Ocean Breeze Resort & Spa, Cancún",
                dates: "5 nights · Mar 12–17, 2027",
                details: "Studio with a king bed",
                priceLines: [
                    { label: "Accommodation", amount: 412.5 },
                    { label: "Taxes & fees", amount: 86.82 },
                ],
            },
        ],
        incentives: [],
        authformLink: "https://example.com/auth/promo",
        imageUrl: "/images/himalayas-promo-card.jpg",
    },
    upgrade: {
        price: upgradeQuote,
        priceLines: [],
        title: "Ocean Breeze Resort & Spa, Cancún",
        duration: "7 nights · Mar 12–19, 2027",
        legs: [
            {
                kind: "hotel",
                title: "Ocean Breeze Resort & Spa, Cancún",
                dates: "7 nights · Mar 12–19, 2027",
                details: "1-bedroom ocean view suite",
                priceLines: [
                    { label: "Accommodation", amount: 743.5 },
                    { label: "Taxes & fees", amount: 156.14 },
                ],
            },
        ],
        incentives: [incentives.travel],
        authformLink: "https://example.com/auth/upgrade",
        imageUrl: "/images/himalayas-upgrade-card.jpg",
    },
    hailMary: {
        price: hailMaryQuote,
        priceLines: [{ label: "Loyalty discount", amount: -150 }],
        title: "Caribbean cruise & Cancún stay",
        duration: "7 nights · Mar 12–19, 2027",
        legs: [
            {
                kind: "cruise",
                title: "Western Caribbean cruise from Miami",
                dates: "4 nights · Mar 12–16, 2027",
                details: "Balcony stateroom, all meals included",
                priceLines: [
                    { label: "Cruise fare", amount: 820 },
                    { label: "Taxes & port fees", amount: 112.4 },
                ],
            },
            {
                kind: "hotel",
                title: "Ocean Breeze Resort & Spa, Cancún",
                dates: "3 nights · Mar 16–19, 2027",
                details: "2-bedroom presidential suite",
                priceLines: [
                    { label: "Accommodation", amount: 410 },
                    { label: "Taxes & fees", amount: 66.78 },
                ],
            },
            {
                kind: "flight",
                title: "Air Canada: Cancún (CUN) to Toronto (YYZ) via Montréal (YUL)",
                dates: "Mar 19, 2027",
                details:
                    "AC 1797 · CUN 12:40 PM → YUL 5:25 PM · Airbus A220\n1 hr 35 min layover in Montréal\nAC 418 · YUL 7:00 PM → YYZ 8:25 PM · Airbus A321\nEconomy, 1 checked bag",
                priceLines: [{ label: "Airfare", amount: 240, original: { amount: 312, currency: "CAD", usdToCad: 1.3 } }],
            },
        ],
        incentives: [incentives.travel, incentives.hotel, incentives.event],
        authformLink: "https://example.com/auth/hail-mary",
        imageUrl: "/images/himalayas-hailmary-card.jpg",
    },
};

export const sampleHeroSrc = "/images/hero-banner.jpg";
