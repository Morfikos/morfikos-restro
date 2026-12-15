import { LogOut01, Monitor01, QrCode02 } from "@untitledui/icons";
import { Outlet, useLocation } from "react-router";
import { MobileNavigationHeader } from "@/components/application/app-navigation/base-components/mobile-header";
import { NavItemBase } from "@/components/application/app-navigation/base-components/nav-item";
import { Avatar } from "@/components/base/avatar/avatar";
import { ButtonUtility } from "@/components/base/buttons/button-utility";
import { logout, useMe } from "@/features/auth/api";
import { useNavBadges } from "@/features/dashboard/api";
import { TrialCard } from "@/features/onboarding/trial-card";
import { useAuthStore } from "@/stores/auth-store";
import { OWNER_NAV } from "./nav-config";

/** Width of the desktop sidebar, in px. */
const SIDEBAR_WIDTH = 248;

/** Other Morfikos apps; each runs on its own port / domain. */
const OTHER_APPS = [
    { label: "Kitchen & waiter app", href: import.meta.env.VITE_STAFF_APP_URL ?? "http://localhost:5175", icon: Monitor01 },
    { label: "Guest QR app", href: import.meta.env.VITE_GUEST_APP_URL ?? "http://localhost:5176", icon: QrCode02 },
];

/**
 * Initials for the avatar fallback.
 *
 * @param name - The person's or restaurant's name.
 * @returns Up to two initials.
 */
function initials(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((part) => part[0]?.toUpperCase())
        .join("");
}

/**
 * The owner dashboard frame: the sectioned sidebar (restaurant and branch
 * at the top, live count badges, the signed-in user at the bottom) and the
 * page on the right.
 */
export const OwnerLayout = () => {
    const { pathname } = useLocation();
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me } = useMe();
    const badges = useNavBadges();

    const organizationName = me?.user.organization?.name ?? "Your restaurant";
    const branch = me?.user.branches.find((entry) => entry.id === branchId);

    const sidebar = (
        <aside
            style={{ "--width": `${SIDEBAR_WIDTH}px` } as React.CSSProperties}
            className="flex h-full w-full flex-col overflow-y-auto bg-primary pt-4 ring-secondary ring-inset lg:w-(--width) lg:border-r lg:border-secondary"
        >
            <div className="flex items-center gap-3 px-4">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-solid text-xs font-bold text-primary_on-brand">{initials(organizationName)}</div>
                <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-primary">{organizationName}</p>
                    <p className="truncate text-xs text-tertiary">{branch?.name ?? "Select a branch"}</p>
                </div>
            </div>

            <nav className="mt-5 flex-1">
                <ul>
                    {OWNER_NAV.map((section) => (
                        <li key={section.label} className="pb-3">
                            <p className="px-5 pb-1 text-xs font-semibold text-quaternary">{section.label}</p>
                            <ul className="px-3">
                                {section.items.map((item) => {
                                    const count = item.badge ? badges[item.badge] : undefined;

                                    return (
                                        <li key={item.href} className="py-px">
                                            <NavItemBase
                                                type="link"
                                                href={item.href}
                                                icon={item.icon}
                                                current={pathname === item.href || (item.href !== "/" && pathname.startsWith(`${item.href}/`))}
                                                badge={count ? count : undefined}
                                            >
                                                {item.label}
                                            </NavItemBase>
                                        </li>
                                    );
                                })}
                            </ul>
                        </li>
                    ))}
                    <li className="pb-3">
                        <p className="px-5 pb-1 text-xs font-semibold text-quaternary">Other apps</p>
                        <ul className="px-3">
                            {OTHER_APPS.map((app) => (
                                <li key={app.label} className="py-px">
                                    <NavItemBase type="link" href={app.href} icon={app.icon} target="_blank" rel="noreferrer">
                                        {app.label}
                                    </NavItemBase>
                                </li>
                            ))}
                        </ul>
                    </li>
                </ul>
            </nav>

            <div className="sticky bottom-0 bg-primary">
                <div className="px-3 pb-3">
                    <TrialCard isOwner={me?.user.role === "owner" || me?.user.role === "admin"} />
                </div>
            <div className="flex items-center gap-3 border-t border-secondary bg-primary px-4 py-3">
                <Avatar size="sm" initials={initials(me?.user.name ?? "?")} />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-primary">{me?.user.name ?? "…"}</p>
                    <p className="truncate text-xs text-tertiary capitalize">{me?.user.role ?? ""}</p>
                </div>
                <ButtonUtility size="xs" color="tertiary" tooltip="Sign out" icon={LogOut01} onPress={() => void logout()} />
            </div>
            </div>
        </aside>
    );

    return (
        <div className="flex min-h-dvh flex-col bg-secondary lg:flex-row">
            <MobileNavigationHeader>{sidebar}</MobileNavigationHeader>

            <div className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:flex">{sidebar}</div>
            <div style={{ paddingLeft: SIDEBAR_WIDTH }} className="invisible hidden lg:block" />

            <main className="min-w-0 flex-1">
                <Outlet />
            </main>
        </div>
    );
};
