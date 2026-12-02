"use client";

import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { DayPicker, type DateRange } from "react-day-picker";
import "react-day-picker/style.css";
import { formatDay, formatSpan, fromIsoDate, toIsoDate } from "@/libs/stay";
import { inputClass } from "./form";

// App colours and a compact size for the calendar.
const CALENDAR_THEME = {
    "--rdp-accent-color": "#0045a5",
    "--rdp-accent-background-color": "#e8eef8",
    "--rdp-today-color": "#0045a5",
    "--rdp-day-height": "36px",
    "--rdp-day-width": "36px",
    "--rdp-day_button-height": "34px",
    "--rdp-day_button-width": "34px",
} as CSSProperties;

type Props = {
    label: string;
    // "range": a start day then a later end day (a hotel stay, a cruise).
    // "single": one day (a flight); `end` is always reported equal to `start`.
    mode: "range" | "single";
    // "YYYY-MM-DD", or "" for none yet.
    start: string;
    end: string;
    onChange: (start: string, end: string) => void;
    // Field names for the hidden inputs the form submits.
    startName: string;
    endName: string;
};

// A button showing the dates that opens a calendar. For a range, click the
// start day, then the end day. Controlled, so Claude's fill can set it.
export function DateField({ label, mode, start, end, onChange, startName, endName }: Props) {
    const [open, setOpen] = useState(false);
    // A range's first click, before its end is picked.
    const [pendingStart, setPendingStart] = useState<Date | undefined>();
    const root = useRef<HTMLDivElement>(null);
    const ids = { label: useId(), calendar: useId() };

    // Close the calendar on a click outside it, or on Escape.
    useEffect(() => {
        if (!open) return;
        const onPointer = (event: PointerEvent) => {
            if (!root.current?.contains(event.target as Node)) setOpen(false);
        };
        const onKey = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
        document.addEventListener("pointerdown", onPointer);
        document.addEventListener("keydown", onKey);
        return () => {
            document.removeEventListener("pointerdown", onPointer);
            document.removeEventListener("keydown", onKey);
        };
    }, [open]);

    const complete = mode === "single" ? Boolean(start) : Boolean(start && end && end > start);
    const shown = !complete ? "" : mode === "single" ? formatDay(start) : formatSpan(start, end);

    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const selectedStart = pendingStart ?? fromIsoDate(start);

    function onRange(next: DateRange | undefined) {
        if (next?.from && next.to && next.to > next.from) {
            setPendingStart(undefined);
            onChange(toIsoDate(next.from), toIsoDate(next.to));
            setOpen(false);
        } else {
            setPendingStart(next?.from);
        }
    }

    function onSingle(day: Date | undefined) {
        const iso = day ? toIsoDate(day) : "";
        onChange(iso, iso);
        if (day) setOpen(false);
    }

    function clear() {
        setPendingStart(undefined);
        onChange("", "");
    }

    return (
        <div ref={root} className="relative flex flex-col gap-1.5">
            <span id={ids.label} className="text-sm font-medium text-zinc-700">
                {label}
            </span>
            <button
                type="button"
                aria-labelledby={ids.label}
                aria-haspopup="dialog"
                // Outlined in red after a Preview attempt until it's picked (globals.css).
                data-missing={!complete || undefined}
                aria-expanded={open}
                aria-controls={ids.calendar}
                onClick={() => setOpen((o) => !o)}
                className={`${inputClass} flex items-center justify-between gap-2 text-left`}
            >
                <span className={complete ? "text-zinc-900" : "text-zinc-400"}>
                    {complete
                        ? shown
                        : mode === "single"
                          ? "Pick the date"
                          : pendingStart
                            ? "Now pick the end date"
                            : "Start → end"}
                </span>
                <svg aria-hidden="true" viewBox="0 0 20 20" className="size-4 shrink-0 fill-zinc-400">
                    <path d="M6 2a1 1 0 0 1 1 1v1h6V3a1 1 0 1 1 2 0v1h1a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h1V3a1 1 0 0 1 1-1Zm10 7H4v7h12V9Z" />
                </svg>
            </button>
            <input type="hidden" name={startName} value={complete ? start : ""} />
            <input type="hidden" name={endName} value={complete ? (mode === "single" ? start : end) : ""} />

            {open && (
                <div
                    id={ids.calendar}
                    role="dialog"
                    aria-label={`Choose ${label.toLowerCase()}`}
                    className="absolute left-0 top-full z-20 mt-1 rounded-lg border border-zinc-200 bg-white p-2 shadow-lg"
                >
                    {mode === "single" ? (
                        <DayPicker
                            style={CALENDAR_THEME}
                            mode="single"
                            selected={fromIsoDate(start)}
                            onSelect={onSingle}
                            defaultMonth={fromIsoDate(start) ?? today}
                            disabled={{ before: today }}
                            autoFocus
                        />
                    ) : (
                        <DayPicker
                            // The calendar's stylesheet sets these on its own root, so
                            // they're overridden there rather than on the wrapper.
                            style={CALENDAR_THEME}
                            mode="range"
                            selected={pendingStart ? { from: pendingStart, to: undefined } : { from: fromIsoDate(start), to: fromIsoDate(end) }}
                            onSelect={onRange}
                            defaultMonth={selectedStart ?? today}
                            disabled={{ before: today }}
                            excludeDisabled
                            autoFocus
                        />
                    )}
                    <div className="flex items-center justify-between gap-3 border-t border-zinc-100 px-2 pt-2 text-xs">
                        <span className="text-zinc-500">
                            {mode === "single"
                                ? "Pick the day"
                                : pendingStart
                                  ? "Pick the end day"
                                  : "Pick the start day, then the end day"}
                        </span>
                        {(start || pendingStart) && (
                            <button type="button" onClick={clear} className="font-medium text-[#0045a5] hover:underline">
                                Clear
                            </button>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
