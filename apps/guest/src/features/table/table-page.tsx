import { AlertCircle, BookOpen01 } from "@untitledui/icons";
import { useParams } from "react-router";
import { ApiError } from "@/lib/api";
import { usePublicMenu } from "./api";

/**
 * What a guest sees after scanning the table QR: the restaurant and table,
 * confirming the code works. Menu, ordering, call-waiter and pay screens
 * are built on top of this next.
 */
export const TablePage = () => {
    const { qrCode } = useParams();
    const { data, error, isLoading } = usePublicMenu(qrCode);

    if (isLoading) {
        return <p className="p-6 text-center text-sm text-tertiary">Loading your table…</p>;
    }

    if (error || !data) {
        return (
            <div className="mx-auto flex max-w-sm flex-col items-center px-4 py-16 text-center">
                <AlertCircle className="size-8 text-fg-error-primary" aria-hidden="true" />
                <h1 className="mt-4 text-lg font-semibold text-primary">We couldn't find this table</h1>
                <p className="mt-2 text-sm text-tertiary">
                    {error instanceof ApiError && error.code !== "TABLE_NOT_FOUND" ? error.message : "Please scan the QR code on your table again, or ask the staff for help."}
                </p>
            </div>
        );
    }

    const itemCount = data.categories.reduce((sum, category) => sum + category.items.length, 0);

    return (
        <div className="mx-auto max-w-md px-4 py-8">
            <p className="text-xs font-semibold tracking-wider text-brand-secondary uppercase">Welcome to</p>
            <h1 className="mt-1 text-display-xs font-semibold text-primary">{data.branch.name}</h1>
            <p className="mt-1 text-sm text-tertiary">You're at {data.table.name}</p>

            <div className="mt-8 flex items-center gap-3 rounded-xl bg-primary p-4 shadow-xs ring-1 ring-secondary">
                <BookOpen01 className="size-6 shrink-0 text-fg-brand-primary" aria-hidden="true" />
                <div>
                    <p className="text-sm font-semibold text-primary">Menu</p>
                    <p className="text-xs text-tertiary">
                        {itemCount} dishes in {data.categories.length} categories · ordering coming soon
                    </p>
                </div>
            </div>
        </div>
    );
};
