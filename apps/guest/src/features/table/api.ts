import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/** Response of `GET /public/t/:qrCode/menu` (only the fields used so far). */
export interface PublicMenu {
    branch: { id: string; name: string };
    table: { id: string; name: string };
    categories: { id: string; name: string; items: { id: string }[] }[];
}

/**
 * The restaurant, table and menu for a scanned table QR code.
 *
 * @param qrCode - The code from the table's QR link.
 * @returns The query.
 */
export function usePublicMenu(qrCode: string | undefined) {
    return useQuery({
        queryKey: ["public-menu", qrCode],
        queryFn: () => api<PublicMenu>(`/public/t/${encodeURIComponent(qrCode ?? "")}/menu`),
        enabled: Boolean(qrCode),
        retry: false,
    });
}
