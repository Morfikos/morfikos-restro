import { useState } from "react";
import { Alert, Badge, Button, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import type { Category } from "./api";

interface CategoriesDialogProps {
    isOpen: boolean;
    onClose: () => void;
    categories: Category[];
    /** Saves a new order (IDs, first shown first). */
    onReorder: (ids: string[]) => void;
    onRename: (category: Category, name: string) => Promise<void>;
    onDelete: (category: Category) => Promise<void>;
    onAdd: (name: string) => Promise<void>;
    error: string | null;
}

/**
 * Categories, as in the design: the order guests see (move up / down),
 * rename, delete empty ones and add new ones.
 */
export const CategoriesDialog = ({ isOpen, onClose, categories, onReorder, onRename, onDelete, onAdd, error }: CategoriesDialogProps) => {
    const [name, setName] = useState("");
    const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const move = (index: number, by: -1 | 1) => {
        const ids = categories.map((category) => category.id);
        const [moved] = ids.splice(index, 1);
        ids.splice(index + by, 0, moved!);
        onReorder(ids);
    };

    const run = async (key: string, work: () => Promise<void>) => {
        setBusy(key);
        try {
            await work();
        } catch {
            // The error shows from the mutation.
        } finally {
            setBusy(null);
        }
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Categories"
            subtitle="Order here is the order guests see"
            icon="file-text"
            footer={null}
        >
            <div className="flex flex-col gap-4">
                {categories.length > 0 && (
                    <ul className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary">
                        {categories.map((category, index) => (
                            <li key={category.id} className="flex items-center gap-2 px-3 py-2.5">
                                {editing?.id === category.id ? (
                                    <form
                                        className="flex flex-1 items-center gap-2"
                                        onSubmit={(event) => {
                                            event.preventDefault();
                                            if (!editing.name.trim()) return;
                                            void run(`rename-${category.id}`, async () => {
                                                await onRename(category, editing.name.trim());
                                                setEditing(null);
                                            });
                                        }}
                                    >
                                        <div className="flex-1">
                                            <TextField aria-label="Category name" value={editing.name} onChange={(event) => setEditing({ ...editing, name: event.target.value })} />
                                        </div>
                                        <Button type="submit" size="sm" loading={busy === `rename-${category.id}`}>
                                            Save
                                        </Button>
                                        <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                                            Cancel
                                        </Button>
                                    </form>
                                ) : (
                                    <>
                                        <button type="button" className="flex-1 text-left font-semibold text-primary hover:underline" onClick={() => setEditing({ id: category.id, name: category.name })} title="Rename">
                                            {category.name}
                                            {!category.isActive && <span className="ml-2 text-xs font-normal text-tertiary">(hidden)</span>}
                                        </button>
                                        <Badge tone="neutral" size="sm">
                                            {`${category.dishCount} ${category.dishCount === 1 ? "dish" : "dishes"}`}
                                        </Badge>
                                        <Button size="sm" variant="ghost" icon="chevron-up" label={`Move ${category.name} up`} disabled={index === 0} onClick={() => move(index, -1)} />
                                        <Button size="sm" variant="ghost" icon="chevron-down" label={`Move ${category.name} down`} disabled={index === categories.length - 1} onClick={() => move(index, 1)} />
                                        <Button
                                            size="sm"
                                            variant="ghost"
                                            icon="trash"
                                            label={category.dishCount > 0 ? `${category.name} has dishes` : `Delete ${category.name}`}
                                            disabled={category.dishCount > 0}
                                            loading={busy === `delete-${category.id}`}
                                            onClick={() => void run(`delete-${category.id}`, () => onDelete(category))}
                                        />
                                    </>
                                )}
                            </li>
                        ))}
                    </ul>
                )}

                <form
                    className="flex items-end gap-2"
                    onSubmit={(event) => {
                        event.preventDefault();
                        if (!name.trim()) return;
                        void run("add", async () => {
                            await onAdd(name.trim());
                            setName("");
                        });
                    }}
                >
                    <div className="flex-1">
                        <TextField label="New category" placeholder="e.g. Breakfast" value={name} onChange={(event) => setName(event.target.value)} />
                    </div>
                    <Button type="submit" variant="secondary" icon="plus" disabled={!name.trim()} loading={busy === "add"}>
                        Add
                    </Button>
                </form>

                {error && <Alert tone="danger" title={error} />}
                <p className="text-sm text-tertiary">Categories with dishes in them can't be deleted. Move the dishes first.</p>
            </div>
        </RdsModal>
    );
};
