import { StrictMode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router";
import { EnquiryPage } from "@/features/enquiry/enquiry-page";
import { BranchMenuPage } from "@/features/menu/branch-menu-page";
import { TablePage } from "@/features/table/table-page";
import { LandingPage } from "@/pages/landing-page";
import { NotFound } from "@/pages/not-found";
import { RouteProvider } from "@/providers/router-provider";
import { ThemeProvider } from "@/providers/theme-provider";
import "@/styles/globals.css";

/** One cache for all server data. */
const queryClient = new QueryClient({
    defaultOptions: {
        queries: { retry: 1, staleTime: 15_000 },
    },
});

createRoot(document.getElementById("root")!).render(
    <StrictMode>
        <ThemeProvider>
            <QueryClientProvider client={queryClient}>
                <BrowserRouter>
                    <RouteProvider>
                        <Routes>
                            <Route path="/" element={<LandingPage />} />
                            {/* Table QR codes open /t/<qrCode>. */}
                            <Route path="/t/:qrCode" element={<TablePage />} />
                            {/* The main menu QR opens /m/<branchId> (read-only menu). */}
                            <Route path="/m/:branchId" element={<BranchMenuPage />} />
                            {/* Party & catering enquiry link: /enquire/<branchId>. */}
                            <Route path="/enquire/:branchId" element={<EnquiryPage />} />
                            <Route path="*" element={<NotFound />} />
                        </Routes>
                    </RouteProvider>
                </BrowserRouter>
            </QueryClientProvider>
        </ThemeProvider>
    </StrictMode>,
);
