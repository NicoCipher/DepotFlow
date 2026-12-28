"use client";

import { useEffect, useRef, type ReactNode } from "react";

/** Keep the first useful result readable without blurring the active field. */
export function CustomerIdentityFields({
  nameField, phoneField, active, inputId, feedback,
}: {
  nameField: ReactNode; phoneField: ReactNode; active: "name" | "phone";
  inputId: string; feedback: ReactNode;
}) {
  const fields = useRef<HTMLDivElement>(null);
  const result = useRef<HTMLDivElement>(null);
  const hasFeedback = !!feedback;
  useEffect(() => {
    const visualViewport = window.visualViewport;
    const customerForm = fields.current?.closest("form");
    if (!visualViewport || !customerForm) return;
    const viewport = visualViewport;
    // Reserve scroll room after the sale, not inside the outlined editor.
    // Standalone customer forms still reserve their own room.
    const checkout = customerForm.closest("#sale-add-customer")?.closest("[data-sale-draft]");
    const paddingHost = checkout instanceof HTMLElement ? checkout : customerForm;
    let frame = 0;
    function keepFeedbackVisible() {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        const keyboard = Math.max(0, window.innerHeight - viewport.height);
        paddingHost.style.setProperty("--customer-keyboard-space", keyboard >= 100 ? `${keyboard}px` : "0px");
        const input = document.getElementById(inputId);
        if (keyboard < 100 || !input || document.activeElement !== input) return;
        const bounds = input.getBoundingClientRect();
        const top = viewport.offsetTop + 12;
        const bottom = viewport.offsetTop + viewport.height - 12;
        const panel = hasFeedback ? result.current : null;
        const target = panel?.querySelector("[data-customer-match-choice]") ?? panel;
        // Make enough room for the first suggestion when it fits, without
        // pushing the focused field off the top of the remaining screen.
        const showInput = bounds.bottom - bottom;
        const showMatch = target ? Math.min(target.getBoundingClientRect().bottom - bottom, bounds.top - top) : 0;
        const delta = Math.max(showInput, showMatch);
        if (delta > 0) window.scrollBy({ top: delta, behavior: "instant" });
      });
    }
    keepFeedbackVisible();
    viewport.addEventListener("resize", keepFeedbackVisible);
    return () => {
      window.cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", keepFeedbackVisible);
      paddingHost.style.removeProperty("--customer-keyboard-space");
    };
  }, [hasFeedback, feedback, inputId]);
  // Only visual ordering changes; moving the focused input can dismiss mobile keyboards.
  return <div ref={fields} className="grid gap-2.5 sm:grid-cols-2">
    <div className="order-1 min-w-0">{nameField}</div>
    <div className={active === "name" ? "order-3 min-w-0 sm:order-2" : "order-2 min-w-0"}>{phoneField}</div>
    {feedback && <div ref={result} data-customer-field-feedback=""
      className={active === "name" ? "order-2 min-w-0 sm:order-3 sm:col-span-2" : "order-3 min-w-0 sm:col-span-2"}>{feedback}</div>}
  </div>;
}
