import { Socket } from "node:net";

/** A thermal printer on the local network (raw TCP, usually port 9100). */
export interface NetworkPrinter {
  host: string;
  port: number;
}

/**
 * Sends ESC/POS bytes to a network printer.
 *
 * @param printer - The printer's address.
 * @param data - The bytes to print.
 * @param timeoutMs - Give up after this long.
 * @throws Error when the printer can't be reached or doesn't accept the data.
 */
export function sendToNetworkPrinter(printer: NetworkPrinter, data: Buffer, timeoutMs = 6000): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = new Socket();
    let settled = false;

    const finish = (error?: Error) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      if (error) reject(error);
      else resolve();
    };

    socket.setTimeout(timeoutMs);
    socket.once("timeout", () => finish(new Error(`Printer ${printer.host}:${printer.port} did not respond`)));
    socket.once("error", (error) => finish(new Error(`Printer ${printer.host}:${printer.port} is unreachable (${error.message})`)));

    socket.connect(printer.port, printer.host, () => {
      socket.end(data, () => finish());
    });
  });
}
