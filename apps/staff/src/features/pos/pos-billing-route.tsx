import { EmptyState } from "@morfikos/design-system";
import { PosBillingPage, PosProvider } from "@morfikos/pos";
import { useMe } from "@/features/auth/api";
import { api } from "@/lib/api";
import { useAuthStore } from "@/stores/auth-store";

/** Height of the app's own header above the page, so the bill panel fits the screen. */
const STICKY_TOP = 106;

/**
 * POS billing: the shared counter from @morfikos/pos, connected to this
 * app's API client and the signed-in user's branch.
 */
export const PosBillingRoute = () => {
    const branchId = useAuthStore((state) => state.branchId);
    const { data: me, isPending } = useMe();

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Your account isn't linked to a branch yet. Ask the owner to add you to one." variant="card" />
            </div>
        );
    }

    if (isPending || !me) {
        return <EmptyState state="loading" title="Opening the counter" variant="plain" />;
    }

    return (
        <PosProvider
            value={{
                api,
                branchId,
                organizationId: me.user.organization?.id ?? null,
                role: me.user.role,
                userName: me.user.name,
                organizationName: me.user.organization?.name ?? "",
                branchName: me.user.branches.find((branch) => branch.id === branchId)?.name ?? "",
                stickyTop: STICKY_TOP,
            }}
        >
            <PosBillingPage />
        </PosProvider>
    );
};
