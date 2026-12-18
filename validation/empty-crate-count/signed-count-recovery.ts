/** Read-only action contract for the isolated crate-count recovery candidate. */
import { isUuid } from "../../src/domain/ids.ts";

type SignedRead = {
  userId: () => Promise<string | null>;
  readOwnerReceipt: (businessId: string, requestId: string) => Promise<unknown>;
};

export async function checkSignedCountReceipt(
  input: { businessId: string; ownerId: string; requestId: string },
  access: SignedRead,
): Promise<unknown> {
  if (!input||typeof input.businessId!=="string"||!isUuid(input.businessId)||
      typeof input.ownerId!=="string"||!isUuid(input.ownerId)||
      typeof input.requestId!=="string"||!isUuid(input.requestId)) return {status:"unavailable"};
  try {
    const user=await access.userId();
    if (user!==input.ownerId) return {status:"sign_in"};
    // The signed RPC checks active owner/depot again and only shows the
    // authenticated actor's exact receipt, independent of the write gate.
    return await access.readOwnerReceipt(input.businessId,input.requestId);
  }catch{return {status:"unavailable"};}
}
