"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, ArrowDownUp, FileSpreadsheet, History, Plus, Search, Warehouse, X } from "lucide-react";
import { useApp, errorMessage } from "@/lib/app-context";
import type { Category, PagedResult, Product, StockSummary, Supplier } from "@/lib/db/protocol";
import { parseStockImportWorkbook, STOCK_IMPORT_DRAFT_KEY } from "@/lib/stock-import";
import { formatMzn, formatQty } from "@/lib/format";
import { Badge, EmptyState, LoadingPanel, PageHeader, Select, StatCard } from "@/components/shared";
import { StockMovementDialog, type StockDialogKind } from "@/components/stock-movement-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PaginationControls } from "@/components/pagination-controls";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const PAGE_SIZE = 20;
const EMPTY_SUMMARY: StockSummary = { productCount: 0, lowStockCount: 0, stockValueCents: 0 };

export function StockScreen() {
  const { session, call, toast } = useApp();
  const router = useRouter();
  const importFileRef = useRef<HTMLInputElement>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [summary, setSummary] = useState<StockSummary>(EMPTY_SUMMARY);
  const [categories, setCategories] = useState<Category[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [query, setQuery] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [importingFile, setImportingFile] = useState(false);
  const [selected, setSelected] = useState<Product | null>(null);
  const [dialog, setDialog] = useState<StockDialogKind | null>(null);

  const canImport = session?.user.role === "owner" || session?.user.role === "manager";
  const hasFilters = Boolean(query.trim()) || Boolean(categoryId) || lowOnly;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [productResult, summaryResult] = await Promise.all([
        call<PagedResult<Product>>("product.page", {
          activeOnly: true,
          trackStockOnly: true,
          lowStockOnly: lowOnly,
          query,
          categoryId: categoryId || null,
          page,
          pageSize: PAGE_SIZE,
        }),
        call<StockSummary>("stock.summary", {
          lowStockOnly: lowOnly,
          query,
          categoryId: categoryId || null,
        }),
      ]);
      setProducts(productResult.items);
      setTotal(productResult.total);
      if (productResult.page !== page) setPage(productResult.page);
      setSummary(summaryResult);
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setLoading(false);
    }
  }, [call, categoryId, lowOnly, page, query, toast]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), query ? 200 : 0);
    return () => window.clearTimeout(timer);
  }, [load, query]);

  useEffect(() => {
    call<Category[]>("category.list")
      .then(setCategories)
      .catch((err: unknown) => toast(errorMessage(err), "error"));
    call<Supplier[]>("supplier.list")
      .then(setSuppliers)
      .catch(() => undefined);
  }, [call, toast]);

  async function processStockWorkbook(file: File) {
    setImportingFile(true);
    try {
      const draft = await parseStockImportWorkbook(file);
      sessionStorage.setItem(STOCK_IMPORT_DRAFT_KEY, JSON.stringify(draft));
      router.push("/stock/import/");
    } catch (err) {
      toast(errorMessage(err), "error");
    } finally {
      setImportingFile(false);
    }
  }

  function clearFilters() {
    setQuery("");
    setCategoryId("");
    setLowOnly(false);
    setPage(1);
  }

  function openDialog(kind: StockDialogKind, product: Product) {
    setSelected(product);
    setDialog(kind);
  }

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);

  if (loading && products.length === 0) return <LoadingPanel label="A carregar stock…" />;

  return (
    <div>
      <PageHeader
        title="Stock"
        description="Todos os produtos com controlo de stock, quantidades, custos e valor em armazém. As vendas e anulações actualizam o stock automaticamente."
        actions={
          <>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(event) => { setQuery(event.target.value); setPage(1); }}
                placeholder="Nome, SKU, cor, código…"
                className="pl-8 sm:w-64"
              />
            </div>
            <Select
              value={categoryId}
              onChange={(event) => { setCategoryId(event.target.value); setPage(1); }}
              className="h-8 w-auto min-w-[160px]"
            >
              <option value="">Todas as categorias</option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </Select>
            <Button
              variant={lowOnly ? "default" : "outline"}
              onClick={() => { setLowOnly((current) => !current); setPage(1); }}
              aria-pressed={lowOnly}
            >
              <AlertTriangle className="size-4" /> Stock baixo
              {summary.lowStockCount > 0 ? ` (${summary.lowStockCount})` : ""}
            </Button>
            {hasFilters ? (
              <Button variant="ghost" onClick={clearFilters}>
                <X className="size-4" /> Limpar
              </Button>
            ) : null}
            {canImport ? (
              <>
                <input
                  ref={importFileRef}
                  type="file"
                  accept=".xlsx,.xls"
                  className="hidden"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    event.target.value = "";
                    if (file) void processStockWorkbook(file);
                  }}
                />
                <Button variant="outline" onClick={() => importFileRef.current?.click()} disabled={importingFile}>
                  <FileSpreadsheet className="size-4" /> {importingFile ? "A processar…" : "Importar Excel"}
                </Button>
              </>
            ) : null}
          </>
        }
      />

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <StatCard label="Produtos controlados" value={summary.productCount} hint="Produtos activos com controlo de stock" />
        <StatCard
          label="Stock baixo"
          value={<span className={summary.lowStockCount > 0 ? "text-amber-600" : ""}>{summary.lowStockCount}</span>}
          hint="No limite ou abaixo do mínimo definido"
        />
        <StatCard label="Valor em stock" value={formatMzn(summary.stockValueCents)} hint="Calculado ao custo actual" />
      </div>

      <p className="mb-2 text-xs text-muted-foreground" aria-live="polite">
        {loading ? "A actualizar…" : `${total} produto(s)`}
        {hasFilters ? " · filtros activos" : ""}
      </p>

      {products.length === 0 ? (
        hasFilters ? (
          <EmptyState
            title="Sem resultados"
            description="Nenhum produto corresponde aos filtros selecionados."
            action={<Button variant="outline" onClick={clearFilters}>Limpar filtros</Button>}
          />
        ) : (
          <EmptyState
            title="Sem produtos com controlo de stock"
            description="Active o controlo de stock nos produtos do catálogo ou importe um Excel de stock."
            action={(
              <div className="flex flex-wrap justify-center gap-2">
                <Button onClick={() => router.push("/produtos/")}>
                  <Warehouse className="size-4" /> Abrir catálogo
                </Button>
                {canImport ? (
                  <Button variant="outline" onClick={() => importFileRef.current?.click()}>
                    <FileSpreadsheet className="size-4" /> Importar Excel
                  </Button>
                ) : null}
              </div>
            )}
          />
        )
      ) : (
        <>
          <div className="rounded-xl bg-card ring-1 ring-foreground/10">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Produto</TableHead>
                  <TableHead>Categoria</TableHead>
                  <TableHead className="text-right">Stock actual</TableHead>
                  <TableHead className="text-right">Mínimo</TableHead>
                  <TableHead className="text-right">Custo</TableHead>
                  <TableHead className="text-right">Valor em stock</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead className="w-28 text-right">Acções</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {products.map((product) => {
                  const low = product.lowStockThresholdMilli > 0 && product.stockOnHandMilli <= product.lowStockThresholdMilli;
                  const out = product.stockOnHandMilli <= 0;
                  const valueCents = Math.round((product.costCents * product.stockOnHandMilli) / 1000);
                  return (
                    <TableRow key={product.id}>
                      <TableCell>
                        <p className="font-medium">{product.name}</p>
                        <p className="text-xs text-muted-foreground">
                          {[product.sku, product.color].filter(Boolean).join(" · ") || "—"}
                        </p>
                      </TableCell>
                      <TableCell className="text-muted-foreground">{product.categoryName ?? "—"}</TableCell>
                      <TableCell className={"text-right tabular-nums " + (out ? "font-medium text-red-600" : low ? "font-medium text-amber-600" : "")}>
                        {formatQty(product.stockOnHandMilli)} {product.unit}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {product.lowStockThresholdMilli > 0 ? `${formatQty(product.lowStockThresholdMilli)} ${product.unit}` : "—"}
                      </TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">{formatMzn(product.costCents)}</TableCell>
                      <TableCell className="text-right tabular-nums">{formatMzn(valueCents)}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {out ? <Badge tone="danger">Sem stock</Badge> : low ? <Badge tone="warning">Stock baixo</Badge> : <Badge tone="success">OK</Badge>}
                          {!product.active ? <Badge tone="danger">Inactivo</Badge> : null}
                        </div>
                      </TableCell>
                      <TableCell>
                        <div className="flex justify-end gap-1">
                          <Link
                            href={`/stock/detalhe/#id=${encodeURIComponent(product.id)}`}
                            className={buttonVariants({ variant: "ghost", size: "icon-sm" })}
                            aria-label={`Ver movimentos de ${product.name}`}
                            title="Ver movimentos"
                          >
                            <History className="size-3.5" />
                          </Link>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Registar entrada de ${product.name}`}
                            title="Entrada de stock"
                            onClick={() => openDialog("entry", product)}
                          >
                            <Plus className="size-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Ajustar stock de ${product.name}`}
                            title="Ajuste de stock"
                            onClick={() => openDialog("adjust", product)}
                          >
                            <ArrowDownUp className="size-3.5" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
          <div className="mt-3">
            <PaginationControls page={currentPage} pageSize={PAGE_SIZE} total={total} itemLabel="produtos" onPageChange={setPage} />
          </div>
        </>
      )}

      {dialog && selected ? (
        <StockMovementDialog
          key={`${dialog}-${selected.id}`}
          open
          kind={dialog}
          product={selected}
          suppliers={suppliers}
          onClose={() => setDialog(null)}
          onSaved={async () => {
            setDialog(null);
            await load();
          }}
        />
      ) : null}
    </div>
  );
}
