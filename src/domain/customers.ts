import { isUuid } from "./ids.ts";
export type CustomerValues = {
  name: string;
  phone: string;
  business_name: string;
  address: string;
};
export type CustomerErrors = Partial<Record<keyof CustomerValues, string>>;
export type CustomerMatch = { id: string; name: string; phone: string | null; close?: true };
export type CustomerFormState = {
  values: CustomerValues;
  errors: CustomerErrors;
  message?: string;
  createdId?: string;
  possibleMatches?: CustomerMatch[];
  matchCheckMessage?: string;
};
export const emptyCustomer: CustomerValues = {
  name: "",
  phone: "",
  business_name: "",
  address: "",
};
export const isCustomerId = isUuid;

export function normalizePhone(value: string): string {
  const compact = value.replace(/[\s().-]/g, "");
  if (/^0\d{10}$/.test(compact)) return `+234${compact.slice(1)}`;
  if (/^234\d{10}$/.test(compact)) return `+${compact}`;
  return compact;
}
export function validateCustomer(values: CustomerValues, { phoneOptional = false } = {}) {
  const data = {
    name: values.name.trim().replace(/\s+/g, " "),
    phone: normalizePhone(values.phone),
    business_name: values.business_name.trim().replace(/\s+/g, " ") || null,
    address: values.address.trim() || null,
  };
  const errors: CustomerErrors = {};
  if (!data.name || data.name.length > 120)
    errors.name = "Enter a name of up to 120 characters.";
  if ((!(phoneOptional && values.phone.trim() === "") && !/^\+?\d{7,15}$/.test(data.phone)) || values.phone.length > 40)
    errors.phone = "Enter a valid phone number.";
  if ((data.business_name?.length ?? 0) > 160)
    errors.business_name = "Use up to 160 characters.";
  if ((data.address?.length ?? 0) > 500)
    errors.address = "Use up to 500 characters.";
  return { data, errors, valid: Object.keys(errors).length === 0 };
}

/** Quote PostgREST values and escape LIKE wildcards, including its '*' alias. */
function searchPattern(value: string) {
  const literal = value.replace(/[\\%_*]/g, "\\$&");
  return JSON.stringify(`%${literal}%`);
}
export function customerSearchFilter(query: string): string {
  const term = query.trim().replace(/\s+/g, " ").slice(0, 120);
  const normalized = normalizePhone(term);
  const phone = /^0\d+$/.test(normalized)
    ? `+234${normalized.slice(1)}`
    : normalized;
  const name = `name.ilike.${searchPattern(term)}`;
  return phone ? `${name},phone.ilike.${searchPattern(phone)}` : name;
}

/** Exact suggestions are advisory: two customers can share a name or number. */
export function possibleCustomerPhoneForms(phone: string): string[] {
  const normalized = normalizePhone(phone);
  if (!/^\+?\d{7,15}$/.test(normalized)) return [];
  if (/^\+234\d{10}$/.test(normalized)) return [normalized, normalized.slice(1), "0" + normalized.slice(4)];
  return normalized.startsWith("+") ? [normalized, normalized.slice(1)] : [normalized, "+" + normalized];
}
export function exactCustomerNameFilter(name: string): string {
  return "name.ilike." + JSON.stringify(name.replace(/[\\%_*]/g, "\\$&"));
}

/** A shortlist while typing, not a rule that prevents creating a customer. */
export function customerPhoneSearchPrefixes(input: string): string[] {
  const phone = normalizePhone(input);
  if (!/^\+?\d{5,15}$/.test(phone)) return [];
  const digits = phone.replace(/^\+/, "");
  if (/^234\d{4,10}$/.test(digits)) return ["+" + digits, digits, "0" + digits.slice(3)];
  if (/^0\d{4,10}$/.test(digits)) return [digits, "+234" + digits.slice(1), "234" + digits.slice(1)];
  return [digits, "+" + digits];
}

export function customerSuggestionFilter(name: string, phone: string): string {
  const term = name.trim().replace(/\s+/g, " ").slice(0, 120);
  const filters = term.length >= 2 ? [`name.ilike.${searchPattern(term)}`] : [];
  return filters.concat(customerPhoneSearchPrefixes(phone).map(prefix => `phone.ilike.${JSON.stringify(prefix + "%")}`)).join(",");
}

export function rankCustomerSuggestions(
  customers: readonly CustomerMatch[], { name, phone }: { name: string; phone: string },
): CustomerMatch[] {
  const term = name.trim().replace(/\s+/g, " ").toLowerCase();
  const phones = possibleCustomerPhoneForms(phone);
  const prefixes = customerPhoneSearchPrefixes(phone);
  return customers.flatMap(customer => {
    const label = customer.name.trim().replace(/\s+/g, " ").toLowerCase();
    const number = customer.phone ?? "";
    if ((term.length >= 2 && label === term) || phones.includes(number))
      return [{ customer, rank: phones.includes(number) ? 0 : 1 }];
    if ((term.length >= 2 && label.startsWith(term)) || (number && prefixes.some(prefix => number.startsWith(prefix))))
      return [{ customer: { ...customer, close: true as const }, rank: 2 }];
    if (term.length >= 2 && label.includes(term)) return [{ customer: { ...customer, close: true as const }, rank: 3 }];
    return [];
  }).sort((a,b) => a.rank - b.rank || a.customer.name.localeCompare(b.customer.name))
    .slice(0, 5).map(result => result.customer);
}

/** Crate and bottle obligations are independent counts, not a single quantity to split. */
export function sameCustomerDetails(
  a: ReturnType<typeof validateCustomer>["data"],
  b: ReturnType<typeof validateCustomer>["data"],
): boolean {
  return (
    a.name === b.name &&
    a.phone === b.phone &&
    a.business_name === b.business_name &&
    a.address === b.address
  );
}
