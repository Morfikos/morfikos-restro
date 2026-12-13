/**
 * A small ESC/POS command builder for 80 mm (48 columns) and 58 mm
 * (32 columns) thermal printers. Text is sent as plain ASCII; characters a
 * printer can't show (e.g. "₹") are replaced before printing.
 */

const ESC = 0x1b;
const GS = 0x1d;

/** Replaces characters thermal printers can't print. */
export function toPrintable(text: string): string {
  return text
    .replace(/₹\s?/g, "Rs.")
    .replace(/[–—]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/×/g, "x")
    .replace(/·/g, "-")
    .replace(/…/g, "...")
    .normalize("NFKD")
    .replace(/[^\x20-\x7e\n]/g, "");
}

export type Align = "left" | "center" | "right";

export class EscPosBuilder {
  private readonly parts: number[] = [];

  /**
   * @param width - Characters per line: 48 for 80 mm paper, 32 for 58 mm.
   */
  constructor(public readonly width: number = 48) {
    this.raw(ESC, 0x40); // initialise
  }

  /** Adds raw bytes. */
  raw(...bytes: number[]): this {
    this.parts.push(...bytes);
    return this;
  }

  /** Sets text alignment. */
  align(align: Align): this {
    return this.raw(ESC, 0x61, align === "left" ? 0 : align === "center" ? 1 : 2);
  }

  /** Turns bold on or off. */
  bold(on: boolean): this {
    return this.raw(ESC, 0x45, on ? 1 : 0);
  }

  /** Normal, or double width and height (for headings and totals). */
  size(size: "normal" | "large"): this {
    return this.raw(GS, 0x21, size === "large" ? 0x11 : 0x00);
  }

  /** Prints one line (long text wraps on the printer). */
  line(text = ""): this {
    for (const char of Buffer.from(`${toPrintable(text)}\n`, "ascii")) {
      this.parts.push(char);
    }
    return this;
  }

  /** Prints text on the left and an amount on the right of one line. */
  pair(left: string, right: string, width = this.width): this {
    const l = toPrintable(left);
    const r = toPrintable(right);
    const space = width - r.length - 1;
    const first = l.length > space ? l.slice(0, space) : l;

    this.line(`${first}${" ".repeat(Math.max(1, width - first.length - r.length))}${r}`);

    // Wrap what didn't fit under the first line.
    for (let rest = l.slice(first.length); rest.length > 0; rest = rest.slice(width - 2)) {
      this.line(`  ${rest.slice(0, width - 2)}`);
    }
    return this;
  }

  /** A dashed rule across the paper. */
  rule(): this {
    return this.line("-".repeat(this.width));
  }

  /** Feeds blank lines. */
  feed(lines = 1): this {
    return this.raw(ESC, 0x64, lines);
  }

  /** Feeds and cuts the paper. */
  cut(): this {
    return this.feed(3).raw(GS, 0x56, 0x42, 0x00);
  }

  /** The bytes to send to the printer. */
  toBuffer(): Buffer {
    return Buffer.from(this.parts);
  }
}
