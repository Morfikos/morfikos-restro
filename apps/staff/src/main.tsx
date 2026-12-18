import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { InvitePage } from "@/features/auth/invite-page";
import { LoginPage } from "@/features/auth/login-page";
import { RequireAuth } from "@/features/auth/require-auth";
import { StaffHomePage } from "@/features/home/staff-home-page";
import { FloorPage } from "@/features/floor/floor-page";
import { KitchenPage } from "@/features/kitchen/kitchen-page";
import { PosBillingRoute } from "@/features/pos/pos-billing-route";
import { ShiftPage } from "@/features/shift/shift-page";
import { StaffLayout } from "@/layouts/staff-layout";
import { NotFound } from "@/pages/not-found";
import { RouteProvider } from "@/providers/router-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import "@/styles/globals.css";

/** One cache for all server data; failed requests retry once. */
const queryClient = new QueryClient({
    defaultOptions: {
        queries: { retry: 1, staleTime: 15_000, refetchOnWindowFocus: true },
    },
});

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <ThemeProvider>
            <QueryClientProvider client={queryClient}>
                <BrowserRouter>
                    <RouteProvider>
                        <Routes>
                            <Route path="/login" element={<LoginPage />} />
                            <Route path="/invite/:token" element={<InvitePage />} />
                            <Route
                                element={
                                    <RequireAuth>
                                        <StaffLayout />
                                    </RequireAuth>
                                }
                            >
                                <Route index element={<StaffHomePage />} />
                                <Route path="kitchen" element={<KitchenPage />} />
                                <Route path="pos" element={<PosBillingRoute />} />
                                <Route path="floor" element={<FloorPage />} />
                                <Route path="shift" element={<ShiftPage />} />
                            </Route>
                            <Route path="*" element={<NotFound />} />
                        </Routes>
                    </RouteProvider>
                </BrowserRouter>
            </QueryClientProvider>
        </ThemeProvider>
    </StrictMode>,
);
