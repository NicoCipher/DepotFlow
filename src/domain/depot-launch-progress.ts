export const launchStepLabels = [
  "Select drinks", "Count drinks", "Count returns", "Set prices",
  "Post starting stock", "Post empty returns", "Open sales",
] as const;

export type DepotLaunchProgress = {
  done: readonly [boolean, boolean, boolean, boolean, boolean, boolean, boolean];
  completed: number;
  next: 4 | 5 | 6;
};

export function depotLaunchProgress(
  drafts: readonly [boolean, boolean, boolean, boolean],
  startingStockPosted: boolean,
  emptyReturnsPosted: boolean,
): DepotLaunchProgress {
  // Posting starting stock verifies the selection, counts, and opening prices.
  // Empty returns can only count when the starting-stock receipt is present.
  const returnsPosted = startingStockPosted && emptyReturnsPosted;
  const done = [
    startingStockPosted || drafts[0], startingStockPosted || drafts[1],
    startingStockPosted || drafts[2], startingStockPosted || drafts[3],
    startingStockPosted, returnsPosted, false,
  ] as const;
  return { done, completed: done.filter(Boolean).length,
    next: !startingStockPosted ? 4 : !returnsPosted ? 5 : 6 };
}
