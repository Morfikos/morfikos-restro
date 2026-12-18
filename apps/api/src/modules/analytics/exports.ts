import ExcelJS from "exceljs";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { getMenuPerformance } from "./menu-performance.js";
import type { getSalesBoard } from "./sales.js";

type SalesBoard = Awaited<ReturnType<typeof getSalesBoard>>;
type MenuBoard = Awaited<ReturnType<typeof getMenuPerformance>>;

const MONEY = '"₹" #,##0';
const PCT = "0.0%";

function sheet(book: ExcelJS.Workbook, name: string, columns: { header: string; key: string; width?: number; money?: boolean; pct?: boolean }[], rows: Record<string, unknown>[]) {
  const ws = book.addWorksheet(name);
  ws.columns = columns.map((column) => ({ header: column.header, key: column.key, width: column.width ?? 14, style: column.money ? { numFmt: MONEY } : column.pct ? { numFmt: PCT } : {} }));
  ws.getRow(1).font = { bold: true };
  ws.addRows(rows);
  return ws;
}

/** Sales report: summary, by day, by category, by staff, channels, payments. */
export async function salesWorkbook(board: SalesBoard) {
  const book = new ExcelJS.Workbook();
  const c = board.current;
  const p = board.previous;
  sheet(book, "Summary", [{ header: "", key: "l", width: 26 }, { header: board.range.label, key: "v", width: 16 }, { header: `vs ${board.compare.label || "compare"}`, key: "p", width: 18 }], [
    { l: "Outlet", v: board.outletName, p: "" },
    { l: "Dates", v: `${board.range.from} to ${board.range.to}`, p: `${board.compare.from} to ${board.compare.to}` },
    { l: "Gross sales", v: c.gross, p: p.gross },
    { l: "Discounts", v: c.discounts, p: p.discounts },
    { l: "Refunds", v: c.refunds, p: p.refunds },
    { l: "Net sales", v: c.net, p: p.net },
    { l: "GST collected", v: c.tax, p: p.tax },
    { l: "Tips", v: c.tips, p: p.tips },
    { l: "Orders", v: c.orders, p: p.orders },
    { l: "Average bill", v: c.bills ? c.net / c.bills : 0, p: p.bills ? p.net / p.bills : 0 },
  ]).getColumn("v").numFmt = MONEY;
  sheet(book, "By day", [{ header: board.breakdown.firstColumn, key: "label", width: 16 }, { header: "Orders", key: "orders" }, { header: "Dine-in", key: "dineIn", money: true }, { header: "Online", key: "online", money: true }, { header: "Discounts", key: "discounts", money: true }, { header: "Net sales", key: "net", money: true }], board.breakdown.day);
  sheet(book, "By category", [{ header: "Category", key: "label", width: 18 }, { header: "Items sold", key: "items" }, { header: "Share", key: "share", pct: true }, { header: "Avg price", key: "avgPrice", money: true }, { header: "Discounts", key: "discounts", money: true }, { header: "Net sales", key: "net", money: true }], board.breakdown.category);
  sheet(book, "By staff", [{ header: "Staff", key: "label", width: 24 }, { header: "Orders", key: "orders" }, { header: "Share", key: "share", pct: true }, { header: "Avg bill", key: "avgBill", money: true }, { header: "Discounts", key: "discounts", money: true }, { header: "Net sales", key: "net", money: true }], board.breakdown.staff);
  sheet(book, "Channels", [{ header: "Channel", key: "channel", width: 16 }, { header: "Sales", key: "sales", money: true }, { header: "Orders", key: "orders" }, { header: "Avg bill", key: "avgBill", money: true }, { header: "Commission", key: "commission", money: true }, { header: "Net", key: "net", money: true }], board.channels);
  sheet(book, "Payments", [{ header: "How guests paid", key: "label", width: 18 }, { header: "Amount", key: "amount", money: true }, { header: "Share", key: "share", pct: true }], board.payments);
  sheet(book, "Time of day", [{ header: "Slot", key: "l" }, { header: board.range.label, key: "c", money: true }, { header: board.compare.label || "Compare", key: "p", money: true }], board.dayparts.labels.map((l, i) => ({ l, c: board.dayparts.current[i], p: board.dayparts.previous[i] })));
  return Buffer.from(await book.xlsx.writeBuffer());
}

// ─── PDF ───────────────────────────────────────────────────────────────

const INK = rgb(0.07, 0.07, 0.07);
const MUTED = rgb(0.42, 0.4, 0.45);
const PRIMARY = rgb(0.27, 0.2, 0.67);
const SOFT = rgb(0.94, 0.93, 0.92);
// Helvetica has no ₹ glyph.
const rs = (value: number) => `Rs ${Math.round(value).toLocaleString("en-IN")}`;

function writer(page: PDFPage, font: PDFFont, bold: PDFFont) {
  return {
    text(text: string, x: number, y: number, size = 10, isBold = false, color = INK) {
      page.drawText(text, { x, y, size, font: isBold ? bold : font, color });
    },
    right(text: string, x: number, y: number, size = 10, isBold = false, color = INK) {
      const width = (isBold ? bold : font).widthOfTextAtSize(text, size);
      page.drawText(text, { x: x - width, y, size, font: isBold ? bold : font, color });
    },
  };
}

/** Two-page summary: numbers, flow, channels, payments; then time of day and the day table. */
export async function salesPdf(board: SalesBoard, restaurant: string) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const c = board.current;

  // Page 1
  let page = pdf.addPage([595, 842]);
  let w = writer(page, font, bold);
  let y = 790;
  w.text(`${restaurant} · Sales`, 48, y, 18, true);
  y -= 18;
  w.text(`${board.outletName} · ${board.range.from} to ${board.range.to} · compared with ${board.compare.label}`, 48, y, 9, false, MUTED);
  y -= 34;
  const cards = [
    ["Net sales", rs(c.net), `vs ${rs(board.previous.net)}`],
    ["Orders", String(c.orders), `vs ${board.previous.orders}`],
    ["Average bill", rs(c.bills ? c.net / c.bills : 0), `vs ${rs(board.previous.bills ? board.previous.net / board.previous.bills : 0)}`],
    ["Discounts", rs(c.discounts), `refunds ${rs(c.refunds)}`],
  ];
  cards.forEach(([label, value, sub], i) => {
    const x = 48 + i * 127;
    page.drawRectangle({ x, y: y - 46, width: 118, height: 62, color: SOFT });
    w.text(label!, x + 8, y + 2, 8, false, MUTED);
    w.text(value!, x + 8, y - 18, 14, true);
    w.text(sub!, x + 8, y - 36, 7, false, MUTED);
  });
  y -= 80;
  w.text(`Gross ${rs(c.gross)} - Discounts ${rs(c.discounts)} - Refunds ${rs(c.refunds)} = Net ${rs(c.net)} · GST ${rs(c.tax)} · Tips ${rs(c.tips)}`, 48, y, 9);
  y -= 34;
  w.text("By channel", 48, y, 12, true);
  y -= 18;
  ["Channel", "Sales", "Orders", "Avg bill", "Commission", "Net"].forEach((h, i) => (i ? w.right(h, [0, 300, 360, 430, 500, 547][i]!, y, 8, true, MUTED) : w.text(h, 48, y, 8, true, MUTED)));
  for (const row of board.channels) {
    y -= 16;
    w.text(row.channel, 48, y, 9);
    w.right(rs(row.sales), 300, y, 9);
    w.right(String(row.orders), 360, y, 9);
    w.right(rs(row.avgBill), 430, y, 9);
    w.right(row.hasCommission ? rs(row.commission) : "-", 500, y, 9);
    w.right(rs(row.net), 547, y, 9, true);
  }
  y -= 34;
  w.text("How guests paid", 48, y, 12, true);
  for (const row of board.payments) {
    y -= 18;
    w.text(row.label, 48, y, 9);
    page.drawRectangle({ x: 150, y: y - 1, width: 300, height: 7, color: SOFT });
    page.drawRectangle({ x: 150, y: y - 1, width: 300 * row.share, height: 7, color: PRIMARY });
    w.right(`${rs(row.amount)} · ${Math.round(row.share * 100)}%`, 547, y, 9);
  }

  // Page 2
  page = pdf.addPage([595, 842]);
  w = writer(page, font, bold);
  y = 790;
  w.text("By time of day", 48, y, 12, true);
  const max = Math.max(1, ...board.dayparts.current, ...board.dayparts.previous);
  y -= 130;
  board.dayparts.labels.forEach((label, i) => {
    const x = 60 + i * 60;
    const h = (board.dayparts.current[i]! / max) * 100;
    page.drawRectangle({ x, y, width: 30, height: Math.max(1, h), color: PRIMARY });
    w.text(label, x + 6, y - 12, 8, false, MUTED);
    w.text(rs(board.dayparts.current[i]!), x - 4, y + h + 4, 7);
  });
  y -= 44;
  w.text(`${board.breakdown.firstColumn === "Time" ? "By time" : "By day"}`, 48, y, 12, true);
  y -= 18;
  [board.breakdown.firstColumn, "Orders", "Dine-in", "Online", "Discounts", "Net sales"].forEach((h, i) => (i ? w.right(h, [0, 260, 340, 420, 490, 547][i]!, y, 8, true, MUTED) : w.text(h, 48, y, 8, true, MUTED)));
  for (const row of board.breakdown.day.slice(0, 31)) {
    y -= 15;
    w.text(row.label, 48, y, 9);
    w.right(String(row.orders), 260, y, 9);
    w.right(rs(row.dineIn), 340, y, 9);
    w.right(rs(row.online), 420, y, 9);
    w.right(rs(row.discounts), 490, y, 9);
    w.right(rs(row.net), 547, y, 9, true);
  }
  y -= 18;
  w.text("Total", 48, y, 9, true);
  w.right(String(c.orders), 260, y, 9, true);
  w.right(rs(c.net), 547, y, 9, true);

  return Buffer.from(await pdf.save());
}

/** Menu performance report: every dish with its numbers and verdict. */
export async function menuWorkbook(board: MenuBoard) {
  const book = new ExcelJS.Workbook();
  sheet(
    book,
    "Menu performance",
    [
      { header: "Dish", key: "dish", width: 24 },
      { header: "Category", key: "category", width: 14 },
      { header: "Sold", key: "sold" },
      { header: "Trend %", key: "trend" },
      { header: "Price", key: "price", money: true },
      { header: "Cost / plate", key: "cost", money: true },
      { header: "Earns / plate", key: "unit", money: true },
      { header: "Margin", key: "margin", pct: true },
      { header: "Profit", key: "profit", money: true },
      { header: "Verdict", key: "verdict" },
      { header: "Suggested price", key: "suggested", money: true },
      { header: "Note", key: "note", width: 30 },
    ],
    board.dishes.sort((a, b) => b.profit - a.profit).map((dish) => ({ ...dish, note: [dish.flag?.text, dish.hasCost ? "" : "No recipe cost"].filter(Boolean).join(" · ") })),
  );
  return Buffer.from(await book.xlsx.writeBuffer());
}
