/** Do not route fixture writes to hosted projects, even if a flag is present. */
export const CRATE_COUNT_FIXTURE_BUSINESS = "a7300000-0000-4000-9000-000000000001";

export function canRunCrateCountRehearsal(config: {
  ci: unknown; loopback: unknown; supabaseUrl: unknown; enabled: unknown; businessId: unknown;
}): boolean {
  return config.ci === "true" && config.loopback === "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" &&
    config.enabled === "I_VERIFY_SYNTHETIC_CRATE_COUNT_ONLY" &&
    config.supabaseUrl === "http://127.0.0.1:54321" && config.businessId === CRATE_COUNT_FIXTURE_BUSINESS;
}
