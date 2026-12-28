"use client";

import { usePathname } from "next/navigation";
import { DepotMasthead } from "@/components/depot-masthead";
import type { ReactNode } from "react";

const widePages = new Set([
  "/", "/activity", "/records", "/customers", "/customers/archived", "/products",
  "/products/catalogue", "/sales", "/stock", "/empties", "/empty-crates",
]);

export function ShopPageFrame({ children, depot = false, depotBrand }: {
  children: ReactNode; depot?: boolean; depotBrand?: { homePath: string; name: string };
}) {
  const pathname = usePathname();
  const wide = depot || widePages.has(pathname);
  const sale = pathname === "/record-sale";
  const customerAccount = /^\/customers\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(pathname);
  return (
    <div className={`mx-auto w-full ${wide ? "max-w-6xl" : customerAccount ? "max-w-5xl" : sale ? "max-w-3xl" : "max-w-xl"}`}>
      {depotBrand && pathname !== depotBrand.homePath && (
        <header data-depot-page-brand="" className="mb-5 sm:hidden">
          <DepotMasthead name={depotBrand.name}/>
        </header>
      )}
      {children}
    </div>
  );
}
