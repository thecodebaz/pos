"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Printer, X } from "lucide-react";
import type { Sale, Settings } from "@/lib/db/protocol";
import { PAYMENT_LABELS } from "@/lib/db/protocol";
import { formatDateTime, formatMzn, formatQty, formatSaleUnit } from "@/lib/format";
import { loadQzConfig, printerBridge } from "@/lib/printer";
import { qzPrintReceipt } from "@/lib/qz-print";
import { Button } from "@/components/ui/button";

const BUILD_VERSION = process.env.NEXT_PUBLIC_BUILD_VERSION ?? "dev";

export function ReceiptDialog({
  sale,
  settings,
  open,
  onClose,
  autoPrint = false,
}: {
  sale: Sale | null;
  settings: Settings;
  open: boolean;
  onClose: () => void;
  autoPrint?: boolean;
}) {
  const [bridge] = useState(() => printerBridge());
  const [thermal, setThermal] = useState(false);
  const [configLoaded, setConfigLoaded] = useState(!printerBridge());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const autoPrintedRef = useRef<string | null>(null);

  useEffect(() => {
    let active = true;
    if (!bridge) return;
    void bridge
      .getConfig()
      .then((config) => {
        if (active) setThermal(config.transport !== "browser");
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) setConfigLoaded(true);
      });
    return () => {
      active = false;
    };
  }, [bridge]);

  const printThermal = useCallback(async (targetSale: Sale) => {
    if (!bridge) return;
    setBusy(true);
    setMessage(null);
    try {
      await bridge.print({ sale: targetSale, settings });
      setMessage({ tone: "success", text: "Recibo enviado para a impressora térmica." });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }, [bridge, settings]);

  const printQz = useCallback(async (targetSale: Sale) => {
    setBusy(true);
    setMessage(null);
    try {
      const qzConfig = loadQzConfig();
      await qzPrintReceipt({ sale: targetSale, settings }, qzConfig);
      setMessage({ tone: "success", text: "Recibo TSPL enviado via QZ Tray." });
    } catch (error) {
      setMessage({ tone: "error", text: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusy(false);
    }
  }, [settings]);

  const printBrowserFallback = useCallback((targetSale: Sale) => {
    const qzConfig = loadQzConfig();
    if (!qzConfig.browserFallback) {
      setMessage({ tone: "error", text: "Fallback browser desactivado. Active QZ Tray ou active o fallback nas Definições." });
      return;
    }
    // Fallback explícito por configuração: usa diálogo de impressão do browser.
    const win = window.open("", "_blank", "noopener,noreferrer,width=420,height=700");
    if (!win) {
      setMessage({ tone: "error", text: "Não foi possível abrir janela de impressão." });
      return;
    }
    win.document.write(receiptHtml(targetSale, settings));
    win.document.close();
    win.focus();
    setTimeout(() => win.print(), 150);
  }, [settings]);

  const printReceipt = useCallback((targetSale: Sale) => {
    if (thermal) {
      void printThermal(targetSale);
      return;
    }
    const qzConfig = !bridge ? loadQzConfig() : null;
    if (qzConfig?.enabled) {
      void printQz(targetSale);
      return;
    }
    if (qzConfig?.browserFallback) {
      printBrowserFallback(targetSale);
      return;
    }
    setMessage({ tone: "error", text: "QZ Tray não está activo. Active-o nas Definições para imprimir TSPL na Xprinter." });
  }, [thermal, printThermal, bridge, printQz, printBrowserFallback]);

  useEffect(() => {
    if (!open || !sale || !autoPrint || !configLoaded) return;
    if (autoPrintedRef.current === sale.id) return;
    autoPrintedRef.current = sale.id;
    const timer = setTimeout(() => printReceipt(sale), 150);
    return () => clearTimeout(timer);
  }, [open, sale, autoPrint, configLoaded, printReceipt]);

  useEffect(() => {
    if (!open || !sale) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        printReceipt(sale);
        return;
      }
      if (event.key === "F10") {
        event.preventDefault();
        printReceipt(sale);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, sale, onClose, printReceipt]);

  if (!open || !sale || typeof document === "undefined") return null;

  const qzConfig = !bridge ? loadQzConfig() : null;

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/50 p-4">
      <div className="my-4 w-full max-w-sm rounded-xl bg-white p-5 text-zinc-900 shadow-xl">
        <div className="receipt-print font-mono text-[12px] leading-snug">
          <ReceiptBody sale={sale} settings={settings} />
        </div>

        <div className="mt-4 grid gap-2">
          <div className="flex gap-2">
            <Button variant="outline" className="flex-1" onClick={onClose}>
              <X className="size-4" /> Fechar
            </Button>
            <Button className="flex-1" onClick={() => printReceipt(sale)} autoFocus disabled={busy}>
              <Printer className="size-4" /> Imprimir
            </Button>
          </div>
          {!bridge && qzConfig?.enabled ? (
            <Button variant="secondary" disabled={busy} onClick={() => void printQz(sale)}>
              <Printer className="size-4" /> {busy ? "A enviar…" : "Imprimir TSPL via QZ Tray"}
            </Button>
          ) : null}
          {!bridge && qzConfig?.browserFallback ? (
            <Button variant="ghost" disabled={busy} onClick={() => printBrowserFallback(sale)}>
              Browser/PDF (fallback)
            </Button>
          ) : null}
          {message ? (
            <p className={`text-center text-[11px] ${message.tone === "error" ? "text-red-600" : "text-emerald-700"}`}>
              {message.text}
            </p>
          ) : null}
        </div>
        <p className="mt-2 text-center text-[11px] text-zinc-500">
          {thermal || qzConfig?.enabled
            ? "Ctrl+P ou F10 envia impressão directa (sem diálogo browser)."
            : "Active QZ Tray nas Definições para imprimir TSPL na Xprinter."}
        </p>
        <p className="mt-1 text-center text-[10px] text-zinc-400">Build {BUILD_VERSION}</p>
      </div>
    </div>,
    document.body,
  );
}

function ReceiptBody({ sale, settings }: { sale: Sale; settings: Settings }) {
  return (
    <>
      <div className="text-center">
        <p className="text-sm font-bold uppercase">{settings.storeName}</p>
        {settings.nif ? <p>NUIT: {settings.nif}</p> : null}
        {settings.address ? <p>{settings.address}</p> : null}
        {settings.phone ? <p>Tel: {settings.phone}</p> : null}
        <p className="mt-1">Instalação {settings.installationCode}</p>
      </div>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <div className="flex justify-between">
        <span>Recibo</span>
        <span className="font-bold">{sale.receiptNumber}</span>
      </div>
      <div className="flex justify-between">
        <span>Data</span>
        <span>{formatDateTime(sale.createdAt)}</span>
      </div>
      <div className="flex justify-between">
        <span>Operador</span>
        <span>{sale.cashierName}</span>
      </div>
      {sale.customerName ? (
        <div className="flex justify-between gap-4">
          <span>Cliente</span>
          <span className="text-right">
            {sale.customerName}
            {sale.customerNif ? ` (${sale.customerNif})` : ""}
          </span>
        </div>
      ) : null}
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <table className="w-full">
        <thead>
          <tr className="text-left">
            <th className="font-normal">Artigo</th>
            <th className="text-right font-normal">Qtd</th>
            <th className="text-right font-normal">Total</th>
          </tr>
        </thead>
        <tbody>
          {sale.items.map((item) => (
            <tr key={item.id} className="align-top">
              <td className="py-0.5 pr-1">
                {item.nameSnapshot}
                <span className="block text-[10px] text-zinc-500">
                  {formatMzn(item.unitPriceCents)} / {formatSaleUnit(item.saleUnit, item.unit)}
                  {item.lineDiscountCents + item.orderDiscountCents > 0
                    ? ` · desc. ${formatMzn(item.lineDiscountCents + item.orderDiscountCents)}`
                    : ""}
                </span>
              </td>
              <td className="py-0.5 text-right">{formatQty(item.saleQtyMilli)}</td>
              <td className="py-0.5 text-right">{formatMzn(item.totalCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <div className="space-y-0.5">
        <Line label="Subtotal" value={formatMzn(sale.subtotalCents)} />
        {sale.discountCents > 0 ? <Line label="Desconto" value={`- ${formatMzn(sale.discountCents)}`} /> : null}
        <Line label={sale.taxApplied ? "IVA aplicado" : "IVA não aplicado"} value={formatMzn(sale.taxCents)} />
        <div className="flex justify-between text-sm font-bold">
          <span>TOTAL</span>
          <span>{formatMzn(sale.totalCents)}</span>
        </div>
      </div>
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <div>
        {sale.payments.map((payment) => (
          <div key={payment.id} className="flex justify-between">
            <span>{sale.isCredit ? `${PAYMENT_LABELS[payment.method]} (agora)` : PAYMENT_LABELS[payment.method]}</span>
            <span>{formatMzn(payment.amountCents)}</span>
          </div>
        ))}
        {sale.changeCents > 0 ? <Line label="Troco" value={formatMzn(sale.changeCents)} /> : null}
      </div>
      {sale.isCredit ? (
        <>
          <div className="my-2 border-t border-dashed border-zinc-400" />
          <p className="font-bold uppercase">Venda a prazo</p>
          <Line label="Pago até agora" value={formatMzn(sale.settledCents)} />
          {sale.settlements.map((settlement) => (
            <Line
              key={settlement.id}
              label={`${formatDateTime(settlement.createdAt)} · ${PAYMENT_LABELS[settlement.method]}`}
              value={formatMzn(settlement.amountCents)}
            />
          ))}
          <Line
            label={sale.status === "voided" ? "ANULADA" : sale.outstandingCents > 0 ? "FALTA PAGAR" : "LIQUIDADA"}
            value={formatMzn(sale.outstandingCents)}
          />
        </>
      ) : null}
      {sale.status === "voided" ? (
        <p className="mt-2 border border-zinc-900 py-1 text-center font-bold uppercase">Venda anulada</p>
      ) : null}
      <div className="my-2 border-t border-dashed border-zinc-400" />
      <div>
        <p className="text-center text-[10px]">{settings.receiptFooter || "Obrigado pela preferência!"}</p>
        <p className="mt-2 text-center text-[10px] font-bold uppercase">Documento não fiscal</p>
        <p className="text-center text-[9px]">Não serve de factura para efeitos fiscais.</p>
      </div>
    </>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <span>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function escHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function receiptHtml(sale: Sale, settings: Settings) {
  const itemRows = sale.items
    .map((item) => {
      const discount = item.lineDiscountCents + item.orderDiscountCents;
      const detail = `${formatMzn(item.unitPriceCents)} / ${formatSaleUnit(item.saleUnit, item.unit)}${discount > 0 ? ` · desc. ${formatMzn(discount)}` : ""}`;
      return `<tr style="break-inside:avoid;page-break-inside:avoid;">
  <td style="padding:2px 4px 2px 0;vertical-align:top;">
    ${escHtml(item.nameSnapshot)}
    <div style="font-size:10px;color:#52525b;">${escHtml(detail)}</div>
  </td>
  <td style="padding:2px 0;text-align:right;vertical-align:top;white-space:nowrap;">${escHtml(formatQty(item.saleQtyMilli))}</td>
  <td style="padding:2px 0;text-align:right;vertical-align:top;white-space:nowrap;">${escHtml(formatMzn(item.totalCents))}</td>
</tr>`;
    })
    .join("");

  const paymentRows = sale.payments
    .map((payment) => {
      const label = sale.isCredit ? `${PAYMENT_LABELS[payment.method]} (agora)` : PAYMENT_LABELS[payment.method];
      return row(label, formatMzn(payment.amountCents));
    })
    .join("");

  const settlementRows = sale.settlements
    .map((settlement) => row(`${formatDateTime(settlement.createdAt)} · ${PAYMENT_LABELS[settlement.method]}`, formatMzn(settlement.amountCents)))
    .join("");

  const creditBlock = sale.isCredit
    ? `<div style="border-top:1px dashed #a1a1aa;margin:8px 0;"></div>
<p style="font-weight:700;text-transform:uppercase;margin:0 0 2px;">Venda a prazo</p>
${row("Pago até agora", formatMzn(sale.settledCents))}
${settlementRows}
${row(sale.status === "voided" ? "ANULADA" : sale.outstandingCents > 0 ? "FALTA PAGAR" : "LIQUIDADA", formatMzn(sale.outstandingCents), true)}`
    : "";

  const voidBlock = sale.status === "voided"
    ? `<p style="margin:8px 0 0;border:1px solid #18181b;padding:4px 0;text-align:center;font-weight:700;text-transform:uppercase;">Venda anulada</p>`
    : "";

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Recibo ${escHtml(sale.receiptNumber)}</title>
  <style>
    @page { size: 80mm auto; margin: 0; }
    html, body { width: 80mm; height: auto; margin: 0; padding: 0; overflow: visible; background: #fff; color: #000; }
    * { box-sizing: border-box; }
    body { font-family: ui-monospace, "Cascadia Code", "Segoe UI Mono", Consolas, monospace; font-size: 12px; line-height: 1.35; }
    .receipt { width: 76mm; padding: 2mm; }
    table { width: 100%; border-collapse: collapse; }
    th { font-weight: 400; }
    .sep { border-top: 1px dashed #a1a1aa; margin: 8px 0; }
  </style>
</head>
<body>
  <div class="receipt">
    <div style="text-align:center;">
      <p style="margin:0;font-size:14px;font-weight:700;text-transform:uppercase;">${escHtml(settings.storeName)}</p>
      ${settings.nif ? `<p style="margin:0;">NUIT: ${escHtml(settings.nif)}</p>` : ""}
      ${settings.address ? `<p style="margin:0;">${escHtml(settings.address)}</p>` : ""}
      ${settings.phone ? `<p style="margin:0;">Tel: ${escHtml(settings.phone)}</p>` : ""}
      <p style="margin:4px 0 0;">Instalação ${escHtml(settings.installationCode)}</p>
    </div>
    <div class="sep"></div>
    ${row("Recibo", sale.receiptNumber, true)}
    ${row("Data", formatDateTime(sale.createdAt))}
    ${row("Operador", sale.cashierName)}
    ${sale.customerName ? row("Cliente", `${sale.customerName}${sale.customerNif ? ` (${sale.customerNif})` : ""}`) : ""}
    <div class="sep"></div>
    <table>
      <thead>
        <tr style="text-align:left;">
          <th style="text-align:left;">Artigo</th>
          <th style="text-align:right;">Qtd</th>
          <th style="text-align:right;">Total</th>
        </tr>
      </thead>
      <tbody>${itemRows}</tbody>
    </table>
    <div class="sep"></div>
    ${row("Subtotal", formatMzn(sale.subtotalCents))}
    ${sale.discountCents > 0 ? row("Desconto", `- ${formatMzn(sale.discountCents)}`) : ""}
    ${row(sale.taxApplied ? "IVA aplicado" : "IVA não aplicado", formatMzn(sale.taxCents))}
    ${row("TOTAL", formatMzn(sale.totalCents), true, "14px")}
    <div class="sep"></div>
    ${paymentRows}
    ${sale.changeCents > 0 ? row("Troco", formatMzn(sale.changeCents)) : ""}
    ${creditBlock}
    ${voidBlock}
    <div class="sep"></div>
    <p style="margin:0;text-align:center;font-size:10px;">${escHtml(settings.receiptFooter || "Obrigado pela preferência!")}</p>
    <p style="margin:8px 0 0;text-align:center;font-size:10px;font-weight:700;text-transform:uppercase;">Documento não fiscal</p>
    <p style="margin:0;text-align:center;font-size:9px;">Não serve de factura para efeitos fiscais.</p>
  </div>
</body>
</html>`;
}

function row(label: string, value: string, bold = false, fontSize = "12px") {
  const weight = bold ? "font-weight:700;" : "";
  return `<div style="display:flex;justify-content:space-between;gap:8px;font-size:${fontSize};${weight}"><span>${escHtml(label)}</span><span style="text-align:right;">${escHtml(value)}</span></div>`;
}
