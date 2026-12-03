"use client";

import { useEffect, useRef, type RefObject } from "react";

// Leitores USB/Bluetooth em modo "teclado" escrevem os caracteres muito depressa
// e, opcionalmente, terminam com Enter ou Tab. Estas constantes distinguem um
// código lido de escrita manual e permitem funcionar com ou sem sufixo.
const RESET_GAP_MS = 250;
const MAX_AVERAGE_GAP_MS = 55;
const IDLE_FINALIZE_MS = 120;
const MIN_CODE_LENGTH = 4;
const SUFFIX_SUPPRESS_MS = 400;

type BarcodeScannerOptions = {
  enabled?: boolean;
  /** Campo de pesquisa do POS. Fora dele, não interceptamos inputs editáveis. */
  targetRef?: RefObject<HTMLInputElement | null>;
  onScan: (code: string) => void | Promise<void>;
};

function isEditable(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

export function useBarcodeScanner({ enabled = true, targetRef, onScan }: BarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  useEffect(() => {
    onScanRef.current = onScan;
  }, [onScan]);

  useEffect(() => {
    if (!enabled) return;

    let buffer = "";
    let firstAt = 0;
    let lastAt = 0;
    let idleTimer: number | null = null;
    let suppressSuffixUntil = 0;

    const clearIdle = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const reset = () => {
      buffer = "";
      firstAt = 0;
      lastAt = 0;
      clearIdle();
    };

    const isScan = () => {
      if (buffer.length < MIN_CODE_LENGTH) return false;
      const gaps = Math.max(1, buffer.length - 1);
      return (lastAt - firstAt) / gaps <= MAX_AVERAGE_GAP_MS;
    };

    const finalize = (): boolean => {
      clearIdle();
      const code = buffer.trim();
      const scanned = isScan();
      reset();
      if (!scanned || !code) return false;
      // Um Enter/Tab que chegue depois da finalização por inatividade não deve
      // submeter a pesquisa nem activar o botão que estiver focado.
      suppressSuffixUntil = performance.now() + SUFFIX_SUPPRESS_MS;
      void onScanRef.current(code);
      return true;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;

      const target = event.target;
      const isSearchField = !!targetRef?.current && target === targetRef.current;
      // Não interferir com a escrita manual noutros campos (quantidade, cliente, etc.).
      if (isEditable(target) && !isSearchField) return;

      const now = performance.now();

      if (event.key === "Enter" || event.key === "Tab") {
        if (now < suppressSuffixUntil) {
          event.preventDefault();
          return;
        }
        if (buffer && finalize()) event.preventDefault();
        return;
      }

      if (event.key.length !== 1 || !/^[\x20-\x7E]$/.test(event.key)) return;

      if (!buffer || now - lastAt > RESET_GAP_MS) {
        buffer = event.key;
        firstAt = now;
      } else {
        buffer += event.key;
      }
      lastAt = now;

      clearIdle();
      idleTimer = window.setTimeout(() => {
        finalize();
      }, IDLE_FINALIZE_MS);
    };

    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      clearIdle();
    };
  }, [enabled, targetRef]);
}
