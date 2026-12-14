"use client";

import { useActionState } from "react";
import type { FixtureConsent } from "@/lib/businesses/phone-alerts-fixture";
import { savePhoneAlertsFixture } from "./phone-alerts-fixture-action";

export function PhoneAlertsFixtureControl({ businessId, initial }: { businessId: string; initial: FixtureConsent }) {
  const [state, action, pending] = useActionState(savePhoneAlertsFixture.bind(null, businessId), initial);
  return (
    <section aria-label="Phone alerts rehearsal" className="mx-auto max-w-5xl px-5 py-3">
      <h2 className="font-bold">Phone alerts rehearsal</h2>
      <p>Test controls only. No phone notifications are sent.</p>
      {state ? <form action={action}>
        <input type="hidden" name="revision" value={state.revision} />
        <input type="hidden" name="enabled" value={state.enabled ? "no" : "yes"} />
        <button className="depot-flow-control" type="submit" disabled={pending}>
          {state.enabled ? "Turn off test alerts" : "Enable test alerts"}
        </button>
      </form> : <p role="alert">Could not confirm the change. Reload to check.</p>}
    </section>
  );
}
