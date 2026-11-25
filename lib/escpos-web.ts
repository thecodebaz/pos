import type { Sale, Settings } from "@/lib/db/protocol";

const ESC = 0x1b;
const GS = 0x1d;
const FEED_LINES = 6;
const COLUMNS = 32;

const dateTimeFormatter = new Intl.DateTimeFormat("pt-MZ", {
  timeZone: "Africa/Maputo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function concat(chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, chunk) => sum + chunk.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}

function cmd(...bytes: number[]) {
  return new Uint8Array(bytes);
}

function textBytes(value: string) {
  const bytes = new Uint8Array(value.length);
  for (let index = 0; index < value.length; index += 1) bytes[index] = value.charCodeAt(index) & 0xff;
  return bytes;
}

function ascii(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .trim();
}

function money(cents: number) {
  const value = (Number.isFinite(cents) ? cents : 0) / 100;
  return `${value.toFixed(2).replace(".", ",")} MT`;
}

function quantity(milli: number) {
  return new Intl.NumberFormat("pt-MZ", { maximumFractionDigits: 3 }).format((Number(milli) || 0) / 1000);
}

function when(iso: string | null | undefined) {
  if (!iso) return "-";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : ascii(dateTimeFormatter.format(date));
}

function wrap(text: string, width: number) {
  const clean = ascii(text);
  if (!clean) return [""];
  const lines: string[] = [];
  let current = "";
  for (const word of clean.split(" ")) {
    if (!word) continue;
    if (!current) {
      if (word.length <= width) current = word;
      else for (let index = 0; index < word.length; index += width) lines.push(word.slice(index, index + width));
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
      continue;
    }
    lines.push(current);
    if (word.length <= width) current = word;
    else {
      for (let index = 0; index < word.length; index += width) lines.push(word.slice(index, index + width));
      current = "";
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function pad(text: string, width: number) {
  const clean = ascii(text);
  return clean.length >= width ? clean.slice(0, width) : clean + " ".repeat(width - clean.length);
}

/** Buffer ESC/POS isomórfico: mesma ordem/format do Electron, utilizável no PWA via Web Serial. */
export function buildReceiptEscPos(payload: { sale: Sale; settings: Settings }, options: { cut?: boolean } = {}) {
  const sale = payload.sale;
  const settings = payload.settings;
  const width = COLUMNS;
  const cut = options.cut !== false;
  const out: Uint8Array[] = [];

  const text = (value: string | string[], opts: { align?: number; bold?: boolean; feed?: number } = {}) => {
    const { align = 0, bold = false, feed = 0 } = opts;
    if (align !== 0) out.push(cmd(ESC, 0x61, align));
    if (bold) out.push(cmd(ESC, 0x45, 0x01));
    out.push(cmd(ESC, 0x21, 0x00)); // fonte A, nunca encolher
    for (const line of Array.isArray(value) ? value : [value]) {
      out.push(textBytes(ascii(line)));
      out.push(textBytes("\n"));
    }
    if (feed) out.push(textBytes("\n".repeat(feed)));
    if (bold) out.push(cmd(ESC, 0x45, 0x00));
    if (align !== 0) out.push(cmd(ESC, 0x61, 0x00));
  };

  const dashed = () => text("-".repeat(width));
  const pair = (label: string, value: string, opts?: { align?: number; bold?: boolean }) => {
    const right = ascii(value);
    const leftWidth = Math.max(1, width - right.length - 1);
    const leftLines = wrap(label, leftWidth);
    leftLines.forEach((line, index) => {
      if (index === 0 && right) text(pad(line, leftWidth) + " " + right, opts);
      else text(line, opts);
    });
  };
  const row = (name: string, qty: string, total: string, detail: string) => {
    const qtyText = ascii(qty);
    const totalText = ascii(total);
    const rightWidth = qtyText.length + 1 + totalText.length;
    const nameWidth = Math.max(6, width - rightWidth - 1);
    const nameLines = wrap(name, nameWidth);
    nameLines.forEach((line, index) => {
      if (index === 0) text(pad(line, nameWidth) + " " + qtyText + " " + totalText);
      else text(line);
    });
    if (detail) {
      const detailText = ascii(detail);
      if (detailText) for (const line of wrap(detailText, width - 2)) text("  " + line);
    }
  };

  out.push(cmd(ESC, 0x40), cmd(ESC, 0x61, 0x00), cmd(ESC, 0x45, 0x00), cmd(ESC, 0x21, 0x00));

  text(wrap(settings.storeName || "POS Codebaz", width), { align: 1, bold: true });
  if (settings.nif) text(`NUIT: ${settings.nif}`, { align: 1 });
  if (settings.address) text(wrap(settings.address, width), { align: 1 });
  if (settings.phone) text(`Tel: ${settings.phone}`, { align: 1 });
  text(`Instalacao ${settings.installationCode || "-"}`, { align: 1 });
  dashed();

  pair("Recibo", sale.receiptNumber || "-", { bold: true });
  pair("Data", when(sale.createdAt));
  pair("Operador", sale.cashierName || "-");
  if (sale.customerName) pair("Cliente", `${sale.customerName}${sale.customerNif ? ` (${sale.customerNif})` : ""}`);
  dashed();

  pair("Artigo", "Qtd Total");
  for (const item of sale.items ?? []) {
    const discount = (Number(item.lineDiscountCents) || 0) + (Number(item.orderDiscountCents) || 0);
    const detail = `${money(item.unitPriceCents)} / ${item.saleUnit === "package" ? "pacote" : item.saleUnit === "half_package" ? "meia embalagem" : item.unit || "un"}${discount > 0 ? ` desc. ${money(discount)}` : ""}`;
    row(item.nameSnapshot || item.skuSnapshot || "-", quantity(item.saleQtyMilli), money(item.totalCents), detail);
  }
  dashed();

  pair("Subtotal", money(sale.subtotalCents));
  if ((Number(sale.discountCents) || 0) > 0) pair("Desconto", `- ${money(sale.discountCents)}`);
  pair(sale.taxApplied ? "IVA aplicado" : "IVA nao aplicado", money(sale.taxCents));
  pair("TOTAL", money(sale.totalCents), { bold: true });
  dashed();

  const paymentLabels: Record<string, string> = {
    cash: "Dinheiro", card: "Cartao", pos: "POS", mpesa: "M-Pesa", emola: "e-Mola", transfer: "Transferencia", other: "Outro",
  };
  for (const payment of sale.payments ?? []) {
    const suffix = sale.isCredit ? " (agora)" : "";
    pair(`${paymentLabels[payment.method] || "Outro"}${suffix}`, money(payment.amountCents));
  }
  if ((Number(sale.changeCents) || 0) > 0) pair("Troco", money(sale.changeCents));

  if (sale.isCredit) {
    dashed();
    text("VENDA A PRAZO", { bold: true });
    pair("Pago ate agora", money(sale.settledCents));
    for (const settlement of sale.settlements ?? []) {
      pair(`${when(settlement.createdAt)} ${paymentLabels[settlement.method] || "Outro"}`, money(settlement.amountCents));
    }
    pair(sale.status === "voided" ? "ANULADA" : (Number(sale.outstandingCents) || 0) > 0 ? "FALTA PAGAR" : "LIQUIDADA", money(sale.outstandingCents), { bold: true });
  }
  if (sale.status === "voided") {
    text("-".repeat(width));
    text("VENDA ANULADA", { align: 1, bold: true });
  }

  dashed();
  text(wrap(settings.receiptFooter || "Obrigado pela preferencia!", width), { align: 1 });
  text("DOCUMENTO NAO FISCAL", { align: 1, bold: true });
  text("Nao serve de factura para efeitos fiscais.", { align: 1 });
  out.push(textBytes("\n".repeat(FEED_LINES)));
  if (cut) out.push(cmd(GS, 0x56, 0x42, 0x00));

  return concat(out);
}

const SERIAL_OPTIONS = { baudRate: 9600, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" } as const;

type SerialPortLike = {
  open(options: unknown): Promise<void>;
  close(): Promise<void>;
  readable?: unknown;
  writable?: { getWriter(): { write(data: Uint8Array): Promise<void>; releaseLock(): void } } | null;
};

type SerialLike = {
  requestPort: () => Promise<SerialPortLike>;
  getPorts: () => Promise<SerialPortLike[]>;
};

function serialApi(): SerialLike | null {
  const nav = navigator as Navigator & { serial?: SerialLike };
  return nav.serial ?? null;
}

async function openGrantedPort(serial: SerialLike): Promise<SerialPortLike | null> {
  const ports = await serial.getPorts().catch(() => []);
  return ports[0] ?? null;
}

export async function printEscPosWebSerial(
  payload: { sale: Sale; settings: Settings },
  options: { cut?: boolean; requestPort?: boolean } = {},
) {
  const serial = serialApi();
  if (!serial) throw new Error("Web Serial não disponível. Use Chrome/Edge no desktop, ou a app Electron para impressão RAW.");
  let port = await openGrantedPort(serial);
  if (!port) {
    if (options.requestPort === false) throw new Error("Nenhuma impressora serial autorizada. Use o botão USB/Serial para autorizar uma vez.");
    port = await serial.requestPort();
  }

  // Evita reabrir uma porta já aberta.
  if (!port.readable && !port.writable) {
    await port.open(SERIAL_OPTIONS as never);
  }
  const writer = port.writable?.getWriter();
  if (!writer) throw new Error("A porta serial não permite escrita.");
  try {
    const data = buildReceiptEscPos(payload, options);
    const chunkSize = 1024;
    for (let offset = 0; offset < data.length; offset += chunkSize) {
      await writer.write(data.slice(offset, offset + chunkSize));
    }
  } finally {
    writer.releaseLock();
  }
  // Mantemos a porta aberta para impressões seguintes sem diálogo.
}
