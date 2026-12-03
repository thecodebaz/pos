"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { ArrowDownUp, ArrowLeft, Plus } from "lucide-react";
import { useApp, errorMessage } from "@/lib/app-context";
import type { PagedResult, Product, StockMovement, Supplier } from "@/lib/db/protocol";
import { formatDateTime, formatMzn, formatQty, maputoDayFromInput } from "@/lib/format";
import { getDateRangePreset, type DateRange } from "@/lib/date-range";
import { Badge, EmptyState, LoadingPanel, PageHeader, Select, StatCard } from "@/components/shared";
import { DateRangeFilter } from "@/components/date-range-filter";
import { StockMovementDialog, type StockDialogKind } from "@/components/stock-movement-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { PaginationControls } from "@/components/pagination-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const HISTORY_PAGE_SIZE = 25;

const MOVEMENT_LABELS: Record<string, string> = {
  purchase_in: "Entrada",
  sale: "Venda",
  sale_void: "Anulação de venda",
  adjustment_in: "Ajuste (+)",
  adjustment_out: "Ajuste (−)",
};

const MOVEMENT_TYPES = [
  { value: "", label: "Todos os tipos" },
  { value: "purchase_in", label: "Entradas" },
  { value: "sale", label: "Vendas" },
  { value: "sale_void", label: "Anulações de venda" },
  { value: "adjustment_in", label: "Ajustes (+)" },
  { value: "adjustment_out", label: "Ajustes (−)" },
];

export function StockDetailScreen() {
  const { call, toast } = useApp();

  // O detalhe usa o hash (#id=...) em vez de query string para que o caminho
  // /stock/detalhe/ continue a ser a página estática precached e funcione offline.
  const [productId, setProductId] = useState("");
  const [hashReady, setHashReady] = useState(false);

  useEffect(() => {
    const readFromHash = () => {
      const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
      setProductId(params.get("id") ?? "");
      setHashReady(true);
    };
    const timer = window.setTimeout(readFromHash, 0);
    window.addEventListener("hashchange", readFromHash);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("hashchange", readFromHash);
    };
  }, []);

  const [product, setProduct] = useState<Product | null>(null);
  const [productLoading, setProductLoading] = useState(true);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [movementTotal, setMovementTotal] = useState(0);
  const [movementPage, setMovementPage] = useState(1);
  const [range, setRange] = useState<DateRange>(() => getDateRangePreset("thisMonth"));
  const [type, setType] = useState("");
  const [historyLoading, setHistoryLoading] = useState(true);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [dialog, setDialog] = useState<StockDialogKind | null>(null);

  const loadProduct = useCallback(async (showLoading = true) => {
    if (!productId) {
      setProduct(null);
      setProductLoading(false);
      return;
    }
    if (showLoading) setProductLoading(true);
    try {
      setProduct(await call<Product | null>("product.get", { id: productId }));
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setProductLoading(false);
    }
  }, [call, productId, toast]);

  useEffect(() => {
    if (!hashReady) return;
    const timer = window.setTimeout(() => void loadProduct(), 0);
    return () => window.clearTimeout(timer);
  }, [hashReady, loadProduct]);

  useEffect(() => {
    call<Supplier[]>("supplier.list")
      .then(setSuppliers)
      .catch(() => undefined);
  }, [call]);

  const loadMovements = useCallback(async () => {
    if (!productId || !product) {
      setMovements([]);
      setMovementTotal(0);
      setHistoryLoading(false);
      return;
    }
    setHistoryLoading(true);
    try {
      const result = await call<PagedResult<StockMovement>>("stock.history.page", {
        productId,
        page: movementPage,
        pageSize: HISTORY_PAGE_SIZE,
        from: maputoDayFromInput(range.from),
        to: maputoDayFromInput(range.to, true),
        type: type || undefined,
      });
      setMovements(result.items);
      setMovementTotal(result.total);
      setMovementPage(result.page);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setHistoryLoading(false);
    }
  }, [call, movementPage, product, productId, range.from, range.to, toast, type]);

  useEffect(() => {
    if (!hashReady) return;
    const timer = window.setTimeout(() => void loadMovements(), 0);
    return () => window.clearTimeout(timer);
  }, [hashReady, loadMovements]);

  async function handleSaved() {
    setDialog(null);
    setMovementPage(1);
    await loadProduct(false);
  }

  if (!hashReady || productLoading) return <LoadingPanel label="A carregar produto…" />;

  if (!productId) {
    return (
      <EmptyState
        title="Produto não especificado"
        description="Abra esta página a partir da lista de stock."
        action={<Link href="/stock/" className={buttonVariants({ variant: "outline" })}><ArrowLeft className="size-4" /> Voltar ao stock</Link>}
      />
    );
  }

  if (!product) {
    return (
      <EmptyState
        title="Produto não encontrado"
        description="O produto pode ter sido eliminado ou o endereço está incorrecto."
        action={<Link href="/stock/" className={buttonVariants({ variant: "outline" })}><ArrowLeft className="size-4" /> Voltar ao stock</Link>}
      />
    );
  }

  const low = product.lowStockThresholdMilli > 0 && product.stockOnHandMilli <= product.lowStockThresholdMilli;
  const out = product.stockOnHandMilli <= 0;
  const stockValueCents = Math.round((product.costCents * product.stockOnHandMilli) / 1000);
  const salePriceCents = product.sellByUnit
    ? product.priceCents
    : product.sellByPackage
      ? product.packagePriceCents
      : product.halfPackagePriceCents;
  const salePriceHint = [
    product.sellByUnit ? `Por ${product.unit}: ${formatMzn(product.priceCents)}` : null,
    product.sellByPackage ? `Pacote: ${formatMzn(product.packagePriceCents)}` : null,
    product.sellByHalfPackage ? `Meia: ${formatMzn(product.halfPackagePriceCents)}` : null,
  ].filter(Boolean).join(" · ");
  const movementPageCount = Math.max(1, Math.ceil(movementTotal / HISTORY_PAGE_SIZE));
  const currentMovementPage = Math.min(movementPage, movementPageCount);

  return (
    <div>
      <PageHeader
        title={product.name}
        description={[product.sku, product.color, product.categoryName].filter(Boolean).join(" · ")}
        actions={
          <>
            <Link href="/stock/" className={buttonVariants({ variant: "outline" })}>
              <ArrowLeft className="size-4" /> Voltar
            </Link>
            <Button variant="outline" onClick={() => setDialog("adjust")}>
              <ArrowDownUp className="size-4" /> Ajuste
            </Button>
            <Button onClick={() => setDialog("entry")}>
              <Plus className="size-4" /> Entrada
            </Button>
          </>
        }
      />

      <div className="mb-4 flex flex-wrap items-center gap-1.5">
        {out ? <Badge tone="danger">Sem stock</Badge> : low ? <Badge tone="warning">Stock baixo</Badge> : <Badge tone="success">Stock OK</Badge>}
        {!product.trackStock ? <Badge tone="neutral">Sem controlo de stock</Badge> : null}
        {!product.active ? <Badge tone="danger">Inactivo</Badge> : null}
        {product.barcodes.length > 0 ? <Badge tone="info">{product.barcodes.join(" · ")}</Badge> : null}
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Stock actual"
          value={<span className={out ? "text-red-600" : low ? "text-amber-600" : ""}>{formatQty(product.stockOnHandMilli)} {product.unit}</span>}
          hint={product.lowStockThresholdMilli > 0 ? `Mínimo ${formatQty(product.lowStockThresholdMilli)} ${product.unit}` : "Sem alerta definido"}
        />
        <StatCard label="Custo unitário" value={formatMzn(product.costCents)} hint={`Por ${product.unit}`} />
        <StatCard label="Valor em stock" value={formatMzn(stockValueCents)} hint="Custo actual × quantidade" />
        <StatCard
          label="Preço de venda"
          value={formatMzn(salePriceCents)}
          hint={salePriceHint || "—"}
        />
      </div>

      <div className="rounded-xl bg-card ring-1 ring-foreground/10">
        <div className="flex flex-col gap-2 border-b px-3 py-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-medium">Movimentos de stock</p>
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {historyLoading ? "A carregar…" : `${movementTotal} movimento(s) no período`}
            </p>
          </div>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Select value={type} onChange={(event) => { setType(event.target.value); setMovementPage(1); }} className="h-8 sm:w-48">
              {MOVEMENT_TYPES.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </Select>
            <DateRangeFilter
              value={range}
              onChange={(next) => { setRange(next); setMovementPage(1); }}
              className="sm:w-56"
            />
          </div>
        </div>

        {historyLoading ? (
          <LoadingPanel label="A carregar movimentos…" />
        ) : movementTotal === 0 ? (
          <EmptyState
            title="Sem movimentos"
            description="Ajuste o período ou registe uma entrada de stock para começar."
            action={<Button onClick={() => setDialog("entry")}><Plus className="size-4" /> Registar entrada</Button>}
          />
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Documento</TableHead>
                <TableHead className="text-right">Quantidade</TableHead>
                <TableHead className="text-right">Custo unit.</TableHead>
                <TableHead className="text-right">Saldo</TableHead>
                <TableHead>Fornecedor</TableHead>
                <TableHead>Motivo</TableHead>
                <TableHead>Utilizador</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {movements.map((movement) => (
                <TableRow key={movement.id}>
                  <TableCell className="whitespace-nowrap text-xs text-muted-foreground">{formatDateTime(movement.createdAt)}</TableCell>
                  <TableCell>
                    <Badge tone={movement.qtyMilli >= 0 ? "success" : "warning"}>
                      {MOVEMENT_LABELS[movement.type] ?? movement.type}
                    </Badge>
                  </TableCell>
                  <TableCell>
                    {movement.documentRef
                      ? <Badge tone="info">{movement.documentRef}</Badge>
                      : <span className="text-xs text-muted-foreground">—</span>}
                  </TableCell>
                  <TableCell className={"text-right tabular-nums " + (movement.qtyMilli < 0 ? "text-red-600" : "")}>
                    {movement.qtyMilli > 0 ? "+" : ""}
                    {formatQty(movement.qtyMilli)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums text-muted-foreground">
                    {movement.unitCostCents === null ? "—" : formatMzn(movement.unitCostCents)}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{formatQty(movement.balanceAfterMilli)}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{movement.supplierName ?? "—"}</TableCell>
                  <TableCell className="max-w-56 truncate text-xs text-muted-foreground" title={movement.reason ?? undefined}>
                    {movement.reason ?? "—"}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">{movement.userName ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="border-t p-3">
          <PaginationControls page={currentMovementPage} pageSize={HISTORY_PAGE_SIZE} total={movementTotal} itemLabel="movimentos" onPageChange={setMovementPage} />
        </div>
      </div>

      {dialog ? (
        <StockMovementDialog
          key={`${dialog}-${product.id}`}
          open
          kind={dialog}
          product={product}
          suppliers={suppliers}
          onClose={() => setDialog(null)}
          onSaved={handleSaved}
        />
      ) : null}
    </div>
  );
}
