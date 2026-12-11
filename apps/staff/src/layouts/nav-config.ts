import type { FC } from "react";
import { Clock, Home02, LayoutGrid01, Monitor01, Receipt } from "@untitledui/icons";

export interface StaffNavItem {
    label: string;
    href: string;
    icon: FC<{ className?: string }>;
    /** One-line purpose, shown on the home screen. */
    description: string;
}

/**
 * The staff app's sections. Each will become its own feature folder
 * (features/pos, features/kitchen, …) as it is built.
 */
export const STAFF_NAV: StaffNavItem[] = [
    { label: "Home", href: "/", icon: Home02, description: "Your shift at a glance" },
    { label: "POS billing", href: "/pos", icon: Receipt, description: "Take orders, send KOTs and bill tables" },
    { label: "Kitchen", href: "/kitchen", icon: Monitor01, description: "Live kitchen tickets by station" },
    { label: "Live floor", href: "/floor", icon: LayoutGrid01, description: "Tables, guests and waiter calls" },
    { label: "Shift", href: "/shift", icon: Clock, description: "Open and close your cash drawer" },
];

/**
 * Finds a section's label by path (for page titles).
 *
 * @param path - The current path.
 * @returns The label, if the path is a section.
 */
export function findNavLabel(path: string): string | undefined {
    return STAFF_NAV.find((item) => item.href === path)?.label;
}
