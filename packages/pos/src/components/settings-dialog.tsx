import { useEffect, useState } from "react";
import { Alert, Button, ChipSelect, ListItem, Select, SettingRow, TextField } from "@morfikos/design-system";
import { errorMessage, usePosActions, useUpiSettings } from "../api";
import type { PosPrinter, PosSettings } from "../types";
import { PosModal } from "./modal";

const GST_OPTIONS = ["0", "5", "12", "18"].map((rate) => ({ value: rate, label: `${rate}%` }));
const SERVICE_OPTIONS = ["0", "5", "7.5", "10"].map((rate) => ({ value: rate, label: rate === "0" ? "Off" : `${rate}%` }));

interface SettingsDialogProps {
    isOpen: boolean;
    onClose: () => void;
    settings: PosSettings;
    /** Only owners and managers can change them. */
    canEdit: boolean;
}

/**
 * POS settings, as in the design: print KOT automatically, customer copy,
 * phone for parcels, round-off, GST rate, dine-in service charge and the
 * bill printer, plus adding the café's network printers.
 */
export const SettingsDialog = ({ isOpen, onClose, settings, canEdit }: SettingsDialogProps) => {
    const actions = usePosActions();
    const [draft, setDraft] = useState(settings);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [adding, setAdding] = useState(false);
    const [printer, setPrinter] = useState({ name: "", host: "", port: "9100", width: "48" });
    const upiSettings = useUpiSettings(isOpen);
    const [upiVpa, setUpiVpa] = useState("");
    const [payeeName, setPayeeName] = useState("");
    const [testState, setTestState] = useState<{ busy: boolean; message: string | null; ok: boolean }>({ busy: false, message: null, ok: false });

    useEffect(() => {
        if (isOpen) {
            setDraft(settings);
            setError(null);
            setAdding(false);
            setTestState({ busy: false, message: null, ok: false });
        }
    }, [isOpen, settings]);

    useEffect(() => {
        if (isOpen && upiSettings.data) {
            setUpiVpa(upiSettings.data.upiVpa ?? "");
            setPayeeName(upiSettings.data.payeeName ?? "");
        }
    }, [isOpen, upiSettings.data]);

    const upiValid = upiVpa.trim() === "" || /^[a-z0-9._-]{2,256}@[a-z][a-z0-9.-]{1,64}$/i.test(upiVpa.trim());
    const upiChanged = (upiSettings.data?.upiVpa ?? "") !== upiVpa.trim() || (upiSettings.data?.payeeName ?? "") !== payeeName.trim();

    const set = <K extends keyof PosSettings>(key: K, value: PosSettings[K]) => setDraft((current) => ({ ...current, [key]: value }));
    const newPrinter = (): Omit<PosPrinter, "id"> => ({ name: printer.name.trim(), host: printer.host.trim(), port: Number(printer.port) || 9100, width: printer.width === "32" ? 32 : 48 });
    const printerValid = printer.name.trim() !== "" && /^[A-Za-z0-9.-]+$/.test(printer.host.trim());

    const test = async () => {
        setTestState({ busy: true, message: null, ok: false });
        try {
            await actions.testPrinter(newPrinter());
            setTestState({ busy: false, message: "Test page printed.", ok: true });
        } catch (caught) {
            setTestState({ busy: false, message: errorMessage(caught), ok: false });
        }
    };

    const addPrinter = () => {
        const added: PosPrinter = { ...newPrinter(), id: crypto.randomUUID() };
        setDraft((current) => ({ ...current, printers: [...current.printers, added], billPrinter: current.billPrinter === "browser" ? added.id : current.billPrinter }));
        setPrinter({ name: "", host: "", port: "9100", width: "48" });
        setAdding(false);
        setTestState({ busy: false, message: null, ok: false });
    };

    const removePrinter = (id: string) =>
        setDraft((current) => ({ ...current, printers: current.printers.filter((entry) => entry.id !== id), billPrinter: current.billPrinter === id ? "browser" : current.billPrinter }));

    const save = async () => {
        setSaving(true);
        setError(null);
        try {
            await actions.saveSettings(draft);
            if (upiChanged && upiValid) await actions.saveUpiSettings({ upiVpa: upiVpa.trim().toLowerCase() || null, payeeName: payeeName.trim() || null });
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
            title="POS settings"
            icon="settings"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="save" loading={saving} disabled={!canEdit || saving || !upiValid} onClick={() => void save()}>
                    Save
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                {!canEdit && <p className="text-sm text-tertiary">Only the owner or a manager can change these.</p>}
                <div className="flex flex-col gap-2 [&_.rds-setting]:rounded-xl [&_.rds-setting]:border [&_.rds-setting]:border-secondary">
                    <SettingRow title="Print KOT automatically" description="When items are sent to the kitchen" checked={draft.autoPrintKot} onChange={(value) => set("autoPrintKot", value)} muted={!canEdit} />
                    <SettingRow title="Print a customer copy" description="Second copy of every bill" checked={draft.printCustomerCopy} onChange={(value) => set("printCustomerCopy", value)} muted={!canEdit} />
                    <SettingRow
                        title="Phone number required for parcel"
                        description="So the guest gets the bill on WhatsApp"
                        checked={draft.phoneRequiredForParcel}
                        onChange={(value) => set("phoneRequiredForParcel", value)}
                        muted={!canEdit}
                    />
                    <SettingRow title="Round off totals" description="To the nearest rupee" checked={draft.roundOff} onChange={(value) => set("roundOff", value)} muted={!canEdit} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <Select label="GST rate" options={GST_OPTIONS} value={String(draft.customItemGstRate)} onChange={(value) => set("customItemGstRate", Number(value))} disabled={!canEdit} />
                    <Select
                        label="Service charge (dine-in)"
                        options={SERVICE_OPTIONS}
                        value={String(draft.serviceChargeRate)}
                        onChange={(value) => set("serviceChargeRate", Number(value))}
                        disabled={!canEdit}
                    />
                </div>
                <Select
                    label="Bill printer"
                    options={[
                        { value: "browser", label: "This device · default printer" },
                        ...draft.printers.map((entry) => ({ value: entry.id, label: `${entry.name} · ${entry.host}` })),
                    ]}
                    value={draft.billPrinter}
                    onChange={(value) => set("billPrinter", value)}
                    disabled={!canEdit}
                />

                <div className="grid gap-4 sm:grid-cols-2">
                    <TextField
                        label="UPI ID for the QR"
                        placeholder="e.g. cafe@okhdfcbank"
                        value={upiVpa}
                        disabled={!canEdit}
                        error={upiValid ? undefined : "Enter a UPI ID like cafe@okhdfcbank"}
                        onChange={(event) => setUpiVpa(event.target.value)}
                    />
                    <TextField label="Name on the QR" placeholder="e.g. Cafe Bloom" value={payeeName} disabled={!canEdit} onChange={(event) => setPayeeName(event.target.value)} />
                </div>

                {draft.printers.length > 0 && (
                    <div className="flex flex-col divide-y divide-secondary rounded-xl border border-secondary px-3">
                        {draft.printers.map((entry) => (
                            <ListItem
                                key={entry.id}
                                icon="printer"
                                title={entry.name}
                                description={`${entry.host}:${entry.port} · ${entry.width === 32 ? "58 mm" : "80 mm"} paper`}
                                action={canEdit ? <Button size="sm" variant="ghost" icon="trash" label={`Remove ${entry.name}`} onClick={() => removePrinter(entry.id)} /> : undefined}
                            />
                        ))}
                    </div>
                )}

                {canEdit &&
                    (adding ? (
                        <div className="flex flex-col gap-3 rounded-xl bg-secondary p-4">
                            <div className="grid gap-3 sm:grid-cols-2">
                                <TextField label="Printer name" placeholder="e.g. Counter" value={printer.name} onChange={(event) => setPrinter({ ...printer, name: event.target.value })} />
                                <TextField label="IP address" placeholder="e.g. 192.168.1.50" value={printer.host} onChange={(event) => setPrinter({ ...printer, host: event.target.value })} />
                                <TextField label="Port" inputMode="numeric" value={printer.port} onChange={(event) => setPrinter({ ...printer, port: event.target.value.replace(/\D/g, "") })} />
                                <ChipSelect
                                    size="sm"
                                    label="Paper"
                                    items={[
                                        { value: "48", label: "80 mm" },
                                        { value: "32", label: "58 mm" },
                                    ]}
                                    value={printer.width}
                                    onChange={(value: string) => setPrinter({ ...printer, width: value })}
                                />
                            </div>
                            <p className="text-xs text-tertiary">Network (LAN/Wi-Fi) thermal printers that accept raw printing on port 9100, such as Epson TM-T82, TVS RP3160 or most ESC/POS printers.</p>
                            {testState.message && <p className={testState.ok ? "text-sm text-success-primary" : "text-sm text-error-primary"}>{testState.message}</p>}
                            <div className="flex justify-end gap-2">
                                <Button size="sm" variant="ghost" onClick={() => setAdding(false)}>
                                    Cancel
                                </Button>
                                <Button size="sm" variant="secondary" icon="printer" loading={testState.busy} disabled={!printerValid} onClick={() => void test()}>
                                    Test print
                                </Button>
                                <Button size="sm" variant="secondary" icon="plus" disabled={!printerValid} onClick={addPrinter}>
                                    Add printer
                                </Button>
                            </div>
                        </div>
                    ) : (
                        <Button variant="secondary" icon="plus" onClick={() => setAdding(true)}>
                            Add a network printer
                        </Button>
                    ))}

                {error && (
                    <Alert tone="danger" title="Not saved">
                        {error}
                    </Alert>
                )}
            </div>
        </PosModal>
    );
};
