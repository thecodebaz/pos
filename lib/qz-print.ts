import qz from "qz-tray";
import type { Sale, Settings } from "@/lib/db/protocol";
import { buildTsplReceipt, buildTsplTestReceipt } from "@/lib/tspl-receipt";

export interface QzConfig {
  printerName: string;
  /** Mantido por compatibilidade; TSPL usa corte por fim de etiqueta/gap. */
  cut: boolean;
  /** Altura máxima por etiqueta TSPL em mm. */
  maxLabelMm?: number;
}

export const DEFAULT_QZ_CONFIG: QzConfig = {
  printerName: "",
  cut: true,
};

let securityConfigured = false;
let cachedCertificate: string | null = null;

async function fetchCertificate(): Promise<string> {
  const res = await fetch("/qz/digital-certificate.txt", { cache: "no-store" });
  if (!res.ok) {
    const body = await res.json().catch(() => null) as { error?: string } | null;
    throw new Error(body?.error || `Certificado QZ indisponível (${res.status}).`);
  }
  const cert = (await res.text()).trim();
  if (!cert) throw new Error("Certificado QZ vazio.");
  return cert;
}

async function signData(toSign: string): Promise<string> {
  const res = await fetch("/api/qz/sign", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ toSign }),
  });
  const body = await res.json().catch(() => null) as { signature?: string; error?: string } | null;
  if (!res.ok || !body?.signature) {
    throw new Error(body?.error || `Falha ao assinar pedido QZ (${res.status}).`);
  }
  return body.signature;
}

export async function qzSigningStatus(): Promise<{ ok: boolean; message: string }> {
  try {
    const res = await fetch("/api/qz/status", { cache: "no-store" });
    const body = await res.json().catch(() => null) as { ok?: boolean; reason?: string; error?: string } | null;
    if (res.ok && body?.ok) {
      return { ok: true, message: "Assinatura QZ configurada." };
    }
    const message = body?.reason || body?.error || "QZ não assinado";
    return { ok: false, message };
  } catch (error) {
    const message = error instanceof Error ? error.message : "QZ não assinado";
    return { ok: false, message: `QZ não assinado: ${message}` };
  }
}

function ensureSecurity() {
  if (securityConfigured) return;
  qz.security.setCertificatePromise((resolve: (value: string) => void, reject: (reason?: unknown) => void) => {
    void (async () => {
      try {
        if (!cachedCertificate) cachedCertificate = await fetchCertificate();
        resolve(cachedCertificate);
      } catch (error) {
        cachedCertificate = null;
        reject(error);
      }
    })();
  });
  qz.security.setSignatureAlgorithm("SHA512");
  qz.security.setSignaturePromise((toSign: string) => (resolve: (value: string) => void, reject: (reason?: unknown) => void) => {
    void (async () => {
      try {
        const signature = await signData(toSign);
        resolve(signature);
      } catch (error) {
        reject(error);
      }
    })();
  });
  securityConfigured = true;
}

export async function qzConnect() {
  ensureSecurity();
  if (qz.websocket.isActive()) return;
  await qz.websocket.connect({ retries: 2, delay: 1 });
}

export async function qzDisconnect() {
  if (qz.websocket.isActive()) await qz.websocket.disconnect();
}

export async function qzListPrinters(): Promise<string[]> {
  await qzConnect();
  const printers = await qz.printers.find();
  const names = (Array.isArray(printers) ? printers : [printers])
    .map((name) => String(name ?? "").trim())
    .filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, "pt"));
}

async function resolvePrinter(config: QzConfig) {
  await qzConnect();
  const printer = config.printerName?.trim() || (await qz.printers.getDefault());
  if (!printer) throw new Error("Nenhuma impressora QZ Tray encontrada. Abra o QZ Tray e seleccione a impressora.");
  return printer;
}

async function printTsplLabels(printer: string, labels: string[]) {
  if (!labels.length) throw new Error("Recibo TSPL vazio.");
  const cfg = qz.configs.create(printer, { encoding: "windows-1252" });
  for (let i = 0; i < labels.length; i++) {
    const data = labels[i];
    try {
      await qz.print(cfg, [{ type: "raw", format: "command", flavor: "plain", data } as never]);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      throw new Error(`Falha ao imprimir etiqueta TSPL ${i + 1}/${labels.length}: ${detail}`);
    }
  }
}

export async function qzPrintReceipt(payload: { sale: Sale; settings: Settings }, config: QzConfig) {
  const printer = await resolvePrinter(config);
  const labels = buildTsplReceipt(payload.sale, payload.settings, { maxLabelMm: config.maxLabelMm });
  await printTsplLabels(printer, labels);
}

export async function qzPrintTsplTest(count: number, settings: Settings, config: QzConfig) {
  const printer = await resolvePrinter(config);
  const labels = buildTsplTestReceipt(count, settings);
  await printTsplLabels(printer, labels);
}

export type QzDiagnosticResult = { name: string; ok: boolean; detail: string };

export async function qzDiagnosticPrint(config: QzConfig): Promise<QzDiagnosticResult[]> {
  const printer = await resolvePrinter(config);

  const tests: Array<{ name: string; data: string }> = [
    {
      name: "TSPL",
      data: 'SIZE 80 mm,60 mm\r\nGAP 0,0\r\nCLS\r\nTEXT 20,20,"3",0,1,1,"TESTE TSPL"\r\nPRINT 1,1\r\n',
    },
    {
      name: "ESC/POS",
      data: "\x1B@TESTE ESCPOS\n\n\n\n",
    },
  ];

  const results: QzDiagnosticResult[] = [];
  for (const test of tests) {
    try {
      const cfg = qz.configs.create(printer, { encoding: "windows-1252" });
      await qz.print(cfg, [{ type: "raw", format: "command", flavor: "plain", data: test.data } as never]);
      results.push({ name: test.name, ok: true, detail: "Enviado sem erro pelo qz.print." });
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      results.push({ name: test.name, ok: false, detail });
    }
  }
  return results;
}
