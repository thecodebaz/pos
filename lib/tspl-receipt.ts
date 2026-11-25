import type { Sale, SaleItem, Settings } from "@/lib/db/protocol";
import { PAYMENT_LABELS } from "@/lib/db/protocol";
import { formatDateTime, formatMzn, formatQty, formatSaleUnit } from "@/lib/format";

export const TSPL_DPI = 203;
export const TSPL_DOTS_PER_MM = TSPL_DPI / 25.4; // ~8 dots/mm
export const TSPL_PAPER_MM = 80;
export const TSPL_MARGIN_X_MM = 4;
export const TSPL_USABLE_MM = TSPL_PAPER_MM - TSPL_MARGIN_X_MM * 2; // ~72mm
export const TSPL_MAX_LABEL_MM = 2500; // configurável; recibos longos são divididos
export const TSPL_TEAR_MM = 10;

const FONT = {
  normal: { id: "3", charW: 16, charH: 24, lineH: 30 }, // 16x24
  small: { id: "2", charW: 12, charH: 20, lineH: 26 }, // 12x20
  bold: { id: "3", charW: 16, charH: 24, lineH: 34 }, // simula destaque com espaçamento
} as const;

type FontKey = keyof typeof FONT;

function mmToDots(mm: number) {
  return Math.max(1, Math.round(mm * TSPL_DOTS_PER_MM));
}

function dotsToMm(dots: number) {
  return Math.ceil(dots / TSPL_DOTS_PER_MM);
}

function sanitize(value: string) {
  return String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, "'")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function wrapText(text: string, maxChars: number) {
  const clean = sanitize(text);
  if (!clean) return [""];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!word) continue;
    if (!current) {
      if (word.length <= maxChars) current = word;
      else for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars));
      continue;
    }
    if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      if (word.length <= maxChars) current = word;
      else {
        for (let i = 0; i < word.length; i += maxChars) lines.push(word.slice(i, i + maxChars));
        current = "";
      }
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

type Cmd =
  | { kind: "text"; text: string; font: FontKey; align?: "left" | "right" | "center"; _sameLine?: boolean }
  | { kind: "sep" }
  | { kind: "gap"; dots: number };

function maxChars(font: FontKey) {
  return Math.floor(mmToDots(TSPL_USABLE_MM) / FONT[font].charW);
}

function textCmd(text: string, font: FontKey = "normal", align: "left" | "right" | "center" = "left"): Cmd[] {
  const lines = wrapText(text, maxChars(font));
  return lines.map((line) => ({ kind: "text", text: line, font, align }));
}

function rightPair(left: string, right: string, font: FontKey = "normal"): Cmd[] {
  const f = FONT[font];
  const usableDots = mmToDots(TSPL_USABLE_MM);
  const rightClean = sanitize(right);
  const rightWidth = rightClean.length * f.charW;
  const leftMaxChars = Math.max(1, Math.floor((usableDots - rightWidth - f.charW) / f.charW));
  const leftLines = wrapText(left, leftMaxChars);
  const cmds: Cmd[] = [];
  leftLines.forEach((line, index) => {
    cmds.push({ kind: "text", text: line, font, align: "left" });
    if (index === 0) cmds.push({ kind: "text", text: rightClean, font, align: "right", _sameLine: true });
  });
  return cmds;
}

function itemLines(item: SaleItem, qty: string, total: string): Cmd[] {
  const f = FONT.normal;
  const usableDots = mmToDots(TSPL_USABLE_MM);
  const rightText = `${qty} ${total}`;
  const rightWidth = sanitize(rightText).length * f.charW;
  const leftMaxChars = Math.max(6, Math.floor((usableDots - rightWidth - f.charW) / f.charW));
  const nameLines = wrapText(item.nameSnapshot || item.skuSnapshot || "-", leftMaxChars);
  const cmds: Cmd[] = [];
  nameLines.forEach((line, index) => {
    cmds.push({ kind: "text", text: line, font: "normal", align: "left" });
    if (index === 0) cmds.push({ kind: "text", text: sanitize(rightText), font: "normal", align: "right", _sameLine: true });
  });
  return cmds;
}

function buildHeaderCmds(sale: Sale, settings: Settings): Cmd[] {
  const cmds: Cmd[] = [];
  const push = (...items: Cmd[]) => cmds.push(...items);

  push(...textCmd(settings.storeName, "bold", "center"));
  if (settings.nif) push(...textCmd(`NUIT: ${settings.nif}`, "small", "center"));
  if (settings.address) push(...textCmd(settings.address, "small", "center"));
  if (settings.phone) push(...textCmd(`Tel: ${settings.phone}`, "small", "center"));
  push(...textCmd(`Instalação ${settings.installationCode}`, "small", "center"));
  push({ kind: "sep" });

  push(...rightPair("Recibo", sale.receiptNumber, "bold"));
  push(...rightPair("Data", formatDateTime(sale.createdAt), "normal"));
  push(...rightPair("Operador", sale.cashierName, "normal"));
  if (sale.customerName) push(...rightPair("Cliente", `${sale.customerName}${sale.customerNif ? ` (${sale.customerNif})` : ""}`, "normal"));
  push({ kind: "sep" });

  // Colunas
  push(...rightPair("Artigo", "Qtd / Total", "small"));
  push({ kind: "gap", dots: 4 });
  return cmds;
}

function buildItemCmds(sale: Sale): Cmd[] {
  const cmds: Cmd[] = [];
  for (const item of sale.items ?? []) {
    const discount = (Number(item.lineDiscountCents) || 0) + (Number(item.orderDiscountCents) || 0);
    const qty = formatQty(item.saleQtyMilli);
    const total = formatMzn(item.totalCents);
    const unitDetail = `${formatMzn(item.unitPriceCents)} / ${formatSaleUnit(item.saleUnit, item.unit)}${discount > 0 ? ` desc. ${formatMzn(discount)}` : ""}`;
    cmds.push(...itemLines(item, qty, total));
    cmds.push(...textCmd(unitDetail, "small", "left"));
    cmds.push({ kind: "gap", dots: 6 });
  }
  return cmds;
}

function buildFooterCmds(sale: Sale, settings: Settings): Cmd[] {
  const cmds: Cmd[] = [];
  const push = (...items: Cmd[]) => cmds.push(...items);

  push({ kind: "sep" });
  push(...rightPair("Subtotal", formatMzn(sale.subtotalCents)));
  if ((Number(sale.discountCents) || 0) > 0) push(...rightPair("Desconto", `- ${formatMzn(sale.discountCents)}`));
  push(...rightPair(sale.taxApplied ? "IVA aplicado" : "IVA não aplicado", formatMzn(sale.taxCents)));
  push(...rightPair("TOTAL", formatMzn(sale.totalCents), "bold"));
  push({ kind: "sep" });

  for (const payment of sale.payments ?? []) {
    const label = sale.isCredit ? `${PAYMENT_LABELS[payment.method]} (agora)` : PAYMENT_LABELS[payment.method];
    push(...rightPair(label, formatMzn(payment.amountCents)));
  }
  if ((Number(sale.changeCents) || 0) > 0) push(...rightPair("Troco", formatMzn(sale.changeCents)));

  if (sale.isCredit) {
    push({ kind: "sep" });
    push(...textCmd("VENDA A PRAZO", "bold", "left"));
    push(...rightPair("Pago até agora", formatMzn(sale.settledCents)));
    for (const settlement of sale.settlements ?? []) {
      push(...rightPair(`${formatDateTime(settlement.createdAt)} ${PAYMENT_LABELS[settlement.method]}`, formatMzn(settlement.amountCents), "small"));
    }
    push(...rightPair(sale.status === "voided" ? "ANULADA" : (Number(sale.outstandingCents) || 0) > 0 ? "FALTA PAGAR" : "LIQUIDADA", formatMzn(sale.outstandingCents), "bold"));
  }
  if (sale.status === "voided") {
    push({ kind: "sep" });
    push(...textCmd("VENDA ANULADA", "bold", "center"));
  }

  push({ kind: "sep" });
  push(...textCmd(settings.receiptFooter || "Obrigado pela preferência!", "small", "center"));
  push(...textCmd("DOCUMENTO NÃO FISCAL", "bold", "center"));
  push(...textCmd("Não serve de factura para efeitos fiscais.", "small", "center"));
  return cmds;
}

function cmdHeight(cmd: Cmd): number {
  if (cmd.kind === "gap") return cmd.dots;
  if (cmd.kind === "sep") return 14;
  if (cmd._sameLine) return 0;
  return FONT[cmd.font].lineH;
}

function totalHeightDots(cmds: Cmd[]) {
  const content = cmds.reduce((sum, cmd) => sum + cmdHeight(cmd), 0);
  return content + mmToDots(TSPL_TEAR_MM) + mmToDots(4); // margem inferior rasgar + topo
}

function renderTspl(cmds: Cmd[], heightMm: number) {
  const xLeft = mmToDots(TSPL_MARGIN_X_MM);
  const usableDots = mmToDots(TSPL_USABLE_MM);
  let y = mmToDots(2);
  const out: string[] = [
    `SIZE ${TSPL_PAPER_MM} mm,${heightMm} mm`,
    "GAP 0 mm,0 mm",
    "DIRECTION 0",
    "CODEPAGE 1252",
    "CLS",
  ];

  for (const cmd of cmds) {
    if (cmd.kind === "gap") {
      y += cmd.dots;
      continue;
    }
    if (cmd.kind === "sep") {
      out.push(`BAR ${xLeft},${y},${usableDots},2`);
      y += 14;
      continue;
    }
    const font = FONT[cmd.font];
    const text = sanitize(cmd.text);
    if (cmd._sameLine) {
      const textWidth = text.length * font.charW;
      const x = xLeft + Math.max(0, usableDots - textWidth);
      // Reposiciona na mesma linha: y já foi avançado pelo item esquerdo, recuamos.
      const lineY = y - font.lineH;
      out.push(`TEXT ${x},${lineY},"${font.id}",0,1,1,"${text}"`);
      continue;
    }
    let x = xLeft;
    if (cmd.align === "right") {
      x = xLeft + Math.max(0, usableDots - text.length * font.charW);
    } else if (cmd.align === "center") {
      x = xLeft + Math.max(0, Math.floor((usableDots - text.length * font.charW) / 2));
    }
    out.push(`TEXT ${x},${y},"${font.id}",0,1,1,"${text}"`);
    y += font.lineH;
  }

  out.push("PRINT 1,1");
  return out.join("\r\n") + "\r\n";
}

function chunkHeightMm(cmds: Cmd[], maxLabelMm: number) {
  return Math.min(maxLabelMm, Math.max(30, dotsToMm(totalHeightDots(cmds))));
}

function splitIntoLabels(header: Cmd[], items: Cmd[], footer: Cmd[], maxLabelMm: number): Cmd[][] {
  const maxDots = mmToDots(maxLabelMm);
  const overhead = mmToDots(TSPL_TEAR_MM) + mmToDots(4);
  const headerDots = header.reduce((s, c) => s + cmdHeight(c), 0);
  const footerDots = footer.reduce((s, c) => s + cmdHeight(c), 0);

  // Cabe numa única etiqueta?
  const all = [...header, ...items, ...footer];
  if (totalHeightDots(all) <= maxDots) return [all];

  const labels: Cmd[][] = [];
  let current: Cmd[] = [...header];
  let currentDots = overhead + headerDots;
  let hasItemsInCurrent = false;

  // flushCurrent removido - divisão feita inline para controlo explícito de cabeçalho/totais.

  for (let i = 0; i < items.length; i++) {
    const cmd = items[i];
    const h = cmdHeight(cmd);
    const reserveFooter = footerDots; // conservador: assume que pode ser a última
    const limit = maxDots - reserveFooter;

    if (hasItemsInCurrent && currentDots + h > limit) {
      // Fecha etiqueta actual sem footer; próxima recebe continuação de itens
      labels.push(current);
      current = [];
      currentDots = overhead;
      hasItemsInCurrent = false;
    }

    // Se mesmo numa etiqueta vazia (sem header) não couber com footer, tenta sem reservar footer
    if (!hasItemsInCurrent && currentDots + h > maxDots - footerDots && currentDots + h <= maxDots) {
      // cabe sem footer, mas não é a última garantida - aceita e continua
    }

    current.push(cmd);
    currentDots += h;
    hasItemsInCurrent = true;
  }

  // Última etiqueta: adiciona footer. Se não couber, move footer para nova etiqueta.
  if (currentDots + footerDots <= maxDots) {
    current.push(...footer);
    labels.push(current);
  } else {
    labels.push(current);
    labels.push([...footer]);
  }

  // Garante que a primeira tem cabeçalho e a última tem footer (por construção).
  // Se por algum motivo ficarem vazias, filtra.
  return labels.filter((l) => l.length > 0);
}

export function buildTsplReceipt(sale: Sale, settings: Settings, options: { maxLabelMm?: number } = {}): string[] {
  const maxLabelMm = Math.max(60, Number(options.maxLabelMm) || TSPL_MAX_LABEL_MM);
  const header = buildHeaderCmds(sale, settings);
  const items = buildItemCmds(sale);
  const footer = buildFooterCmds(sale, settings);
  const labels = splitIntoLabels(header, items, footer, maxLabelMm);
  return labels.map((cmds) => renderTspl(cmds, chunkHeightMm(cmds, maxLabelMm)));
}

export function buildTsplTestReceipt(count: number, settings: Settings): string[] {
  const items: SaleItem[] = Array.from({ length: count }, (_, index) => {
    const n = index + 1;
    const unitPriceCents = 1000 + n * 7;
    const qtyMilli = 1000;
    const baseCents = Math.round((unitPriceCents * qtyMilli) / 1000);
    const taxCents = Math.round(baseCents * 0.16);
    return {
      id: `test-${n}`,
      productId: `p-${n}`,
      nameSnapshot: `Artigo ${String(n).padStart(2, "0")} - Produto de teste TSPL ç`,
      skuSnapshot: `T${n}`,
      unit: "un",
      saleUnit: "unit",
      unitPriceCents,
      saleQtyMilli: qtyMilli,
      qtyMilli,
      grossCents: baseCents,
      lineDiscountCents: 0,
      orderDiscountCents: 0,
      taxRateBp: 1600,
      baseCents,
      taxCents,
      totalCents: baseCents + taxCents,
    };
  });
  const subtotalCents = items.reduce((s, i) => s + i.baseCents, 0);
  const taxCents = items.reduce((s, i) => s + i.taxCents, 0);
  const totalCents = items.reduce((s, i) => s + i.totalCents, 0);
  const sale: Sale = {
    id: `test-tspl-${count}`,
    receiptNumber: `${settings.installationCode}-TSPL${count}`,
    status: "completed",
    cashierName: "Operador Teste",
    customerName: "Cliente Teste",
    customerNif: null,
    subtotalCents,
    discountCents: 0,
    taxCents,
    taxApplied: true,
    totalCents,
    paidCents: totalCents,
    changeCents: 0,
    isCredit: false,
    settledCents: totalCents,
    outstandingCents: 0,
    settlements: [],
    note: null,
    createdAt: new Date().toISOString(),
    voidedAt: null,
    voidReason: null,
    items,
    payments: [{ id: "pay", method: "cash", amountCents: totalCents, tenderedCents: totalCents, reference: null }],
  };
  // Força strings com acentos no rodapé para validação rápida.
  const testSettings: Settings = {
    ...settings,
    receiptFooter: "Obrigado pela preferência!",
  };
  return buildTsplReceipt(sale, testSettings);
}
