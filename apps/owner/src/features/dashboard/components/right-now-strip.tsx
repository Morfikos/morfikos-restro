export interface LiveStat {
    label: string;
    value: string;
    detail: string;
}

/**
 * The "Right now" strip: what's happening in the restaurant this minute.
 *
 * @param props.time - The time the numbers are from, e.g. "9:35 PM".
 * @param props.stats - The live numbers.
 */
export const RightNowStrip = ({ time, stats }: { time: string; stats: LiveStat[] }) => (
    <section>
        <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-tertiary uppercase">
            <span className="size-1.5 rounded-full bg-success-solid" aria-hidden="true" />
            Right now · {time}
        </p>

        <div className="mt-2 grid grid-cols-2 overflow-hidden rounded-xl bg-primary shadow-xs ring-1 ring-secondary sm:grid-cols-3 lg:grid-cols-5">
            {stats.map((stat) => (
                <div key={stat.label} className="border-secondary p-4 not-last:border-r max-lg:not-last:border-b">
                    <p className="text-xs text-tertiary">{stat.label}</p>
                    <p className="mt-1 text-lg font-semibold text-primary">{stat.value}</p>
                    <p className="mt-0.5 truncate text-xs text-tertiary">{stat.detail}</p>
                </div>
            ))}
        </div>
    </section>
);
