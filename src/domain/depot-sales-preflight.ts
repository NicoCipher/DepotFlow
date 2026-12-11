export type OriginalPilotAccess = "ready" | "paused" | "not_selected" | "unavailable";

type Reply = { data: unknown; error: { code: string } | null };

/** One read-only call, with a legacy path only for a missing API endpoint. */
export async function resolveOriginalSalesPreflight(
  enabled: boolean,
  preflight: () => PromiseLike<Reply>,
  legacy: () => Promise<OriginalPilotAccess>,
): Promise<OriginalPilotAccess> {
  if (!enabled) return legacy();
  let result: Reply;
  try {
    result = await preflight();
  } catch {
    return "unavailable";
  }
  if (result.error) {
    // Undefined SQL functions (42883) may be dependencies inside the RPC.
    // They are not evidence that the API endpoint itself is absent.
    return result.error.code === "PGRST202" ? legacy() : "unavailable";
  }
  if (result.data === "ready" || result.data === "paused" || result.data === "not_selected") {
    return result.data;
  }
  return "unavailable";
}
