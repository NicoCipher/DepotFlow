type StockRead<T> = { data: T; error: { code: string; message: string } | null };

export async function readPurchaseVisibleStock<T>(
  read: (includePurchaseOnly: boolean) => PromiseLike<StockRead<T>>,
  includePurchaseOnly: boolean,
): Promise<StockRead<T>> {
  const result = await read(includePurchaseOnly);
  // Rolling deploys and untouched databases still need their standard stock page.
  // Retry only when the exact new column is missing, not on access or other failures.
  if (includePurchaseOnly && result.error?.code === "42703" && /\bpurchase_only\b/i.test(result.error.message)) {
    return await read(false);
  }
  return result;
}
