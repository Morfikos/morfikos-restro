import { useState } from "react";
import { Button } from "@morfikos/design-system";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const PRESETS = ["Today", "Yesterday", "Last 7 days", "Last 30 days", "This month", "Custom"] as const;
type Preset = (typeof PRESETS)[number];

const iso = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);
const shift = (date: string, days: number) => {
    const value = new Date(`${date}T00:00:00Z`);
    value.setUTCDate(value.getUTCDate() + days);
    return value.toISOString().slice(0, 10);
};

interface Props {
    /** Business date today (YYYY-MM-DD). */
    today: string;
    from?: string;
    to?: string;
    onApply: (from: string, to: string) => void;
    onCancel: () => void;
}

/**
 * A working version of the design system's date range picker (same look,
 * same classes): presets, month navigation and a start–end pick. Future
 * dates can't be picked.
 */
export const DateRangePicker = ({ today, from, to, onApply, onCancel }: Props) => {
    const [range, setRange] = useState<[string, string | null]>([from ?? shift(today, -9), to ?? today]);
    const [preset, setPreset] = useState<Preset>("Custom");
    const anchor = range[1] ?? range[0];
    const [view, setView] = useState({ year: Number(anchor.slice(0, 4)), month: Number(anchor.slice(5, 7)) - 1 });

    const pickPreset = (name: Preset) => {
        setPreset(name);
        const ranges: Record<Exclude<Preset, "Custom">, [string, string]> = {
            Today: [today, today],
            Yesterday: [shift(today, -1), shift(today, -1)],
            "Last 7 days": [shift(today, -6), today],
            "Last 30 days": [shift(today, -29), today],
            "This month": [`${today.slice(0, 8)}01`, today],
        };
        if (name === "Custom") return;
        const next = ranges[name];
        setRange(next);
        setView({ year: Number(next[1].slice(0, 4)), month: Number(next[1].slice(5, 7)) - 1 });
    };

    const pickDay = (date: string) => {
        setPreset("Custom");
        setRange(range[1] || date < range[0] ? [date, null] : [range[0], date]);
    };

    const move = (step: number) => setView(({ year, month }) => ({ year: month + step < 0 ? year - 1 : month + step > 11 ? year + 1 : year, month: (month + step + 12) % 12 }));

    const first = (new Date(Date.UTC(view.year, view.month, 1)).getUTCDay() + 6) % 7;
    const days = new Date(Date.UTC(view.year, view.month + 1, 0)).getUTCDate();
    let cells: (number | null)[] = Array.from({ length: 42 }, (_, i) => (i - first + 1 >= 1 && i - first + 1 <= days ? i - first + 1 : null));
    while (cells.length > 35 && cells.slice(-7).every((cell) => cell === null)) cells = cells.slice(0, -7);
    const lo = range[0];
    const hi = range[1] ?? range[0];

    return (
        <div className="rds-daterange" role="dialog" aria-label="Choose dates">
            <div className="rds-presets">
                {PRESETS.map((name) => (
                    <button key={name} type="button" aria-pressed={preset === name} className={`rds-option ${preset === name ? "is-selected" : ""}`} onClick={() => pickPreset(name)}>
                        {name}
                    </button>
                ))}
            </div>
            <div className="rds-cal">
                <div className="rds-kv rds-kv-center">
                    <Button variant="ghost" size="sm" icon="chevron-left" label="Previous month" onClick={() => move(-1)} />
                    <span className="rds-t-heading">
                        {MONTHS[view.month]} {view.year}
                    </span>
                    <Button variant="ghost" size="sm" icon="chevron-right" label="Next month" onClick={() => move(1)} disabled={iso(view.year, view.month + 1, 1) > today} />
                </div>
                <div className="rds-cal-grid" role="grid">
                    {["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((name) => (
                        <span key={name} className="rds-cal-wd">
                            {name}
                        </span>
                    ))}
                    {cells.map((day, index) => {
                        if (!day) return <span key={index} />;
                        const date = iso(view.year, view.month, day);
                        const state = date === lo || date === hi ? "is-end" : date > lo && date < hi ? "is-in" : date === today ? "is-today" : "";
                        return (
                            <button key={index} type="button" className={`rds-day ${state}`} disabled={date > today} onClick={() => pickDay(date)} style={date > today ? { opacity: 0.35, cursor: "not-allowed" } : undefined}>
                                {day}
                            </button>
                        );
                    })}
                </div>
                <div className="rds-actions-end">
                    <Button variant="secondary" size="sm" onClick={onCancel}>
                        Cancel
                    </Button>
                    <Button size="sm" onClick={() => onApply(lo, hi)}>
                        Apply
                    </Button>
                </div>
            </div>
        </div>
    );
};
