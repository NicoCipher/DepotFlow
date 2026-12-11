"use client";

import Link from "next/link";
import { useEffect } from "react";
import { mayWarmSalesCode } from "@/domain/sales-code-warmup";
import { usePathname } from "next/navigation";
import { signOut } from "@/app/sign-in/actions";
import { ThemeSelect } from "@/components/theme-select";

const sections = [
  { href: "/", label: "Home" },
  { href: "/record-sale", label: "Record Sale" },
  { href: "/records", label: "Records" },
  { href: "/customers", label: "Customers" },
  { href: "/stock", label: "Stock" },
] as const;

type MoreLink = { href: string | null; label: string };
type MoreGroup = { label: string; links: MoreLink[] };

const moreGroups: MoreGroup[] = [
  {
    label: "Daily work",
    links: [
      { href: "/activity", label: "Activity" },
      { href: "/sales", label: "Sales" },
      { href: "/empties", label: "Empties" },
    ],
  },
  {
    label: "Stock & drinks",
    links: [
      { href: "/products", label: "Drinks" },
      { href: "/empty-crates", label: "Empty crates" },
    ],
  },
  {
    label: "Setup",
    links: [
      { href: "/business", label: "Business details" },
      { href: "/crate-types", label: "Crate types" },
      { href: "/empties-rules", label: "Empties rules" },
    ],
  },
];

function NavigationIcon({
  kind,
}: {
  kind: "Home" | "Record Sale" | "Records" | "Customers" | "Stock" | "More";
}) {
  const paths = {
    Home: (
      <>
        <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10Z" />
        <path d="M9 21v-7h6v7" />
      </>
    ),
    "Record Sale": (
      <>
        <path d="M4 4h16v16H4z" />
        <path d="M8 9h8M8 13h8M8 17h4" />
      </>
    ),
    Records: (
      <>
        <rect x="6" y="3" width="14" height="18" rx="2" />
        <path d="M9 8h8M9 12h8M9 16h5M3 7v11" />
      </>
    ),
    Customers: (
      <>
        <circle cx="9" cy="8" r="3" />
        <path d="M3 20v-2a6 6 0 0 1 12 0v2M17 6a3 3 0 0 1 0 6M18 15a5 5 0 0 1 3 5" />
      </>
    ),
    Stock: (
      <>
        <path d="m3 7 9-4 9 4v10l-9 4-9-4V7Z" />
        <path d="m3 7 9 4 9-4M12 11v10" />
      </>
    ),
    More: (
      <>
        <circle cx="5" cy="12" r="1" />
        <circle cx="12" cy="12" r="1" />
        <circle cx="19" cy="12" r="1" />
      </>
    ),
  };
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {paths[kind]}
    </svg>
  );
}

let warmingSalesCode: Promise<unknown> | undefined;

function importSalesCode() {
  if (!warmingSalesCode) {
    warmingSalesCode = import("@/components/sale-builder").catch(() => {
      warmingSalesCode = undefined;
    });
  }
}

function useSalesCodeOnActivation(salesPath?: string) {
  useEffect(() => {
    if (!salesPath) return;
    const onClick = (event: MouseEvent) => {
      if (!event.isTrusted || event.defaultPrevented || event.button !== 0 ||
        event.metaKey || event.ctrlKey || event.shiftKey || event.altKey ||
        !window.matchMedia("(max-width: 639px)").matches) return;
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(anchor instanceof HTMLAnchorElement) || anchor.hasAttribute("download") ||
        (anchor.target && anchor.target !== "_self") || anchor.origin !== location.origin ||
        anchor.pathname !== salesPath || anchor.search || anchor.hash) return;

      // Start only when the user actually opens Sales. Never read private data
      // or interfere with navigation; run the page request and asset fetch together.
      performance.mark("depotflow-sales-code-activation");
      importSalesCode();
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [salesPath]);
}

function useOptionalSalesCodeWarmup(allowed: boolean) {
  useEffect(() => {
    if (!allowed || !("requestIdleCallback" in window)) return;
    const qualifies = () => mayWarmSalesCode({
      allowed, visible: document.visibilityState === "visible",
      mobile: window.matchMedia("(max-width: 639px)").matches,
      connection: (navigator as Navigator & {connection?: {saveData?: boolean; effectiveType?: string; downlink?: number}}).connection,
    });
    if (!qualifies()) return;
    let idle: number | undefined;
    const timer = window.setTimeout(() => {
      idle = window.requestIdleCallback(() => {
        if (qualifies()) importSalesCode();
      });
    }, 550);
    return () => {
      window.clearTimeout(timer);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, [allowed]);
}

export function ShopNavigation({ depot }: {
  depot?: { base: string; canSell: boolean; canViewReturns: boolean; warmSalesCode?: boolean; startSalesCodeOnClick?: boolean };
} = {}) {
  const pathname = usePathname();
  const root = depot?.base ?? "/";
  useOptionalSalesCodeWarmup(Boolean(depot?.warmSalesCode && depot.canSell && pathname === depot.base));
  useSalesCodeOnActivation(depot?.startSalesCodeOnClick && depot.canSell && pathname === root ? depot.base + "/sales" : undefined);
  const primary = sections.map(item => ({ ...item, href: depot ? ({
    Home: depot.base, "Record Sale": depot.canSell ? depot.base + "/sales" : null,
    Records: depot.base + "/records", Customers: depot.base + "/customers", Stock: depot.base + "/stock",
  })[item.label] : item.href }));
  const groups = depot ? moreGroups.map(group => ({ ...group, links: group.links.map(item => ({
    ...item,
    href: item.label === "Empties" && depot.canViewReturns ? depot.base + "/customers?task=returns" : null,
  })) })) : moreGroups;
  const active = (href: string | null) => !!href && !href.includes("?") &&
    (href === root ? pathname === root
      : pathname === href || pathname.startsWith(`${href}/`) || (!depot && href === "/records" && pathname.startsWith("/receipts/")));
  const moreLinks = groups.flatMap(group => group.links);
  const moreActive = moreLinks.some(({ href }) => active(href));

  return (
    <>
      <nav
        aria-label="Shop"
        className="mb-5 hidden border-b border-stone-200 pb-2 sm:block"
      >
        <div className="-mx-1 flex gap-1 overflow-x-auto pb-1">
          {primary.map(({ href, label }) => {
            const style = "flex min-h-11 shrink-0 items-center rounded-lg px-3 text-sm font-semibold no-underline";
            return href ? <Link key={label} href={href} aria-current={active(href) ? "page" : undefined}
              className={`${style} ${active(href) ? "bg-emerald-900 text-white" : "text-emerald-950"}`}>{label}</Link>
              : <span key={label} role="link" aria-disabled="true" title="Sales aren’t available for this depot yet." className={`${style} cursor-not-allowed text-stone-500`}>{label}</span>;
          })}
        </div>
        <details key={pathname} open={moreActive}>
          <summary className="inline-flex min-h-11 cursor-pointer items-center text-sm font-medium text-emerald-900">
            More
          </summary>
          <div className="grid gap-5 border-t border-stone-200 pb-3 pt-4 md:grid-cols-3">
            <section aria-label="Appearance" className="border-b border-stone-200 pb-4 md:col-span-3">
              <ThemeSelect />
            </section>
            {groups.map((group) => (
              <section key={group.label}>
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-stone-500">
                  {group.label}
                </p>
                <div className="grid">
                  {group.links.map(({ href, label }) => href ? <Link key={label}
                    className={`depot-flow-control no-underline ${active(href) ? "font-semibold text-emerald-950" : ""}`}
                    href={href} aria-current={active(href) ? "page" : undefined}>{label}</Link> :
                    <span key={label} role="link" aria-disabled="true" className="min-h-11 px-3 py-2 text-stone-500">{label}</span>)}
                </div>
              </section>
            ))}
            <form action={signOut} className="md:col-span-3">
              <button className="quiet-link text-stone-700">Sign out</button>
            </form>
          </div>
        </details>
      </nav>

      <nav
        aria-label="Mobile shop"
        className="fixed inset-x-0 bottom-0 z-40 border-t border-stone-200 bg-white shadow-[0_-4px_24px_rgba(0,0,0,0.08)] sm:hidden"
      >
        <div className="mx-auto flex max-w-xl items-stretch justify-around px-1 pb-[env(safe-area-inset-bottom)]">
          {primary.map(({ href, label }) => {
            const style = "flex min-h-16 min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-0.5 text-center text-[11px] font-semibold leading-tight no-underline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-700";
            const isActive = active(href);
            const content = <>
              <span className={`flex h-8 w-10 items-center justify-center rounded-full ${isActive ? "bg-emerald-100" : ""}`}>
                <NavigationIcon kind={label}/>
              </span>
              <span>{label === "Record Sale" ? "Sale" : label}</span>
            </>;
            return href ? <Link key={label} href={href} aria-current={isActive ? "page" : undefined}
              className={`${style} ${isActive ? "text-emerald-900" : "text-stone-600"}`}>{content}</Link>
              : <span key={label} role="link" aria-disabled="true" title="Sales aren’t available for this depot yet."
                className={`${style} cursor-not-allowed text-stone-500`}>{content}</span>;
          })}
          <details
            key={pathname}
            className="group relative flex min-w-0 flex-1"
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.currentTarget.open = false;
                event.currentTarget.querySelector("summary")?.focus();
              }
            }}
          >
            <summary
              className={`flex min-h-16 w-full cursor-pointer list-none flex-col items-center justify-center gap-1 rounded-xl px-1 text-center text-[11px] font-semibold leading-tight focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-emerald-700 [&::-webkit-details-marker]:hidden ${moreActive ? "text-emerald-900" : "text-stone-600"}`}
              aria-label="More shop pages"
            >
              <span
                className={`flex h-8 w-10 items-center justify-center rounded-full ${moreActive ? "bg-emerald-100" : ""}`}
              >
                <NavigationIcon kind="More" />
              </span>
              <span>More</span>
            </summary>
            <div className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] mx-auto max-h-[72dvh] max-w-[24rem] overflow-y-auto overscroll-contain rounded-xl border border-stone-200 bg-white p-3 shadow-xl">
              <section aria-label="Appearance" className="border-b border-stone-200 px-2 pb-3 pt-1">
                <ThemeSelect />
              </section>
              {groups.map((group) => (
                <section key={group.label} className="mb-3 last:mb-0">
                  <p className="px-2 pb-1 pt-1 text-xs font-semibold uppercase tracking-wide text-stone-500">
                    {group.label}
                  </p>
                  {group.links.map(({ href, label }) => href ? <Link key={label} href={href}
                    aria-current={active(href) ? "page" : undefined}
                    className={`block min-h-12 rounded-lg px-3 py-3 font-medium no-underline ${active(href) ? "bg-emerald-50 text-emerald-900" : "text-stone-800"}`}>{label}</Link> :
                    <span key={label} role="link" aria-disabled="true" className="block min-h-12 px-3 py-3 text-stone-500">{label}</span>)}
                </section>
              ))}
              <form action={signOut} className="border-t border-stone-200 pt-2">
                <button className="w-full rounded-lg px-3 py-3 text-left text-stone-700">
                  Sign out
                </button>
              </form>
            </div>
          </details>
        </div>
      </nav>
    </>
  );
}
