"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

type Props = {
    summary: string;
    children: ReactNode;
    // Name of a text field inside whose value is shown next to the summary,
    // so a closed section still says what's in it (e.g. the hotel's name).
    previewField?: string;
    // Or the text to show there, for a section whose fields are controlled
    // (set by code, which fires no input event).
    previewText?: string;
    defaultOpen?: boolean;
    // Shown in a circle before the summary, for numbered steps.
    number?: number;
    // Controlled instead: whoever holds `open` decides, e.g. so opening one
    // section closes another. Opening for a field that fails validation is
    // then up to them too.
    open?: boolean;
    onOpenChange?: (open: boolean) => void;
    // Marks the section for whoever controls it (e.g. which of a card's parts).
    "data-part"?: string;
};

// The numbered circle on a step's heading, shared with headings that aren't
// accordions (a step that's always open).
export function StepNumber({ number }: { number: number }) {
    return (
        <span
            aria-hidden="true"
            className="flex size-5 shrink-0 items-center justify-center rounded-full bg-[#0045a5] text-[11px] leading-none font-semibold text-white tabular-nums"
        >
            {/* Trimmed to the digit's own height so it centres on the glyph,
                not on the font's line box (which sits it off-centre). */}
            <span className="[text-box:trim-both_cap_alphabetic]">{number}</span>
        </span>
    );
}

// A section that opens and closes. The fields stay in the form while it's
// closed, and it opens itself when one of them fails validation on submit,
// since the browser can't point at a field it can't show.
export function Accordion({
    summary,
    children,
    previewField,
    previewText,
    defaultOpen = true,
    number,
    open: controlledOpen,
    onOpenChange,
    "data-part": part,
}: Props) {
    const details = useRef<HTMLDetailsElement>(null);
    const [ownOpen, setOwnOpen] = useState(defaultOpen);
    const controlled = controlledOpen !== undefined;
    const open = controlled ? controlledOpen : ownOpen;
    const setOpen = (next: boolean) => (controlled ? onOpenChange?.(next) : setOwnOpen(next));
    const [preview, setPreview] = useState("");

    useEffect(() => {
        const el = details.current;
        if (!el) return;
        const readPreview = () => {
            const field = previewField && el.querySelector<HTMLInputElement>(`[name="${CSS.escape(previewField)}"]`);
            setPreview(field ? field.value.trim() : "");
        };
        readPreview(); // picks up values put back after a failed submit
        // "invalid" doesn't bubble, so it's caught on the way down instead.
        const onInvalid = () => {
            el.open = true;
            setOwnOpen(true);
        };
        if (!controlled) el.addEventListener("invalid", onInvalid, true);
        el.addEventListener("input", readPreview);
        return () => {
            el.removeEventListener("invalid", onInvalid, true);
            el.removeEventListener("input", readPreview);
        };
    }, [previewField, controlled]);

    return (
        <details
            ref={details}
            data-part={part}
            open={open}
            onToggle={(event) => {
                // Only real changes: React setting `open` fires toggle too.
                if (event.currentTarget.open !== open) setOpen(event.currentTarget.open);
            }}
            className="group rounded-md border border-zinc-200"
        >
            <summary className="flex cursor-pointer list-none items-center gap-2 rounded-md px-3 py-2.5 text-sm font-medium text-zinc-800 select-none hover:bg-zinc-50 [&::-webkit-details-marker]:hidden">
                <svg
                    aria-hidden="true"
                    viewBox="0 0 20 20"
                    className="size-4 shrink-0 text-zinc-500 transition-transform group-open:rotate-90"
                >
                    <path fill="currentColor" d="M7.2 4.8a.75.75 0 0 1 1.06 0l4.67 4.67a.75.75 0 0 1 0 1.06L8.26 15.2a.75.75 0 1 1-1.06-1.06L11.34 10 7.2 5.86a.75.75 0 0 1 0-1.06Z" />
                </svg>
                {number !== undefined && <StepNumber number={number} />}
                <span>{summary}</span>
                {!open && (previewText ?? preview) && (
                    <span className="min-w-0 truncate font-normal text-zinc-500">· {previewText ?? preview}</span>
                )}
            </summary>
            <div className="flex flex-col gap-3 border-t border-zinc-200 px-3 pt-3 pb-4">{children}</div>
        </details>
    );
}
