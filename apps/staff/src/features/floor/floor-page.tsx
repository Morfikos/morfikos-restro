import { useState } from "react";
import { useNavigate } from "react-router";
import { Button, ChipSelect, EmptyState, PageHeader, StatCard, TableCard, Tabs } from "@morfikos/design-system";
import { useNow } from "@/hooks/use-now";
import { ApiError } from "@/lib/api";
import { formatElapsed, formatRupees } from "@/lib/format";
import { useAuthStore } from "@/stores/auth-store";
import { type Table, type TableStatus, useFloors, useTables } from "./api";

/** API status → the design system's table status. */
const CARD_STATUS: Record<TableStatus, "available" | "running" | "bill"> = {
    available: "available",
    occupied: "running",
    billed: "bill",
};

const CARD_SHAPE: Record<Table["shape"], "square" | "round" | "rect"> = {
    SQUARE: "square",
    ROUND: "round",
    RECTANGLE: "rect",
};

const STATUS_FILTERS = [
    { value: "all", label: "All tables" },
    { value: "available", label: "Free" },
    { value: "occupied", label: "Running" },
    { value: "billed", label: "Bill ready" },
];

/** Tables with no floor are grouped under this tab. */
const NO_FLOOR = "none";

/**
 * Live floor: every table with its status (free, running, bill ready), how
 * long guests have been seated and the running bill. Tapping a table opens
 * it in POS billing: its current order, or a new order for that table.
 */
export const FloorPage = () => {
    const navigate = useNavigate();
    const branchId = useAuthStore((state) => state.branchId);
    const floors = useFloors(branchId);
    const tables = useTables(branchId);
    const now = useNow(30_000);
    const [floorId, setFloorId] = useState("all");
    const [status, setStatus] = useState("all");

    const allTables = tables.data ?? [];
    const hasUnassigned = allTables.some((table) => !table.floorId);
    const onFloor = allTables.filter((table) => floorId === "all" || (table.floorId ?? NO_FLOOR) === floorId);
    const visible = onFloor.filter((table) => status === "all" || table.currentStatus === status);

    const count = (value: TableStatus) => onFloor.filter((table) => table.currentStatus === value).length;
    const runningTotal = onFloor.reduce((sum, table) => sum + (table.activeOrder?.runningAmount ?? 0), 0);
    const busy = count("occupied") + count("billed");

    const floorTabs = [
        { value: "all", label: "All floors", count: allTables.length },
        ...(floors.data ?? []).map((floor) => ({
            value: floor.id,
            label: floor.name,
            count: allTables.filter((table) => table.floorId === floor.id).length,
        })),
        ...(hasUnassigned ? [{ value: NO_FLOOR, label: "No floor", count: allTables.filter((table) => !table.floorId).length }] : []),
    ];

    if (!branchId) {
        return (
            <div className="p-6 lg:p-8">
                <EmptyState state="locked" title="No branch selected" description="Your account isn't linked to a branch yet. Ask your manager to add you to one." variant="card" />
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-6 p-6 lg:p-8">
            <PageHeader
                eyebrow="Floor & table management"
                title="Live floor"
                subtitle="Every table at a glance. Tap a table to take or update its order."
                actions={
                    <Button icon="plus" onClick={() => navigate("/pos")}>
                        New order
                    </Button>
                }
            />

            {floorTabs.length > 2 && <Tabs variant="soft" value={floorId} onChange={setFloorId} items={floorTabs} />}

            <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <StatCard label="Free" icon="check-circle" loading={tables.isPending} value={String(count("available"))} caption={`of ${onFloor.length} tables`} />
                <StatCard label="Running" icon="users" loading={tables.isPending} value={String(count("occupied"))} caption="Guests seated, order open" />
                <StatCard label="Bill ready" icon="receipt" loading={tables.isPending} value={String(count("billed"))} caption="Waiting for payment" />
                <StatCard
                    label="Running bills"
                    icon="pie-chart"
                    loading={tables.isPending}
                    value={formatRupees(runningTotal)}
                    caption={busy > 0 ? `Across ${busy} busy ${busy === 1 ? "table" : "tables"}` : "No open bills yet"}
                />
            </div>

            <ChipSelect size="sm" label="Show" items={STATUS_FILTERS} value={status} onChange={(value: string) => setStatus(value)} />

            {tables.isError ? (
                <EmptyState
                    state="error"
                    title="Couldn't load tables"
                    description={tables.error instanceof ApiError ? tables.error.message : "Check your connection and try again."}
                    actionLabel="Try again"
                    actionIcon="refresh"
                    onAction={() => void tables.refetch()}
                    variant="card"
                />
            ) : tables.isPending ? (
                <EmptyState state="loading" title="Loading tables" variant="plain" />
            ) : allTables.length === 0 ? (
                <EmptyState
                    icon="layout"
                    title="No tables yet"
                    description="Tables are set up by the owner or manager in the owner app (Tables & QR). You can still take takeaway and delivery orders."
                    actionLabel="Take a takeaway order"
                    actionIcon="shopping-bag"
                    onAction={() => navigate("/pos")}
                />
            ) : visible.length === 0 ? (
                <EmptyState
                    state="no-results"
                    title="No tables match"
                    description="No table on this floor has that status right now."
                    actionLabel="Show all tables"
                    onAction={() => setStatus("all")}
                    variant="plain"
                />
            ) : (
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 [&_.rds-tablecard]:w-full!">
                    {visible.map((table) => (
                        <TableCard
                            key={table.id}
                            name={table.name}
                            shape={CARD_SHAPE[table.shape] ?? "square"}
                            seats={table.seats}
                            status={CARD_STATUS[table.currentStatus]}
                            time={table.activeOrder ? formatElapsed(table.activeOrder.seatedAt, now) : undefined}
                            amount={table.activeOrder?.runningAmount ?? 0}
                            onClick={() => navigate(table.activeOrder ? `/pos?order=${table.activeOrder.id}` : `/pos?table=${table.id}`)}
                        />
                    ))}
                </div>
            )}
        </div>
    );
};
