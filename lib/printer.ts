import type { Sale, Settings } from "@/lib/db/protocol";

export type PrinterTransport = "browser" | "windows" | "network";
export type PrinterColumns = 32;

export interface PrinterConfig {
  /** `browser` mantém o comportamento actual; os restantes enviam ESC/POS puro. */
  transport: PrinterTransport;
  /** Nome exacto da fila no Windows (ex.: "POS-80MM"). */
  printerName: string;
  /** Endereço IP para impressoras de rede. */
  host: string;
  /** Porta TCP, normalmente 9100. */
  port: number;
  /** Sempre 32 colunas (fonte A de 80 mm): nunca encolher a letra. */
  columns: PrinterColumns;
  /** Envia o comando de corte parcial no fim. */
  cut: boolean;
}

export const DEFAULT_PRINTER_CONFIG: PrinterConfig = {
  transport: "browser",
  printerName: "",
  host: "",
  port: 9100,
  columns: 32,
  cut: true,
};

export interface QzPrinterConfig {
  enabled: boolean;
  printerName: string;
  cut: boolean;
  /** Permite fallback browser/PDF quando QZ não está disponível. Desactivado por defeito. */
  browserFallback: boolean;
  /** Altura máxima por etiqueta TSPL (mm). Recibos maiores são divididos. */
  maxLabelMm: number;
}

export const DEFAULT_QZ_CONFIG: QzPrinterConfig = {
  enabled: false,
  printerName: "",
  cut: true,
  browserFallback: false,
  maxLabelMm: 2500,
};

const QZ_KEY = "pos.qz.printer";

export function loadQzConfig(): QzPrinterConfig {
  if (typeof window === "undefined") return { ...DEFAULT_QZ_CONFIG };
  try {
    const raw = window.localStorage.getItem(QZ_KEY);
    if (!raw) return { ...DEFAULT_QZ_CONFIG };
    const parsed = JSON.parse(raw) as Partial<QzPrinterConfig>;
    const maxLabelMm = Number(parsed.maxLabelMm);
    return {
      enabled: Boolean(parsed.enabled),
      printerName: String(parsed.printerName ?? "").trim(),
      cut: parsed.cut !== false,
      browserFallback: parsed.browserFallback === true,
      maxLabelMm: Number.isFinite(maxLabelMm) && maxLabelMm >= 60 ? Math.round(maxLabelMm) : DEFAULT_QZ_CONFIG.maxLabelMm,
    };
  } catch {
    return { ...DEFAULT_QZ_CONFIG };
  }
}

export function saveQzConfig(config: QzPrinterConfig): QzPrinterConfig {
  const maxLabelMm = Number(config.maxLabelMm);
  const normalized: QzPrinterConfig = {
    enabled: Boolean(config.enabled),
    printerName: String(config.printerName ?? "").trim(),
    cut: config.cut !== false,
    browserFallback: config.browserFallback === true,
    maxLabelMm: Number.isFinite(maxLabelMm) && maxLabelMm >= 60 ? Math.round(maxLabelMm) : DEFAULT_QZ_CONFIG.maxLabelMm,
  };
  if (typeof window !== "undefined") window.localStorage.setItem(QZ_KEY, JSON.stringify(normalized));
  return normalized;
}

export interface PrintReceiptPayload {
  sale: Sale;
  settings: Settings;
}

export interface PrinterBridge {
  isAvailable: true;
  getConfig: () => Promise<PrinterConfig>;
  saveConfig: (config: PrinterConfig) => Promise<PrinterConfig>;
  listPrinters: () => Promise<string[]>;
  print: (payload: PrintReceiptPayload) => Promise<void>;
  test: () => Promise<void>;
}

declare global {
  interface Window {
    posPrinter?: PrinterBridge;
  }
}

/** Só existe dentro do Electron; no browser/PWA devolve `null`. */
export function printerBridge(): PrinterBridge | null {
  if (typeof window === "undefined") return null;
  const bridge = window.posPrinter;
  return bridge?.isAvailable === true ? bridge : null;
}
