"use client";

import { useEffect, useRef, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";

const searchDelay = 320;

export function RecordsSearchForm({path,query,fields}:{
  path:string;
  query:string;
  fields:Record<string,string>;
}) {
  const router = useRouter();
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
  const requested = useRef<string | null>(null);
  const [pending, startTransition] = useTransition();
  const filters = new URLSearchParams(fields).toString();

  function cancelTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => {
    function restoreHistory() {
      cancelTimer();
      requested.current = null;
      if (field.current) field.current.value = new URLSearchParams(window.location.search).get("q") ?? "";
    }
    window.addEventListener("popstate", restoreHistory);
    return () => {
      cancelTimer();
      requested.current = null;
      window.removeEventListener("popstate", restoreHistory);
    };
  }, [path, filters]);

  useEffect(() => {
    if (requested.current === query) requested.current = null;
    // Keep newer text and the caret in place if an earlier search returns
    // while the user is still typing. Link-driven changes sync when blurred.
    if (field.current && document.activeElement !== field.current && timer.current === null) {
      field.current.value = query;
      requested.current = null;
    }
  }, [query]);

  function find(value: string, force = false) {
    const nextQuery = value.trim().slice(0, 120);
    if (!force && (requested.current === nextQuery || (requested.current === null && nextQuery === query))) return;
    const next = new URLSearchParams(filters);
    if (nextQuery) next.set("q", nextQuery);
    // Search starts at the first page because the pagination state is not copied.
    requested.current = nextQuery;
    const search = next.toString();
    startTransition(() => router.replace(search ? `${path}?${search}` : path, { scroll: false }));
  }

  function schedule(value: string) {
    cancelTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      find(value);
    }, searchDelay);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing.current) return;
    cancelTimer();
    find(field.current?.value ?? "", true);
  }

  return <>
    <form action={path} method="get" onSubmit={submit} aria-busy={pending} role="search" aria-label="Search saved records" className="group/record-search flex min-w-0 flex-1 items-center rounded-xl border border-[var(--rule)] bg-[var(--surface)] focus-within:border-emerald-600">
      <label htmlFor="records-search" className="sr-only">Search customer or receipt</label>
      <input ref={field} id="records-search" name="q" type="search" maxLength={120} defaultValue={query}
        enterKeyHint="search" placeholder="Search" autoComplete="off"
        onChange={event=>{ if (!composing.current) schedule(event.currentTarget.value); }}
        onCompositionStart={()=>{ composing.current = true; cancelTimer(); }}
        onCompositionEnd={event=>{ composing.current = false; schedule(event.currentTarget.value); }}
        className="!min-h-[42px] min-w-0 flex-1 !rounded-l-xl !rounded-r-none !border-0 !bg-transparent !py-0 !pl-2 !pr-0 !text-base !shadow-none sm:!pl-3"/>
      {Object.entries(fields).map(([k,v])=><input key={k} type="hidden" name={k} value={v}/>)}
      <button type="submit" aria-label="Search records" className="grid h-[42px] w-11 shrink-0 place-items-center rounded-r-xl text-[var(--review-muted)] transition-colors hover:bg-emerald-50/40 hover:text-emerald-800 group-focus-within/record-search:bg-[#065f46] group-focus-within/record-search:text-white group-has-[input[type=search]:not(:placeholder-shown)]/record-search:bg-[#065f46] group-has-[input[type=search]:not(:placeholder-shown)]/record-search:text-white">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <circle cx="10.7" cy="10.7" r="6.7"/><path d="m16 16 5 5"/>
        </svg>
      </button>
    </form>
    <span className="sr-only" role="status">{pending ? "Searching records…" : ""}</span>
  </>;
}
