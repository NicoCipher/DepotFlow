import type { ReactNode } from "react";

export type CustomerIconName = "money" | "crate" | "bottle" | "history" | "phone" | "arrow" | "check" | "return" | "person" | "clipboard" | "home" | "chevron" | "attention" | "depot" | "sign-out" | "edit" | "receipt" | "search" | "person-add" | "archive" | "empties-return" | "deposit-return";

export function CustomerIcon({ name, className = "h-5 w-5" }: { name: CustomerIconName; className?: string }) {
  const parts: Record<CustomerIconName, ReactNode> = {
    money: <><rect x="2" y="6" width="20" height="13" rx="2" /><path d="M2 10h20M6 3h12" /><circle cx="12" cy="14.5" r="2" /></>,
    crate: <><path d="m3 7 9-4 9 4v10l-9 4-9-4V7Z" /><path d="m3 7 9 4 9-4M12 11v10M7 9v10M17 9v10" /></>,
    bottle: <><path d="M10 2h4v4l2 3v11a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V9l2-3V2Z" /><path d="M8 12h8M8 17h8" /></>,
    receipt: <><path d="M5 3h14v18l-3-2-4 2-4-2-3 2V3Z" /><path d="M8 8h8M8 12h8" /></>,
    history: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    phone: <path d="M6.5 3H4a2 2 0 0 0-2 2c0 9.4 7.6 17 17 17a2 2 0 0 0 2-2v-2.5l-5-2-2.5 2.5a16 16 0 0 1-7.5-7.5L8.5 8Z" />,
    arrow: <path d="M5 12h14m-6-6 6 6-6 6" />,
    check: <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></>,
    return: <><path d="M4 8h10a6 6 0 0 1 0 12h-3M4 8l5-5M4 8l5 5" /></>,
    clipboard: <><path d="M9 5H6a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-3" /><rect x="9" y="2" width="6" height="5" rx="1" /><path d="m8 14 2.5 2.5L16 11" /></>,
    home: <><path d="m3 11 9-8 9 8M5 10v10h14V10M9 20v-6h6v6" /></>,
    chevron: <path d="m9 6 6 6-6 6" />,
    attention: <><circle cx="12" cy="12" r="9" /><path d="M12 8v4m0 4h.01" /></>,
    depot: <path d="M3 9l9-5 9 5v11H3V9Zm4 3h10v8M7 15h10m-10 2.5h10" />,
    edit: <path d="m14 5 5 5M3 21l5-1 12-12a2 2 0 0 0-5-5L3 15l-1 5Z" />,
    "sign-out": <path d="M10 17l5-5-5-5m5 5H3m12-8h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21v-2a8 8 0 0 1 16 0v2" /></>,
    "person-add": <><circle cx="9" cy="7" r="3.5" /><path d="M2.5 21v-2a6.5 6.5 0 0 1 13 0v2M18.5 7.5v7m-3.5-3.5h7" /></>,
    search: <><circle cx="10.5" cy="10.5" r="5.75"/><path d="m15 15 4.5 4.5"/></>,
    archive: <><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8m-9 4h4"/></>,
    "empties-return": <><path d="M3 11.5h18V20H3v-8.5Zm0 3.5h18M8 15v5m8-5v5M7 8h8a3 3 0 0 0 0-6M7 8l3-3m-3 3 3 3"/></>,
    "deposit-return": <><rect x="3" y="12" width="18" height="8" rx="1.5"/><circle cx="12" cy="16" r="1.5"/><path d="M7 8h8a3 3 0 0 0 0-6M7 8l3-3m-3 3 3 3"/></>,
  };
  return (
    <svg aria-hidden="true" data-customer-icon={name} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className={className}>
      {parts[name]}
    </svg>
  );
}
