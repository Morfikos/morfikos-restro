import { ArrowLeft, Tool02 } from "@untitledui/icons";
import { useLocation } from "react-router";
import { Button } from "@/components/base/buttons/button";
import { findNavLabel } from "@/layouts/nav-config";

/**
 * Placeholder for owner screens that aren't built yet.
 */
export const ComingSoon = () => {
    const { pathname } = useLocation();
    const title = findNavLabel(pathname) ?? "This page";

    return (
        <div className="flex min-h-[70dvh] flex-col items-center justify-center px-4 text-center">
            <div className="flex size-12 items-center justify-center rounded-xl bg-primary shadow-xs ring-1 ring-secondary">
                <Tool02 className="size-6 text-fg-secondary" aria-hidden="true" />
            </div>
            <h1 className="mt-4 text-xl font-semibold text-primary">{title} is coming soon</h1>
            <p className="mt-2 max-w-sm text-sm text-tertiary">We're building this screen next. Your data is already being recorded.</p>
            <Button className="mt-6" size="md" color="secondary" iconLeading={ArrowLeft} href="/">
                Back to home
            </Button>
        </div>
    );
};
