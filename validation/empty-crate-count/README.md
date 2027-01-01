# Stale empty-crate count recovery

This rehearsal preserves the existing owner-only boundary; it does not expose a
production count screen or change staff permissions. It uses the existing
#469 disposable signed fixture and the exact request closure from #403. The
candidate checks fresh active-depot counts at the authoritative writer using
the selected-depot capability already in #469, without changing setup counts
or committed exact-receipt replay. The writer pin is for the disposable schema,
not a hosted installation manifest.

A previously displayed count of 20 must not overwrite a real customer return
that raises stock to 21. The seller's reviewed count of 17 is rejected without
a correction receipt or physical movement. A rejected request is cleared only
after an exact committed closure is verified; a lost acknowledgement retains
the pending request. Check reads either the original exact receipt or exact
closure, never a current stock inference.

The signed fixture performs an actual customer return in the disposable
Supabase service, tests both acknowledged stale rejection and a lost stale
reply, and verifies count and return receipt history. It continues the original
lost-success receipt and reauthentication proof. The standalone SQL regression
was also replayed in a disposable PostgreSQL engine against the composed
return and count fixture; it proves late reuse of a fenced request rolls back
even when the originally displayed quantity becomes current again.

The real active-depot screen and owner/seller correction policy remain separate.
No production data, permissions, deployment or migrations are changed.
