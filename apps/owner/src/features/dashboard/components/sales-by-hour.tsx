import { formatHour, formatRupeesCompact } from "@/lib/format";
import { cx } from "@/utils/cx";
import type { HourBucket } from "../api";

/** Bar area height, in px. */
const CHART_HEIGHT = 140;

/**
 * Sales per hour as bars, with a dashed marker for the comparison period.
 * Only hours with sales in either period are shown; the peak hour is
 * highlighted.
 *
 * @param props.current - This period's hourly sales.
 * @param props.compare - The comparison period's hourly sales.
 * @param props.compareLabel - Legend text for the comparison, e.g. "Last Mon".
 */
export const SalesByHour = ({ current, compare, compareLabel }: { current: HourBucket[]; compare: HourBucket[]; compareLabel: string }) => {
    const rows = current
        .map((bucket) => ({ hour: bucket.hour, sales: bucket.sales, compare: compare.find((entry) => entry.hour === bucket.hour)?.sales ?? 0 }))
        .filter((row) => row.sales > 0 || row.compare > 0);

    const max = Math.max(1, ...rows.map((row) => Math.max(row.sales, row.compare)));
    const peak = rows.reduce<(typeof rows)[number] | null>((best, row) => (!best || row.sales > best.sales ? row : best), null);

    return (
        <section className="rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary">
            <div className="flex items-start justify-between gap-4">
                <div>
                    <h2 className="text-lg font-semibold text-primary">Sales by hour</h2>
                    <p className="text-sm text-tertiary">
                        {peak && peak.sales > 0 ? `Peak ${formatHour(peak.hour)} · ${formatRupeesCompact(peak.sales)}` : "No sales yet"}
                    </p>
                </div>
                <div className="flex items-center gap-3 text-xs text-tertiary">
                    <span className="flex items-center gap-1">
                        <span className="size-2.5 rounded-sm bg-brand-300" aria-hidden="true" />
                        This period
                    </span>
                    <span className="flex items-center gap-1">
                        <span className="w-3 border-t-2 border-dashed border-gray-400" aria-hidden="true" />
                        {compareLabel}
                    </span>
                </div>
            </div>

            {rows.length === 0 ? (
                <p className="mt-10 mb-6 text-center text-sm text-quaternary">No sales in this period yet.</p>
            ) : (
                <div className="mt-6 flex items-end gap-2 overflow-x-auto pb-1">
                    {rows.map((row) => {
                        const isPeak = peak?.hour === row.hour && row.sales > 0;

                        return (
                            <div key={row.hour} className="flex min-w-12 flex-1 flex-col items-center">
                                <div className="relative flex w-full justify-center" style={{ height: CHART_HEIGHT }}>
                                    <div
                                        className={cx("absolute bottom-0 w-3/5 max-w-12 rounded-t-md", isPeak ? "bg-brand-700" : "bg-brand-300")}
                                        style={{ height: `${(row.sales / max) * 100}%` }}
                                        title={`${formatHour(row.hour)}: ${formatRupeesCompact(row.sales)}`}
                                    />
                                    {row.compare > 0 && (
                                        <div
                                            className="absolute w-4/5 max-w-14 border-t-2 border-dashed border-gray-400"
                                            style={{ bottom: `${(row.compare / max) * 100}%` }}
                                            aria-hidden="true"
                                        />
                                    )}
                                </div>
                                <p className="mt-2 text-xs font-semibold text-primary">{formatRupeesCompact(row.sales)}</p>
                                <p className="text-xs text-tertiary">{formatHour(row.hour)}</p>
                            </div>
                        );
                    })}
                </div>
            )}
        </section>
    );
};
