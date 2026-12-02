"use client";

import { useActionState } from "react";
import { saveExchangeRate, type RateState } from "../actions";
import { FormMessage, Section, inputClass, primaryButton } from "../ui/form";
import { RATE_PATTERN, formatRate } from "@/libs/exchange";

// The exchange rate quotes start with, shared by every agent. A quote with a
// charge in the other currency (a USD hotel on a CAD quote) converts it at
// this rate, which the agent can still change on that quote.
export function RateForm({ usdToCad }: { usdToCad: number }) {
    const [state, action, pending] = useActionState<RateState, FormData>(saveExchangeRate, {});
    return (
        <form action={action} className="flex max-w-2xl flex-col gap-5">
            <Section title="Exchange rate">
                <p className="-mt-2 mb-4 text-xs text-zinc-500">
                    Shared by all agents. Used when a quote has a charge in the other currency; the agent can change it on
                    each quote. Quotes already made keep the rate they were made with.
                </p>
                <label className="flex flex-wrap items-center gap-2 text-sm text-zinc-700">
                    1 USD =
                    <input
                        name="usdToCad"
                        required
                        inputMode="decimal"
                        autoComplete="off"
                        pattern={RATE_PATTERN}
                        title="CAD for 1 USD, e.g. 1.30"
                        defaultValue={formatRate(usdToCad)}
                        className={`${inputClass} w-24 text-right`}
                    />
                    CAD
                </label>
            </Section>
            <FormMessage error={state.error} success={state.saved ? "Saved." : undefined} />
            <div>
                <button type="submit" disabled={pending} className={primaryButton}>
                    {pending ? "Saving…" : "Save rate"}
                </button>
            </div>
        </form>
    );
}
