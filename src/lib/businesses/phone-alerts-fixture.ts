import "server-only";
import { headers } from "next/headers";
import { isUuid } from "@/domain/ids";
import { createClient } from "@/lib/supabase/server";

const origin = "http://127.0.0.1:3000";
type DepotClient = Awaited<ReturnType<typeof createClient>>;
export type FixtureConsent = { enabled: boolean; revision: number };
type FixtureArgs = { p_business_id: string; p_binding: string };
type FixtureWriteArgs = FixtureArgs & { p_revision: number; p_enable: boolean };

export async function fixtureBinding(isMutation = false): Promise<string | null> {
  const binding = process.env.DEPOTFLOW_PHONE_ALERTS_FIXTURE_BINDING;
  if (process.env.NODE_ENV !== "development" ||
      process.env.GITHUB_ACTIONS !== "true" ||
      process.env.RUNNER_ENVIRONMENT !== "github-hosted" ||
      process.env.DEPOTFLOW_BUSINESS_E2E_LOCAL_ONLY !== "I_VERIFY_DISPOSABLE_LOOPBACK_ONLY" ||
      process.env.NEXT_PUBLIC_SUPABASE_URL !== "http://127.0.0.1:54321" ||
      process.env.NEXT_PUBLIC_SITE_URL !== origin ||
      !binding || !isUuid(binding)) return null;
  const requestHeaders = await headers();
  if (requestHeaders.get("host") !== "127.0.0.1:3000" ||
      (isMutation && requestHeaders.get("origin") !== origin)) return null;
  return binding;
}

function parseConsent(data: unknown): FixtureConsent | null {
  if (!data || typeof data !== "object" || !("enabled" in data) || !("revision" in data) ||
      typeof data.enabled !== "boolean" || typeof data.revision !== "number" ||
      !Number.isSafeInteger(data.revision) || data.revision < 0) return null;
  return { enabled: data.enabled, revision: data.revision };
}

type FixtureRpc = (name: "phone_fixture_get_consent" | "phone_fixture_set_consent",
  args: FixtureArgs | FixtureWriteArgs) => PromiseLike<{ data: unknown; error: unknown }>;

export async function readFixtureConsent(client: DepotClient, depot: string,
  binding: string): Promise<FixtureConsent | null> {
  const rpc = client.rpc.bind(client) as unknown as FixtureRpc;
  const { data, error } = await rpc("phone_fixture_get_consent", { p_business_id: depot, p_binding: binding });
  return error ? null : parseConsent(data);
}

export async function writeFixtureConsent(client: DepotClient, depot: string, binding: string,
  revision: number, enabled: boolean): Promise<FixtureConsent | null> {
  const rpc = client.rpc.bind(client) as unknown as FixtureRpc;
  const { data, error } = await rpc("phone_fixture_set_consent", {
    p_business_id: depot, p_binding: binding, p_revision: revision, p_enable: enabled,
  });
  return error ? null : parseConsent(data);
}
