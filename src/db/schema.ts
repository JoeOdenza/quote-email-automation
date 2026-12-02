import { sql } from "drizzle-orm";
import {
    blob,
    check,
    index,
    integer,
    sqliteTable,
    text,
    unique,
} from "drizzle-orm/sqlite-core";
import { quoteTypes } from "../libs/tiers";
import type { LegKind } from "../libs/types";
import type { Currency } from "../libs/tiers";
import type { SavedQuote } from "../libs/quote-draft";

// One leg of a quote as stored: its dates as "YYYY-MM-DD" (end equal to
// start for a single-day leg such as a flight).
export type StoredLeg = {
    kind: LegKind;
    title: string;
    startDate: string;
    endDate: string;
    details: string;
    // What this part costs (missing on quotes made before parts had prices).
    priceLines?: StoredPriceLine[];
};
// A breakdown line as stored: its amount in the quote's currency. A line
// charged in the other currency also keeps what it was charged and the rate
// it was converted at (1 USD = usdToCad CAD), which the email shows.
export type StoredPriceLine = {
    label: string;
    amountCents: number;
    original?: { amountCents: number; currency: Currency; usdToCad: number };
};

const createdAt = () =>
    integer("created_at", { mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`);

// One per signed-in person: the details their emails are signed with. Their
// emails are found through it (email.agentId), so each person sees only theirs.
export const agent = sqliteTable("agent", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // The Microsoft account these details belong to. Null only for details
    // saved before settings were per person; see libs/agent-owner.ts.
    accountId: text("account_id")
        .unique()
        .references(() => microsoftAccount.id),
    name: text("name").notNull(),
    agentNum: text("agent_num").notNull().unique(),
    email: text("email").notNull(),
    phone: text("phone").notNull(),
    schedule: text("schedule"),
    createdAt: createdAt(),
});

export const guest = sqliteTable("guest", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    // ClientBase profile number: the key for matching guests to ClientBase
    // and for creating activities there once the API is available.
    guestProfileNum: text("guest_profile_num").notNull().unique(),
    guestName: text("guest_name").notNull(),
    guestEmail: text("guest_email").notNull(),
    // 'manual' = entered by an agent; 'clientbase' = confirmed against ClientBase.
    source: text("source", { enum: ["manual", "clientbase"] })
        .notNull()
        .default("manual"),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`)
        .$onUpdate(() => new Date()),
});

export const email = sqliteTable(
    "email",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        guestId: integer("guest_id")
            .notNull()
            .references(() => guest.id),
        agentId: integer("agent_id")
            .notNull()
            .references(() => agent.id),
        // The guest's name and email as entered for this email. The guest row
        // holds only the latest ones for that profile number, which a newer
        // quote can change. Null only on emails made before these existed.
        guestName: text("guest_name"),
        guestEmail: text("guest_email"),
        // The email exactly as generated (image URLs already absolute), so
        // later edits to agent settings don't change past emails.
        html: text("html").notNull(),
        // The banner shown at the top of the email: an uploaded image
        // ("/uploads/<id>") or the default one.
        heroSrc: text("hero_src"),
        // The trip summary shown under the banner. Null when there's none,
        // and on emails made before it existed.
        summary: text("summary"),
        sentAt: integer("sent_at", { mode: "timestamp" }),
        // Set once the matching activity has been created in ClientBase.
        // Rows with sent_at set and this null still need syncing.
        clientbaseActivityId: text("clientbase_activity_id"),
        clientbaseSyncedAt: integer("clientbase_synced_at", { mode: "timestamp" }),
        // The most recent draft made from this email in the agent's Outlook.
        outlookDraftId: text("outlook_draft_id"),
        outlookDraftLink: text("outlook_draft_link"),
        outlookDraftAt: integer("outlook_draft_at", { mode: "timestamp" }),
        createdAt: createdAt(),
    },
    (t) => [index("email_guest_idx").on(t.guestId), index("email_agent_idx").on(t.agentId)],
);

export const quoteLayer = sqliteTable(
    "quote_layer",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        emailId: integer("email_id")
            .notNull()
            .references(() => email.id, { onDelete: "cascade" }),
        quoteType: text("quote_type", { enum: quoteTypes }).notNull(),
        // Stored in cents: SQLite has no decimal type, and floats round.
        priceCents: integer("price_cents").notNull(),
        currency: text("currency").notNull(), // ISO 4217, e.g. 'USD'
        title: text("title"),
        nights: integer("nights"),
        // Calendar dates, "YYYY-MM-DD".
        checkIn: text("check_in"),
        checkOut: text("check_out"),
        // The nights and dates as shown in the email, e.g. "5 nights · Mar 12–17, 2027".
        duration: text("duration"),
        // The accommodation description. Only on quotes made before quotes
        // had legs (the single leg's details took its place).
        description: text("description"),
        // The parts of the trip in order (a hotel stay, a cruise, a flight),
        // as JSON. Null only on quotes made before quotes had legs, which
        // were one stay (title, dates and description above).
        legs: text("legs", { mode: "json" }).$type<StoredLeg[]>(),
        // The price breakdown shown above the total, as JSON; amounts in
        // cents, summing to price_cents. Null only on quotes made before the
        // breakdown was required.
        priceLines: text("price_lines", { mode: "json" }).$type<StoredPriceLine[]>(),
        authFormLink: text("auth_form_link"),
        imageSrc: text("image_src"),
    },
    (t) => [
        unique("quote_layer_email_type_uq").on(t.emailId, t.quoteType),
        check(
            "quote_layer_type_ck",
            sql`${t.quoteType} IN ('promo', 'upgrade', 'hailMary')`,
        ),
        check("quote_layer_price_ck", sql`${t.priceCents} >= 0`),
        check("quote_layer_currency_ck", sql`length(${t.currency}) = 3`),
    ],
);

// Settings shared by everyone, one row each, by key. So far only
// "usdToCad": the exchange rate new quotes start with, e.g. "1.30" (see
// libs/exchange.ts). A missing row means the default.
export const appSetting = sqliteTable("app_setting", {
    key: text("key").primaryKey(),
    value: text("value").notNull(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`)
        .$onUpdate(() => new Date()),
});

// A quote form saved part way ("Save progress"), put back when its person
// next opens the quote page. One per person (saving replaces it); deleted
// when its email is made or the form is cleared.
// The form's contents are kept as they were (libs/quote-draft.ts's
// SavedQuote), unchecked: they're checked when the email is made.
export const quoteDraft = sqliteTable(
    "quote_draft",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        accountId: text("account_id")
            .notNull()
            .references(() => microsoftAccount.id, { onDelete: "cascade" }),
        // What it's of, for anyone looking in the database: the guest's name,
        // or the Base quote's title.
        label: text("label").notNull(),
        data: text("data", { mode: "json" }).$type<SavedQuote>().notNull(),
        createdAt: createdAt(),
        updatedAt: integer("updated_at", { mode: "timestamp" })
            .notNull()
            .default(sql`(unixepoch())`)
            .$onUpdate(() => new Date()),
    },
    (t) => [index("quote_draft_account_idx").on(t.accountId)],
);

// Images uploaded from the app (theme pictures and incentive icons), served
// at /uploads/<id>.
// Stored in the database so they keep working after a rebuild or redeploy.
export const upload = sqliteTable("upload", {
    id: text("id").primaryKey(),
    contentType: text("content_type").notNull(),
    data: blob("data", { mode: "buffer" }).notNull(),
    createdAt: createdAt(),
});

// An email theme, shared by everyone: a name, a preset colour scheme
// (libs/color-schemes.ts) and its four pictures, each an upload
// ("/uploads/<id>"). Replacing a picture stores a new upload, so emails
// already made keep the pictures they were made with.
export const theme = sqliteTable("theme", {
    id: integer("id").primaryKey({ autoIncrement: true }),
    name: text("name").notNull().unique(),
    colorScheme: text("color_scheme").notNull(),
    bannerSrc: text("banner_src").notNull(),
    baseSrc: text("base_src").notNull(),
    upgradeSrc: text("upgrade_src").notNull(),
    premiumSrc: text("premium_src").notNull(),
    // Retired themes are no longer offered on the quote form.
    active: integer("active", { mode: "boolean" }).notNull().default(true),
    // Who made it, for reference only: everyone can use and edit every theme.
    createdBy: text("created_by").references(() => microsoftAccount.id),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`)
        .$onUpdate(() => new Date()),
});

// The catalog: one row per kind of incentive ('travel', 'hotel', ...).
export const incentiveType = sqliteTable("incentive_type", {
    id: text("id").primaryKey(),
    type: text("type"),
    title: text("title").notNull(),
    description: text("description"),
    srcImg: text("src_img"),
    // Internal Odenza code, e.g. 'DCOGC'. Shown to agents, never in the email.
    code: text("code"),
    // Retired incentives stay in the table so past emails' records still
    // resolve, but they're no longer offered on the form.
    active: integer("active", { mode: "boolean" }).notNull().default(true),
});

// One issued incentive with its own unique code.
export const incentive = sqliteTable(
    "incentive",
    {
        incentiveCode: text("incentive_code").primaryKey(),
        quoteLayerId: integer("quote_layer_id")
            .notNull()
            .references(() => quoteLayer.id, { onDelete: "cascade" }),
        incentiveTypeId: text("incentive_type_id")
            .notNull()
            .references(() => incentiveType.id),
        activatedAt: integer("activated_at", { mode: "timestamp" }),
    },
    (t) => [index("incentive_quote_layer_idx").on(t.quoteLayerId)],
);

// Who changed which incentive, theme or shared setting, and how. Rows are
// only ever added.
// The person's name and email and the item's name are copied in, so the log
// still reads correctly after someone's account or the item itself is gone
// (hence no foreign keys). See libs/change-log.ts.
export const changeLog = sqliteTable(
    "change_log",
    {
        id: integer("id").primaryKey({ autoIncrement: true }),
        accountId: text("account_id").notNull(),
        accountName: text("account_name").notNull(),
        accountEmail: text("account_email").notNull(),
        entityType: text("entity_type", { enum: ["incentive", "theme", "setting"] }).notNull(),
        // incentive_type.id, theme.id as text, or app_setting.key.
        entityId: text("entity_id").notNull(),
        entityName: text("entity_name").notNull(),
        action: text("action", { enum: ["created", "edited", "retired", "restored", "deleted"] }).notNull(),
        // For edits, a JSON array of { field, from?, to? }. A field with no
        // from/to is a replaced picture.
        details: text("details"),
        createdAt: createdAt(),
    },
    (t) => [index("change_log_entity_idx").on(t.entityType, t.entityId)],
);

// A Microsoft account that has signed in to the app. Tokens are encrypted
// (see libs/crypto.ts) so a copy of the database alone can't read mail.
export const microsoftAccount = sqliteTable("microsoft_account", {
    // The Microsoft Graph user id.
    id: text("id").primaryKey(),
    email: text("email").notNull(),
    name: text("name").notNull(),
    accessToken: text("access_token").notNull(),
    accessTokenExpiresAt: integer("access_token_expires_at", { mode: "timestamp" }).notNull(),
    refreshToken: text("refresh_token").notNull(),
    createdAt: createdAt(),
    updatedAt: integer("updated_at", { mode: "timestamp" })
        .notNull()
        .default(sql`(unixepoch())`)
        .$onUpdate(() => new Date()),
});

// A signed-in browser. The cookie holds a random token; only its SHA-256
// hash is stored, so the table can't be used to hijack sessions.
export const session = sqliteTable(
    "session",
    {
        tokenHash: text("token_hash").primaryKey(),
        accountId: text("account_id")
            .notNull()
            .references(() => microsoftAccount.id, { onDelete: "cascade" }),
        expiresAt: integer("expires_at", { mode: "timestamp" }).notNull(),
        createdAt: createdAt(),
    },
    (t) => [index("session_account_idx").on(t.accountId)],
);
