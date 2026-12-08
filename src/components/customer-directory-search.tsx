import Link from "next/link";
export function CustomerDirectorySearch({path,query,clearPath=path,task}:{path:string;query:string;clearPath?:string;task?:string|null}) {
 return <form action={path} method="get" role="search" aria-label="Find a customer"
   className="flex flex-wrap items-center gap-2 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-3">
   {task&&<input type="hidden" name="task" value={task}/>}
   <label htmlFor="customer-directory-search" className="sr-only">Find a customer</label>
   <span className="flex min-w-[10rem] flex-1 items-center gap-2">
     <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 text-[var(--review-muted)]" fill="none" stroke="currentColor" strokeWidth="2"><circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/></svg>
     <input key={query} id="customer-directory-search" name="q" type="search" maxLength={120} defaultValue={query}
       placeholder="Search name or phone" className="min-h-11 min-w-0 flex-1"/>
   </span>
   <button type="submit" className="secondary shrink-0">Search</button>
   {query&&<Link href={clearPath} className="depot-flow-control">Clear search</Link>}
 </form>;
}
