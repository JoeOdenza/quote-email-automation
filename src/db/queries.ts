import "server-only";
import { and, asc, count, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from ".";
import { agent, appSetting, changeLog, email, guest, incentive, incentiveType, quoteDraft, quoteLayer, theme } from "./schema";
import { requireAccount } from "@/libs/session";
import { quoteTypes } from "@/libs/tiers";
import { reviveSavedQuote } from "@/libs/quote-draft";
import { DEFAULT_USD_TO_CAD, parseRate } from "@/libs/exchange";

// Every query checks for a signed-in, allowed Microsoft account first, so no
// page or action can read data without one, whatever proxy.ts lets through.

// The signed-in person's agent details (their Settings), or null if they
// haven't saved any yet. Each person has their own.
export async function getAgent() {
    const account = await requireAccount();
    const [row] = await db.select().from(agent).where(eq(agent.accountId, account.id));
    return row ?? null;
}

// The signed-in person's saved quote form ("Save progress"), or null if
// there's none. There's one at most; the newest wins if an older version of
// the app left several.
export async function getQuoteDraft() {
    const account = await requireAccount();
    const [row] = await db
        .select({ data: quoteDraft.data, updatedAt: quoteDraft.updatedAt })
        .from(quoteDraft)
        .where(eq(quoteDraft.accountId, account.id))
        .orderBy(desc(quoteDraft.updatedAt), desc(quoteDraft.id))
        .limit(1);
    return row ? { data: reviveSavedQuote(row.data), savedAt: row.updatedAt } : null;
}

// The exchange rate new quotes start with (1 USD = this many CAD), shared by
// everyone and set in Settings.
export async function getUsdToCad(): Promise<number> {
    await requireAccount();
    const [row] = await db.select({ value: appSetting.value }).from(appSetting).where(eq(appSetting.key, "usdToCad"));
    return (row && parseRate(row.value)) || DEFAULT_USD_TO_CAD;
}

// The incentives agents can currently offer.
export async function listIncentiveTypes() {
    await requireAccount();
    return db
        .select()
        .from(incentiveType)
        .where(eq(incentiveType.active, true))
        .orderBy(asc(incentiveType.title));
}

// Emails belong to the person whose agent details they were made with, and
// each person only sees their own.
export async function listEmails() {
    const account = await requireAccount();
    return db
        .select({
            id: email.id,
            createdAt: email.createdAt,
            // As entered for this email (older emails: the guest's latest name).
            guestName: sql<string>`coalesce(${email.guestName}, ${guest.guestName})`,
            guestProfileNum: guest.guestProfileNum,
        })
        .from(email)
        .innerJoin(guest, eq(email.guestId, guest.id))
        .innerJoin(agent, eq(email.agentId, agent.id))
        .where(eq(agent.accountId, account.id))
        .orderBy(desc(email.id));
}

// One of the signed-in person's emails, or null if it doesn't exist or is
// someone else's (so another person's email can't be opened by its number).
export async function getEmail(id: number) {
    const account = await requireAccount();
    const [row] = await db
        .select({ email, guest })
        .from(email)
        .innerJoin(guest, eq(email.guestId, guest.id))
        .innerJoin(agent, eq(email.agentId, agent.id))
        .where(and(eq(email.id, id), eq(agent.accountId, account.id)));
    if (!row) return null;

    const layers = await db.select().from(quoteLayer).where(eq(quoteLayer.emailId, id));
    const incentives = layers.length
        ? await db
              .select({
                  code: incentive.incentiveCode,
                  quoteLayerId: incentive.quoteLayerId,
                  title: incentiveType.title,
                  activatedAt: incentive.activatedAt,
              })
              .from(incentive)
              .innerJoin(incentiveType, eq(incentive.incentiveTypeId, incentiveType.id))
              .where(inArray(incentive.quoteLayerId, layers.map((l) => l.id)))
        : [];

    const order = (type: string) => quoteTypes.indexOf(type as (typeof quoteTypes)[number]);
    return {
        email: row.email,
        // The name and email as entered for this email, which a later quote for
        // the same profile number may have changed on the guest row.
        guest: {
            ...row.guest,
            guestName: row.email.guestName ?? row.guest.guestName,
            guestEmail: row.email.guestEmail ?? row.guest.guestEmail,
        },
        layers: layers
            .sort((a, b) => order(a.quoteType) - order(b.quoteType))
            .map((layer) => ({
                ...layer,
                incentives: incentives.filter((i) => i.quoteLayerId === layer.id),
            })),
    };
}

// Every incentive, active first, with how many times each has been issued.
export async function listAllIncentiveTypes() {
    await requireAccount();
    return db
        .select({
            id: incentiveType.id,
            title: incentiveType.title,
            description: incentiveType.description,
            code: incentiveType.code,
            srcImg: incentiveType.srcImg,
            active: incentiveType.active,
            issued: count(incentive.incentiveCode),
        })
        .from(incentiveType)
        .leftJoin(incentive, eq(incentive.incentiveTypeId, incentiveType.id))
        .groupBy(incentiveType.id)
        .orderBy(desc(incentiveType.active), asc(incentiveType.title));
}

// One incentive, with how many times it has been issued.
export async function getIncentiveType(id: string) {
    await requireAccount();
    const [row] = await db
        .select({
            id: incentiveType.id,
            title: incentiveType.title,
            description: incentiveType.description,
            code: incentiveType.code,
            srcImg: incentiveType.srcImg,
            active: incentiveType.active,
            issued: count(incentive.incentiveCode),
        })
        .from(incentiveType)
        .leftJoin(incentive, eq(incentive.incentiveTypeId, incentiveType.id))
        .where(eq(incentiveType.id, id))
        .groupBy(incentiveType.id);
    return row ?? null;
}

// Themes are shared by everyone. These are the ones offered on the quote form.
export async function listActiveThemes() {
    await requireAccount();
    return db.select().from(theme).where(eq(theme.active, true)).orderBy(asc(theme.name));
}

// Every theme, active first, for the Themes page.
export async function listAllThemes() {
    await requireAccount();
    return db.select().from(theme).orderBy(desc(theme.active), asc(theme.name));
}

// Changes to incentives and themes, newest first: all of them, or one item's.
export async function listChanges(filter?: { entityType: "incentive" | "theme"; entityId: string | number }, limit = 200) {
    await requireAccount();
    return db
        .select()
        .from(changeLog)
        .where(
            filter &&
                and(eq(changeLog.entityType, filter.entityType), eq(changeLog.entityId, String(filter.entityId))),
        )
        .orderBy(desc(changeLog.id))
        .limit(limit);
}

export async function getTheme(id: number) {
    await requireAccount();
    const [row] = await db.select().from(theme).where(eq(theme.id, id));
    return row ?? null;
}
