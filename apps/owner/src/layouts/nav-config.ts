import type { FC } from "react";
import {
    Announcement02,
    BarChartSquareUp,
    BookOpen01,
    Calendar,
    Clock,
    ClockRewind,
    FileCheck02,
    Gift01,
    Home02,
    LayoutGrid01,
    MessageChatSquare,
    Package,
    Percent03,
    PieChart03,
    Receipt,
    Settings01,
    ShoppingCart01,
    Stars02,
    Trophy01,
    TrendUp01,
    User01,
    Users01,
    Zap,
} from "@untitledui/icons";

/** Live counts shown as badges next to nav items. */
export type NavBadgeKey = "attention" | "liveOrders" | "lowStock" | "reconciliation";

export interface OwnerNavItem {
    label: string;
    href: string;
    icon: FC<{ className?: string }>;
    badge?: NavBadgeKey;
}

export interface OwnerNavSection {
    label: string;
    items: OwnerNavItem[];
}

/**
 * The owner dashboard's sidebar, in the order of the design.
 */
export const OWNER_NAV: OwnerNavSection[] = [
    {
        label: "Overview",
        items: [
            { label: "Home", href: "/", icon: Home02, badge: "attention" },
            { label: "Copilot", href: "/copilot", icon: Stars02 },
            { label: "Sales", href: "/sales", icon: PieChart03 },
            { label: "Menu performance", href: "/menu-performance", icon: TrendUp01 },
        ],
    },
    {
        label: "Guests",
        items: [
            { label: "Customers", href: "/customers", icon: Users01 },
            { label: "Feedback", href: "/feedback", icon: MessageChatSquare },
            { label: "Reservations", href: "/reservations", icon: Calendar },
        ],
    },
    {
        label: "Marketing",
        items: [
            { label: "Campaigns", href: "/campaigns", icon: Announcement02 },
            { label: "Offers", href: "/offers", icon: Percent03 },
            { label: "Loyalty", href: "/loyalty", icon: Gift01 },
            { label: "Games", href: "/games", icon: Trophy01 },
            { label: "Growth", href: "/growth", icon: BarChartSquareUp },
        ],
    },
    {
        label: "Operations",
        items: [
            { label: "POS billing", href: "/pos-billing", icon: Receipt },
            { label: "Live orders", href: "/live-orders", icon: Zap, badge: "liveOrders" },
            { label: "Order history", href: "/order-history", icon: ClockRewind },
            { label: "Menu", href: "/menu", icon: BookOpen01 },
            { label: "Live floor", href: "/live-floor", icon: LayoutGrid01 },
            { label: "Staff", href: "/staff", icon: User01 },
            { label: "Shift control", href: "/shift-control", icon: Clock },
        ],
    },
    {
        label: "Profit",
        items: [
            { label: "Recipes & stock", href: "/recipes-stock", icon: Package, badge: "lowStock" },
            { label: "Purchasing", href: "/purchasing", icon: ShoppingCart01 },
            { label: "Reconciliation", href: "/reconciliation", icon: FileCheck02, badge: "reconciliation" },
            { label: "Settings", href: "/settings", icon: Settings01 },
        ],
    },
];

/**
 * Finds a nav item's label by path (for page titles).
 *
 * @param path - The current path.
 * @returns The label, if the path is in the nav.
 */
export function findNavLabel(path: string): string | undefined {
    return OWNER_NAV.flatMap((section) => section.items).find((item) => item.href === path)?.label;
}
