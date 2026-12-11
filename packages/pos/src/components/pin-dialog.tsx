import { useEffect, useState } from "react";
import { Alert, Button, NumericKeypad } from "@morfikos/design-system";
import { PosModal } from "./modal";

interface PinDialogProps {
    isOpen: boolean;
    message: string;
    error: string | null;
    isSubmitting: boolean;
    onClose: () => void;
    onSubmit: (pin: string) => void;
}

/**
 * Manager approval: a manager types their 4–6 digit PIN on the keypad.
 */
export const PinDialog = ({ isOpen, message, error, isSubmitting, onClose, onSubmit }: PinDialogProps) => {
    const [pin, setPin] = useState("");

    useEffect(() => {
        if (isOpen) setPin("");
    }, [isOpen]);

    return (
        <PosModal
            isOpen={isOpen}
            onClose={onClose}
            title="Manager approval"
            subtitle={message}
            icon="user"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="ok" icon="check" loading={isSubmitting} disabled={pin.length < 4 || isSubmitting} onClick={() => onSubmit(pin)}>
                    Approve
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <div className="flex h-14 items-center justify-center gap-3 rounded-lg bg-secondary" aria-label={`${pin.length} digits entered`}>
                    {Array.from({ length: Math.max(4, pin.length) }, (_, index) => (
                        <span key={index} className={index < pin.length ? "size-3 rounded-full bg-fg-primary" : "size-3 rounded-full border border-primary"} />
                    ))}
                </div>
                <NumericKeypad
                    keys={["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]}
                    onKey={(key) => setPin((current) => (key === "⌫" ? current.slice(0, -1) : key && current.length < 6 ? current + key : current))}
                />
                {error && (
                    <Alert tone="danger" title="Not approved">
                        {error}
                    </Alert>
                )}
            </div>
        </PosModal>
    );
};
