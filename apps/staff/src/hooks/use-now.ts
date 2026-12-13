import { useEffect, useState } from "react";

/**
 * The current time, updated every `intervalMs`, so timers on screen tick.
 *
 * @param intervalMs - How often to update.
 * @returns The current time in ms.
 */
export function useNow(intervalMs: number): number {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [intervalMs]);

    return now;
}
