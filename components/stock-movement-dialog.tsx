"use client";

import { useState } from "react";
import type { Product, StockEntryUnit, Supplier } from "@/lib/db/protocol";
import { useApp, errorMessage } from "@/lib/app-context";
import { formatMznPlain, formatQty, parseMzn, parseQty } from "@/lib/format";
import { Field, MoneyInput, Note, Select } from "@/components/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type StockDialogKind = "entry" | "adjust";

type FormState = {
  qty: string;
  cost: string;
  supplierId: string;
  documentRef: string;
  note: string;
  direction: "in" | "out";
  inputUnit: StockEntryUnit;
  reason: string;
};

function initialForm(product: Product | null): FormState {
  return {
    qty: "",
    cost: product ? formatMznPlain(product.costCents) : "",
    supplierId: "",
    documentRef: "",
    note: "",
    direction: "in",
    inputUnit: "unit",
    reason: "",
  };
}

export function StockMovementDialog({
  open,
  kind,
  product,
  suppliers,
  onClose,
  onSaved,
}: {
  open: boolean;
  kind: StockDialogKind;
  product: Product | null;
  suppliers: Supplier[];
  onClose: () => void;
  onSaved: () => void | Promise<void>;
}) {
  const { call, toast } = useApp();
  const [form, setForm] = useState<FormState>(() => initialForm(product));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!product) return;
    setBusy(true);
    setError(null);
    try {
      const qty = parseQty(form.qty);
      if (qty <= 0) {
        setError("Indique uma quantidade superior a zero.");
        return;
      }
      if (kind === "entry") {
        await call("stock.entry", {
          productId: product.id,
          qtyMilli: qty,
          inputUnit: form.inputUnit,
          unitCostCents: parseMzn(form.cost),
          supplierId: form.supplierId || null,
          documentRef: form.documentRef,
          note: form.note,
        });
        toast("Entrada de stock registada.", "success");
      } else {
        await call("stock.adjust", {
          productId: product.id,
          qtyMilli: form.direction === "in" ? qty : -qty,
          reason: form.reason,
        });
        toast("Ajuste de stock registado.", "success");
      }
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{kind === "entry" ? "Entrada de stock" : "Ajuste de stock"}</DialogTitle>
          <DialogDescription>
            {product ? `${product.name} · stock actual ${formatQty(product.stockOnHandMilli)} ${product.unit}` : ""}
          </DialogDescription>
        </DialogHeader>
        <form className="space-y-3" onSubmit={submit}>
          {kind === "entry" && product?.packageQtyMilli ? (
            <Field label="Formato de entrada" htmlFor="stockInputUnit">
              <Select
                id="stockInputUnit"
                value={form.inputUnit}
                onChange={(event) => {
                  const inputUnit = event.target.value as StockEntryUnit;
                  const costCents = inputUnit === "package"
                    ? Math.round((product.costCents * product.packageQtyMilli) / 1000)
                    : product.costCents;
                  setForm({ ...form, inputUnit, cost: formatMznPlain(costCents) });
                }}
              >
                <option value="unit">{product.unit} (unidade-base)</option>
                <option value="package">Pacote ({formatQty(product.packageQtyMilli)} {product.unit})</option>
              </Select>
            </Field>
          ) : null}
          {kind === "adjust" ? (
            <Field label="Tipo de ajuste" htmlFor="stockDirection">
              <Select
                id="stockDirection"
                value={form.direction}
                onChange={(event) => setForm({ ...form, direction: event.target.value as "in" | "out" })}
              >
                <option value="in">Acrescentar ao stock</option>
                <option value="out">Retirar do stock</option>
              </Select>
            </Field>
          ) : null}
          <Field
            label={kind === "entry" && form.inputUnit === "package" ? "Quantidade de pacotes *" : "Quantidade *"}
            htmlFor="stockQty"
            hint={kind === "entry" && form.inputUnit === "package"
              ? `Cada pacote adiciona ${formatQty(product?.packageQtyMilli ?? 0)} ${product?.unit ?? ""} ao stock.`
              : "Pode usar decimais, ex.: 1,5 kg."}
          >
            <Input id="stockQty" required autoFocus inputMode="decimal" value={form.qty} onChange={(event) => setForm({ ...form, qty: event.target.value })} />
          </Field>
          {kind === "entry" ? (
            <>
              <Field label={`Custo por ${form.inputUnit === "package" ? "pacote" : "unidade-base"} (MZN)`} htmlFor="stockCost">
                <MoneyInput id="stockCost" value={form.cost} onValueChange={(cost) => setForm({ ...form, cost })} />
              </Field>
              <Field label="Fornecedor" htmlFor="stockSupplier">
                <Select id="stockSupplier" value={form.supplierId} onChange={(event) => setForm({ ...form, supplierId: event.target.value })}>
                  <option value="">Sem fornecedor</option>
                  {suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>
                      {supplier.name}
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="Documento / factura" htmlFor="stockDoc">
                <Input id="stockDoc" value={form.documentRef} onChange={(event) => setForm({ ...form, documentRef: event.target.value })} />
              </Field>
              <Field label="Nota" htmlFor="stockNote">
                <Input id="stockNote" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
              </Field>
            </>
          ) : (
            <Field label="Motivo do ajuste *" htmlFor="stockReason" hint="Mínimo 3 caracteres. Fica registado na auditoria.">
              <Input id="stockReason" required value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="Ex.: quebra, contagem física…" />
            </Field>
          )}
          {error ? <Note tone="danger">{error}</Note> : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "A guardar…" : "Guardar"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
