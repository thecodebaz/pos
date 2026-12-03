import type { Metadata } from "next";
import { StockDetailScreen } from "@/components/stock-detail-screen";

export const metadata: Metadata = {
  title: "Detalhe de stock · POS",
};

export default function StockDetailPage() {
  return <StockDetailScreen />;
}
