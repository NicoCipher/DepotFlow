import Link from "next/link";
import { redirect } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";
import { createClient } from "@/lib/supabase/server";

/** Independent multi-business entry, deliberately outside the legacy shop
 * route group. This page may show only verified owner memberships returned
 * by the gated, security-definer listing function.
 */
export default async function ChooseBusinessPage() {
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/sign-in?next=%2Fbusinesses");

  const { data, error } = await supabase.rpc("list_my_businesses_for_setup");
  // Registration is independently gated. Absence of a grant is a normal
  // pre-release state, never a reason to show a misleading enabled button.
  const registration = error
    ? null
    : await supabase.rpc("can_register_business");
  const canCreate = !registration?.error && registration?.data === true;
  if (error) {
    return (
      <section className="mx-auto max-w-xl space-y-4">
        <p className="text-xs font-bold uppercase tracking-widest text-emerald-800">
          DepotFlow · Business accounts
        </p>
        <h1>Business setup is not available yet</h1>
        <p className="text-sm leading-6 text-stone-600">
          Your account is signed in, but multi-business onboarding has not
          been enabled. This does not change your existing shop or its records.
        </p>
        <Link href="/" className="quiet-link">Return to DepotFlow</Link>
      </section>
    );
  }

  const depots = data ?? [];
  const hasMultipleDepots = depots.length > 1;

  return (
    <section className={`depot-picker mx-auto w-full space-y-4 pb-8 pt-6 sm:pt-12 ${hasMultipleDepots ? "max-w-5xl" : "max-w-3xl"}`}>
      <h1 className="depot-picker-heading flex items-center gap-2 px-1 text-xs font-bold uppercase tracking-widest">
        Choose your depot
      </h1>

      {!depots.length ? (
        <div className="rounded-2xl border border-dashed border-stone-300 p-5">
          <h2 className="font-bold">No depots linked yet</h2>
          <p className="mt-2 text-sm text-stone-600">
            {canCreate
              ? "Register your first depot to get started."
              : "Check that you signed in with the email on your depot invitation."}
          </p>
        </div>
      ) : (
        <ul
          className={`grid gap-3 ${hasMultipleDepots ? "md:grid-cols-2 md:gap-4" : ""}`}
          aria-label="Your verified business accounts"
        >
          {depots.map((business) => {
            const settingUp = business.business_status === "setup";
            return (
              <li className="min-w-0" key={business.business_id}>
                <Link
                  href={`/businesses/${business.business_id}/${settingUp ? "drinks" : "sales"}`}
                  className={`depot-focus-card grid h-full min-w-0 gap-5 rounded-3xl border p-5 sm:p-7 ${hasMultipleDepots ? "grid-rows-[1fr_auto]" : "sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end"}`}
                >
                  <div className="min-w-0 space-y-3.5">
                    <span className="depot-focus-icon grid size-13 place-items-center rounded-2xl">
                      <CustomerIcon name="depot" className="size-6" />
                    </span>
                    <h2 className={`[overflow-wrap:anywhere] font-extrabold leading-[1.06] tracking-tight ${hasMultipleDepots ? "text-2xl" : "text-[clamp(2rem,6vw,3.25rem)]"}`}>
                      {business.business_name}
                    </h2>
                    <span className="block text-xs leading-6 text-stone-600">
                      <span className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 font-semibold ${settingUp ? "bg-amber-50 text-amber-900" : "bg-emerald-50 text-emerald-800"}`}>
                        <span aria-hidden="true" className="size-1.5 rounded-full border border-current" />
                        {settingUp ? "Setup in progress" : "Active depot"}
                      </span>{" · Owner"}
                    </span>
                  </div>
                  <span className={`depot-focus-action flex min-h-12 items-center justify-between gap-4 rounded-xl px-4 text-sm font-bold ${hasMultipleDepots ? "" : "sm:w-48"}`}>
                    {settingUp ? "Continue setup" : "Open depot"}
                    <CustomerIcon name="arrow" className="size-4 shrink-0" />
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
      {canCreate && (
        <Link
          href="/businesses/new"
          className={`${depots.length ? "secondary" : "primary"} inline-flex min-h-12 w-full items-center justify-center sm:w-auto`}
        >
          Register a new depot
        </Link>
      )}
    </section>
  );
}
