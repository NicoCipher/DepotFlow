import Link from "next/link";
import { CustomerIcon } from "@/components/customer-icon";

export function CustomerDirectorySearch({path,query,clearPath=path,task}:{path:string;query:string;clearPath?:string;task?:string|null}) {
  return <form action={path} method="get" role="search" aria-label="Find a customer"
    className="flex min-w-0 items-center gap-2 rounded-xl border border-[var(--rule)] bg-[var(--surface)] pl-3 pr-1 focus-within:border-emerald-700 focus-within:ring-1 focus-within:ring-emerald-700">
    {task && <input type="hidden" name="task" value={task}/>}
    <label htmlFor="customer-directory-search" className="sr-only">Find a customer</label>
    <CustomerIcon name="search" className="size-4 shrink-0 text-[var(--review-muted)]"/>
    <input key={query} id="customer-directory-search" name="q" type="search" enterKeyHint="search" maxLength={120} defaultValue={query}
      placeholder="Name or phone" className="min-h-11! min-w-0 flex-1 border-0! bg-transparent! p-0! text-base! focus-visible:outline-none! [&::-webkit-search-cancel-button]:hidden"/>
    {query && <Link href={clearPath} aria-label="Clear search" title="Clear search"
      className="grid min-h-11 w-9 shrink-0 place-items-center rounded-lg text-stone-500 hover:text-emerald-900">
      <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
        <path d="m6 6 12 12M18 6 6 18"/>
      </svg>
    </Link>}
    <button type="submit" className="min-h-11 shrink-0 rounded-lg px-2.5 text-sm font-semibold text-emerald-800 hover:bg-emerald-50">
      Search
    </button>
  </form>;
}
