"use client";

import { useEffect, useState } from "react";
import { customerPhoneSearchPrefixes, rankCustomerSuggestions, type CustomerMatch } from "@/domain/customers";

type Lookup = (form: FormData) => Promise<{ possibleMatches?: CustomerMatch[] }>;

/** Read-only suggestions: wait for a typing pause and discard stale responses. */
export function useCustomerMatchSuggestions(
  nameInput: string, phoneInput: string, enabled: boolean, lookup: Lookup,
  knownCustomers?: readonly CustomerMatch[],
) {
  const name = nameInput.trim().replace(/\s+/g, " ");
  const phone = customerPhoneSearchPrefixes(phoneInput)[0] ?? "";
  const key = JSON.stringify([name, phone]);
  const [result, setResult] = useState<{ key: string; matches?: CustomerMatch[] }>();
  useEffect(() => {
    if (!enabled || (name.length < 2 && !phone)) return;
    let current = true;
    const timer = window.setTimeout(() => {
      const form = new FormData();
      form.set("customer_intent", "check");
      form.set("name", name.length >= 2 ? name : "");
      form.set("phone", phone);
      void lookup(form).then(response => {
        if (current) setResult({ key, matches: response.possibleMatches });
      }).catch(() => {
        if (current) setResult({ key });
      });
    }, 180);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [enabled, key, lookup, name, phone]);
  const eligible = enabled && (name.length >= 2 || !!phone);
  return {
    checking: eligible && result?.key !== key,
    suggestions: !eligible ? undefined : result?.key === key ? result.matches :
      knownCustomers?.length ? rankCustomerSuggestions(knownCustomers, { name, phone })
        .map(customer => ({ ...customer, close: true as const })) : undefined,
  };
}
