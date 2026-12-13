import { useEffect, useMemo, useState } from "react";
import { Badge, Button, Checkbox, ChipSelect, Icon, OptionCard, SettingRow, TextField } from "@morfikos/design-system";
import { cx } from "@/utils/cx";
import type { LiveFloor, LiveTable, QrDesign } from "./api";
import { QrPreview } from "./floor-dialogs";
import { daysAgo } from "./format";
import { downloadQr, qrDataUrl } from "./qr";

/** Sticker sizes from the design (cm). */
export const PRINT_SIZES = [
    { value: "5", label: "5 × 5 cm sticker", cm: 5 },
    { value: "7", label: "7 × 7 cm sticker", cm: 7 },
    { value: "a6", label: "A6 tent card", cm: 10.5 },
] as const;

/** Tables not scanned for this many days get a "check the sticker" note. */
const STALE_DAYS = 7;

/**
 * Prints QR stickers: one per table (or the main menu QR), in the chosen size.
 *
 * @param items - What to print: a title and link each.
 * @param design - The QR design.
 * @param restaurant - Name printed above the code.
 * @param sizeCm - Sticker width in cm.
 */
export async function printStickers(items: { title: string; link: string }[], design: QrDesign, restaurant: string, sizeCm: number): Promise<void> {
    const initial = restaurant.slice(0, 1);
    const images = await Promise.all(items.map((item) => qrDataUrl(item.link, design, initial, 600)));
    const esc = (value: string) => value.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]!);

    const stickers = items
        .map(
            (item, index) =>
                `<div class="sticker"><b>${esc(restaurant)}</b><img src="${images[index]}" alt=""><span>Scan to order</span><small>${esc(item.title)}</small></div>`,
        )
        .join("");
    // Printed on white paper: fixed print colours, not screen theme colours.
    const css = `@page{margin:8mm}body{margin:0;font:11px system-ui,sans-serif;color:#000}.grid{display:flex;flex-wrap:wrap;gap:4mm}.sticker{width:${sizeCm}cm;height:${sizeCm + 1.6}cm;border:1px dashed #999;border-radius:3mm;box-sizing:border-box;padding:2mm;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1mm;break-inside:avoid}.sticker img{width:${sizeCm - 1.2}cm;height:${sizeCm - 1.2}cm}.sticker b{font-size:${sizeCm > 6 ? 13 : 10}px}.sticker small{color:#555}`;

    const frame = document.createElement("iframe");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;visibility:hidden";
    document.body.appendChild(frame);
    const doc = frame.contentDocument!;
    doc.open();
    doc.write(`<!doctype html><html><head><meta charset="utf-8"><title>QR stickers</title><style>${css}</style></head><body><div class="grid">${stickers}</div></body></html>`);
    doc.close();
    await new Promise((resolve) => setTimeout(resolve, 300));
    frame.contentWindow?.print();
    setTimeout(() => frame.remove(), 60_000);
}

interface TablesQrTabProps {
    floor: LiveFloor;
    design: QrDesign;
    onToast: (title: string, description?: string) => void;
    onAddTables: () => void;
    onOpenDesigner: () => void;
}

/** "Tables & QR": the main menu QR and every table's QR with its scans. */
export const TablesQrTab = ({ floor, design, onToast, onAddTables, onOpenDesigner }: TablesQrTabProps) => {
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const initial = floor.branch.restaurant.slice(0, 1);
    const floorName = (table: LiveTable) => floor.floors.find((entry) => entry.id === table.floorId)?.name ?? "No floor";
    const tables = floor.tables;
    const active = tables.filter((table) => table.status !== "out_of_service");
    const stale = tables.filter((table) => {
        const last = table.qr.lastScannedAt ? new Date(table.qr.lastScannedAt).getTime() : 0;
        return Date.now() - last > STALE_DAYS * 86_400_000;
    });
    const chosen = selected.size > 0 ? tables.filter((table) => selected.has(table.id)) : tables;

    const copy = async (text: string, what: string) => {
        try {
            await navigator.clipboard.writeText(text);
            onToast(`${what} link copied`);
        } catch {
            onToast("Couldn't copy", "Select the link and copy it by hand");
        }
    };

    const downloadAll = async () => {
        for (const table of chosen) {
            await downloadQr(table.qr.url, design, initial, 1024, `table-${table.name}-qr`, "png");
        }
        onToast(`${chosen.length} QR ${chosen.length === 1 ? "code" : "codes"} downloaded`, "1024px PNG");
    };

    return (
        <div className="flex flex-col gap-6">
            <section className="flex flex-wrap items-center gap-6 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
                <div className="rounded-xl border border-secondary p-3">
                    <QrPreview link={floor.mainQr.url} design={design} initial={initial} size={110} />
                </div>
                <div className="flex min-w-64 flex-1 flex-col gap-1">
                    <h2 className="text-lg font-semibold text-primary">Main menu QR</h2>
                    <p className="text-sm text-tertiary">For standees, receipts and packaging: guests see your full menu from any phone.</p>
                    <p className="text-sm break-all text-tertiary">{floor.mainQr.url}</p>
                    <p className="text-xs text-tertiary">{floor.mainQr.scans30d} scans in 30 days</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    <Button variant="secondary" icon="file-text" onClick={() => void copy(floor.mainQr.url, "Menu")}>
                        Copy URL
                    </Button>
                    <Button
                        variant="secondary"
                        icon="download"
                        onClick={() => void downloadQr(floor.mainQr.url, design, initial, 1024, "main-menu-qr", "png").then(() => onToast("Main QR downloaded", "1024px PNG"))}
                    >
                        Download
                    </Button>
                    <Button variant="ghost" icon="edit" onClick={onOpenDesigner}>
                        Style in designer
                    </Button>
                </div>
            </section>

            <section className="flex flex-col gap-4 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
                <div className="flex flex-wrap items-center gap-3">
                    <div className="flex-1">
                        <h2 className="text-lg font-semibold text-primary">Table QR codes</h2>
                        <p className="text-sm text-tertiary">{active.length} active · each opens that table's own session</p>
                    </div>
                    {stale.length > 0 && (
                        <Badge tone="warning" icon="alert-triangle" size="sm">{`${stale.length} not scanned in ${STALE_DAYS}+ days`}</Badge>
                    )}
                    <Button variant="secondary" icon="download" disabled={tables.length === 0} onClick={() => void downloadAll()}>
                        {selected.size > 0 ? `Download ${selected.size}` : "Download all"}
                    </Button>
                    <Button
                        variant="secondary"
                        icon="printer"
                        disabled={tables.length === 0}
                        onClick={() =>
                            void printStickers(
                                chosen.map((table) => ({ title: `Table ${table.name}`, link: table.qr.url })),
                                design,
                                floor.branch.restaurant,
                                5,
                            ).then(() => onToast("Stickers sent to printer"))
                        }
                    >
                        {selected.size > 0 ? `Print ${selected.size} stickers` : "Print all stickers"}
                    </Button>
                    <Button icon="plus" onClick={onAddTables}>
                        Add tables
                    </Button>
                </div>

                {tables.length === 0 ? (
                    <p className="py-8 text-center text-sm text-tertiary">No tables yet. Add tables to get their QR codes.</p>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-[52rem] text-sm">
                            <thead className="border-b border-secondary text-left text-tertiary">
                                <tr>
                                    <th className="w-10 py-3">
                                        <Checkbox
                                            label=""
                                            checked={selected.size === tables.length}
                                            indeterminate={selected.size > 0 && selected.size < tables.length}
                                            onChange={(on) => setSelected(on ? new Set(tables.map((table) => table.id)) : new Set())}
                                        />
                                    </th>
                                    <th className="py-3 font-medium" colSpan={2}>
                                        Table
                                    </th>
                                    <th className="py-3 font-medium">Link</th>
                                    <th className="py-3 font-medium">Last scanned</th>
                                    <th className="py-3" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-secondary">
                                {tables.map((table) => {
                                    const isStale = stale.includes(table);
                                    return (
                                        <tr key={table.id}>
                                            <td className="py-3">
                                                <Checkbox
                                                    label=""
                                                    checked={selected.has(table.id)}
                                                    onChange={(on) =>
                                                        setSelected((current) => {
                                                            const next = new Set(current);
                                                            if (on) next.add(table.id);
                                                            else next.delete(table.id);
                                                            return next;
                                                        })
                                                    }
                                                />
                                            </td>
                                            <td className="w-16 py-3">
                                                <div className="rounded-md border border-secondary p-1">
                                                    <QrPreview link={table.qr.url} design={{ ...design, showInitial: false }} initial={initial} size={40} />
                                                </div>
                                            </td>
                                            <td className="py-3">
                                                <p className="font-semibold text-primary">{table.name}</p>
                                                <p className="text-xs text-tertiary">
                                                    {table.seats} seats · {floorName(table)}
                                                    {table.status === "out_of_service" ? " · out of service" : ""}
                                                </p>
                                            </td>
                                            <td className="max-w-72 truncate py-3 text-tertiary" title={table.qr.url}>
                                                {table.qr.url}
                                            </td>
                                            <td className="py-3">
                                                <p className="text-primary">{daysAgo(table.qr.lastScannedAt)}</p>
                                                <p className={cx("text-xs", isStale ? "text-warning-primary" : "text-tertiary")}>
                                                    {isStale ? "Check the sticker is there" : `${table.qr.scans30d} scans in 30 days`}
                                                </p>
                                            </td>
                                            <td className="py-3">
                                                <div className="flex justify-end gap-2">
                                                    <Button size="sm" variant="ghost" icon="file-text" onClick={() => void copy(table.qr.url, `Table ${table.name}`)}>
                                                        Copy
                                                    </Button>
                                                    <Button size="sm" variant="secondary" icon="download" onClick={() => void downloadQr(table.qr.url, design, initial, 1024, `table-${table.name}-qr`, "png")}>
                                                        PNG
                                                    </Button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </div>
    );
};

const DOT_STYLES: { value: QrDesign["dotStyle"]; label: string }[] = [
    { value: "square", label: "Classic square" },
    { value: "dots", label: "Modern dots" },
    { value: "rounded", label: "Soft rounded" },
    { value: "classy", label: "Classy" },
    { value: "classy-rounded", label: "Classy round" },
    { value: "extra-rounded", label: "Extra round" },
];
const EYE_SHAPES = [
    { value: "sharp", label: "Sharp" },
    { value: "soft", label: "Soft" },
    { value: "round", label: "Round" },
];
/** Swatches from the design (user-chosen QR colours, not UI colours). */
const QR_SWATCHES = ["#1f1d2b", "#4433aa", "#1e7a4a", "#a35a00"];
const EYE_SWATCHES = ["#1f1d2b", "#4433aa", "#c0392b", "#1e7a4a"];
const BG_SWATCHES = ["#ffffff", "#f6f1e7", "#eeeaff", "#fdf3e1"];

/** One colour: a swatch, the hex box and quick picks. */
const ColorField = ({ label, value, swatches, onChange }: { label: string; value: string; swatches: string[]; onChange: (value: string) => void }) => {
    const [text, setText] = useState(value);
    useEffect(() => setText(value), [value]);

    return (
        <div className="flex flex-col gap-2">
            <span className="text-sm text-secondary">{label}</span>
            <div className="flex items-center gap-2">
                <label className="relative size-11 shrink-0 cursor-pointer overflow-hidden rounded-lg border border-primary" style={{ backgroundColor: value }}>
                    <input type="color" aria-label={`${label} picker`} value={value} onChange={(event) => onChange(event.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
                </label>
                <div className="min-w-0 flex-1">
                <TextField
                    aria-label={label}
                    value={text}
                    onChange={(event) => {
                        setText(event.target.value);
                        if (/^#[0-9a-fA-F]{6}$/.test(event.target.value)) onChange(event.target.value.toLowerCase());
                    }}
                />
                </div>
            </div>
            <div className="flex gap-2">
                {swatches.map((swatch) => (
                    <button
                        key={swatch}
                        type="button"
                        aria-label={`Use ${swatch}`}
                        onClick={() => onChange(swatch)}
                        className={cx("size-6 rounded-full border border-primary", value === swatch && "ring-2 ring-brand ring-offset-2")}
                        style={{ backgroundColor: swatch }}
                    />
                ))}
            </div>
        </div>
    );
};

interface QrDesignerTabProps {
    saved: QrDesign;
    isDefault: boolean;
    restaurant: string;
    link: string;
    saving: boolean;
    onSave: (design: QrDesign) => void;
    onReset: () => void;
    onToast: (title: string, description?: string) => void;
}

/** "QR designer": style, eyes, colours, quiet zone, initial, preview and download. */
export const QrDesignerTab = ({ saved, isDefault, restaurant, link, saving, onSave, onReset, onToast }: QrDesignerTabProps) => {
    const [design, setDesign] = useState<QrDesign>(saved);
    const [printAs, setPrintAs] = useState<string>("5");
    const [downloadSize, setDownloadSize] = useState("1024");

    useEffect(() => setDesign(saved), [saved]);

    const dirty = useMemo(() => JSON.stringify(design) !== JSON.stringify(saved), [design, saved]);
    const set = <K extends keyof QrDesign>(key: K, value: QrDesign[K]) => setDesign((current) => ({ ...current, [key]: value }));
    const initial = restaurant.slice(0, 1).toUpperCase();
    const size = PRINT_SIZES.find((entry) => entry.value === printAs)!;
    // About real size on screen: 1 cm ≈ 37.8 px.
    const previewPx = Math.round(Math.min(size.cm, 7) * 37.8 * 0.75);

    return (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
            <section className="flex flex-col gap-5 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
                <div className="flex items-start gap-3">
                    <span className="flex size-10 items-center justify-center rounded-lg bg-brand-primary text-fg-brand-primary">
                        <Icon name="edit" size={20} />
                    </span>
                    <div>
                        <h2 className="text-lg font-semibold text-primary">QR designer</h2>
                        <p className="text-sm text-tertiary">A branded QR for your menu</p>
                    </div>
                </div>

                <div className="flex flex-col gap-2">
                    <span className="text-xs font-semibold tracking-wider text-tertiary uppercase">Design</span>
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                        {DOT_STYLES.map((style) => (
                            <OptionCard key={style.value} label={style.label} align="center" selected={design.dotStyle === style.value} onSelect={() => set("dotStyle", style.value)} />
                        ))}
                    </div>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                    <ChipSelect label="Eye frame" size="sm" items={EYE_SHAPES} value={design.eyeFrame} onChange={(value: QrDesign["eyeFrame"]) => set("eyeFrame", value)} />
                    <ChipSelect label="Eye ball" size="sm" items={EYE_SHAPES} value={design.eyeBall} onChange={(value: QrDesign["eyeBall"]) => set("eyeBall", value)} />
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                    <ColorField label="QR colour" value={design.qrColor} swatches={QR_SWATCHES} onChange={(value) => set("qrColor", value)} />
                    <ColorField label="Eye colour" value={design.eyeColor} swatches={EYE_SWATCHES} onChange={(value) => set("eyeColor", value)} />
                    <ColorField label="Background" value={design.background} swatches={BG_SWATCHES} onChange={(value) => set("background", value)} />
                </div>

                <ChipSelect
                    label="Quiet zone (white border)"
                    size="sm"
                    items={[
                        { value: "none", label: "None" },
                        { value: "standard", label: "Standard" },
                        { value: "wide", label: "Wide" },
                    ]}
                    value={design.quietZone}
                    onChange={(value: QrDesign["quietZone"]) => set("quietZone", value)}
                />

                <div className="rounded-xl border border-secondary">
                    <SettingRow title="Café initial in the centre" description={`Shows “${initial}” for ${restaurant}`} icon="user" checked={design.showInitial} onChange={(value) => set("showInitial", value)} />
                </div>

                <Button block icon="check" disabled={!dirty} loading={saving} onClick={() => onSave(design)}>
                    {dirty ? "Save design" : "Design saved"}
                </Button>

                <div className="flex flex-wrap items-center justify-between gap-3">
                    <p className="max-w-sm text-sm text-tertiary">The saved design applies to every QR: the main menu QR and all table QRs.</p>
                    <Button variant="ghost" icon="refresh" disabled={isDefault && !dirty} onClick={onReset}>
                        Reset to brand
                    </Button>
                </div>
            </section>

            <section className="flex flex-col gap-4 rounded-2xl border border-secondary bg-primary p-6 shadow-xs">
                <h2 className="text-lg font-semibold text-primary">Live preview</h2>
                <div className="flex flex-col gap-2">
                    <span className="text-sm text-secondary">Your direct menu link</span>
                    <div className="flex gap-2">
                        <div className="flex-1 truncate rounded-lg bg-secondary px-4 py-3 text-sm text-primary">{link}</div>
                        <Button
                            variant="secondary"
                            icon="file-text"
                            label="Copy link"
                            onClick={() =>
                                void navigator.clipboard
                                    .writeText(link)
                                    .then(() => onToast("Menu link copied"))
                                    .catch(() => onToast("Couldn't copy"))
                            }
                        />
                    </div>
                </div>
                <ChipSelect label="Print as" size="sm" items={PRINT_SIZES.map(({ value, label }) => ({ value, label }))} value={printAs} onChange={(value: string) => setPrintAs(value)} />
                <div className="flex justify-center rounded-xl bg-secondary p-6">
                    <div className="flex flex-col items-center gap-2 rounded-lg bg-primary p-4 shadow-xs">
                        <span className="text-sm font-semibold text-primary">{restaurant}</span>
                        <QrPreview link={link} design={design} initial={initial} size={previewPx} />
                        <span className="text-xs text-secondary">Scan to order</span>
                    </div>
                </div>
                <p className="text-center text-sm text-tertiary">Shown at about real size · {size.label}</p>
                <ChipSelect
                    label="Download size"
                    size="sm"
                    items={[
                        { value: "512", label: "512px" },
                        { value: "1024", label: "1024px" },
                        { value: "2048", label: "2048px" },
                    ]}
                    value={downloadSize}
                    onChange={(value: string) => setDownloadSize(value)}
                />
                <div className="grid grid-cols-2 gap-3">
                    <Button icon="download" onClick={() => void downloadQr(link, design, initial, Number(downloadSize), "menu-qr", "png").then(() => onToast("QR downloaded", `${downloadSize}px PNG`))}>
                        PNG
                    </Button>
                    <Button variant="secondary" icon="download" onClick={() => void downloadQr(link, design, initial, Number(downloadSize), "menu-qr", "svg").then(() => onToast("QR downloaded", "SVG"))}>
                        SVG
                    </Button>
                </div>
                <Button
                    variant="ghost"
                    icon="printer"
                    onClick={() => void printStickers([{ title: "Menu", link }], design, restaurant, size.cm).then(() => onToast("Sent to printer"))}
                >
                    Print {size.label}
                </Button>
            </section>
        </div>
    );
};
