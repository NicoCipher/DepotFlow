import type { ReactNode } from "react";
import { CustomerIcon } from "./customer-icon";

export const quickCustomerInput = "!min-h-11 !rounded-lg !py-1.5 !pl-10";

export function CheckoutCustomerField({id,label,icon,children,feedback}:{
  id:string;
  label:string;
  icon:"person"|"phone";
  children:ReactNode;
  feedback?:ReactNode;
}) {
  return <div>
    <label htmlFor={id} className="!mb-1 text-xs leading-4 font-semibold text-[var(--review-muted)]">{label}</label>
    <div className="relative">
      <CustomerIcon name={icon} className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--review-muted)]"/>
      {children}
    </div>
    {feedback}
  </div>;
}
