export type IssuedCrateCapability = Readonly<{
  canRecord: boolean;
  canReadReceipt: boolean;
}>;

/** A capability is only UI availability. The signed writer still takes its
 * own current database lease. Fail closed when the RPC is absent or malformed. */
export function readIssuedCrateCapability(result: {
  data: unknown;
  error: unknown;
}): IssuedCrateCapability {
  const data=result?.data;
  const unavailable={canRecord:false,canReadReceipt:false};
  if(result?.error || !data || typeof data!=="object" || Array.isArray(data)) return unavailable;
  const {canRecord,canReadReceipt,writerContract}=data as Record<string,unknown>;
  if(typeof canReadReceipt!=="boolean" || typeof canRecord!=="boolean" ||
      (canRecord&&!canReadReceipt)) return unavailable;
  return {canRecord:canRecord&&writerContract==="owner-issued-legacy-v1",canReadReceipt};
}
