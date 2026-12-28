"use client";

import { useEffect, useId, useRef, useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CustomerIcon } from "@/components/customer-icon";

const searchDelay = 250;

export function CustomerDirectorySearch({ path, query, clearPath = path, task }: {
  path: string;
  query: string;
  clearPath?: string;
  task?: string | null;
}) {
  const router = useRouter();
  const inputId = useId();
  const field = useRef<HTMLInputElement>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composing = useRef(false);
  const requested = useRef<string | null>(null);
  const [engaged, setEngaged] = useState(Boolean(query));
  const [pending, startTransition] = useTransition();

  function clearTimer() {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  }

  useEffect(() => {
    function restoreHistory() {
      clearTimer();
      requested.current = null;
      const restored = new URLSearchParams(window.location.search).get("q") ?? "";
      if (field.current) field.current.value = restored;
      setEngaged(Boolean(restored));
    }
    window.addEventListener("popstate", restoreHistory);
    return () => {
      clearTimer();
      requested.current = null;
      window.removeEventListener("popstate", restoreHistory);
    };
  }, [path, clearPath]);

  useEffect(() => {
    if (requested.current === query) requested.current = null;
    if (requested.current === null && field.current &&
        document.activeElement !== field.current && timer.current === null) {
      field.current.value = query;
    }
  }, [query]);

  function filter(value: string, force = false) {
    const next = value.trim().slice(0, 120);
    if (!force && (requested.current === next || (requested.current === null && next === query))) return;
    const params = new URLSearchParams();
    if (task) params.set("task", task);
    if (next) params.set("q", next);
    requested.current = next;
    startTransition(() => router.replace(next ? `${path}?${params}` : clearPath, { scroll: false }));
  }

  function schedule(value: string) {
    clearTimer();
    timer.current = setTimeout(() => {
      timer.current = null;
      filter(value);
    }, searchDelay);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (composing.current) return;
    if (!field.current?.value.trim() && !query && requested.current === null) {
      field.current?.focus();
      return;
    }
    clearTimer();
    filter(field.current?.value ?? "", true);
  }

  function cancel() {
    clearTimer();
    composing.current = false;
    if (field.current) {
      field.current.value = "";
      field.current.blur();
    }
    setEngaged(false);
    filter("", true);
  }

  return <>
    <form action={path} method="get" onSubmit={submit} aria-busy={pending} role="search" aria-label="Find a customer"
      className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] pl-3 pr-1 focus-within:border-emerald-700 focus-within:ring-1 focus-within:ring-emerald-700">
      {task && <input type="hidden" name="task" value={task}/>}
      <label htmlFor={inputId} className="sr-only">Find a customer</label>
      <input ref={field} id={inputId} name="q" type="search" enterKeyHint="search" maxLength={120} defaultValue={query}
        onFocus={() => setEngaged(true)}
        onChange={event => { if (!composing.current) schedule(event.currentTarget.value); }}
        onCompositionStart={() => { composing.current = true; clearTimer(); }}
        onCompositionEnd={event => { composing.current = false; schedule(event.currentTarget.value); }}
        onKeyDown={event => {
          if (event.key === "Escape" && engaged && !composing.current) {
            event.preventDefault();
            cancel();
          }
        }}
        placeholder="Name or phone" autoComplete="off"
        className="min-h-11! min-w-0 flex-1 border-0! bg-transparent! p-0! text-base! focus-visible:outline-none! [&::-webkit-search-cancel-button]:hidden"/>
      {engaged ? <button type="button" onClick={cancel} aria-label="Cancel" title="Cancel search"
        className="grid min-h-11 w-11 shrink-0 place-items-center bg-transparent text-[var(--foreground)] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--foreground)]">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
            <path d="m6 6 12 12M18 6 6 18"/>
          </svg>
        </button>
        : <button type="submit" aria-label="Search" className="grid min-h-11 w-11 shrink-0 place-items-center bg-transparent text-[var(--review-muted)] focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-[var(--foreground)]">
          <CustomerIcon name="search" className="size-5"/>
        </button>}
    </form>
    <span className="sr-only" role="status">{pending ? "Searching customers…" : ""}</span>
  </>;
}
