import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { RequireAuth } from "@/features/auth/require-auth";
import { DashboardPage } from "@/features/dashboard/dashboard-page";
import { LiveOrdersPage } from "@/features/live-orders/live-orders-page";
import { MenuPage } from "@/features/menu/menu-page";
import { LiveFloorPage } from "@/features/live-floor/live-floor-page";
import { StaffPage } from "@/features/staff/staff-page";
import { OrderHistoryPage } from "@/features/order-history/order-history-page";
import { PlansPage } from "@/features/onboarding/plans-page";
import { ShiftControlPage } from "@/features/shift-control/shift-control-page";
import { RecipesStockPage } from "@/features/recipes-stock/recipes-stock-page";
import { PurchasingPage } from "@/features/purchasing/purchasing-page";
import { ReservationsPage } from "@/features/reservations/reservations-page";
import { SalesPage } from "@/features/sales/sales-page";
import { MenuPerformancePage } from "@/features/menu-performance/menu-performance-page";
import { SetupWizardPage } from "@/features/onboarding/setup-wizard-page";
import { SignupPage } from "@/features/onboarding/signup-page";
import { PosBillingRoute } from "@/features/pos/pos-billing-route";
import { OwnerLayout } from "@/layouts/owner-layout";
import { ComingSoon } from "@/pages/coming-soon";
import { NotFound } from "@/pages/not-found";
import { RouteProvider } from "@/providers/router-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import "@/styles/globals.css";

/** One cache for all server data; failed requests retry once. */
const queryClient = new QueryClient({
    defaultOptions: {
        queries: { retry: 1, staleTime: 30_000, refetchOnWindowFocus: true },
    },
});

/** Owner screens still to be built; they show a "coming soon" page for now. */
const UPCOMING_PATHS = [
    "copilot",
    "customers",
    "feedback",
    "campaigns",
    "offers",
    "loyalty",
    "games",
    "growth",
    "reconciliation",
    "settings",
];

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <ThemeProvider>
            <QueryClientProvider client={queryClient}>
                <BrowserRouter>
                    <RouteProvider>
                        <Routes>
                            <Route path="/login" element={<SignupPage key="in" initialMode="in" />} />
                            <Route path="/signup" element={<SignupPage key="up" initialMode="up" />} />
                            <Route
                                path="/setup"
                                element={
                                    <RequireAuth>
                                        <SetupWizardPage />
                                    </RequireAuth>
                                }
                            />
                            <Route
                                element={
                                    <RequireAuth>
                                        <OwnerLayout />
                                    </RequireAuth>
                                }
                            >
                                <Route index element={<DashboardPage />} />
                                <Route path="menu" element={<MenuPage />} />
                                <Route path="live-orders" element={<LiveOrdersPage />} />
                                <Route path="order-history" element={<OrderHistoryPage />} />
                                <Route path="live-floor" element={<LiveFloorPage />} />
                                <Route path="staff" element={<StaffPage />} />
                                <Route path="pos-billing" element={<PosBillingRoute />} />
                                <Route path="settings/plan" element={<PlansPage />} />
                                <Route path="shift-control" element={<ShiftControlPage />} />
                                <Route path="recipes-stock" element={<RecipesStockPage />} />
                                <Route path="purchasing" element={<PurchasingPage />} />
                                <Route path="reservations" element={<ReservationsPage />} />
                                <Route path="sales" element={<SalesPage />} />
                                <Route path="menu-performance" element={<MenuPerformancePage />} />
                                {UPCOMING_PATHS.map((path) => (
                                    <Route key={path} path={path} element={<ComingSoon />} />
                                ))}
                            </Route>
                            <Route path="*" element={<NotFound />} />
                        </Routes>
                    </RouteProvider>
                </BrowserRouter>
            </QueryClientProvider>
        </ThemeProvider>
    </StrictMode>,
);
