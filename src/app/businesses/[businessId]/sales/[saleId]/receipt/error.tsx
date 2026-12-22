"use client";

import { SaleReadRetry } from "@/components/sale-read-retry";
import { SaleFeedback } from "@/components/sale-feedback";

export default function DepotReceiptError() {
  return <section className="mx-auto max-w-xl space-y-4 px-4 pb-6">
    <h1 className="text-2xl font-bold">Sale receipt</h1>
    <SaleFeedback title="Couldn’t load this receipt">
      <p>Try opening the receipt again. If you already recorded the sale or took payment, don’t enter it again.</p>
    </SaleFeedback>
    <SaleReadRetry label="Try receipt again"/>
  </section>;
}
