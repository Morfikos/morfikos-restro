import { ProgressBarBase } from "@/components/base/progress-indicators/progress-indicators";
import { formatChange, formatPercent, formatRupeesCompact, percentChange } from "@/lib/format";
import { cx } from "@/utils/cx";
import type { SplitRow } from "../api";

/** Display names for order types from the API. */
const CHANNEL_LABELS: Record<string, string> = {
    dine_in: "Dine-in",
    takeaway: "Pickup",
    delivery: "Delivery",
};

const CHANNEL_ORDER = ["dine_in", "takeaway", "delivery"];

/**
 * Sales split by channel (dine-in, pickup, delivery) with the change vs
 * the comparison period, plus the share ordered from the table QR.
 *
 * @param props.current - This period's split by order type.
 * @param props.compare - The comparison period's split.
 * @param props.qrShare - Share of sales ordered by guests from the QR menu.
 * @param props.compareLabel - e.g. "vs last Monday".
 */
export const OrdersByChannel = ({
    current,
    compare,
    qrShare,
    compareLabel,
}: {
    current: SplitRow[];
    compare: SplitRow[];
    qrShare: number;
    compareLabel: string;
}) => (
    <section className="rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
        <h2 className="text-lg font-semibold text-primary">Orders by channel</h2>

        <ul className="mt-3 divide-y divide-secondary">
            {CHANNEL_ORDER.map((key) => {
                const row = current.find((entry) => entry.key === key) ?? { key, orders: 0, amount: 0, share: 0 };
                const previous = compare.find((entry) => entry.key === key);
                const delta = percentChange(row.amount, previous?.amount ?? 0);

                return (
                    <li key={key} className="py-3">
                        <div className="flex items-center justify-between">
                            <p className="text-sm font-semibold text-primary">{CHANNEL_LABELS[key]}</p>
                            <p className="text-sm font-semibold text-primary">{formatRupeesCompact(row.amount)}</p>
                        </div>
                        <ProgressBarBase value={row.share} className="mt-2 h-1.5" progressClassName="bg-brand-solid" />
                        <div className="mt-1.5 flex items-center justify-between text-xs text-tertiary">
                            <span>
                                {formatPercent(row.share)} of sales · {row.orders} orders
                            </span>
                            {delta !== null && (
                                <span className={cx(delta >= 0 ? "text-success-primary" : "text-error-primary")}>
                                    {formatChange(delta)} {compareLabel}
                                </span>
                            )}
                        </div>
                    </li>
                );
            })}
        </ul>

        <p className="mt-1 text-xs text-tertiary">{formatPercent(qrShare)} of sales were ordered by guests from the table QR.</p>
    </section>
);
