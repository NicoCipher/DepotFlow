# Effective relation ACL comparison (#155)

This adds an offline comparison and read-only metadata query, not a deployment or a substitute for the full release review. It covers PostgreSQL 17 relations in the public and private application schemas for anon, authenticated and service_role, including effective privileges inherited through other roles.

1. Before capturing either snapshot, record the exact hosted and disposable migration ledger identities and the source commit. Reconstruct the exact approved production history in a disposable database. If any migration source is missing, stop rather than starting from a historical approximation.
2. Run snapshot.sql once on each database via an authorized read-only connection. Save the single JSON result from each as private release evidence. Never commit a production snapshot, record data, or connection details.
3. Run `python3 compare.py hosted.json disposable.json`. Exit 1 means differences; exit 2 means malformed or incomplete input. Neither authorizes changing production grants. Investigate each differing relation and role separately instead of automatically modifying either environment to match.
4. Even a zero diff establishes only effective relation ACL parity at these captured ledger identities. Managed Auth and Storage, row-level data policy, recovery and deployment are separate checks. Obtain independent review and a restore decision before making a release decision.

Local checks used in-memory PostgreSQL 17: inherited MAINTAIN revocation changed only the affected role/relation; PUBLIC grant inheritance was detected; the comparator accepted an exact match, reported a single privilege change, and rejected incomplete evidence. No full live-versus-replay comparison is claimed.
