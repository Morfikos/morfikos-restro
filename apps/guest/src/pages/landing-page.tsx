import { QrCode02 } from "@untitledui/icons";

/**
 * Shown when someone opens the guest app without a table link.
 */
export const LandingPage = () => (
    <div className="mx-auto flex min-h-dvh max-w-sm flex-col items-center justify-center px-4 text-center">
        <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-primary">
            <QrCode02 className="size-7 text-fg-brand-primary" aria-hidden="true" />
        </div>
        <h1 className="mt-5 text-xl font-semibold text-primary">Scan the QR code on your table</h1>
        <p className="mt-2 text-sm text-tertiary">Use your phone's camera to open the menu, order and pay from your table.</p>
    </div>
);
