import QRCodeStyling, { type Options } from "qr-code-styling";
import type { QrDesign } from "./api";

/** The design's eye shapes in qr-code-styling terms. */
const EYE_FRAME = { sharp: "square", soft: "extra-rounded", round: "dot" } as const;
const EYE_BALL = { sharp: "square", soft: "rounded", round: "dot" } as const;
/** White border around the code, as a share of its size. */
const QUIET_ZONE = { none: 0, standard: 0.06, wide: 0.12 } as const;

/**
 * The café's initial in a circle, for the centre of the code.
 *
 * @param initial - One letter.
 * @param design - Colours come from the QR design.
 * @returns An SVG data URL.
 */
function initialImage(initial: string, design: QrDesign): string {
    const letter = initial.replace(/[<>&"]/g, "").slice(0, 1).toUpperCase() || "M";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><circle cx="60" cy="60" r="56" fill="${design.background}" stroke="${design.qrColor}" stroke-width="6"/><text x="60" y="78" text-anchor="middle" font-family="Arial, sans-serif" font-size="56" font-weight="700" fill="${design.qrColor}">${letter}</text></svg>`;
    return `data:image/svg+xml;base64,${btoa(svg)}`;
}

/**
 * qr-code-styling options for a link in the branch's QR design.
 *
 * @param link - What the QR opens.
 * @param design - The branded look.
 * @param initial - The café's initial (shown when design.showInitial).
 * @param size - Width and height in pixels.
 * @returns The options.
 */
export function qrOptions(link: string, design: QrDesign, initial: string, size: number): Options {
    return {
        width: size,
        height: size,
        type: "svg",
        data: link,
        margin: Math.round(size * QUIET_ZONE[design.quietZone]),
        qrOptions: { errorCorrectionLevel: design.showInitial ? "H" : "M" },
        dotsOptions: { type: design.dotStyle, color: design.qrColor },
        cornersSquareOptions: { type: EYE_FRAME[design.eyeFrame], color: design.eyeColor },
        cornersDotOptions: { type: EYE_BALL[design.eyeBall], color: design.eyeColor },
        backgroundOptions: { color: design.background },
        ...(design.showInitial && { image: initialImage(initial, design), imageOptions: { imageSize: 0.28, margin: 2, hideBackgroundDots: true } }),
    };
}

/**
 * Builds a QR code object for a link.
 *
 * @param link - What the QR opens.
 * @param design - The branded look.
 * @param initial - The café's initial.
 * @param size - Pixels.
 * @returns The QR (append it to an element, or download it).
 */
export function buildQr(link: string, design: QrDesign, initial: string, size: number): QRCodeStyling {
    return new QRCodeStyling(qrOptions(link, design, initial, size));
}

/**
 * Downloads a QR as PNG or SVG.
 *
 * @param link - What the QR opens.
 * @param design - The branded look.
 * @param initial - The café's initial.
 * @param size - Pixels.
 * @param name - File name without extension.
 * @param extension - png or svg.
 */
export async function downloadQr(link: string, design: QrDesign, initial: string, size: number, name: string, extension: "png" | "svg"): Promise<void> {
    const qr = new QRCodeStyling({ ...qrOptions(link, design, initial, size), type: extension === "png" ? "canvas" : "svg" });
    await qr.download({ name, extension });
}

/**
 * A QR code as a data URL (for printing).
 *
 * @param link - What the QR opens.
 * @param design - The branded look.
 * @param initial - The café's initial.
 * @param size - Pixels.
 * @returns A PNG data URL.
 */
export async function qrDataUrl(link: string, design: QrDesign, initial: string, size: number): Promise<string> {
    const qr = new QRCodeStyling({ ...qrOptions(link, design, initial, size), type: "canvas" });
    const blob = (await qr.getRawData("png")) as Blob;

    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = reject;
        reader.readAsDataURL(blob);
    });
}
