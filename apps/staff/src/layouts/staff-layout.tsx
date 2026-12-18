import { LogOut01 } from "@untitledui/icons";
import { Outlet, useLocation } from "react-router";
import { ButtonUtility } from "@/components/base/buttons/button-utility";
import { logout, useMe } from "@/features/auth/api";
import { MessagesBell } from "@/features/messages/messages-bell";
import { useAuthStore } from "@/stores/auth-store";
import { cx } from "@/utils/cx";
import { STAFF_NAV } from "./nav-config";

/**
 * The staff app frame: a top bar (restaurant, branch, user, sign out) and
 * large section tabs that work on tablets at the counter and in the kitchen.
 */
export const StaffLayout = () => {
    const { pathname } = useLocation();
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me } = useMe();

    const branch = me?.user.branches.find((entry) => entry.id === branchId);

    return (
        <div className="flex min-h-dvh flex-col bg-secondary">
            <header className="flex items-center justify-between gap-4 border-b border-secondary bg-primary px-4 py-3">
                <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-primary">{me?.user.organization?.name ?? "Morfikos"}</p>
                    <p className="truncate text-xs text-tertiary">{branch?.name ?? "Select a branch"}</p>
                </div>
                <div className="flex items-center gap-3">
                    <MessagesBell />
                    <div className="text-right">
                        <p className="text-sm font-semibold text-primary">{me?.user.name ?? "…"}</p>
                        <p className="text-xs text-tertiary capitalize">{me?.user.role ?? ""}</p>
                    </div>
                    <ButtonUtility size="sm" color="tertiary" tooltip="Sign out" icon={LogOut01} onPress={() => void logout()} />
                </div>
            </header>

            <nav className="flex gap-1 overflow-x-auto border-b border-secondary bg-primary px-2" aria-label="Sections">
                {STAFF_NAV.map((item) => {
                    const isCurrent = pathname === item.href;

                    return (
                        <a
                            key={item.href}
                            href={item.href}
                            aria-current={isCurrent ? "page" : undefined}
                            className={cx(
                                "flex shrink-0 items-center gap-2 border-b-2 px-3 py-3 text-sm font-semibold transition duration-100 ease-linear",
                                isCurrent ? "border-brand-solid text-brand-secondary" : "border-transparent text-tertiary hover:text-secondary",
                            )}
                        >
                            <item.icon className="size-5" aria-hidden="true" />
                            {item.label}
                        </a>
                    );
                })}
            </nav>

            <main className="min-w-0 flex-1">
                <Outlet />
            </main>
        </div>
    );
};
