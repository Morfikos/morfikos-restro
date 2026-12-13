import type { FC } from "react";
import { CheckCircle } from "@untitledui/icons";
import { Badge } from "@/components/base/badges/badges";
import { Button } from "@/components/base/buttons/button";
import { formatRupees } from "@/lib/format";

export interface AttentionItem {
    id: string;
    icon: FC<{ className?: string }>;
    title: string;
    detail: string;
    /** Money at risk, in rupees (sorted biggest first). */
    atRisk: number;
    /** "error" for urgent, "warning" otherwise. */
    tone: "error" | "warning";
    actionLabel: string;
    actionHref: string;
}

/**
 * "Needs your attention": issues worth acting on now, biggest money at
 * risk first, each with one action.
 *
 * @param props.items - The issues.
 * @param props.isLoading - Whether the data is still loading.
 */
export const AttentionList = ({ items, isLoading }: { items: AttentionItem[]; isLoading?: boolean }) => {
    const totalAtRisk = items.reduce((sum, item) => sum + item.atRisk, 0);

    return (
        <section className="rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
            <h2 className="text-lg font-semibold text-primary">Needs your attention</h2>
            <p className="text-sm text-tertiary">
                {items.length > 0 ? `Biggest money at risk first · ${formatRupees(totalAtRisk)} in total` : "Biggest money at risk first"}
            </p>

            {isLoading ? (
                <p className="mt-6 text-sm text-quaternary">Checking your restaurant…</p>
            ) : items.length === 0 ? (
                <div className="mt-6 flex items-center gap-2 text-sm text-success-primary">
                    <CheckCircle className="size-5" aria-hidden="true" />
                    All clear. Nothing needs you right now.
                </div>
            ) : (
                <ul className="mt-4 divide-y divide-secondary">
                    {items.map((item) => (
                        <li key={item.id} className="flex items-center gap-3 py-3">
                            <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-secondary ring-1 ring-secondary ring-inset">
                                <item.icon className="size-4 text-fg-secondary" aria-hidden="true" />
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="truncate text-sm font-semibold text-primary">{item.title}</p>
                                <p className="truncate text-xs text-tertiary">{item.detail}</p>
                            </div>
                            {item.atRisk > 0 && (
                                <Badge size="sm" type="pill-color" color={item.tone} className="hidden shrink-0 sm:inline-flex">
                                    {formatRupees(item.atRisk)} at risk
                                </Badge>
                            )}
                            <Button size="sm" color="secondary" href={item.actionHref} className="shrink-0">
                                {item.actionLabel}
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};
