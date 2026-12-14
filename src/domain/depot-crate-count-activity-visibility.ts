export function countActivityEnabled(): boolean {
  return process.env.DEPOTFLOW_EMPTY_CRATE_COUNT_ACTIVITY==="1";
}
