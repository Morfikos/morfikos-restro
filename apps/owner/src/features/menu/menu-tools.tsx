import { useEffect, useState } from "react";
import QRCodeStyling from "qr-code-styling";
import { Alert, Button, ChipSelect, FileUpload, Select, SettingRow } from "@morfikos/design-system";
import { RdsModal } from "@/components/rds-modal";
import { ApiError } from "@/lib/api";
import { type Category, downloadFile, foodTypeOf, type ImportResult, type MenuItem, type PriceChange } from "./api";
import { rupees } from "./dish-card";

/** The price change chips from the design. */
export const PRICE_CHANGES: { value: string; label: string; change: PriceChange }[] = [
    { value: "+5%", label: "+5%", change: { mode: "percent", value: 5 } },
    { value: "+10%", label: "+10%", change: { mode: "percent", value: 10 } },
    { value: "-5%", label: "−5%", change: { mode: "percent", value: -5 } },
    { value: "+10", label: "+₹ 10", change: { mode: "amount", value: 10 } },
    { value: "+20", label: "+₹ 20", change: { mode: "amount", value: 20 } },
];

/**
 * A price after a change (same rule as the server).
 *
 * @param price - The current price.
 * @param change - Percent or amount.
 * @returns The new price.
 */
export function applyChange(price: number, change: PriceChange): number {
    const next = change.mode === "percent" ? Math.round(price * (1 + change.value / 100)) : price + change.value;
    return Math.max(0, Math.round(next * 100) / 100);
}

/**
 * A readable message for a failed request.
 *
 * @param error - The error.
 * @returns The message.
 */
export function errorMessage(error: unknown): string | null {
    if (!error) return null;
    return error instanceof ApiError ? error.message : "Something went wrong. Check your connection and try again.";
}

interface BulkPriceDialogProps {
    isOpen: boolean;
    onClose: () => void;
    categories: Category[];
    dishes: MenuItem[];
    /** When set, only these dishes change (from the bulk bar). */
    selectedIds?: string[];
    isSubmitting: boolean;
    error: string | null;
    onApply: (change: PriceChange, categoryId: string | null) => void;
}

/** "Bulk price update": change prices by a percent or amount, for all or one category. */
export const BulkPriceDialog = ({ isOpen, onClose, categories, dishes, selectedIds, isSubmitting, error, onApply }: BulkPriceDialogProps) => {
    const [choice, setChoice] = useState("+5%");
    const [categoryId, setCategoryId] = useState("all");

    useEffect(() => {
        if (isOpen) {
            setChoice("+5%");
            setCategoryId("all");
        }
    }, [isOpen]);

    const change = PRICE_CHANGES.find((entry) => entry.value === choice)!.change;
    const affected = dishes.filter(
        (dish) =>
            dish.price !== null &&
            (selectedIds ? selectedIds.includes(dish.id) : categoryId === "all" || dish.categories.some((category) => category.id === categoryId)),
    );

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title={selectedIds ? "Change price" : "Bulk price update"}
            icon="percent"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    Cancel
                </Button>,
                <Button key="apply" loading={isSubmitting} disabled={affected.length === 0} onClick={() => onApply(change, categoryId === "all" ? null : categoryId)}>
                    Update prices
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <ChipSelect label={selectedIds ? "Change selected prices by" : "Change all prices by"} size="sm" items={PRICE_CHANGES} value={choice} onChange={(value: string) => setChoice(value)} />
                {!selectedIds && (
                    <Select
                        label="Apply to"
                        options={[{ value: "all", label: "All categories" }, ...categories.map((category) => ({ value: category.id, label: category.name }))]}
                        value={categoryId}
                        onChange={setCategoryId}
                    />
                )}
                <p className="text-sm text-tertiary">
                    {affected.length === 0
                        ? "No priced dishes to change."
                        : `${affected.length} ${affected.length === 1 ? "dish" : "dishes"} will change. Example: ${rupees(200)} becomes ${rupees(applyChange(200, change))}.`}
                </p>
                {error && <Alert tone="danger" title={error} />}
            </div>
        </RdsModal>
    );
};

interface ImportDialogProps {
    isOpen: boolean;
    onClose: () => void;
    isSubmitting: boolean;
    error: string | null;
    result: ImportResult | null;
    onImport: (file: File, replaceByCode: boolean) => void;
}

/** "Import menu": an Excel or CSV file in the template's columns. */
export const ImportDialog = ({ isOpen, onClose, isSubmitting, error, result, onImport }: ImportDialogProps) => {
    const [file, setFile] = useState<File | null>(null);
    const [replace, setReplace] = useState(true);
    const [templateError, setTemplateError] = useState<string | null>(null);

    useEffect(() => {
        if (isOpen) {
            setFile(null);
            setReplace(true);
            setTemplateError(null);
        }
    }, [isOpen]);

    return (
        <RdsModal
            isOpen={isOpen}
            onClose={onClose}
            title="Import menu"
            icon="upload-cloud"
            size="sm"
            footer={[
                <Button key="cancel" variant="secondary" onClick={onClose}>
                    {result ? "Close" : "Cancel"}
                </Button>,
                <Button key="import" loading={isSubmitting} disabled={!file} onClick={() => file && onImport(file, replace)}>
                    Import
                </Button>,
            ]}
        >
            <div className="flex flex-col gap-4">
                <FileUpload
                    title={file ? file.name : "Upload menu file"}
                    hint="Excel or CSV · use our template"
                    accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
                    onChange={(event) => {
                        setFile(event.target.files?.[0] ?? null);
                        event.target.value = "";
                    }}
                />
                <Button
                    variant="ghost"
                    size="sm"
                    icon="download"
                    onClick={() => downloadFile("/menu/import/template", "menu-import-template.xlsx").catch(() => setTemplateError("Couldn't download the template"))}
                >
                    Download the template
                </Button>
                {templateError && <p className="text-sm text-error-primary">{templateError}</p>}
                <div className="rounded-xl border border-secondary">
                    <SettingRow title="Replace dishes with the same code" description="Off: rows whose code already exists are skipped" checked={replace} onChange={setReplace} />
                </div>
                {error && <Alert tone="danger" title={error} />}
                {result && (
                    <Alert tone={result.failed > 0 ? "warning" : "success"} title={`${result.created} added · ${result.updated} updated · ${result.skipped} skipped${result.failed ? ` · ${result.failed} with problems` : ""}`}>
                        {result.problems.length > 0 && (
                            <ul className="mt-1 list-disc pl-4">
                                {result.problems.slice(0, 8).map((problem) => (
                                    <li key={problem.row}>
                                        Row {problem.row}: {problem.message}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Alert>
                )}
            </div>
        </RdsModal>
    );
};

interface DeleteDialogProps {
    isOpen: boolean;
    onClose: () => void;
    /** "Cappuccino" or "3 dishes". */
    what: string;
    isSubmitting: boolean;
    error: string | null;
    onConfirm: () => void;
}

/** "Delete Cappuccino?" confirmation. */
export const DeleteDishDialog = ({ isOpen, onClose, what, isSubmitting, error, onConfirm }: DeleteDialogProps) => (
    <RdsModal
        isOpen={isOpen}
        onClose={onClose}
        title={`Delete ${what}?`}
        subtitle="It's removed from the POS, QR menu and delivery apps. Past orders keep their history."
        icon="trash"
        size="sm"
        footer={[
            <Button key="cancel" variant="secondary" onClick={onClose}>
                Cancel
            </Button>,
            <Button key="delete" variant="danger" loading={isSubmitting} onClick={onConfirm}>
                Delete
            </Button>,
        ]}
    >
        {error ? <Alert tone="danger" title={error} /> : null}
    </RdsModal>
);

/**
 * A QR code image for a link.
 *
 * @param link - What the QR opens.
 * @returns A PNG data URL.
 */
async function qrImage(link: string): Promise<string> {
    const qr = new QRCodeStyling({ data: link, width: 360, height: 360, margin: 0, qrOptions: { errorCorrectionLevel: "M" } });
    const blob = (await qr.getRawData("png")) as Blob;

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}

/**
 * Prints the QR menu: one page per table with its QR code (scan to order)
 * and the dishes on the menu, by category. Without tables, the menu only.
 *
 * @param restaurant - Name shown at the top.
 * @param categories - Categories in menu order.
 * @param dishes - Every dish.
 * @param tables - Tables with their QR links.
 */
export async function printQrMenu(restaurant: string, categories: Category[], dishes: MenuItem[], tables: { name: string; qrUrl: string }[]): Promise<void> {
    const esc = (value: string) => value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);
    const onMenu = dishes.filter((dish) => dish.isActive && dish.price !== null && dish.dineInAvailable);
    const marker = { veg: "#16a34a", jain: "#16a34a", egg: "#ca8a04", "non-veg": "#dc2626" };

    const menuHtml = categories
        .map((category) => {
            const rows = onMenu.filter((dish) => dish.categories.some((entry) => entry.id === category.id));
            if (rows.length === 0) return "";
            return `<section><h2>${esc(category.name)}</h2>${rows
                .map(
                    (dish) =>
                        `<div class="dish"><span class="mark" style="border-color:${marker[foodTypeOf(dish)]}"><i style="background:${marker[foodTypeOf(dish)]}"></i></span><div class="info"><b>${esc(dish.name)}</b>${dish.description ? `<small>${esc(dish.description)}</small>` : ""}${
                            dish.variants.length ? `<small>${dish.variants.map((variant) => `${esc(variant.name)} ₹${dish.price! + variant.extraPrice}`).join(" · ")}</small>` : ""
                        }</div><span class="price">₹${dish.price}${dish.isAvailable ? "" : " <em>sold out</em>"}</span></div>`,
                )
                .join("")}</section>`;
        })
        .join("");

    const pages = tables.length
        ? await Promise.all(
              tables.map(
                  async (table) =>
                      `<div class="page"><header><div><h1>${esc(restaurant)}</h1><p>Table ${esc(table.name)} · scan to see the menu and order</p></div><img src="${await qrImage(table.qrUrl)}" alt=""></header>${menuHtml}</div>`,
              ),
          )
        : [`<div class="page"><header><div><h1>${esc(restaurant)}</h1><p>Menu</p></div></header>${menuHtml}</div>`];

    // Print colours are fixed black/grey on white paper, not screen theme colours.
    const css = `@page{margin:14mm}body{font:12px system-ui,sans-serif;color:#111;margin:0}.page{page-break-after:always}header{display:flex;justify-content:space-between;align-items:center;border-bottom:2px solid #111;padding-bottom:10px;margin-bottom:12px}h1{font-size:22px;margin:0}header p{margin:4px 0 0;color:#555}header img{width:110px;height:110px}h2{font-size:14px;text-transform:uppercase;letter-spacing:.06em;margin:14px 0 6px;border-bottom:1px solid #ccc;padding-bottom:3px}section{break-inside:avoid}.dish{display:flex;gap:8px;align-items:flex-start;padding:4px 0}.mark{width:10px;height:10px;border:1.5px solid;display:inline-flex;align-items:center;justify-content:center;margin-top:3px;flex-shrink:0}.mark i{width:5px;height:5px;border-radius:50%}.info{flex:1;display:flex;flex-direction:column}.info small{color:#555}.price{font-weight:600;white-space:nowrap}em{color:#888;font-style:normal;font-weight:400}`;

    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR menu</title><style>${css}</style></head><body>${pages.join("")}</body></html>`);
    doc.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
}
