export { EscPosBuilder, toPrintable } from "./escpos/builder.js";
export { sendToNetworkPrinter, type NetworkPrinter } from "./adapters/network.js";
export { buildKot, type KotPrintData } from "./templates/kot.js";
export { buildBill, buildTestPage, type BillPrintData } from "./templates/receipt.js";
