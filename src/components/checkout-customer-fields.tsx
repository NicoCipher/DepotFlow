import type { ReactNode } from "react";
import { CustomerIcon } from "./customer-icon";

export const quickCustomerInput = "!min-h-11 !py-1.5 !pl-10";

export function CheckoutCustomerHeading({onClose, disabled}:{
  onClose?:()=>void;
  disabled?:boolean;
}) {
  return <div className="flex min-h-11 items-center justify-between gap-2">
    <h2 id="sale-add-customer-title" tabIndex={-1}
      className="text-sm font-bold outline-none">Add customer</h2>
    {onClose && <button type="button" aria-label="Close add customer"
      className="depot-flow-control size-11 shrink-0 justify-center rounded-lg text-stone-600"
      disabled={disabled} onClick={onClose}>
      <svg aria-hidden="true" className="size-4" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg>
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
