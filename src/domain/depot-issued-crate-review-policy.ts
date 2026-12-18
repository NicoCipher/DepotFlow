/** A rehearsal must exercise the crate path. A production checkout keeps it
 * optional, but cannot silently discard an existing crate-and-change intent. */
export function issuedCrateReviewIssue({
  available, requiredForRehearsal, selected, complete,
}: {
  available: boolean;
  requiredForRehearsal: boolean;
  selected: boolean;
  complete: boolean;
}): {message:string;target:"sale-issued-extra-crate"|"sale-method"}|null {
  if (!requiredForRehearsal && !selected) return null;
  if (!available) return {
    message:"Crate and change checkout is unavailable. Pause this sale to keep its details.",
    target:"sale-method",
  };
  if (complete) return null;
  return {
    message:"Choose to owe the empties and confirm the outgoing crate and change owed.",
    target:"sale-issued-extra-crate",
  };
}
