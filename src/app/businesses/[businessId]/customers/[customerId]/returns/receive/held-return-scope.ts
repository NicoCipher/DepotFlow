import "server-only";
import { isUuid } from "@/domain/ids";

export function pausedReturnCheckEnabled(businessId: string): boolean {
  const pilot = process.env.DEPOTFLOW_PAUSED_RETURN_CHECK_DEPOT;
  return typeof pilot === "string" && isUuid(pilot) && pilot === businessId;
}
