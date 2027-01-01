"use client";

export function SaleReadRetry({ label }: { label: string }) {
  return <button type="button" className="secondary mt-2 min-h-11 w-full sm:w-auto"
    onClick={() => window.location.reload()}>{label}</button>;
}
