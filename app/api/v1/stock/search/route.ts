import { handleStockSearch } from "@/lib/host/stock-service";

export async function GET(req: Request) {
  return handleStockSearch(req);
}
