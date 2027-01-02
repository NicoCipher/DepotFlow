import type { ReactNode } from "react";

export function SaleFeedback({ title, children, tone = "error", id }: {
  title: string;
  children: ReactNode;
  tone?: "error" | "warning" | "status";
  id?: string;
}) {
  const colors = tone === "error" ? "border-red-200 bg-red-50 text-red-950"
    : tone === "warning" ? "border-amber-200 bg-amber-50 text-amber-950"
    : "border-stone-200 bg-stone-50 text-stone-800";
  return <div id={id} role={tone === "status" ? "status" : "alert"}
    className={`min-w-0 space-y-1 break-words rounded-xl border px-3 py-2.5 text-sm leading-5 ${colors}`}>
    <p className="font-bold">{title}</p>
    {children}
  </div>;
}
