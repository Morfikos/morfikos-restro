import type { PropsWithChildren } from "react";
import { Navigate, useLocation } from "react-router";
import { useAuthStore } from "@/stores/auth-store";

/**
 * Sends signed-out visitors to the login page, remembering where they were
 * going. The API still checks every permission; this only guards the UI.
 */
export const RequireAuth = ({ children }: PropsWithChildren) => {
    const accessToken = useAuthStore((state) => state.accessToken);
    const location = useLocation();

    if (!accessToken) {
        return <Navigate to="/login" replace state={{ from: location.pathname }} />;
    }

    return <>{children}</>;
};
