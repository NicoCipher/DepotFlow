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
  return <div className="min-w-0 pt-2">
    <div className="group/checkout-field relative min-w-0">
      <label htmlFor={id}
        className="absolute top-0 left-2.5 z-10 !mb-0 -translate-y-1/2 cursor-text bg-[linear-gradient(var(--surface)_50%,var(--field-background)_50%)] px-1.5 text-xs leading-4 font-semibold text-[var(--review-muted)] group-focus-within/checkout-field:text-emerald-800 dark:group-focus-within/checkout-field:text-emerald-200">
        {label}
      </label>
      <CustomerIcon name={icon} className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--review-muted)]"/>
      {children}
    </div>
    {feedback}
  </div>;
}
