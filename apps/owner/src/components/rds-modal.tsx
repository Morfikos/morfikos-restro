import type { ReactNode } from "react";
import { Modal as AriaModal, ModalOverlay as AriaModalOverlay } from "react-aria-components";
import { Dialog, type DialogProps } from "@morfikos/design-system";

interface RdsModalProps extends Omit<DialogProps, "onClose"> {
    isOpen: boolean;
    onClose: () => void;
    children?: ReactNode;
    /** Extra classes on the modal, e.g. a wider panel: "[&_.rds-dialog]:max-w-3xl!". */
    className?: string;
}

/**
 * The design system's `Dialog` panel in a real modal: dimmed backdrop,
 * focus trap, Escape and outside-click to close. (`Dialog` on its own is
 * only the panel.)
 */
export const RdsModal = ({ isOpen, onClose, className, ...dialog }: RdsModalProps) => (
    <AriaModalOverlay
        isOpen={isOpen}
        onOpenChange={(open) => !open && onClose()}
        isDismissable
        className="fixed inset-0 z-50 flex items-end justify-center bg-overlay/70 p-4 backdrop-blur-[6px] sm:items-center"
    >
        <AriaModal className={["max-h-[calc(100dvh-32px)] overflow-y-auto outline-hidden", className].filter(Boolean).join(" ")}>
            <Dialog {...dialog} onClose={onClose} />
        </AriaModal>
    </AriaModalOverlay>
);
