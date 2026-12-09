import type { ReactNode } from "react";
import { CustomerIcon } from "./customer-icon";

export const quickCustomerInput = "!min-h-11 !py-1.5 !pl-10";

export function CheckoutCustomerHeading({onBack, disabled}:{
  onBack?:()=>void;
  disabled?:boolean;
}) {
  return <div className="flex items-center justify-between gap-2">
    <h1 className="!text-lg font-extrabold tracking-tight">Add customer</h1>
    {onBack && <button type="button" className="depot-flow-control min-h-11 shrink-0 gap-1.5 px-1.5 text-sm"
      disabled={disabled} onClick={onBack}>
      <CustomerIcon name="chevron" className="size-4 rotate-180"/> Back to sale
    </button>}
  </div>;
}

export function CheckoutCustomerField({id,label,icon,children,feedback}:{
  id:string;
  label:string;
  icon:"person"|"phone";
  children:ReactNode;
  feedback?:ReactNode;
}) {
  return <div>
    <label htmlFor={id} className="!mb-1 text-xs font-semibold">{label}</label>
    <div className="relative">
      <CustomerIcon name={icon} className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-[var(--review-muted)]"/>
      {children}
    </div>
    {feedback}
  </div>;
}
