/** Existing device-only format. Keep the key stable so older drafts still open. */
export function depotDrinkDraftKey(ownerId: string, businessId: string) {
  return `depotflow:drink-selection:v1:${ownerId}:${businessId}`;
}

export function eligibleDrinkChoices(
  catalogueIds: readonly string[], configuredIds: readonly (string | null)[],
) {
  const configured = new Set(configuredIds);
  return catalogueIds.filter((id) => !configured.has(id));
}

/** Only keep known, unconfigured items; duplicates and old catalogue IDs aren't progress. */
export function parseSavedDrinkChoices(raw: string | null, eligibleIds: readonly string[]) {
  if (!raw) return [];
  const data: unknown = JSON.parse(raw);
  if (!Array.isArray(data)) return [];
  const eligible = new Set(eligibleIds);
  return [...new Set(data.filter((id): id is string => typeof id === "string" && eligible.has(id)))];
}

export type SharedDrinkSelection = {ids: string[]; revision: string | null};

export function parseSharedDrinkSelection(data: unknown): SharedDrinkSelection | null {
  if (data === null || typeof data !== "object" || !("ids" in data) || !("revision" in data)) return null;
  const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const {ids, revision} = data;
  if (!Array.isArray(ids) || ids.length > 250 || ids.some(id => typeof id !== "string" || !uuid.test(id)) ||
    new Set(ids).size !== ids.length || (ids.length === 0 ? revision !== null : typeof revision !== "string" || !uuid.test(revision))) return null;
  return {ids,revision} as SharedDrinkSelection;
}
