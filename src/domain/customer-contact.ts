import { normalizePhone } from "./customers.ts";

export type DeviceContact = { name?: readonly string[]; tel?: readonly string[] };

export function readCustomerContact(contact?: DeviceContact) {
  if (!contact) return null;
  const name = contact.name?.map(value => value.trim()).find(Boolean) ?? "";
  const phones = [...new Set(contact.tel?.map(normalizePhone).filter(value => /^\+?\d{7,15}$/.test(value)))];
  return name || phones.length ? { name, phones } : null;
}
