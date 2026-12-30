"use client";
import { parseEmptySetSave, type SaveArgs } from "@/domain/owner-empty-set-submit";

export const unavailable = "#storage-unavailable";
const eventName = "depotflow-empty-set-storage";
export const subscribe = (callback: () => void) => {
  window.addEventListener("storage",callback);
  window.addEventListener(eventName,callback);
  return () => {
    window.removeEventListener("storage",callback);
    window.removeEventListener(eventName,callback);
  };
};
export const serverSnapshot = () => null;
export function read(key: string) {
  try { return window.localStorage.getItem(key); }
  catch { return unavailable; }
}
export function saved(value: string|null): SaveArgs|null {
  try { return value ? parseEmptySetSave(JSON.parse(value)) : null; }
  catch { return null; }
}
export function packingStorageKey(actor:string,businessId:string) { return `depotflow.pack-empties.v1.${actor}.${businessId}`; }
export function signalPackingSave() { window.dispatchEvent(new Event(eventName)); }
