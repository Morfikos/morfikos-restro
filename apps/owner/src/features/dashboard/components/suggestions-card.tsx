import type { FC } from "react";
import { ArrowRight } from "@untitledui/icons";
import { Button } from "@/components/base/buttons/button";

export interface Suggestion {
    id: string;
    icon: FC<{ className?: string }>;
    title: string;
    detail: string;
    actionLabel: string;
    actionHref: string;
}

/**
 * "Copilot suggests": ideas worked out from today's numbers (quiet hours,
 * dishes trending up, the busiest hour).
 *
 * @param props.suggestions - The ideas.
 */
export const SuggestionsCard = ({ suggestions }: { suggestions: Suggestion[] }) => (
    <section className="rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
        <div className="flex items-center justify-between">
            <h2 className="text-lg font-semibold text-primary">Copilot suggests</h2>
            <Button size="sm" color="link-gray" href="/copilot" iconLeading={ArrowRight}>
                Ask more
            </Button>
        </div>

        {suggestions.length === 0 ? (
            <p className="mt-4 text-sm text-tertiary">Suggestions appear once there are a few days of sales.</p>
        ) : (
            <ul className="mt-3 divide-y divide-secondary">
                {suggestions.map((suggestion) => (
                    <li key={suggestion.id} className="flex items-start gap-3 py-3">
                        <suggestion.icon className="mt-0.5 size-5 shrink-0 text-fg-brand-primary" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-primary">{suggestion.title}</p>
                            <p className="text-xs text-tertiary">{suggestion.detail}</p>
                        </div>
                        <Button size="sm" color="link-gray" href={suggestion.actionHref} className="shrink-0">
                            {suggestion.actionLabel}
                        </Button>
                    </li>
                ))}
            </ul>
        )}
    </section>
);
