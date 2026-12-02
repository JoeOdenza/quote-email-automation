"use client";

import { useEffect, useRef, useState } from "react";
import { Field, inputClass } from "./form";
import { DateField } from "./date-field";
import { parseAmountCents } from "@/libs/validation";
import { RATE_PATTERN, convertCents, formatRate, parseRate } from "@/libs/exchange";
import {
    allLines,
    copyPrices,
    copyTrip,
    defaultLines,
    draftTotalCents,
    emptyLeg,
    emptyLine,
    lineCents,
    type LegDraft,
    type LineDraft,
    type TierDraft,
} from "@/libs/quote-draft";
import {
    currencies,
    legKindLabels,
    legKinds,
    legPriceLabels,
    singleDayKinds,
    tierExamples,
    tierLabels,
    type Currency,
    type QuoteType,
} from "@/libs/tiers";
import type { LegKind } from "@/libs/types";

const legPlaceholders: Record<LegKind, { title: string; details: string }> = {
    hotel: {
        title: "Ocean Breeze Resort & Spa, Cancún",
        details: "1-bedroom ocean view suite\nAll-inclusive\nCheck-in 4:00 PM · Check-out 11:00 AM",
    },
    cruise: { title: "Western Caribbean cruise from Miami", details: "Balcony stateroom, all meals included" },
    flight: {
        title: "Air Canada: Toronto (YYZ) to Cancún (CUN)",
        details: "AC 1234 · YYZ 7:00 AM → CUN 11:05 AM · Boeing 737\nEconomy, 1 checked bag",
    },
    transfer: { title: "Cancún airport to resort", details: "Private shuttle" },
    activity: { title: "Chichén Itzá day tour", details: "Lunch and guide included" },
    other: { title: "", details: "" },
};

const smallButton = "text-xs font-medium text-[#0045a5] hover:underline disabled:text-zinc-400 disabled:no-underline";
const removeButton =
    "rounded px-1.5 text-xs font-medium text-zinc-500 hover:bg-red-50 hover:text-red-700 disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-zinc-500";

// "$1,234.50 USD".
export const money = (cents: number, currency: Currency) =>
    `${new Intl.NumberFormat(currency === "USD" ? "en-US" : "en-CA", { style: "currency", currency }).format(cents / 100)} ${currency}`;

type Props = {
    // Which half to show: the title and the parts of the trip, or the price
    // breakdown (each in its own section of the tier's card).
    part: "trip" | "price";
    type: QuoteType;
    draft: TierDraft;
    // The exchange rate set in Settings, for quotes that haven't set their own.
    defaultUsdToCad: number;
    onChange: (draft: TierDraft) => void;
    // The Base tier, offered to the other tiers to copy.
    base?: TierDraft;
};

// A tier's title, the parts of its trip (legs) and its price breakdown.
// Controlled, so Claude's fill and "Copy from Base" can set it. The field
// names are what actions.ts reads; legs and lines repeat their names once
// each, in order.
export function TierFields({ part, type, draft, defaultUsdToCad, onChange, base }: Props) {
    // Claude's note is about what it filled in, so it goes once the agent
    // changes anything in the tier.
    const set = (patch: Partial<TierDraft>) => onChange({ ...draft, ...patch, note: "" });
    const setLeg = (id: number, patch: Partial<LegDraft>) =>
        set({ legs: draft.legs.map((leg) => (leg.id === id ? { ...leg, ...patch } : leg)) });

    // Legs are listed in the email in this order. Dragging a leg by its
    // handle (or its ↑ ↓ buttons) moves it; "Sort by date" puts them in date
    // order, legs without a date last.
    const [armed, setArmed] = useState<number | null>(null);
    const [dragging, setDragging] = useState<number | null>(null);
    const [over, setOver] = useState<number | null>(null);
    const moveLeg = (id: number, to: number) => {
        const legs = draft.legs.filter((leg) => leg.id !== id);
        legs.splice(Math.max(0, Math.min(to, legs.length)), 0, draft.legs.find((leg) => leg.id === id)!);
        set({ legs });
    };
    const byDate = [...draft.legs].sort((a, b) => (a.start || "9999").localeCompare(b.start || "9999"));
    const inDateOrder = byDate.every((leg, i) => leg.id === draft.legs[i].id);
    const endDrag = () => {
        setArmed(null);
        setDragging(null);
        setOver(null);
    };

    // The quote's own rate, or the one from Settings until it's changed.
    const usdToCad = draft.rate ? parseRate(draft.rate) : defaultUsdToCad;
    const lineProps = { tierCurrency: draft.currency, usdToCad };
    // ① Trip adds and removes parts; ② Price has a section for each.
    const anyForeign = allLines(draft).some((line) => line.currency !== draft.currency);
    const total = draftTotalCents(allLines(draft), draft.currency, usdToCad);

    const trip = (
        <div className="flex flex-col gap-4">
            <Field label="Title" hint="The card's headline, e.g. the resort or the package.">
                <input
                    name={`${type}.title`}
                    required
                    autoComplete="off"
                    placeholder={tierExamples[type].title}
                    value={draft.title}
                    onChange={(e) => set({ title: e.target.value })}
                    className={inputClass}
                />
            </Field>

            <div role="group" aria-labelledby={`${type}-trip`} className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                    <span id={`${type}-trip`} className="text-sm font-medium text-zinc-700">
                        Parts of the trip
                    </span>
                    {!inDateOrder && (
                        <button type="button" className={`${smallButton} ml-auto`} onClick={() => set({ legs: byDate })}>
                            Sort by date
                        </button>
                    )}
                    {base && (
                        <button
                            type="button"
                            className={smallButton}
                            onClick={() => {
                                const hasWork = draft.title || draft.legs.some((leg) => leg.title || leg.start || leg.details);
                                if (
                                    !hasWork ||
                                    window.confirm(`Replace the ${tierLabels[type]} title and trip with a copy of the Base ones? Its prices stay.`)
                                ) {
                                    set(copyTrip(base, draft));
                                }
                            }}
                        >
                            Copy from Base
                        </button>
                    )}
                </div>
                {draft.legs.length > 1 && (
                    <p className="-mt-1 text-xs text-zinc-500">The email lists the parts in this order. Drag ⠿ to move one.</p>
                )}
                {draft.legs.map((leg, i) => (
                    <div
                        key={leg.id}
                        // Only draggable while its handle is held, so text in
                        // its fields can still be selected.
                        draggable={armed === leg.id}
                        onDragStart={(e) => {
                            e.dataTransfer.effectAllowed = "move";
                            e.dataTransfer.setData("text/plain", tierLabels[type]);
                            setDragging(leg.id);
                        }}
                        onDragOver={(e) => {
                            if (dragging === null) return;
                            e.preventDefault();
                            setOver(leg.id);
                        }}
                        onDrop={(e) => {
                            e.preventDefault();
                            if (dragging !== null && dragging !== leg.id) moveLeg(dragging, i);
                            endDrag();
                        }}
                        onDragEnd={endDrag}
                        className={`rounded-md transition-opacity ${dragging === leg.id ? "opacity-40" : ""} ${
                            over === leg.id && dragging !== leg.id ? "ring-2 ring-[#0045a5]/50" : ""
                        }`}
                    >
                        <LegFields
                            type={type}
                            leg={leg}
                            heading={draft.legs.length > 1 ? `Part ${i + 1}` : null}
                            currency={draft.currency}
                            onChange={(patch) => setLeg(leg.id, patch)}
                            onRemove={draft.legs.length > 1 ? () => set({ legs: draft.legs.filter((l) => l.id !== leg.id) }) : undefined}
                            move={
                                draft.legs.length > 1
                                    ? {
                                          onArm: (on) => setArmed(on ? leg.id : null),
                                          up: i > 0 ? () => moveLeg(leg.id, i - 1) : undefined,
                                          down: i < draft.legs.length - 1 ? () => moveLeg(leg.id, i + 1) : undefined,
                                      }
                                    : undefined
                            }
                        />
                    </div>
                ))}
                <button
                    type="button"
                    className={`${smallButton} self-start`}
                    onClick={() => set({ legs: [...draft.legs, emptyLeg(draft.currency, draft.legs.length ? "flight" : "hotel")] })}
                >
                    + Add a part (cruise, flight, another hotel…)
                </button>
            </div>
        </div>
    );

    const price = (
        <div className="flex flex-col gap-4">
            <div className="-mb-1 flex items-start justify-between gap-3">
                <p className="text-xs text-zinc-500">
                    One section for each part of the trip. The email shows each part with its subtotal, and its lines
                    under it in smaller text.
                </p>
                {base && (
                    <button
                        type="button"
                        className={`${smallButton} shrink-0`}
                        onClick={() => {
                            const hasWork = allLines(draft).some((line) => line.amount.trim());
                            if (
                                !hasWork ||
                                window.confirm(`Replace the ${tierLabels[type]} prices with a copy of the Base ones?`)
                            ) {
                                set(copyPrices(base, draft));
                            }
                        }}
                    >
                        Copy from Base
                    </button>
                )}
            </div>
            {draft.legs.map((leg, i) => {
                const subtotal = draftTotalCents(leg.lines, draft.currency, usdToCad);
                const kind = legKindLabels[leg.kind];
                // Every part but one can be included in another's price.
                const canInclude = draft.legs.length > 1 && (leg.included || draft.legs.some((l) => l !== leg && !l.included));
                return (
                    <div
                        key={leg.id}
                        role="group"
                        aria-labelledby={`${type}-leg-${leg.id}-price`}
                        className="flex flex-col gap-2 rounded-md border border-zinc-200 bg-white p-3"
                    >
                        <div className="flex items-baseline justify-between gap-3">
                            <span id={`${type}-leg-${leg.id}-price`} className="min-w-0 truncate text-sm font-medium text-zinc-700">
                                {draft.legs.length > 1 ? `Part ${i + 1}: ` : ""}
                                {leg.title.trim() || kind}
                                {leg.title.trim() && <span className="font-normal text-zinc-500"> · {kind}</span>}
                            </span>
                            <span className="shrink-0 text-sm font-semibold tabular-nums text-[#14304f]">
                                {leg.included
                                    ? <span className="font-normal text-zinc-500">Included</span>
                                    : subtotal === null || !hasAmount(leg.lines) ? "" : money(subtotal, draft.currency)}
                            </span>
                        </div>
                        {leg.included ? (
                            <input type="hidden" name={`${type}.leg.${i}.included`} value="1" />
                        ) : (
                            <PriceLines
                                {...lineProps}
                                lines={leg.lines}
                                name={`${type}.leg.${i}.line`}
                                required
                                placeholder="e.g. Resort fee"
                                onChange={(lines) => setLeg(leg.id, { lines })}
                            />
                        )}
                        {canInclude && (
                            <label className="flex items-center gap-2 text-xs text-zinc-600">
                                <input
                                    type="checkbox"
                                    checked={leg.included}
                                    onChange={(e) => setLeg(leg.id, { included: e.target.checked })}
                                    className="size-3.5 accent-[#0045a5]"
                                />
                                Included in another part&apos;s price (e.g. the flight home of a round-trip fare). Left
                                out of the breakdown.
                            </label>
                        )}
                    </div>
                );
            })}

            <div role="group" aria-labelledby={`${type}-other`} className="flex flex-col gap-2">
                <span id={`${type}-other`} className="text-sm font-medium text-zinc-700">
                    Other charges <span className="font-normal text-zinc-500">(optional)</span>
                </span>
                <p className="-mt-1 text-xs text-zinc-500">
                    Anything not tied to one part, e.g. travel insurance, a service fee, or a discount as a negative amount.
                </p>
                <PriceLines
                    {...lineProps}
                    lines={draft.lines}
                    name={`${type}.line`}
                    required={false}
                    placeholder="e.g. Travel insurance"
                    onChange={(lines) => set({ lines })}
                />
            </div>

            {anyForeign && (
                <label className="flex flex-wrap items-center gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
                    Exchange rate: 1 USD =
                    <input
                        name={`${type}.rate`}
                        required
                        inputMode="decimal"
                        autoComplete="off"
                        pattern={RATE_PATTERN}
                        title="CAD for 1 USD, e.g. 1.30"
                        value={draft.rate || formatRate(defaultUsdToCad)}
                        onChange={(e) => set({ rate: e.target.value })}
                        className={`${inputClass} w-20 text-right`}
                    />
                    CAD
                    <span className="w-full text-xs text-amber-800">
                        Converts these charges to the quote&apos;s currency in the email. The default is set in Settings.
                    </span>
                </label>
            )}
            <div className="grid grid-cols-[minmax(0,1fr)_6rem] items-end gap-3 border-t border-zinc-200 pt-3">
                <div>
                    <span className="block text-xs uppercase tracking-wide text-zinc-500">Total</span>
                    <span className="text-lg font-semibold text-[#14304f]">{total === null ? "—" : money(total, draft.currency)}</span>
                </div>
                <Field label="Currency">
                    <select
                        name={`${type}.currency`}
                        className={inputClass}
                        value={draft.currency}
                        onChange={(e) => {
                            // Lines in the quote's currency follow it; lines
                            // charged in the other one stay as charged.
                            const currency = e.target.value as Currency;
                            const follow = (lines: LineDraft[]) =>
                                lines.map((line) => (line.currency === draft.currency ? { ...line, currency } : line));
                            set({
                                currency,
                                legs: draft.legs.map((leg) => ({ ...leg, lines: follow(leg.lines) })),
                                lines: follow(draft.lines),
                            });
                        }}
                    >
                        {currencies.map((c) => (
                            <option key={c} value={c}>
                                {c}
                            </option>
                        ))}
                    </select>
                </Field>
            </div>
        </div>
    );

    return part === "trip" ? trip : price;
}

// Whether any of the lines has an amount yet.
const hasAmount = (lines: LineDraft[]) => lines.some((line) => line.amount.trim());

type AmountProps = { name: string; label: string; required: boolean; value: string; onChange: (value: string) => void };

// A price line's amount. Checked with the same parser the server uses
// (rather than a pattern attribute), so whatever the server takes, e.g.
// "$1,299.50", "0.00" or "-150", the browser takes too.
function AmountInput({ name, label, required, value, onChange }: AmountProps) {
    const input = useRef<HTMLInputElement>(null);
    const bad = value.trim() !== "" && parseAmountCents(value) === null;
    useEffect(() => {
        input.current?.setCustomValidity(
            bad ? "Enter a dollar amount with up to two decimals, e.g. 1299.50, or -150 for a discount." : "",
        );
    }, [bad]);
    return (
        <input
            ref={input}
            name={name}
            aria-label={label}
            inputMode="decimal"
            autoComplete="off"
            placeholder="Amount"
            required={required}
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className={`${inputClass} text-right`}
        />
    );
}

type LinesProps = {
    lines: LineDraft[];
    onChange: (lines: LineDraft[]) => void;
    // The fields' names: `${name}.label`, `.amount` and `.currency`, once per line.
    name: string;
    // Whether at least one line must be filled in.
    required: boolean;
    placeholder: string;
    tierCurrency: Currency;
    // null while the quote's rate isn't a number.
    usdToCad: number | null;
};

// A list of price lines, each a name, its amount and its currency. Click a
// line's currency to switch it to the other one, for a charge converted at
// the quote's rate.
function PriceLines({ lines, onChange, name, required, placeholder, tierCurrency, usdToCad }: LinesProps) {
    const otherCurrency: Currency = tierCurrency === "USD" ? "CAD" : "USD";
    const noLines = lines.every((line) => !line.label.trim() && !line.amount.trim());
    const setLine = (id: number, patch: Partial<LineDraft>) =>
        onChange(lines.map((line) => (line.id === id ? { ...line, ...patch } : line)));
    return (
        <>
            {lines.map((line, i) => {
                const foreign = line.currency !== tierCurrency;
                // A line needs both its name and amount once it has either;
                // with every line empty, the first is needed when the list is
                // required. (The browser then outlines them.)
                const needed = noLines ? required && i === 0 : Boolean(line.label.trim() || line.amount.trim());
                const cents = lineCents(line);
                return (
                    <div key={line.id} className="flex flex-col gap-1">
                        <div className="grid grid-cols-[minmax(0,1fr)_6rem_auto_auto] items-center gap-1.5">
                            <input
                                name={`${name}.label`}
                                aria-label="Line"
                                autoComplete="off"
                                placeholder={placeholder}
                                required={needed}
                                value={line.label}
                                onChange={(e) => setLine(line.id, { label: e.target.value })}
                                className={inputClass}
                            />
                            <AmountInput
                                name={`${name}.amount`}
                                label={`${line.label || "Line"} amount`}
                                required={needed}
                                value={line.amount}
                                onChange={(amount) => setLine(line.id, { amount })}
                            />
                            <input type="hidden" name={`${name}.currency`} value={line.currency} />
                            <button
                                type="button"
                                aria-label={`${line.label || "Line"} is in ${line.currency}. Switch to ${foreign ? tierCurrency : otherCurrency}.`}
                                title={foreign ? `Charged in ${line.currency}, converted to ${tierCurrency}` : `Switch to ${otherCurrency}`}
                                onClick={() => setLine(line.id, { currency: foreign ? tierCurrency : otherCurrency })}
                                className={`rounded-md border px-1.5 py-2 text-[11px] font-semibold ${
                                    foreign
                                        ? "border-amber-300 bg-amber-50 text-amber-800"
                                        : "border-zinc-200 bg-white text-zinc-500 hover:bg-zinc-50"
                                }`}
                            >
                                {line.currency}
                            </button>
                            <button
                                type="button"
                                aria-label={`Remove ${line.label || "line"}`}
                                className={removeButton}
                                disabled={required && lines.length === 1}
                                onClick={() => onChange(lines.filter((l) => l.id !== line.id))}
                            >
                                ✕
                            </button>
                        </div>
                        {foreign && typeof cents === "number" && usdToCad !== null && (
                            <span className="pr-[4.6rem] text-right text-xs text-zinc-500">
                                = {money(convertCents(cents, line.currency, tierCurrency, usdToCad), tierCurrency)}
                            </span>
                        )}
                    </div>
                );
            })}
            <button
                type="button"
                className={`${smallButton} self-start`}
                onClick={() => onChange([...lines, emptyLine(tierCurrency)])}
            >
                + Add a line
            </button>
        </>
    );
}

// What Claude said it left blank or wasn't sure of, shown at the top of the
// tier until the agent changes anything in it.
export function ClaudeNote({ note }: { note: string }) {
    if (!note) return null;
    return (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            <span className="font-semibold">Claude: </span>
            {note}
        </p>
    );
}

type LegProps = {
    type: QuoteType;
    leg: LegDraft;
    heading: string | null;
    // The quote's currency, for a new kind's starting price lines.
    currency: Currency;
    onChange: (patch: Partial<LegDraft>) => void;
    onRemove?: () => void;
    // For reordering, when there's more than one leg.
    move?: { onArm: (on: boolean) => void; up?: () => void; down?: () => void };
};

function LegFields({ type, leg, heading, currency, onChange, onRemove, move }: LegProps) {
    const single = singleDayKinds.includes(leg.kind);
    // A new kind brings its own starting price lines (a flight's "Airfare"),
    // unless the agent has already started on the price.
    const untouched = leg.lines.every((line, i) => !line.amount.trim() && line.label === (legPriceLabels[leg.kind][i] ?? ""));
    const setKind = (kind: LegKind) => onChange(untouched ? { kind, lines: defaultLines(kind, currency) } : { kind });
    return (
        <div className="flex flex-col gap-3 rounded-md border border-zinc-200 bg-white p-3">
            <div className="flex flex-col gap-1.5">
                <label htmlFor={`${type}-leg-${leg.id}-type`} className="text-sm font-medium text-zinc-700">
                    {heading ? `${heading}: Type` : "Type"}
                </label>
                <div className="flex items-center gap-2">
                    {move && (
                        <span
                            aria-hidden="true"
                            title="Drag to move"
                            onPointerDown={() => move.onArm(true)}
                            onPointerUp={() => move.onArm(false)}
                            className="cursor-grab select-none px-0.5 text-lg leading-none text-zinc-400 hover:text-zinc-700 active:cursor-grabbing"
                        >
                            ⠿
                        </span>
                    )}
                    <select
                        id={`${type}-leg-${leg.id}-type`}
                        name={`${type}.leg.kind`}
                        value={leg.kind}
                        onChange={(e) => setKind(e.target.value as LegKind)}
                        className={`${inputClass} w-auto`}
                    >
                        {legKinds.map((kind) => (
                            <option key={kind} value={kind}>
                                {legKindLabels[kind]}
                            </option>
                        ))}
                    </select>
                    <span className="ml-auto flex items-center gap-1">
                        {move && (
                            <>
                                <button type="button" aria-label="Move up" disabled={!move.up} onClick={move.up} className={removeButton}>
                                    ↑
                                </button>
                                <button type="button" aria-label="Move down" disabled={!move.down} onClick={move.down} className={removeButton}>
                                    ↓
                                </button>
                            </>
                        )}
                        {onRemove && (
                            <button type="button" onClick={onRemove} className={removeButton}>
                                Remove
                            </button>
                        )}
                    </span>
                </div>
            </div>
            <Field label="Name">
                <input
                    name={`${type}.leg.title`}
                    required
                    autoComplete="off"
                    placeholder={legPlaceholders[leg.kind].title}
                    value={leg.title}
                    onChange={(e) => onChange({ title: e.target.value })}
                    className={inputClass}
                />
            </Field>
            <DateField
                label={single ? "Date" : "Dates"}
                mode={single ? "single" : "range"}
                start={leg.start}
                end={leg.end}
                onChange={(start, end) => onChange({ start, end })}
                startName={`${type}.leg.start`}
                endName={`${type}.leg.end`}
            />
            <Field label="Details" hint="One fact per line, e.g. each flight, a layover, check-in times.">
                <textarea
                    name={`${type}.leg.details`}
                    rows={4}
                    placeholder={type === "promo" && leg.kind === "hotel" ? tierExamples[type].details : legPlaceholders[leg.kind].details}
                    value={leg.details}
                    onChange={(e) => onChange({ details: e.target.value })}
                    className={inputClass}
                />
            </Field>
        </div>
    );
}
