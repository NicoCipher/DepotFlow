"use client";

import { SaleIcon } from "@/components/sale-icon";

type Props = {
  id: string;
  name: string;
  label?: string;
  detail?: string;
  expected: number;
  value: string;
  error?: string;
  onChange: (value: string) => void;
};

export function EmptyQuantityRow({
  id, name, label, detail, expected, value, error, onChange,
}: Props) {
  const parsed = /^\d+$/.test(value) ? Number(value) : NaN;
  const valid = Number.isSafeInteger(parsed) && parsed >= 0;
  const delta = valid ? expected - parsed : 0;
  // This row compares its own count. Only the matched sale below can say
  // what is owed, because other returned types can cover a shortage.
  const status = !valid
    ? "Enter a whole number"
    : delta > 0
      ? `${delta} fewer than expected`
      : delta < 0
        ? `${-delta} more than expected`
        : null;

  return (
    <div className="rounded-xl border border-stone-200 bg-white p-3 sm:px-4">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0 flex-[2]">
          <label htmlFor={id} className="block break-words text-sm font-bold text-stone-950">{label ?? name}</label>
          <p className="mt-1 text-xs text-stone-600">{detail && <>{detail} · </>}Expected {expected}</p>
        </div>
        <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-stone-50" role="group" aria-label={name + " returned quantity"}>
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100 disabled:opacity-40"
            aria-label={"One fewer " + name + " returned"}
            disabled={!valid || parsed === 0}
            onClick={() => onChange(String(parsed - 1))}
          ><SaleIcon name="minus" className="size-4" /></button>
          <input
            id={id}
            aria-label={name}
            className="!h-11 !w-14 min-w-0 !px-1 text-center text-lg font-bold tabular-nums"
            inputMode="numeric"
            pattern="[0-9]+"
            value={value}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? id + "-error" : status ? id + "-status" : undefined}
            onChange={(event) => onChange(event.target.value)}
          />
          <button
            type="button"
            className="flex h-11 w-11 items-center justify-center rounded-lg text-stone-700 hover:bg-stone-100 disabled:opacity-40"
            aria-label={"One more " + name + " returned"}
            disabled={!valid || parsed >= Number.MAX_SAFE_INTEGER}
            onClick={() => onChange(String(parsed + 1))}
          ><SaleIcon name="plus" className="size-4" /></button>
        </div>
      </div>
      {error
        ? <p id={id + "-error"} role="alert" className="mt-2 text-xs font-medium text-red-800">{error}</p>
        : status && <p id={id + "-status"} className="mt-1.5 text-xs font-medium text-stone-600">{status}</p>}
    </div>
  );
}
