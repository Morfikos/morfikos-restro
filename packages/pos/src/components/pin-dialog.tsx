import { useEffect, useState } from "react";
import { Alert, Button, EmptyState, NumericKeypad } from "@morfikos/design-system";
import { PosModal } from "./modal";

interface PinDialogProps {
    isOpen: boolean;
    message: string;
    error: string | null;
    isSubmitting: boolean;
    onClose: () => void;
    onSubmit: (pin: string) => void;
    /** "Ask manager": send the request to Shift control instead of typing a PIN here. */
    onAskManager?: () => void;
}

/**
 * Manager approval: a manager types their 4–6 digit PIN on the keypad, or
 * the cashier asks the manager on duty from Shift control.
 */
export const PinDialog = ({ isOpen, message, error, isSubmitting, onClose, onSubmit, onAskManager }: PinDialogProps) => {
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
                ...(onAskManager
                    ? [
                          <Button key="ask" variant="secondary" icon="bell" onClick={onAskManager}>
                              Ask manager
                          </Button>,
                      ]
                    : []),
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

/**
 * Waiting for the manager to answer an "Ask manager" request on Shift
 * control. Closes by itself when they approve or reject.
 */
export const WaitForManagerDialog = ({ title, onCancel }: { title: string | null; onCancel: () => void }) => (
    <PosModal
        isOpen={title !== null}
        onClose={onCancel}
        title="Waiting for the manager"
        subtitle="Sent to Shift control. This closes by itself when they answer."
        icon="bell"
        size="sm"
        footer={[
            <Button key="cancel" variant="secondary" onClick={onCancel}>
                Cancel request
            </Button>,
        ]}
    >
        <EmptyState state="loading" title={title ?? ""} description="The manager approves or rejects it from their Shift control page." variant="plain" />
    </PosModal>
);
