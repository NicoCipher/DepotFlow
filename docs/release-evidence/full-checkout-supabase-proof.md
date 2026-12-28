# Disposable Supabase checkout proof

Checkout on the release stack was rehearsed with the previous-balance RPC declaring VOLATILE, preserving the existing lock, party checks and table privileges. The former STABLE declaration caused SQLSTATE 25006 through PostgREST.

[Passing run 47698931346](https://github.com/NicoCipher/DepotFlow/actions/runs/47698931346) used synthetic data, Supabase Auth and the Data API with PostgreSQL 17, and Chromium at an Android-sized viewport. The owner balance matched the ledger. A different owner and an anonymous client were denied. Split drinks, old-balance payment and a separate refundable deposit saved together exactly once. The public receipt still verified after pausing checkout.

The rehearsal branch includes CI-only setup for its isolated database, not production migrations or seed data. This release branch carries only the verified candidate SQL adjustment and this note. It remains on hold for physical Android and hosted release verification, fresh opening review and reconciliation of any paper transactions. Do not open either broad write gate. The independent framework security patch is #259 and must be verified with the eventual release build.
