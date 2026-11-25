// Gerador ESC/POS simples: texto puro, sem bitmap nem escala do browser/driver.
// A largura padrão (32 colunas) corresponde à fonte A de uma impressora de 80 mm.

const ESC = 0x1b;
const GS = 0x1d;
/** Avanço final de papel: garante que a última linha não fica por baixo da lâmina. */
const FEED_LINES = 6;
/** 80 mm / fonte A. Não existe modo "48 colunas" porque isso reduziria a letra. */
const COLUMNS = 32;

const dateTimeFormatter = new Intl.DateTimeFormat("pt-MZ", {
  timeZone: "Africa/Maputo",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function cmd(...bytes) {
  return Buffer.from(bytes);
}

function ascii(value) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    // Impressoras baratas não têm UTF-8 fiável: manter apenas ASCII imprimível.
    .replace(/[^\x20-\x7E]/g, " ")
    .replace(/[ ]{2,}/g, " ")
    .trim();
}

function money(cents) {
  const value = (Number.isFinite(cents) ? cents : 0) / 100;
  return `${value.toFixed(2).replace(".", ",")} MT`;
}

function quantity(milli) {
  return new Intl.NumberFormat("pt-MZ", { maximumFractionDigits: 3 }).format((Number(milli) || 0) / 1000);
}

function when(iso) {
  if (!iso) return "-";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "-" : ascii(dateTimeFormatter.format(date));
}

function wrap(text, width) {
  const clean = ascii(text);
  if (!clean) return [""];
  const lines = [];
  let current = "";
  for (const word of clean.split(" ")) {
    if (!word) continue;
    if (!current) {
      if (word.length <= width) {
        current = word;
      } else {
        for (let index = 0; index < word.length; index += width) lines.push(word.slice(index, index + width));
      }
      continue;
    }
    if (current.length + 1 + word.length <= width) {
      current += ` ${word}`;
      continue;
    }
    lines.push(current);
    if (word.length <= width) {
      current = word;
    } else {
      for (let index = 0; index < word.length; index += width) lines.push(word.slice(index, index + width));
      current = "";
    }
  }
  if (current) lines.push(current);
  return lines.length ? lines : [""];
}

function pad(text, width) {
  const clean = ascii(text);
  return clean.length >= width ? clean.slice(0, width) : clean + " ".repeat(width - clean.length);
}

/**
 * Constrói o recibo inteiro num único buffer, na ordem natural:
 * inicializar → cabeçalho → artigos → totais → pagamentos → rodapé → feed → corte.
 * Nunca é feito resize/fit: o texto sai na fonte A e o papel é contínuo.
 */
function buildReceiptBuffer(payload, options = {}) {
  const sale = payload?.sale ?? {};
  const settings = payload?.settings ?? {};
  const width = COLUMNS;
  const cut = options.cut !== false;
  const out = [];

  const text = (value, { align = 0, bold = false, feed = 0 } = {}) => {
    if (align !== 0) out.push(cmd(ESC, 0x61, align));
    if (bold) out.push(cmd(ESC, 0x45, 0x01));
    // Sempre fonte A: nunca encolher a letra para "caber".
    out.push(cmd(ESC, 0x21, 0x00));
    for (const line of Array.isArray(value) ? value : [value]) out.push(Buffer.from(ascii(line), "ascii"));
    if (feed) out.push(Buffer.from("\n".repeat(feed), "ascii"));
    if (bold) out.push(cmd(ESC, 0x45, 0x00));
    if (align !== 0) out.push(cmd(ESC, 0x61, 0x00));
  };

  const dashed = () => text("-".repeat(width));

  const pair = (label, value, opts) => {
    const right = ascii(value);
    const leftWidth = Math.max(1, width - right.length - 1);
    const leftLines = wrap(label, leftWidth);
    leftLines.forEach((line, index) => {
      if (index === 0 && right) {
        text(pad(line, leftWidth) + " " + right, opts);
      } else {
        text(line, opts);
      }
    });
  };

  const row = (name, qty, total, detail) => {
    const qtyText = ascii(qty);
    const totalText = ascii(total);
    const rightWidth = qtyText.length + 1 + totalText.length;
    const nameWidth = Math.max(6, width - rightWidth - 1);
    const nameLines = wrap(name, nameWidth);
    nameLines.forEach((line, index) => {
      if (index === 0) {
        text(pad(line, nameWidth) + " " + qtyText + " " + totalText);
      } else {
        text(line);
      }
    });
    if (detail) {
      const detailText = ascii(detail);
      if (detailText) {
        const prefix = "  ";
        for (const line of wrap(detailText, width - prefix.length)) text(prefix + line);
      }
    }
  };

  out.push(cmd(ESC, 0x40)); // Inicializa.
  out.push(cmd(ESC, 0x61, 0x00));
  out.push(cmd(ESC, 0x45, 0x00));
  out.push(cmd(ESC, 0x21, 0x00));

  // Cabeçalho.
  text(wrap(settings.storeName || "POS Codebaz", width), { align: 1, bold: true });
  if (settings.nif) text(`NUIT: ${settings.nif}`, { align: 1 });
  if (settings.address) text(wrap(settings.address, width), { align: 1 });
  if (settings.phone) text(`Tel: ${settings.phone}`, { align: 1 });
  text(`Instalacao ${settings.installationCode || "-"}`, { align: 1 });
  dashed();

  // Identificação.
  pair("Recibo", sale.receiptNumber || "-", { bold: true });
  pair("Data", when(sale.createdAt));
  pair("Operador", sale.cashierName || "-");
  if (sale.customerName) {
    pair("Cliente", `${sale.customerName}${sale.customerNif ? ` (${sale.customerNif})` : ""}`);
  }
  dashed();

  // Artigos.
  pair("Artigo", "Qtd Total");
  for (const item of Array.isArray(sale.items) ? sale.items : []) {
    const discount = (Number(item.lineDiscountCents) || 0) + (Number(item.orderDiscountCents) || 0);
    const detail = `${money(item.unitPriceCents)} / ${item.saleUnit === "package" ? "pacote" : item.saleUnit === "half_package" ? "meia embalagem" : item.unit || "un"}${discount > 0 ? ` desc. ${money(discount)}` : ""}`;
    row(item.nameSnapshot || item.skuSnapshot || "-", quantity(item.saleQtyMilli), money(item.totalCents), detail);
  }
  dashed();

  // Totais.
  pair("Subtotal", money(sale.subtotalCents));
  if ((Number(sale.discountCents) || 0) > 0) pair("Desconto", `- ${money(sale.discountCents)}`);
  pair(sale.taxApplied ? "IVA aplicado" : "IVA nao aplicado", money(sale.taxCents));
  pair("TOTAL", money(sale.totalCents), { bold: true });
  dashed();

  // Pagamentos.
  const paymentLabels = {
    cash: "Dinheiro",
    card: "Cartao",
    pos: "POS",
    mpesa: "M-Pesa",
    emola: "e-Mola",
    transfer: "Transferencia",
    other: "Outro",
  };
  for (const payment of Array.isArray(sale.payments) ? sale.payments : []) {
    const suffix = sale.isCredit ? " (agora)" : "";
    pair(`${paymentLabels[payment.method] || "Outro"}${suffix}`, money(payment.amountCents));
  }
  if ((Number(sale.changeCents) || 0) > 0) pair("Troco", money(sale.changeCents));

  if (sale.isCredit) {
    dashed();
    text("VENDA A PRAZO", { bold: true });
    pair("Pago ate agora", money(sale.settledCents));
    for (const settlement of Array.isArray(sale.settlements) ? sale.settlements : []) {
      pair(`${when(settlement.createdAt)} ${paymentLabels[settlement.method] || "Outro"}`, money(settlement.amountCents));
    }
    pair(sale.status === "voided" ? "ANULADA" : (Number(sale.outstandingCents) || 0) > 0 ? "FALTA PAGAR" : "LIQUIDADA", money(sale.outstandingCents), { bold: true });
  }

  if (sale.status === "voided") {
    text("-".repeat(width), { feed: 1 });
    text("VENDA ANULADA", { align: 1, bold: true, feed: 1 });
  }

  // Rodapé.
  dashed();
  text(wrap(settings.receiptFooter || "Obrigado pela preferencia!", width), { align: 1 });
  text("DOCUMENTO NAO FISCAL", { align: 1, bold: true });
  text("Nao serve de factura para efeitos fiscais.", { align: 1 });

  // Feed explícito antes do corte: a última linha de artigos nunca fica retida.
  out.push(Buffer.from("\n".repeat(FEED_LINES), "ascii"));
  if (cut) {
    out.push(cmd(GS, 0x56, 0x42, 0x00)); // Corte parcial.
  }

  return Buffer.concat(out);
}

function buildTestBuffer() {
  const out = [cmd(ESC, 0x40), cmd(ESC, 0x61, 0x01), cmd(ESC, 0x45, 0x01)];
  out.push(Buffer.from("POS CODEBAZ\nTESTE DE IMPRESSAO\n", "ascii"));
  out.push(cmd(ESC, 0x45, 0x00));
  out.push(Buffer.from(`Tamanho normal, sem escala.${"\n".repeat(FEED_LINES)}`, "ascii"));
  out.push(cmd(GS, 0x56, 0x42, 0x00));
  return Buffer.concat(out);
}

module.exports = { buildReceiptBuffer, buildTestBuffer };
