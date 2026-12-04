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

  return (
    <section className="depot-picker mx-auto w-full max-w-2xl space-y-6 pb-8">
      <header className="depot-identity-card rounded-3xl border p-5 sm:p-6">
        <p className="depot-identity-eyebrow text-xs font-bold uppercase tracking-widest">
          Your workspace
        </p>
        <h1 className="mt-2 text-2xl font-extrabold sm:text-3xl">Choose your depot</h1>
        <p className="mt-1.5 text-sm leading-6 text-stone-600">
          Open a depot to continue where you left off.
        </p>
      </header>

      {!data?.length ? (
        <div className="rounded-2xl border border-dashed border-stone-300 p-5">
          <h2 className="font-bold">No depots linked yet</h2>
          <p className="mt-2 text-sm text-stone-600">
            {canCreate
              ? "Register your first depot to get started."
              : "Check that you signed in with the email on your depot invitation."}
          </p>
        </div>
      ) : (
        <section aria-labelledby="your-depots">
          <h2 id="your-depots" className="mb-2 px-1 text-sm font-semibold text-stone-700">
            Your depots
          </h2>
          <ul className="space-y-3" aria-label="Your verified business accounts">
            {data.map((business) => {
              const settingUp = business.business_status === "setup";
              return (
                <li key={business.business_id}>
                  <Link
                    href={`/businesses/${business.business_id}/${settingUp ? "drinks" : "sales"}`}
                    className="group flex min-h-20 items-center gap-3 rounded-2xl border border-stone-200 bg-white p-3.5 transition hover:border-emerald-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 sm:gap-4 sm:p-4"
                  >
                    <span className="depot-identity-icon flex size-11 shrink-0 items-center justify-center rounded-xl">
                      <CustomerIcon name="depot" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <strong className="block break-words text-base text-stone-950">
                        {business.business_name}
                      </strong>
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs leading-5">
                        <span className={settingUp ? "font-semibold text-amber-900" : "font-semibold text-emerald-800"}>
                          {settingUp ? "Setup in progress" : "Active depot"}
                        </span>
                        <span className="text-stone-600">Owner</span>
                      </span>
                    </span>
                    <CustomerIcon name="chevron" className="size-5 shrink-0 text-emerald-900" />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {canCreate && (
        <Link
          href="/businesses/new"
          className={`${data?.length ? "secondary" : "primary"} inline-flex min-h-12 w-full items-center justify-center sm:w-auto`}
        >
          Register a new depot
        </Link>
      )}
    </section>
  );
}
