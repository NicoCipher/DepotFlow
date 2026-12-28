const wholeNaira = new Intl.NumberFormat("en-NG", {
  useGrouping: false,
  maximumFractionDigits: 0,
});

export function formatSaleTicketNaira(amount: number) {
  return `₦${wholeNaira.format(Math.abs(amount) < 0.5 ? 0 : amount)}`;
}

export const saleTicketRoundingNote = "Shown in whole naira; saved amounts are unchanged.";
