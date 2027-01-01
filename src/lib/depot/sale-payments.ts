import { parseSalePayments } from "@/domain/depot-sale-payments";
import type { createClient } from "@/lib/supabase/server";

type Client = Awaited<ReturnType<typeof createClient>>;
type Args = Record<string, unknown>;
type Result = { data: unknown; error: { code: string; message: string } | null };

export function salePaymentRpc(client: Client, name: "read_depot_sale_payments" | "apply_depot_sale_payment", args: Args) {
  return (client.rpc.bind(client) as unknown as (name: string, args: Args) => Promise<Result>)(name, args);
}

export async function readSalePayments(client: Client, depot: string, sales: string[], day: string | null = null, offer: string | null = null) {
  const result = await salePaymentRpc(client, "read_depot_sale_payments",
    { p_depot: depot, p_sales: sales, p_day: day, p_offer: offer });
  const data = result.error ? null : parseSalePayments(result.data);
  return { data, failed: !data && result.error?.code !== "PGRST202" };
}
