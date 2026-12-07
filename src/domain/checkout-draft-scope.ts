/** A shared checkout may be opened in more than one depot on this device.
 * Never import original-shop drafts into a depot, even for the same owner. */
export type CheckoutDraftScope =
  | { kind: "shop"; ownerId: string }
  | { kind: "depot"; ownerId: string; businessId: string };

export function checkoutDraftStorage(scope: CheckoutDraftScope) {
  if (scope.kind === "shop") return {
    key: `depotflow:sale-drafts:v2:${scope.ownerId}`,
    previousKey: `depotflow:sale-builder:v1:${scope.ownerId}`,
  };
  return {
    key: `depotflow:depot-sale-drafts:v1:${encodeURIComponent(scope.ownerId)}:${encodeURIComponent(scope.businessId)}`,
    previousKey: null,
  };
}
