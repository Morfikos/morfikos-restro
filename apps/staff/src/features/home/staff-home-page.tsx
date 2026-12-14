import { Link } from "react-router";
import { ClockCard } from "@/features/attendance/clock-card";
import { useMe } from "@/features/auth/api";
import { STAFF_NAV } from "@/layouts/nav-config";

/**
 * Staff home: a big tile per section, sized for touch screens.
 */
export const StaffHomePage = () => {
    const { data: me } = useMe();
    const firstName = me?.user.name.split(" ")[0];

    return (
        <div className="mx-auto max-w-5xl px-4 py-6">
            <h1 className="text-display-xs font-semibold text-primary">{firstName ? `Hi ${firstName}, ready for service?` : "Ready for service?"}</h1>
            <p className="mt-1 text-sm text-tertiary">Pick where you're working today.</p>

            <div className="mt-6">
                <ClockCard />
            </div>

            <ul className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                {STAFF_NAV.filter((item) => item.href !== "/").map((item) => (
                    <li key={item.href}>
                        <Link
                            to={item.href}
                            className="flex items-center gap-4 rounded-xl bg-primary p-5 shadow-xs ring-1 ring-secondary transition duration-100 ease-linear hover:ring-brand"
                        >
                            <div className="flex size-12 shrink-0 items-center justify-center rounded-lg bg-brand-primary">
                                <item.icon className="size-6 text-fg-brand-primary" aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-lg font-semibold text-primary">{item.label}</p>
                                <p className="text-sm text-tertiary">{item.description}</p>
                            </div>
                        </Link>
                    </li>
                ))}
            </ul>
        </div>
    );
};
