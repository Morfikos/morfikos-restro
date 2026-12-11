import { useEffect, useState } from "react";
import { Alert, Button, Checkbox, EmptyState, Tabs, TableCard } from "@morfikos/design-system";
import { errorMessage, usePosActions } from "../api";
import type { Table } from "../types";
import { PosModal } from "./modal";

interface MoveMergeDialogProps {
    isOpen: boolean;
    onClose: () => void;
    orderId: string;
    /** The table the order is on now. */
    fromTableId: string | null;
    fromTableName: string;
    tables: Table[];
    /** After a move (same order) or a merge (the order it went into). */
    onDone: (result: { movedToTableId?: string; mergedIntoOrderId?: string }) => void;
}

/**
 * Move a running order to another table (or swap two tables), or merge it
 * into another table's order, without re-punching anything.
 */
export const MoveMergeDialog = ({ isOpen, onClose, orderId, fromTableId, fromTableName, tables, onDone }: MoveMergeDialogProps) => {
    const actions = usePosActions();
    const [mode, setMode] = useState("move");
    const [targetId, setTargetId] = useState<string | null>(null);
    const [swap, setSwap] = useState(false);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setMode("move");
            setTargetId(null);
            setSwap(false);
            setError(null);
        }
    }, [isOpen]);

    useEffect(() => setTargetId(null), [mode]);

    const others = tables.filter((table) => table.id !== fromTableId);
    const choices = mode === "move" ? others.filter((table) => table.currentStatus === "available" || swap) : others.filter((table) => table.activeOrder);
    const target = tables.find((table) => table.id === targetId);

    const confirm = async () => {
        if (!target) return;
        setSaving(true);
        setError(null);
        try {
            if (mode === "move") {
                await actions.transferOrder(orderId, target.id, swap && Boolean(target.activeOrder));
                onDone({ movedToTableId: target.id });
            } else if (target.activeOrder) {
                await actions.mergeOrder(orderId, target.activeOrder.id);
                onDone({ mergedIntoOrderId: target.activeOrder.id });
            }
            onClose();
        } catch (caught) {
            setError(errorMessage(caught));
        } finally {
            setSaving(false);
        }
    };

    return (
        <PosModal
            isOpen={isOpen}
            onClose={onClose}
            title="Move or merge"
            subtitle={`From ${fromTableName}`}
            icon="arrow-right"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="ok" loading={saving} disabled={!target || saving} onClick={() => void confirm()}>
                    {target ? (mode === "move" ? `Move to ${target.name}` : `Merge into ${target.name}`) : mode === "move" ? "Move" : "Merge"}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <Tabs
                    variant="soft"
                    fill
                    value={mode}
                    onChange={setMode}
                    items={[
                        { value: "move", label: "Move to a table" },
                        { value: "merge", label: "Merge into a bill" },
                    ]}
                />
                {mode === "move" && <Checkbox label="Swap with a busy table" description="Both tables keep their orders, on each other's table." checked={swap} onChange={setSwap} />}
                {choices.length === 0 ? (
                    <EmptyState
                        icon="layout"
                        title={mode === "move" ? "No free tables" : "No other running tables"}
                        description={mode === "move" ? "Every other table is busy. Tick swap to exchange tables instead." : "Only tables with an open order can take a merge."}
                        variant="plain"
                    />
                ) : (
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 [&_.rds-tablecard]:w-full!">
                        {choices.map((table) => (
                            <TableCard
                                key={table.id}
                                name={table.name}
                                seats={table.seats}
                                shape="square"
                                status={table.currentStatus === "available" ? "available" : table.currentStatus === "billed" ? "bill" : "running"}
                                time={table.activeOrder ? `${Math.max(0, Math.floor((Date.now() - new Date(table.activeOrder.seatedAt).getTime()) / 60000))} min` : undefined}
                                amount={table.activeOrder?.runningAmount ?? 0}
                                selected={table.id === targetId}
                                onClick={() => setTargetId(table.id)}
                            />
                        ))}
                    </div>
                )}
                {error && (
                    <Alert tone="danger" title="Not done">
                        {error}
                    </Alert>
                )}
            </div>
        </PosModal>
    );
};
