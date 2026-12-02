"use client";

import Link from "next/link";
import { startTransition, useActionState, useEffect, useRef, useState, type FormEvent } from "react";
import {
    createQuoteEmail,
    clearQuoteDraft,
    fillQuoteWithClaude,
    previewQuoteEmail,
    saveQuoteDraft,
    writeTripSummary,
    type FormState,
    type PreviewState,
} from "./actions";
import { Accordion, StepNumber } from "./ui/accordion";
import { ClaudeFill } from "./ui/claude-fill";
import { Field, FormMessage, Input, Section, inputClass, primaryButton } from "./ui/form";
import { ClaudeNote, TierFields, money } from "./ui/tier-fields";
import { PROFILE_NUM_PATTERN } from "@/libs/validation";
import { withBasePath } from "@/libs/base-path";
import { getColorScheme, swatchColors } from "@/libs/color-schemes";
import { allLines, applyFill, draftTotalCents, emptySavedQuote, type SavedQuote, type TierDraft } from "@/libs/quote-draft";
import { parseRate } from "@/libs/exchange";
import { quoteTypes, tierLabels, type QuoteType } from "@/libs/tiers";

const SUMMARY_MAX = 1000; // the server's limit (actions.ts)

const priceLine = ({ label, amount, currency }: TierDraft["lines"][number]) => ({ label, amount, currency });

const secondaryButton =
    "whitespace-nowrap rounded-md border border-zinc-300 bg-white px-4 py-2.5 text-sm font-semibold text-zinc-700 shadow-sm hover:bg-zinc-50 disabled:cursor-not-allowed disabled:opacity-60";

// What a closed tier section shows next to its heading.
function tierPreview(draft: TierDraft): string {
    const parts = draft.legs.length > 1 ? ` · ${draft.legs.length} parts` : "";
    return draft.title ? `${draft.title}${parts}` : "";
}

const savedAtFormat = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

export type ThemeOption = { id: number; name: string; colorScheme: string; bannerSrc: string };

// Picks the email's theme (its pictures and colours), with its banner and a
// strip of its main colours so agents can see what they're choosing.
function ThemePicker({ themes, initialId }: { themes: ThemeOption[]; initialId: string }) {
    const [id, setId] = useState<string>(
        themes.some((theme) => String(theme.id) === initialId) ? initialId : String(themes[0]?.id ?? ""),
    );
    if (themes.length === 0) {
        return (
            <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                There are no themes yet, and every email needs one.{" "}
                <Link href="/themes/new" className="font-semibold underline">
                    Add one on the Themes page
                </Link>
                .
            </p>
        );
    }
    const chosen = themes.find((theme) => String(theme.id) === id);
    const palette = chosen && getColorScheme(chosen.colorScheme)?.palette;
    return (
        <div className="flex flex-col gap-4 sm:grid sm:grid-cols-[16rem_minmax(0,1fr)]">
            <div className="flex flex-col gap-3">
                <Field label="Theme" hint="Sets the banner, the three quote pictures and the email's colours.">
                    <select name="theme" value={id} onChange={(e) => setId(e.target.value)} className={inputClass}>
                        {themes.map((theme) => (
                            <option key={theme.id} value={theme.id}>
                                {theme.name}
                            </option>
                        ))}
                    </select>
                </Field>
                {palette && (
                    <div aria-hidden="true" className="flex h-6 overflow-hidden rounded-md border border-zinc-200">
                        {swatchColors(palette).map((color) => (
                            <span key={color} className="flex-1" style={{ backgroundColor: color }} />
                        ))}
                    </div>
                )}
            </div>
            {chosen && (
                // eslint-disable-next-line @next/next/no-img-element -- uploads, shown as stored
                <img
                    src={withBasePath(chosen.bannerSrc)}
                    alt=""
                    width={720}
                    height={200}
                    className="aspect-[18/5] w-full rounded-md border border-zinc-200 object-cover sm:aspect-auto sm:h-0 sm:min-h-full sm:max-w-[31rem] sm:justify-self-center"
                />
            )}
        </div>
    );
}

type IncentiveOption = { id: string; title: string; description: string | null; code: string | null };

const tierHints: Record<QuoteType, string> = {
    promo: "The quote you discussed with the guest.",
    upgrade: "A step up from the base quote.",
    hailMary: "The top-tier offer.",
};

type QuoteFormProps = {
    incentives: IncentiveOption[];
    themes: ThemeOption[];
    hasAgent: boolean;
    // The person's saved progress, if any.
    saved: { data: SavedQuote; savedAt: Date } | null;
    // The exchange rate in Settings (1 USD in CAD), for quotes with charges
    // in both currencies.
    usdToCad: number;
};

// The form, then a preview of the email. The email is only made by "Save
// email" on the preview. "Save progress" keeps the form, finished or not, and
// it's put back here next time (`saved`) until its email is made; "Clear"
// starts an empty form and removes what was saved.
export function QuoteForm({ saved, ...props }: QuoteFormProps) {
    // A new key gives a fresh form, filled with `initial`.
    const [session, setSession] = useState(() => ({ key: 0, initial: saved?.data ?? emptySavedQuote() }));
    const [clearError, setClearError] = useState<string>();
    // Set by the form when it has changes that aren't saved.
    const dirty = useRef(false);
    const setDirty = (value: boolean) => {
        dirty.current = value;
    };

    async function onClear() {
        const message = saved || dirty.current
            ? "Clear the form? Everything in it, including saved progress, will be removed."
            : "Clear the form?";
        if (!window.confirm(message)) return;
        setClearError(undefined);
        try {
            await clearQuoteDraft();
        } catch {
            setClearError("The saved progress couldn't be removed. Try Clear again.");
            return;
        }
        dirty.current = false;
        setSession((s) => ({ key: s.key + 1, initial: emptySavedQuote() }));
    }

    // Warn before leaving the page with changes that aren't saved.
    useEffect(() => {
        const onBeforeUnload = (event: BeforeUnloadEvent) => {
            if (dirty.current) event.preventDefault();
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        return () => window.removeEventListener("beforeunload", onBeforeUnload);
    }, []);

    return (
        <>
            <FormMessage error={clearError} />
            <QuoteFormSteps
                key={session.key}
                {...props}
                initial={session.initial}
                // Only the form first shown is the saved one.
                savedAt={session.key === 0 ? saved?.savedAt : undefined}
                setDirty={setDirty}
                onClear={onClear}
            />
        </>
    );
}

type TierCardProps = {
    type: QuoteType;
    draft: TierDraft;
    usdToCad: number;
    onChange: (draft: TierDraft) => void;
    base?: TierDraft;
    incentives: IncentiveOption[];
    // The incentives ticked when the form was opened (saved progress).
    ticked: string[];
};

// One tier's card: ① its trip and ② its price, one open at a time (opening
// one closes the other), and ③ its incentives, always open. On a Preview
// with problems, the section holding the card's first one opens; a closed
// section with problems of its own is outlined in red (globals.css).
function TierCard({ type, draft, usdToCad, onChange, base, incentives, ticked }: TierCardProps) {
    const [openPart, setOpenPart] = useState<"trip" | "price" | null>("trip");
    // The browser fires "invalid" for every bad field before pointing at the
    // first; only the first in this card picks the section to open.
    const claimed = useRef(false);

    function onInvalidCapture(event: FormEvent<HTMLDivElement>) {
        if (claimed.current) return;
        const section = (event.target as HTMLElement).closest<HTMLDetailsElement>("details[data-part]");
        if (!section) return;
        claimed.current = true;
        setTimeout(() => (claimed.current = false));
        // Opened right away, not on the next render: the browser points at
        // the field straight after this, and can't inside a closed section.
        for (const other of event.currentTarget.querySelectorAll<HTMLDetailsElement>("details[data-part]")) {
            other.open = other === section;
        }
        setOpenPart(section.dataset.part as "trip" | "price");
    }

    const total = draftTotalCents(
        allLines(draft),
        draft.currency,
        draft.rate ? parseRate(draft.rate) : usdToCad,
    );
    const fieldsProps = { type, draft, defaultUsdToCad: usdToCad, onChange, base };
    const toggle = (part: "trip" | "price") => (open: boolean) =>
        setOpenPart(open ? part : openPart === part ? null : openPart);

    return (
        <Section title={`${tierLabels[type]} Quote`}>
            <p className="-mt-2 mb-4 text-xs text-zinc-500">{tierHints[type]}</p>
            <div className="flex flex-col gap-3" onInvalidCapture={onInvalidCapture}>
                <ClaudeNote note={draft.note} />
                <Accordion
                    number={1}
                    summary="Trip"
                    previewText={tierPreview(draft)}
                    open={openPart === "trip"}
                    onOpenChange={toggle("trip")}
                    data-part="trip"
                >
                    <TierFields part="trip" {...fieldsProps} />
                </Accordion>
                <Accordion
                    number={2}
                    summary="Price"
                    previewText={total ? money(total, draft.currency) : ""}
                    open={openPart === "price"}
                    onOpenChange={toggle("price")}
                    data-part="price"
                >
                    <TierFields part="price" {...fieldsProps} />
                </Accordion>
                <fieldset className="rounded-md border border-zinc-200">
                    <legend className="sr-only">Incentives</legend>
                    <div aria-hidden="true" className="flex items-center gap-2 border-b border-zinc-200 px-3 py-2.5 text-sm font-medium text-zinc-800">
                        <StepNumber number={3} />
                        Incentives
                    </div>
                    <div className="px-3 pt-3 pb-4">
                        {incentives.length === 0 ? (
                            <p className="text-xs text-zinc-500">No incentives set up yet.</p>
                        ) : (
                            <div className="flex flex-col gap-2">
                                {incentives.map((incentive) => (
                                    <label
                                        key={incentive.id}
                                        className="flex cursor-pointer items-start gap-2.5 rounded-md border border-zinc-200 px-3 py-2 hover:bg-zinc-50 has-[:checked]:border-[#0045a5] has-[:checked]:bg-[#f4f7fb]"
                                    >
                                        <input
                                            type="checkbox"
                                            name={`${type}.incentives`}
                                            value={incentive.id}
                                            defaultChecked={ticked.includes(incentive.id)}
                                            className="mt-0.5 size-4 accent-[#0045a5]"
                                        />
                                        <span className="text-sm">
                                            <span className="font-medium text-zinc-900">{incentive.title}</span>
                                            {incentive.code && (
                                                <code className="ml-1.5 font-mono text-[11px] text-zinc-500">{incentive.code}</code>
                                            )}
                                            {incentive.description && (
                                                <span className="block text-xs text-zinc-500">{incentive.description}</span>
                                            )}
                                        </span>
                                    </label>
                                ))}
                            </div>
                        )}
                    </div>
                </fieldset>
            </div>
        </Section>
    );
}

type StepsProps = Omit<QuoteFormProps, "saved"> & {
    initial: SavedQuote;
    // When `initial` was saved, if it's saved progress.
    savedAt?: Date;
    setDirty: (dirty: boolean) => void;
    onClear: () => void;
};

function QuoteFormSteps({ incentives, themes, hasAgent, usdToCad, initial, savedAt, setDirty, onClear }: StepsProps) {
    const formRef = useRef<HTMLFormElement>(null);
    const [preview, previewAction, previewing] = useActionState<PreviewState, FormData>(previewQuoteEmail, {});
    const [saved, saveAction, saving] = useActionState<FormState, FormData>(createQuoteEmail, {});
    const [wantsPreview, setWantsPreview] = useState(false);
    const showPreview = wantsPreview && !previewing && preview.html !== undefined;

    // The tiers' trips and prices, the pasted text and the summary are held
    // here, rather than only in their inputs, so Claude can fill them in.
    const [drafts, setDraftsState] = useState<Record<QuoteType, TierDraft>>(initial.tiers);
    const [pasted, setPastedState] = useState<Record<QuoteType, string>>(initial.pasted);
    const [summary, setSummaryState] = useState(initial.summary);
    const changed = () => setDirty(true);
    const setDrafts: typeof setDraftsState = (value) => {
        changed();
        setDraftsState(value);
    };
    const setPasted = (value: Record<QuoteType, string>) => {
        changed();
        setPastedState(value);
    };
    const setSummary = (value: string) => {
        changed();
        setSummaryState(value);
    };

    const [filling, setFilling] = useState(false);
    const [fillResult, setFillResult] = useState<{ error?: string; done?: string }>({});
    const [writingSummary, setWritingSummary] = useState(false);
    const [summaryError, setSummaryError] = useState<string>();
    const [savingProgress, setSavingProgress] = useState(false);
    // Set by the first Preview attempt, after which missing boxes show red.
    const [attempted, setAttempted] = useState(false);
    const [missingMessage, setMissingMessage] = useState(false);
    const [progress, setProgress] = useState<{ error?: string; savedAt?: Date }>({ savedAt });

    async function onFill(texts: Record<QuoteType, string>) {
        setFilling(true);
        setFillResult({});
        try {
            const result = await fillQuoteWithClaude(texts);
            if (!result.fill) {
                setFillResult({ error: result.error ?? "Claude couldn't fill the form. Try again." });
                return;
            }
            const { tiers } = result.fill;
            setDrafts((current) => {
                const next = { ...current };
                for (const type of quoteTypes) {
                    const fill = tiers[type];
                    if (fill) next[type] = applyFill(current[type], fill);
                }
                return next;
            });
            const filled = quoteTypes.filter((type) => tiers[type]).map((type) => tierLabels[type]);
            setFillResult({
                done: filled.length
                    ? `Filled in the ${filled.join(", ")} ${filled.length === 1 ? "quote" : "quotes"}. Check each field, and fill in anything left blank.`
                    : "Claude didn't find anything to fill in. Check the pasted text.",
            });
        } catch {
            setFillResult({ error: "Claude couldn't be reached. Try again in a moment." });
        } finally {
            setFilling(false);
        }
    }

    // Each tier's ticked incentives, read from the form's checkboxes.
    function tickedIncentives(): Record<QuoteType, string[]> {
        const formData = new FormData(formRef.current!);
        return Object.fromEntries(
            quoteTypes.map((type) => [type, formData.getAll(`${type}.incentives`).map(String)]),
        ) as Record<QuoteType, string[]>;
    }

    // The summary is written from the whole form, so it's left until the
    // agent asks for it (at the bottom, once the quotes are done).
    async function onWriteSummary() {
        setWritingSummary(true);
        setSummaryError(undefined);
        const ticked = tickedIncentives();
        try {
            const result = await writeTripSummary(
                quoteTypes.map((type) => ({
                    tier: type,
                    title: drafts[type].title,
                    currency: drafts[type].currency,
                    legs: drafts[type].legs.map(({ kind, title, start, end, details, lines, included }) => ({
                        kind,
                        title,
                        startDate: start,
                        endDate: end,
                        details,
                        priceLines: included ? [] : lines.map(priceLine),
                        priceIncluded: included,
                    })),
                    priceLines: drafts[type].lines.map(priceLine),
                    incentiveIds: ticked[type],
                    pastedText: pasted[type],
                })),
            );
            if (result.summary) setSummary(result.summary);
            else setSummaryError(result.error ?? "Claude couldn't write a summary. Try again.");
        } catch {
            setSummaryError("Claude couldn't be reached. Try again in a moment.");
        } finally {
            setWritingSummary(false);
        }
    }

    // "Save progress": everything on the form, valid or not, as a saved trip.
    async function onSaveProgress() {
        const formData = new FormData(formRef.current!);
        const field = (name: string) => String(formData.get(name) ?? "");
        const data: SavedQuote = {
            guestName: field("guestName"),
            guestEmail: field("guestEmail"),
            guestProfileNum: field("guestProfileNum"),
            themeId: field("theme"),
            tiers: drafts,
            incentives: tickedIncentives(),
            pasted,
            summary,
        };
        setSavingProgress(true);
        setProgress({});
        // Changes made while it saves still count as unsaved.
        setDirty(false);
        try {
            const result = await saveQuoteDraft(data);
            if (result.savedAt) {
                setProgress({ savedAt: result.savedAt });
            } else {
                setDirty(true);
                setProgress({ error: result.error ?? "The trip couldn't be saved. Try again." });
            }
        } catch {
            setDirty(true);
            setProgress({ error: "The trip couldn't be saved. Check your connection and try again." });
        } finally {
            setSavingProgress(false);
        }
    }

    // Submitted by hand, rather than as the form's action, so React doesn't
    // clear the form afterwards: "Revise" brings it back exactly as it was.
    //
    // The browser checks the boxes it can (required, patterns) before this
    // runs; this checks the rest (the date pickers). Either way, from the
    // first attempt every box still missing is outlined in red until it's
    // filled in (data-attempted, globals.css).
    function onPreview(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        setAttempted(true);
        const missing = event.currentTarget.querySelector<HTMLElement>("[data-missing]");
        if (missing) {
            // Open a closed tier section so the box can be seen.
            const section = missing.closest("details");
            if (section) section.open = true;
            missing.scrollIntoView({ behavior: "smooth", block: "center" });
            missing.focus({ preventScroll: true });
            setMissingMessage(true);
            return;
        }
        setMissingMessage(false);
        const formData = new FormData(event.currentTarget);
        setWantsPreview(true);
        startTransition(() => previewAction(formData));
    }

    // The form is only hidden during the preview, so this saves exactly what
    // was previewed (the server checks it all again).
    function onSave() {
        const formData = new FormData(formRef.current!);
        setDirty(false);
        startTransition(() => saveAction(formData));
    }

    return (
        <>
            {showPreview && (
                <div className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-zinc-200 bg-white p-5 shadow-sm">
                        <div>
                            <h2 className="text-base font-semibold text-[#14304f]">Check the email</h2>
                            <p className="text-sm text-zinc-600">
                                Not made yet. Save it to keep it under Past emails and make an Outlook draft.
                            </p>
                        </div>
                        <div className="flex items-center gap-3">
                            <button
                                type="button"
                                onClick={onClear}
                                disabled={saving}
                                className="rounded-md px-3 py-2.5 text-sm font-semibold text-red-700 hover:bg-red-50 disabled:opacity-60"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={() => setWantsPreview(false)}
                                disabled={saving}
                                className={secondaryButton}
                            >
                                Revise
                            </button>
                            <button type="button" onClick={onSave} disabled={saving} className={primaryButton}>
                                {saving ? "Saving…" : "Save email"}
                            </button>
                        </div>
                    </div>
                    <FormMessage error={saved.error} />
                    <iframe
                        srcDoc={preview.html}
                        title="Email preview"
                        sandbox=""
                        className="h-[80vh] w-full rounded-lg border border-zinc-200 bg-white"
                    />
                </div>
            )}
            <form
                ref={formRef}
                data-attempted={attempted || undefined}
                onInvalidCapture={() => {
                    setAttempted(true);
                    setMissingMessage(true);
                }}
                onSubmit={onPreview}
                onInput={changed}
                hidden={showPreview}
                className="flex flex-col gap-5"
            >
                {!hasAgent && (
                    <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                        Your agent details aren&apos;t set yet, and every email needs them.{" "}
                        <Link href="/settings" className="font-semibold underline">
                            Add them in Settings
                        </Link>
                        .
                    </p>
                )}

                <Section title="Guest">
                    <div className="grid gap-4 sm:grid-cols-3">
                        <Field label="Guest name">
                            <Input name="guestName" required autoComplete="off" defaultValue={initial.guestName} />
                        </Field>
                        <Field label="Guest email">
                            <Input
                                name="guestEmail"
                                type="email"
                                required
                                autoComplete="off"
                                defaultValue={initial.guestEmail}
                            />
                        </Field>
                        <Field label="Profile number" hint="6 digits, from ClientBase">
                            <Input
                                name="guestProfileNum"
                                required
                                autoComplete="off"
                                inputMode="numeric"
                                pattern={PROFILE_NUM_PATTERN}
                                minLength={6}
                                maxLength={6}
                                title="Exactly 6 digits"
                                placeholder="123456"
                                defaultValue={initial.guestProfileNum}
                            />
                        </Field>
                    </div>
                </Section>

                <Section title="Theme">
                    <ThemePicker themes={themes} initialId={initial.themeId} />
                </Section>

                <Section title="Fill in with Claude">
                    <ClaudeFill
                        texts={pasted}
                        onTextsChange={setPasted}
                        onFill={onFill}
                        filling={filling}
                        error={fillResult.error}
                        done={fillResult.done}
                    />
                </Section>

                <div className="grid gap-5 lg:grid-cols-3">
                    {quoteTypes.map((type) => (
                        <TierCard
                            key={type}
                            type={type}
                            draft={drafts[type]}
                            usdToCad={usdToCad}
                            onChange={(draft) => setDrafts((d) => ({ ...d, [type]: draft }))}
                            base={type === "promo" ? undefined : drafts.promo}
                            incentives={incentives}
                            ticked={initial.incentives[type]}
                        />
                    ))}
                </div>

                <Section title="Trip summary">
                    <p className="-mt-2 mb-3 text-xs text-zinc-500">
                        Shown to the guest right under the email&apos;s banner. Once the three quotes are done, press
                        Write with Claude: it reads everything above (the trips, prices, incentives and pasted text).
                        Edit it as you like, or leave it empty for none.
                    </p>
                    <textarea
                        name="summary"
                        rows={4}
                        maxLength={SUMMARY_MAX}
                        value={summary}
                        onChange={(e) => setSummary(e.target.value)}
                        placeholder="Empty until you write one or press Write with Claude."
                        className={inputClass}
                    />
                    {summaryError && (
                        <p role="alert" className="mt-2 text-sm text-red-700">
                            {summaryError}
                        </p>
                    )}
                    <div className="mt-3 flex justify-end">
                        <button
                            type="button"
                            onClick={onWriteSummary}
                            disabled={writingSummary || filling}
                            className={secondaryButton}
                        >
                            {writingSummary ? "Writing…" : summary.trim() ? "Rewrite with Claude" : "Write with Claude"}
                        </button>
                    </div>
                </Section>

                <FormMessage
                    error={
                        missingMessage
                            ? "Some required boxes are empty or invalid. Fill in the ones outlined in red."
                            : (preview.error ?? progress.error)
                    }
                />

                <div className="flex flex-wrap items-center justify-end gap-3">
                    {progress.savedAt && !progress.error && (
                        <span aria-live="polite" className="mr-auto text-sm text-zinc-500">
                            Progress saved {savedAtFormat.format(progress.savedAt)}
                        </span>
                    )}
                    <button
                        type="button"
                        onClick={onClear}
                        className="rounded-md px-3 py-2.5 text-sm font-semibold text-zinc-600 hover:bg-zinc-100"
                    >
                        Clear
                    </button>
                    <button type="button" onClick={onSaveProgress} disabled={savingProgress} className={secondaryButton}>
                        {savingProgress ? "Saving…" : "Save progress"}
                    </button>
                    <button
                        type="submit"
                        disabled={previewing || !hasAgent || themes.length === 0}
                        className={primaryButton}
                    >
                        {previewing ? "Building preview…" : "Preview email"}
                    </button>
                </div>
            </form>
        </>
    );
}
