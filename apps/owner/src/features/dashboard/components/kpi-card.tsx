import type { ReactNode } from "react";
import { Badge } from "@/components/base/badges/badges";
import { ProgressBarBase } from "@/components/base/progress-indicators/progress-indicators";
import { cx } from "@/utils/cx";

export interface KpiCardProps {
    label: string;
    value: string;
    /** Change vs the comparison period, e.g. "+8%"; null hides the badge. */
    change: string | null;
    /** Whether the change is good (green) or bad (red). */
    changeTone?: "positive" | "negative" | "neutral";
    /** Line under the value, e.g. "vs last Monday ₹45.0k". */
    detail?: ReactNode;
    /** Progress bar fill, 0–100; null hides it. */
    progress?: number | null;
    /** Text under the bar. */
    footer?: ReactNode;
    isLoading?: boolean;
}

/**
 * One headline number on the dashboard (Sales, Orders, Profit, Repeat guests).
 */
export const KpiCard = ({ label, value, change, changeTone = "neutral", detail, progress, footer, isLoading }: KpiCardProps) => (
    <section className="flex flex-col rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary">
        <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm text-tertiary">{label}</h3>
            {change && (
                <Badge size="sm" type="pill-color" color={changeTone === "positive" ? "success" : changeTone === "negative" ? "error" : "gray"}>
                    {change}
                </Badge>
            )}
        </div>

        <p className={cx("mt-1 text-display-xs font-semibold text-primary", isLoading && "animate-pulse text-quaternary")}>{isLoading ? "—" : value}</p>

        {detail && <p className="mt-1 text-xs text-tertiary">{detail}</p>}

        {progress !== undefined && progress !== null && (
            <ProgressBarBase value={Math.min(Math.max(progress, 0), 100)} className="mt-3 h-1.5" progressClassName="bg-brand-solid" />
        )}

        {footer && <p className="mt-2 text-xs text-tertiary">{footer}</p>}
    </section>
);
