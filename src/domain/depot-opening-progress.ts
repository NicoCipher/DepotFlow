import type { BulkDrinkCount } from "./depot-bulk-counts.ts";
import { parseSavedDrinkChoices } from "./depot-drink-draft.ts";

export function openingPilotProgress(rows: readonly BulkDrinkCount[], raw: string | null, eligible: readonly string[]) {
  const counted = new Set(rows.filter(r => r.looseBottles !== null).map(r => r.catalogueId));
  let choices: string[] = [];
  let choicesKnown = false;
  if (raw !== null) {
    try {
      if (raw && !Array.isArray(JSON.parse(raw))) throw new Error("Invalid choice list");
      choices = parseSavedDrinkChoices(raw, eligible);
      choicesKnown = true;
    } catch { /* A bad device draft cannot prove all drinks are counted. */ }
  }
  const picked = choices.length;
  const countedPicked = choices.filter(id => counted.has(id)).length;
  return { picked, countedPicked, countedTotal: counted.size, choicesKnown,
    done: choicesKnown && picked > 0 && countedPicked === picked };
}
