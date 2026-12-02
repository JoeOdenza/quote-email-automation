"use server";

import { randomInt, randomUUID } from "node:crypto";
import { and, eq, inArray, sql } from "drizzle-orm";
import { refresh, revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/db";
import { getAgent, getEmail, getTheme } from "@/db/queries";
import { agent, appSetting, email, guest, incentive, incentiveType, quoteDraft, quoteLayer, theme, upload } from "@/db/schema";
import { parseCrop, prepareIcon, prepareThemeImage } from "@/libs/images";
import {
    CODE_MAX,
    DESCRIPTION_MAX,
    TITLE_MAX,
    iconImageTypes,
    iconMaxBytes,
    placeholderIcon,
} from "@/libs/incentives";
import { EmailTooLargeError, inlineImages } from "@/libs/inline-images";
import { unownedAgentWithNumber } from "@/libs/agent-owner";
import { diffFields, printChange, recordChange, type Change } from "@/libs/change-log";
import { appUrl, createDraft, MicrosoftAuthError } from "@/libs/microsoft";
import { QUOTE_EMAIL_SUBJECT, renderQuoteEmail } from "@/libs/render";
import { currentAccount, endSession, requireAccount } from "@/libs/session";
import { getColorScheme } from "@/libs/color-schemes";
import {
    THEME_NAME_MAX,
    themeImageLabels,
    themeImageMaxBytes,
    themeImageMaxLabel,
    themeImageSlots,
    themeImageTypes,
    type ThemeImageSlot,
} from "@/libs/themes";
import {
    currencies,
    legKinds,
    logoSrc,
    quoteTypes,
    singleDayKinds,
    tierImageSlots,
    tierLabels,
    tierPlaceholders,
    type Currency,
    type QuoteType,
} from "@/libs/tiers";
import { MAX_NIGHTS, formatSpan, isIsoDate, nightsBetween, toIsoDate } from "@/libs/stay";
import type { Incentive, LegKind, QuoteEmailData, QuoteLayer } from "@/libs/types";
import { isProfileNum, parseAmountCents } from "@/libs/validation";
import type { StoredLeg, StoredPriceLine } from "@/db/schema";
import { ClaudeError, PASTE_MAX, fillFromText, writeSummary, type QuoteFill } from "@/libs/claude";
import { reviveSavedQuote } from "@/libs/quote-draft";
import { DEFAULT_USD_TO_CAD, convertCents, formatRate, parseRate } from "@/libs/exchange";

// Every action checks for a signed-in, allowed Microsoft account first.
// Actions are reachable by anyone who can send a POST, so proxy.ts alone isn't enough.

export type FormState = { error?: string; saved?: boolean; values?: Record<string, string | string[]> };

const text = (formData: FormData, name: string) => String(formData.get(name) ?? "").trim();

function formValues(formData: FormData): Record<string, string | string[]> {
    const values: Record<string, string | string[]> = {};
    for (const key of new Set(formData.keys())) {
        if (key.startsWith("$ACTION")) continue;
        // Files can't be sent back to a file input, so they aren't kept.
        const all = formData.getAll(key).filter((v) => typeof v === "string");
        if (all.length === 0) continue;
        values[key] = key.endsWith(".incentives") ? all : all[0];
    }
    return values;
}

// The trip summary under the banner: a few sentences.
const SUMMARY_MAX = 1000;
// All of the form sent to Claude for the summary, pasted text included.
const SUMMARY_CONTEXT_MAX = 120_000;

const isEmail = (value: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

// Unambiguous characters only (no 0/O, 1/I/L), e.g. "K7QM-3XWD-9PTA".
const CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
function incentiveCode(): string {
    const group = () => Array.from({ length: 4 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join("");
    return `${group()}-${group()}-${group()}`;
}

// Images in the email must be full URLs to load in Outlook, so they're
// resolved against the address the app is being used from.
async function siteOrigin(): Promise<string> {
    const h = await headers();
    const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
    const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
    return `${proto}://${host}`;
}

type TierInput = {
    // The total: the sum of every leg's price lines and priceLines.
    priceCents: number;
    // Charges not tied to one part of the trip.
    priceLines: StoredPriceLine[];
    currency: Currency;
    title: string;
    legs: StoredLeg[];
    // The whole trip: first leg's start to the last leg's end.
    nights: number;
    checkIn: string;
    checkOut: string;
    // Nights and dates as shown in the email, e.g. "5 nights · Mar 12–17, 2027".
    duration: string;
    incentiveIds: string[];
};

// Values of a field that repeats once per leg or breakdown line, in the
// order they're on the page.
const all = (formData: FormData, name: string) => formData.getAll(name).map((v) => String(v).trim());

// A tier's legs from the form (`${type}.leg.*`, one of each per leg), each
// with its price lines (`${type}.leg.<index>.line.*`), which it needs.
function readLegs(
    formData: FormData,
    type: QuoteType,
    readLines: LineReader,
): { legs: StoredLeg[] } | { error: string } {
    const field = (name: string) => all(formData, `${type}.leg.${name}`);
    const [kinds, titles, starts, ends, details] = ["kind", "title", "start", "end", "details"].map(field);
    const label = tierLabels[type];
    if (kinds.length === 0) return { error: `Add at least one part of the trip to the ${label} quote.` };

    const legs: StoredLeg[] = [];
    for (let i = 0; i < kinds.length; i++) {
        const where = kinds.length === 1 ? `the ${label} quote` : `part ${i + 1} of the ${label} quote`;
        const kind = kinds[i] as LegKind;
        if (!legKinds.includes(kind)) return { error: `Pick what kind of travel ${where} is.` };
        const title = titles[i] ?? "";
        if (!title) return { error: `Enter a name for ${where} (e.g. the hotel, ship or flight).` };
        const startDate = starts[i] ?? "";
        // A single-day leg has one date, so it ends the day it starts.
        const endDate = singleDayKinds.includes(kind) ? startDate : (ends[i] ?? "");
        if (!isIsoDate(startDate) || !isIsoDate(endDate)) {
            return { error: `Pick the ${singleDayKinds.includes(kind) ? "date" : "dates"} for ${where}.` };
        }
        if (!singleDayKinds.includes(kind) && endDate <= startDate) {
            return { error: `The end date of ${where} must be after its start date.` };
        }
        // A part whose price is part of another's (the flight home of a
        // round-trip fare) has none of its own, and is left out of the breakdown.
        if (formData.get(`${type}.leg.${i}.included`) === "1") {
            legs.push({ kind, title, startDate, endDate, details: details[i] ?? "", priceLines: [] });
            continue;
        }
        const priceLines = readLines(`${type}.leg.${i}.line`, `${where}'s price`);
        if ("error" in priceLines) return priceLines;
        if (priceLines.lines.length === 0) {
            return { error: `Enter the price of ${where}, or tick that it's included in another part's.` };
        }
        legs.push({ kind, title, startDate, endDate, details: details[i] ?? "", priceLines: priceLines.lines });
    }
    if (legs.every((leg) => !leg.priceLines?.length)) {
        return { error: `Enter the price of at least one part of the ${label} quote.` };
    }
    return { legs };
}

// Reads one list of price lines (`${name}.label`, `.amount`, `.currency`);
// `what` names the list in errors, e.g. "part 2 of the Base quote's price".
type LineReader = (name: string, what: string) => { lines: StoredPriceLine[] } | { error: string };

// Price lines in the quote's currency. Lines left completely empty are
// skipped; the rest need a label and an amount. A line charged in the other
// currency is converted at the quote's rate (`${type}.rate`), keeping its
// original amount for the email.
function priceLineReader(formData: FormData, type: QuoteType, currency: Currency): LineReader {
    const label = tierLabels[type];
    let usdToCad: number | null | undefined;
    return (name, what) => {
        const labels = all(formData, `${name}.label`);
        const amounts = all(formData, `${name}.amount`);
        const lineCurrencies = all(formData, `${name}.currency`);
        const lines: StoredPriceLine[] = [];
        for (let i = 0; i < labels.length; i++) {
            const [lineLabel, amount] = [labels[i], amounts[i] ?? ""];
            if (!lineLabel && !amount) continue;
            if (!lineLabel) return { error: `Name each line of ${what} (e.g. "Taxes & fees").` };
            const amountCents = parseAmountCents(amount);
            if (amountCents === null) {
                return { error: `Enter "${lineLabel}" in ${what} as a dollar amount, e.g. 1299.50 (or -150 for a discount).` };
            }
            // Lines from a form before lines had currencies are in the quote's.
            const lineCurrency = (currencies as readonly string[]).includes(lineCurrencies[i]) ? (lineCurrencies[i] as Currency) : currency;
            if (lineCurrency === currency) {
                lines.push({ label: lineLabel, amountCents });
                continue;
            }
            usdToCad ??= parseRate(text(formData, `${type}.rate`));
            if (usdToCad === null) {
                return { error: `Enter the ${label} quote's exchange rate (1 USD = how many CAD, e.g. 1.30), for its ${lineCurrency} charges.` };
            }
            lines.push({
                label: lineLabel,
                amountCents: convertCents(amountCents, lineCurrency, currency, usdToCad),
                original: { amountCents, currency: lineCurrency, usdToCad },
            });
        }
        return { lines };
    };
}

export type RateState = { error?: string; saved?: boolean };

// Sets the exchange rate new quotes start with, for everyone (Settings).
// Quotes already made keep the rate they were made with.
export async function saveExchangeRate(_prev: RateState, formData: FormData): Promise<RateState> {
    const account = await requireAccount();
    const rate = parseRate(text(formData, "usdToCad"));
    if (rate === null) return { error: "Enter the rate as CAD for 1 USD, between 0.5 and 3, e.g. 1.30." };
    const value = formatRate(rate);
    const [existing] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, "usdToCad"));
    const before = existing?.value ?? formatRate(DEFAULT_USD_TO_CAD);
    if (before === value) return { saved: true };
    const change: Change = {
        entityType: "setting",
        entityId: "usdToCad",
        entityName: "Exchange rate (1 USD in CAD)",
        action: "edited",
        fields: [{ field: "Rate", from: before, to: value }],
    };
    await db.transaction(async (tx) => {
        await tx
            .insert(appSetting)
            .values({ key: "usdToCad", value })
            .onConflictDoUpdate({ target: appSetting.key, set: { value, updatedAt: new Date() } });
        await recordChange(tx, account, change);
    });
    printChange(account, change);
    revalidatePath("/");
    refresh();
    return { saved: true };
}

// An empty file input still submits a nameless, empty File.
function uploadedFile(formData: FormData, name: string): File | null {
    const value = formData.get(name);
    return value instanceof File && value.size > 0 ? value : null;
}

// Checks the quote form and renders its email, without saving anything.
// Used for the preview and again when the email is saved.
async function buildQuoteEmail(formData: FormData) {
    const failed = (error: string) => ({ error }) as const;

    const currentAgent = await getAgent();
    if (!currentAgent) return failed("Add your agent details on the Settings page first.");

    const guestName = text(formData, "guestName");
    const guestEmail = text(formData, "guestEmail");
    const guestProfileNum = text(formData, "guestProfileNum");
    if (!guestName) return failed("Enter the guest's name.");
    if (!isEmail(guestEmail)) return failed("Enter a valid guest email.");
    if (!isProfileNum(guestProfileNum)) return failed("The profile number must be exactly 6 digits.");

    // The theme sets the banner, each tier's picture and the email's colours.
    const themeId = Number(text(formData, "theme"));
    const chosenTheme = Number.isInteger(themeId) && themeId > 0 ? await getTheme(themeId) : null;
    if (!chosenTheme || !chosenTheme.active) return failed("Pick a theme for the email.");
    const pictures: Record<ThemeImageSlot, string> = {
        banner: chosenTheme.bannerSrc,
        base: chosenTheme.baseSrc,
        upgrade: chosenTheme.upgradeSrc,
        premium: chosenTheme.premiumSrc,
    };
    const tierImageSrc = (type: QuoteType) => pictures[tierImageSlots[type]];

    const summary = text(formData, "summary");
    if (summary.length > SUMMARY_MAX) return failed(`Keep the trip summary to ${SUMMARY_MAX} characters or fewer.`);

    const tiers = {} as Record<QuoteType, TierInput>;
    for (const type of quoteTypes) {
        const label = tierLabels[type];
        const currency = text(formData, `${type}.currency`) as Currency;
        if (!currencies.includes(currency)) return failed(`Pick a currency for the ${label} quote.`);
        const title = text(formData, `${type}.title`);
        if (!title) return failed(`Enter a title for the ${label} quote.`);

        const readLines = priceLineReader(formData, type, currency);
        const legs = readLegs(formData, type, readLines);
        if ("error" in legs) return failed(legs.error);
        const checkIn = legs.legs.map((l) => l.startDate).sort()[0];
        const checkOut = legs.legs.map((l) => l.endDate).sort().at(-1)!;
        const nights = nightsBetween(checkIn, checkOut);
        if (nights > MAX_NIGHTS) return failed(`The ${label} quote's trip is longer than ${MAX_NIGHTS} nights. Check its dates.`);

        const lines = readLines(`${type}.line`, `the ${label} quote's other charges`);
        if ("error" in lines) return failed(lines.error);
        const priceCents = [...legs.legs.flatMap((leg) => leg.priceLines ?? []), ...lines.lines].reduce(
            (sum, line) => sum + line.amountCents,
            0,
        );
        if (priceCents <= 0) return failed(`The ${label} price breakdown must add up to more than zero.`);

        const incentiveIds = [...new Set(formData.getAll(`${type}.incentives`).map(String))];
        tiers[type] = {
            priceCents,
            priceLines: lines.lines,
            currency,
            title,
            legs: legs.legs,
            nights,
            checkIn,
            checkOut,
            duration: formatSpan(checkIn, checkOut),
            incentiveIds,
        };
    }

    const allIds = [...new Set(quoteTypes.flatMap((t) => tiers[t].incentiveIds))];
    const catalog = allIds.length
        ? await db
              .select()
              .from(incentiveType)
              .where(and(inArray(incentiveType.id, allIds), eq(incentiveType.active, true)))
        : [];
    if (catalog.length !== allIds.length) return failed("One of the selected incentives no longer exists.");
    const byId = new Map(catalog.map((c) => [c.id, c]));

    const priceLine = (line: StoredPriceLine) => ({
        label: line.label,
        amount: line.amountCents / 100,
        original: line.original && {
            amount: line.original.amountCents / 100,
            currency: line.original.currency,
            usdToCad: line.original.usdToCad,
        },
    });
    const layer = (type: QuoteType): QuoteLayer => ({
        price: { price: tiers[type].priceCents / 100, currency: tiers[type].currency },
        priceLines: tiers[type].priceLines.map(priceLine),
        title: tiers[type].title,
        duration: tiers[type].duration,
        legs: tiers[type].legs.map((leg) => ({
            kind: leg.kind,
            title: leg.title,
            dates: formatSpan(leg.startDate, leg.endDate),
            details: leg.details,
            priceLines: leg.priceLines?.map(priceLine),
        })),
        authformLink: tierPlaceholders[type].authFormLink,
        imageUrl: tierImageSrc(type),
        incentives: tiers[type].incentiveIds.map((id): Incentive => {
            const c = byId.get(id)!;
            return { id: c.id, title: c.title, description: c.description ?? "", srcImg: c.srcImg ?? "" };
        }),
    });

    const data: QuoteEmailData = {
        guestName,
        guestEmail,
        agent: {
            name: currentAgent.name,
            agentNum: currentAgent.agentNum,
            email: currentAgent.email,
            phone: currentAgent.phone,
            schedule: currentAgent.schedule ?? "",
        },
        summary,
        promo: layer("promo"),
        upgrade: layer("upgrade"),
        hailMary: layer("hailMary"),
    };
    const heroSrc = pictures.banner;
    const html = renderQuoteEmail(data, {
        logoSrc,
        heroSrc,
        baseUrl: await siteOrigin(),
        colorScheme: chosenTheme.colorScheme,
    });

    return { currentAgent, guestName, guestEmail, guestProfileNum, summary, tiers, tierImageSrc, heroSrc, html };
}

export type PreviewState = { error?: string; html?: string };

// Shows the email for checking before it's saved. Nothing is stored, so an
// agent can go back and change it, or leave, without leaving a record behind.
export async function previewQuoteEmail(_prev: PreviewState, formData: FormData): Promise<PreviewState> {
    await requireAccount();
    const built = await buildQuoteEmail(formData);
    if ("error" in built) return { error: built.error };
    return { html: built.html };
}

// Saves the email (after the preview) and opens it under Past emails.
export async function createQuoteEmail(_prev: FormState, formData: FormData): Promise<FormState> {
    const account = await requireAccount();
    const built = await buildQuoteEmail(formData);
    if ("error" in built) return { error: built.error };
    const { currentAgent, guestName, guestEmail, guestProfileNum, summary, tiers, tierImageSrc, heroSrc, html } = built;

    const emailId = await db.transaction(async (tx) => {
        // Match on profile number so the same guest isn't stored twice.
        const [g] = await tx
            .insert(guest)
            .values({ guestProfileNum, guestName, guestEmail })
            .onConflictDoUpdate({ target: guest.guestProfileNum, set: { guestName, guestEmail } })
            .returning({ id: guest.id });

        const [e] = await tx
            .insert(email)
            .values({ guestId: g.id, agentId: currentAgent.id, guestName, guestEmail, html, heroSrc, summary: summary || null })
            .returning({ id: email.id });

        // The saved progress is done with once its email is made.
        await tx.delete(quoteDraft).where(eq(quoteDraft.accountId, account.id));

        for (const type of quoteTypes) {
            const t = tiers[type];
            const [l] = await tx
                .insert(quoteLayer)
                .values({
                    emailId: e.id,
                    quoteType: type,
                    priceCents: t.priceCents,
                    currency: t.currency,
                    title: t.title,
                    nights: t.nights,
                    checkIn: t.checkIn,
                    checkOut: t.checkOut,
                    duration: t.duration,
                    legs: t.legs,
                    priceLines: t.priceLines,
                    imageSrc: tierImageSrc(type),
                    authFormLink: tierPlaceholders[type].authFormLink,
                })
                .returning({ id: quoteLayer.id });

            if (t.incentiveIds.length) {
                await tx.insert(incentive).values(
                    t.incentiveIds.map((incentiveTypeId) => ({
                        incentiveCode: incentiveCode(),
                        quoteLayerId: l.id,
                        incentiveTypeId,
                    })),
                );
            }
        }
        return e.id;
    });

    revalidatePath("/emails", "layout");
    redirect(`/emails/${emailId}`);
}

// Saves the signed-in person's own agent details (Settings).
export async function saveAgent(_prev: FormState, formData: FormData): Promise<FormState> {
    const account = await requireAccount();
    const values = formValues(formData);
    const fields = {
        name: text(formData, "name"),
        agentNum: text(formData, "agentNum"),
        email: text(formData, "email"),
        phone: text(formData, "phone"),
        schedule: text(formData, "schedule"),
    };
    if (!fields.name || !fields.agentNum || !fields.phone) {
        return { error: "Name, agent number and phone are required.", values };
    }
    if (!isEmail(fields.email)) return { error: "Enter a valid email.", values };

    // Their own details, or else details saved under this agent number before
    // settings were per person, which they take over (with those emails).
    const existingId = (await getAgent())?.id ?? (await unownedAgentWithNumber(fields.agentNum));
    try {
        if (existingId) {
            await db
                .update(agent)
                .set({ ...fields, accountId: account.id })
                .where(eq(agent.id, existingId));
        } else {
            await db.insert(agent).values({ ...fields, accountId: account.id });
        }
    } catch (err) {
        if (String(err).includes("UNIQUE")) {
            return { error: "Another agent already uses that agent number.", values };
        }
        throw err;
    }

    refresh();
    return { saved: true, values };
}

// Turns a title into a readable id, e.g. "$150 future travel credit" ->
// "150-future-travel-credit". Ids are permanent, so they're never changed
// after the incentive is created, even if the title is.
async function newIncentiveId(title: string): Promise<string> {
    const base =
        title
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-+|-+$/g, "")
            .slice(0, 40)
            .replace(/-+$/, "") || "incentive";
    const taken = new Set(
        (await db.select({ id: incentiveType.id }).from(incentiveType)).map((row) => row.id),
    );
    let id = base;
    for (let n = 2; taken.has(id); n++) id = `${base}-${n}`;
    return id;
}

// Adds an incentive (no "id" field) or edits one ("id" set). An edit only
// changes new emails: sent emails keep the wording they were sent with, and
// a replaced icon is stored as a new file so sent emails keep showing the old one.
export async function saveIncentive(_prev: FormState, formData: FormData): Promise<FormState> {
    const account = await requireAccount();
    const values = formValues(formData);
    const fail = (error: string): FormState => ({ error, values });

    const id = text(formData, "id");
    const title = text(formData, "title");
    const description = text(formData, "description");
    const code = text(formData, "code").toUpperCase();

    if (!title) return fail("Enter a title.");
    if (title.length > TITLE_MAX) return fail(`Keep the title to ${TITLE_MAX} characters or fewer.`);
    if (description.length > DESCRIPTION_MAX) {
        return fail(`Keep the description to ${DESCRIPTION_MAX} characters or fewer.`);
    }
    if (code.length > CODE_MAX || !/^[A-Z0-9-]*$/.test(code)) {
        return fail(`The code can only use letters, numbers and dashes, up to ${CODE_MAX} characters.`);
    }

    const iconFile = uploadedFile(formData, "icon");
    let icon: Buffer | null = null;
    if (iconFile) {
        if (!(iconImageTypes as readonly string[]).includes(iconFile.type)) {
            return fail("The icon must be a JPG, PNG, GIF or WebP. Choose the file again.");
        }
        if (iconFile.size > iconMaxBytes) return fail("The icon must be 2MB or smaller. Choose a smaller file.");
        icon = await prepareIcon(iconFile);
        if (!icon) return fail("The icon couldn't be read. Try a different file.");
    }
    const iconUpload = icon && { id: randomUUID(), contentType: "image/png", data: icon };
    const iconSrc = iconUpload && `/uploads/${iconUpload.id}`;

    const fields = { title, description: description || null, code: code || null };
    if (id) {
        const [existing] = await db
            .select({ title: incentiveType.title, description: incentiveType.description, code: incentiveType.code })
            .from(incentiveType)
            .where(eq(incentiveType.id, id));
        if (!existing) return fail("This incentive no longer exists.");

        const changed = diffFields(incentiveFieldLabels, existing, fields);
        if (iconSrc) changed.push({ field: "Icon" });
        const change: Change = { entityType: "incentive", entityId: id, entityName: title, action: "edited", fields: changed };
        await db.transaction(async (tx) => {
            if (iconUpload) await tx.insert(upload).values(iconUpload);
            await tx
                .update(incentiveType)
                .set({ ...fields, ...(iconSrc && { srcImg: iconSrc }) })
                .where(eq(incentiveType.id, id));
            // Saving without changing anything isn't logged.
            if (changed.length) await recordChange(tx, account, change);
        });
        if (changed.length) printChange(account, change);
    } else {
        const newId = await newIncentiveId(title);
        const change: Change = { entityType: "incentive", entityId: newId, entityName: title, action: "created" };
        await db.transaction(async (tx) => {
            if (iconUpload) await tx.insert(upload).values(iconUpload);
            await tx.insert(incentiveType).values({ id: newId, ...fields, srcImg: iconSrc ?? placeholderIcon(title) });
            await recordChange(tx, account, change);
        });
        printChange(account, change);
    }

    revalidatePath("/incentives", "layout");
    revalidatePath("/");
    redirect("/incentives");
}

const incentiveFieldLabels = { title: "Title", description: "Description", code: "Code" };

// The column each of a theme's pictures is stored in.
const themeImageColumns = {
    banner: "bannerSrc",
    base: "baseSrc",
    upgrade: "upgradeSrc",
    premium: "premiumSrc",
} as const satisfies Record<ThemeImageSlot, keyof typeof theme.$inferInsert>;

// Adds a theme (no "id" field; all four pictures required) or edits one ("id"
// set; any picture left empty is kept). Retiring is separate (setThemeActive). Themes are shared by everyone. A
// replaced picture is stored as a new upload, so emails already made keep
// showing the old one.
export async function saveTheme(_prev: FormState, formData: FormData): Promise<FormState> {
    const account = await requireAccount();
    const values = formValues(formData);
    const fail = (error: string): FormState => ({ error, values });

    const id = text(formData, "id") ? Number(text(formData, "id")) : null;
    const name = text(formData, "name");
    const colorScheme = text(formData, "colorScheme");

    if (!name) return fail("Enter a name for the theme.");
    if (name.length > THEME_NAME_MAX) return fail(`Keep the name to ${THEME_NAME_MAX} characters or fewer.`);
    if (!getColorScheme(colorScheme)) return fail("Pick a colour scheme.");

    const existing = id ? await getTheme(id) : null;
    if (id && !existing) return fail("This theme no longer exists.");

    const sameName = await db
        .select({ id: theme.id })
        .from(theme)
        .where(sql`lower(${theme.name}) = lower(${name})`);
    if (sameName.some((row) => row.id !== id)) return fail("Another theme already has that name.");

    const uploads: { id: string; contentType: string; data: Buffer }[] = [];
    const pictures: Partial<Record<(typeof themeImageColumns)[ThemeImageSlot], string>> = {};
    for (const slot of themeImageSlots) {
        const label = themeImageLabels[slot].toLowerCase();
        const file = uploadedFile(formData, `image.${slot}`);
        if (!file) {
            if (!existing) return fail(`Choose a picture for the ${label}. Every theme needs all four.`);
            continue;
        }
        if (!(themeImageTypes as readonly string[]).includes(file.type)) {
            return fail(`The ${label} must be a JPG, PNG, GIF or WebP. Choose a different file.`);
        }
        if (file.size > themeImageMaxBytes) {
            return fail(`The ${label} must be ${themeImageMaxLabel} or smaller. Choose a different file.`);
        }
        const data = await prepareThemeImage(file, slot, parseCrop(formData.get(`crop.${slot}`)));
        if (!data) return fail(`The ${label} couldn't be read as a picture. Choose a different file.`);
        const uploadId = randomUUID();
        uploads.push({ id: uploadId, contentType: "image/jpeg", data });
        pictures[themeImageColumns[slot]] = `/uploads/${uploadId}`;
    }

    const schemeName = (schemeId: string) => getColorScheme(schemeId)?.name ?? schemeId;
    const changed = existing
        ? [
              ...diffFields(
                  { name: "Name", colorScheme: "Colour scheme" },
                  { name: existing.name, colorScheme: schemeName(existing.colorScheme) },
                  { name, colorScheme: schemeName(colorScheme) },
              ),
              ...themeImageSlots
                  .filter((slot) => pictures[themeImageColumns[slot]])
                  .map((slot) => ({ field: themeImageLabels[slot] })),
          ]
        : [];
    let change: Change | null;
    try {
        change = await db.transaction(async (tx): Promise<Change | null> => {
            let change: Change | null = null;
            if (uploads.length) await tx.insert(upload).values(uploads);
            if (existing) {
                await tx
                    .update(theme)
                    .set({ name, colorScheme, ...pictures })
                    .where(eq(theme.id, existing.id));
                // Saving without changing anything isn't logged.
                if (changed.length) {
                    change = { entityType: "theme", entityId: existing.id, entityName: name, action: "edited", fields: changed };
                }
            } else {
                const [created] = await tx
                    .insert(theme)
                    .values({
                        name,
                        colorScheme,
                        bannerSrc: pictures.bannerSrc!,
                        baseSrc: pictures.baseSrc!,
                        upgradeSrc: pictures.upgradeSrc!,
                        premiumSrc: pictures.premiumSrc!,
                        createdBy: account.id,
                    })
                    .returning({ id: theme.id });
                change = { entityType: "theme", entityId: created.id, entityName: name, action: "created" };
            }
            if (change) await recordChange(tx, account, change);
            return change;
        });
    } catch (err) {
        if (String(err).includes("UNIQUE")) return fail("Another theme already has that name.");
        throw err;
    }
    if (change) printChange(account, change);

    revalidatePath("/themes", "layout");
    revalidatePath("/");
    redirect("/themes");
}

// Retires a theme (it stops being offered on the quote form) or brings it
// back. Emails already made with it aren't affected.
export async function setThemeActive(themeId: number, active: boolean): Promise<void> {
    const account = await requireAccount();
    const existing = await getTheme(themeId);
    // Already in that state (e.g. a double click): nothing to change or log.
    if (!existing || existing.active === active) return;
    const change: Change = {
        entityType: "theme",
        entityId: themeId,
        entityName: existing.name,
        action: active ? "restored" : "retired",
    };
    await db.transaction(async (tx) => {
        await tx.update(theme).set({ active }).where(eq(theme.id, themeId));
        await recordChange(tx, account, change);
    });
    printChange(account, change);
    revalidatePath("/themes", "layout");
    revalidatePath("/");
}

// Deletes a theme for good. Its pictures are deleted too, except any that
// emails already made still show, so those emails keep working.
export async function deleteTheme(themeId: number): Promise<{ error?: string }> {
    const account = await requireAccount();
    const existing = await getTheme(themeId);
    if (!existing) return { error: "This theme no longer exists." };

    const srcs = [existing.bannerSrc, existing.baseSrc, existing.upgradeSrc, existing.premiumSrc];
    const [usedAsBanner, usedOnCards] = await Promise.all([
        db.select({ src: email.heroSrc }).from(email).where(inArray(email.heroSrc, srcs)),
        db.select({ src: quoteLayer.imageSrc }).from(quoteLayer).where(inArray(quoteLayer.imageSrc, srcs)),
    ]);
    const stillShown = new Set([...usedAsBanner, ...usedOnCards].map((row) => row.src));
    const unusedUploadIds = srcs
        .filter((src) => src.startsWith("/uploads/") && !stillShown.has(src))
        .map((src) => src.slice("/uploads/".length));

    const change: Change = { entityType: "theme", entityId: themeId, entityName: existing.name, action: "deleted" };
    await db.transaction(async (tx) => {
        await tx.delete(theme).where(eq(theme.id, themeId));
        if (unusedUploadIds.length) await tx.delete(upload).where(inArray(upload.id, unusedUploadIds));
        await recordChange(tx, account, change);
    });
    printChange(account, change);

    revalidatePath("/themes", "layout");
    revalidatePath("/");
    redirect("/themes");
}

// Retires an incentive (it stops being offered on the quote form) or brings
// it back. Emails that already include it aren't affected.
export async function setIncentiveActive(incentiveId: string, active: boolean): Promise<void> {
    const account = await requireAccount();
    const [existing] = await db
        .select({ title: incentiveType.title, active: incentiveType.active })
        .from(incentiveType)
        .where(eq(incentiveType.id, incentiveId));
    // Already in that state (e.g. a double click): nothing to change or log.
    if (!existing || existing.active === active) return;
    const change: Change = {
        entityType: "incentive",
        entityId: incentiveId,
        entityName: existing.title,
        action: active ? "restored" : "retired",
    };
    await db.transaction(async (tx) => {
        await tx.update(incentiveType).set({ active }).where(eq(incentiveType.id, incentiveId));
        await recordChange(tx, account, change);
    });
    printChange(account, change);
    revalidatePath("/incentives", "layout");
    revalidatePath("/");
}

// Deletes an incentive for good, with its uploaded icon. Only one that has
// never been issued: issued ones have codes guests may redeem, and Past
// emails lists them, so those can only be retired.
export async function deleteIncentive(incentiveId: string): Promise<{ error?: string }> {
    const account = await requireAccount();
    const [existing] = await db
        .select({ title: incentiveType.title, srcImg: incentiveType.srcImg })
        .from(incentiveType)
        .where(eq(incentiveType.id, incentiveId));
    if (!existing) return { error: "This incentive no longer exists." };
    const [issued] = await db
        .select({ code: incentive.incentiveCode })
        .from(incentive)
        .where(eq(incentive.incentiveTypeId, incentiveId))
        .limit(1);
    if (issued) return { error: "This incentive has been issued, so it can only be retired." };

    const change: Change = { entityType: "incentive", entityId: incentiveId, entityName: existing.title, action: "deleted" };
    await db.transaction(async (tx) => {
        await tx.delete(incentiveType).where(eq(incentiveType.id, incentiveId));
        if (existing.srcImg?.startsWith("/uploads/")) {
            await tx.delete(upload).where(eq(upload.id, existing.srcImg.slice("/uploads/".length)));
        }
        await recordChange(tx, account, change);
    });
    printChange(account, change);

    revalidatePath("/incentives", "layout");
    revalidatePath("/");
    redirect("/incentives");
}

export type FillState = { error?: string; fill?: QuoteFill };

// Reads the text an agent pasted for each tier with Claude and returns what
// to fill into the form, with a trip summary. Nothing is saved: the form
// fills in, and the agent checks it before previewing.
export async function fillQuoteWithClaude(texts: Record<QuoteType, string>): Promise<FillState> {
    await requireAccount();
    const clean = {} as Record<QuoteType, string>;
    for (const type of quoteTypes) {
        const value = typeof texts?.[type] === "string" ? texts[type] : "";
        if (value.length > PASTE_MAX) {
            return { error: `The ${tierLabels[type]} text is too long (${PASTE_MAX.toLocaleString("en-US")} characters max). Paste only the quote.` };
        }
        clean[type] = value;
    }
    if (quoteTypes.every((type) => !clean[type].trim())) return { error: "Paste a quote into at least one of the tabs first." };
    try {
        return { fill: await fillFromText(clean, toIsoDate(new Date())) };
    } catch (err) {
        if (err instanceof ClaudeError) return { error: err.message };
        throw err;
    }
}

// What the summary is written from: everything in the quote form, tier by
// tier (its title, legs, price breakdown, ticked incentives and pasted text).
export type SummaryInput = {
    tier: QuoteType;
    title: string;
    currency: string;
    legs: {
        kind: string;
        title: string;
        startDate: string;
        endDate: string;
        details: string;
        priceLines: { label: string; amount: string; currency: string }[];
        // Its price is part of another part's.
        priceIncluded?: boolean;
    }[];
    // Charges not tied to one part.
    priceLines: { label: string; amount: string; currency: string }[];
    incentiveIds: string[];
    pastedText: string;
}[];

export type SummaryState = { error?: string; summary?: string };

// Writes the trip summary with Claude from the whole form. Only when the
// agent asks: by then the three quotes are filled in.
export async function writeTripSummary(trip: SummaryInput): Promise<SummaryState> {
    await requireAccount();
    if (!Array.isArray(trip)) return { error: "Fill in the quotes first." };
    const tiers = trip.filter((t) => quoteTypes.includes(t?.tier));
    const hasTrip = tiers.some((t) => t.title?.trim() || t.legs?.some((leg) => leg.title?.trim()) || t.pastedText?.trim());
    if (!hasTrip) return { error: "Fill in at least one quote first." };

    // Incentives are looked up here, so their wording is what the email says.
    const ids = [...new Set(tiers.flatMap((t) => (Array.isArray(t.incentiveIds) ? t.incentiveIds.map(String) : [])))];
    const catalog = ids.length
        ? await db
              .select({ id: incentiveType.id, title: incentiveType.title, description: incentiveType.description })
              .from(incentiveType)
              .where(inArray(incentiveType.id, ids))
        : [];
    const byId = new Map(catalog.map((c) => [c.id, c]));
    const context = tiers.map((t) => ({
        option: tierLabels[t.tier],
        title: t.title,
        currency: t.currency,
        legs: t.legs,
        otherCharges: t.priceLines,
        incentives: (t.incentiveIds ?? []).flatMap((id) => {
            const c = byId.get(String(id));
            return c ? [{ title: c.title, description: c.description ?? "" }] : [];
        }),
        pastedText: t.pastedText,
    }));
    if (JSON.stringify(context).length > SUMMARY_CONTEXT_MAX) {
        return { error: "There's too much in the form to summarize. Shorten the pasted text." };
    }
    try {
        const summary = await writeSummary(context);
        if (!summary) return { error: "Claude needs more about the trip to write a summary. Add the quotes' details first." };
        return { summary: summary.slice(0, SUMMARY_MAX) };
    } catch (err) {
        if (err instanceof ClaudeError) return { error: err.message };
        throw err;
    }
}

export type SaveDraftState = { error?: string; savedAt?: Date };

// "Save progress": keeps the whole quote form, finished or not, so it's
// there again next time the person opens the quote page. Each person has one
// saved form; saving replaces it. It's removed when its email is made, or
// when the form is cleared.
export async function saveQuoteDraft(raw: unknown): Promise<SaveDraftState> {
    const account = await requireAccount();
    const data = reviveSavedQuote(raw);
    const label =
        data.guestName.trim() || data.tiers.promo.title.trim() || data.guestProfileNum.trim() || "Untitled trip";
    await db.transaction(async (tx) => {
        await tx.delete(quoteDraft).where(eq(quoteDraft.accountId, account.id));
        await tx.insert(quoteDraft).values({ accountId: account.id, label, data });
    });
    return { savedAt: new Date() };
}

// "Clear": removes the person's saved form.
export async function clearQuoteDraft(): Promise<void> {
    const account = await requireAccount();
    await db.delete(quoteDraft).where(eq(quoteDraft.accountId, account.id));
}

export type DraftState = { error?: string; needsSignIn?: boolean };

// Saves a generated email as a draft in the signed-in person's Outlook.
// Bound to the email's id on the page: createOutlookDraft.bind(null, id).
export async function createOutlookDraft(emailId: number): Promise<DraftState> {
    const account = await currentAccount();
    if (!account) return { error: "Sign in with Microsoft first.", needsSignIn: true };

    const row = await getEmail(emailId);
    if (!row) return { error: "This email no longer exists." };

    let draft: { id: string; webLink: string };
    try {
        // Attach the app's images to the message so they show up for the guest.
        const { html, images } = await inlineImages(row.email.html);
        draft = await createDraft(account.id, {
            subject: QUOTE_EMAIL_SUBJECT,
            html,
            to: { address: row.guest.guestEmail, name: row.guest.guestName },
            images,
        });
    } catch (err) {
        if (err instanceof EmailTooLargeError) {
            return { error: `The email's images are too large for Outlook (${err.message}, 3MB max).` };
        }
        if (err instanceof MicrosoftAuthError) {
            console.warn("Outlook draft needs sign-in again:", err.message);
            return { error: "Your Microsoft sign-in has expired. Sign in again, then retry.", needsSignIn: true };
        }
        console.error("Creating the Outlook draft failed:", err);
        return { error: "Outlook didn't accept the draft. Try again in a moment." };
    }

    await db
        .update(email)
        .set({ outlookDraftId: draft.id, outlookDraftLink: draft.webLink, outlookDraftAt: new Date() })
        .where(eq(email.id, emailId));
    revalidatePath(`/emails/${emailId}`);
    return {};
}

// Signing out goes to the landing page that the server shows at the root of
// the domain (deploy/landing/), where people pick an app. Locally there's no
// landing page (the root just leads back into this app and its sign-in), so
// it goes to the signed-out page instead.
export async function signOut(): Promise<void> {
    await endSession();
    const site = new URL(appUrl());
    if (["localhost", "127.0.0.1"].includes(site.hostname)) redirect("/auth/signed-out");
    redirect(`${site.origin}/`);
}
