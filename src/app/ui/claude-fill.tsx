"use client";

import { useState } from "react";
import { inputClass, primaryButton } from "./form";
import { quoteTypes, tierLabels, type QuoteType } from "@/libs/tiers";

const PASTE_MAX = 30_000; // the server's limit (libs/claude.ts)

type Props = {
    // Each tab's text, held by the form so "Save progress" keeps it.
    texts: Record<QuoteType, string>;
    onTextsChange: (texts: Record<QuoteType, string>) => void;
    // Sends every tab's text to Claude at once and fills the form.
    onFill: (texts: Record<QuoteType, string>) => void;
    filling: boolean;
    error?: string;
    // Shown after a fill, e.g. which tiers were filled.
    done?: string;
};

// A text box per tier, in tabs, for pasting each quote (a supplier's quote,
// a booking page, notes). One button sends all three to Claude, which fills
// in the fields it's sure of and leaves the rest blank. The boxes have no
// names, so their text isn't part of the email form itself.
export function ClaudeFill({ texts, onTextsChange, onFill, filling, error, done }: Props) {
    const [tab, setTab] = useState<QuoteType>("promo");
    const anyText = quoteTypes.some((type) => texts[type].trim());

    return (
        <div className="flex flex-col gap-3">
            <p className="-mt-2 text-xs text-zinc-500">
                Paste each quote into its tab: a supplier quote, a booking page or your notes. Claude fills in each
                tier&apos;s trip and price breakdown, and leaves anything it isn&apos;t sure of blank. Check every
                field before you preview.
            </p>
            <div role="tablist" aria-label="Quote text" className="flex gap-1 border-b border-zinc-200">
                {quoteTypes.map((type) => (
                    <button
                        key={type}
                        type="button"
                        role="tab"
                        id={`paste-tab-${type}`}
                        aria-selected={tab === type}
                        aria-controls={`paste-panel-${type}`}
                        onClick={() => setTab(type)}
                        className={`-mb-px flex items-center gap-1.5 rounded-t-md border px-3 py-2 text-sm font-medium ${
                            tab === type
                                ? "border-zinc-200 border-b-white bg-white text-[#14304f]"
                                : "border-transparent text-zinc-500 hover:text-zinc-800"
                        }`}
                    >
                        {tierLabels[type]}
                        {texts[type].trim() && <span aria-label="has text" className="size-1.5 rounded-full bg-[#0045a5]" />}
                    </button>
                ))}
            </div>
            {quoteTypes.map((type) => (
                <div key={type} role="tabpanel" id={`paste-panel-${type}`} aria-labelledby={`paste-tab-${type}`} hidden={tab !== type}>
                    <textarea
                        rows={8}
                        maxLength={PASTE_MAX}
                        value={texts[type]}
                        onChange={(e) => onTextsChange({ ...texts, [type]: e.target.value })}
                        placeholder={`Paste the ${tierLabels[type]} vacation details and quote here...`}
                        className={`${inputClass} font-mono text-xs`}
                    />
                </div>
            ))}
            {error && (
                <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    {error}
                </p>
            )}
            {done && !error && (
                <p aria-live="polite" className="rounded-md border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-700">
                    {done}
                </p>
            )}
            <div className="flex justify-end">
                <button type="button" disabled={!anyText || filling} onClick={() => onFill(texts)} className={primaryButton}>
                    {filling ? "Claude is reading…" : "Fill the form with Claude"}
                </button>
            </div>
        </div>
    );
}
