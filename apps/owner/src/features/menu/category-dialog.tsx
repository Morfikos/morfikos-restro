import { useEffect, useState } from "react";
import { Alert, Button, SettingRow, TextField } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import type { Category } from "./api";

interface CategoryDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** The category to edit, or null to add one. */
    category: Category | null;
    isSubmitting: boolean;
    error: string | null;
    onSave: (input: { name: string; isActive: boolean }) => void;
}

/**
 * Add or rename a menu category, or hide it (its dishes disappear from
 * POS and the QR menu with it).
 */
export const CategoryDialog = ({ isOpen, onClose, category, isSubmitting, error, onSave }: CategoryDialogProps) => {
    const [name, setName] = useState("");
    const [isActive, setIsActive] = useState(true);
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setName(category?.name ?? "");
            setIsActive(category?.isActive ?? true);
            setTouched(false);
        }
    }, [isOpen, category]);

    const save = () => {
        setTouched(true);
        if (name.trim()) onSave({ name: name.trim(), isActive });
    };

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={category ? "Edit category" : "Add category"}
            subtitle="Categories group dishes in POS and on the QR menu."
            icon="file-text"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="save" icon="check" loading={isSubmitting} disabled={isSubmitting} onClick={save}>
                    {category ? "Save changes" : "Add category"}
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <TextField
                    label="Name"
                    required
                    placeholder="e.g. Starters"
                    value={name}
                    error={touched && !name.trim() ? "Enter a name" : undefined}
                    onChange={(event) => setName(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && save()}
                />
                <div className="rounded-xl border border-secondary">
                    <SettingRow title="Visible on the menu" description="Hiding a category hides all its dishes." checked={isActive} onChange={setIsActive} />
                </div>
                {error && (
                    <Alert tone="danger" title="Not saved">
                        {error}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};
