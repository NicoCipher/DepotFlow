#!/usr/bin/env python3
"""Validate the current 133-entry production ledger and applied Walnik sources.

This is an offline provenance check only. It does not connect to production,
apply migrations, repair history, enable gates, or authorize a release.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

ROOT = Path(__file__).resolve().parents[1]
SNAPSHOT = ROOT / "supabase/tests/fixtures/production_migration_history_20261117_readonly.json"
SOURCE_LOCK = ROOT / "supabase/tests/fixtures/m2_forward_only_sources_20261019.json"
MIGRATIONS = ROOT / "supabase/migrations"

LIVE_COUNT = 133
LIVE_TIP = "20261117100429"
APPLIED_AFTER_PHASE_A = [
    ("20261029170523", "restore_authenticated_onboarding_rpc_grants_keep_gates_closed",
     "20261029170523_restore_authenticated_onboarding_rpc_grants_keep_gates_closed.sql"),
    ("20261104172806", "20261029180000_scope_product_writes_to_business_owner",
     "20261029180000_scope_product_writes_to_business_owner.sql"),
    ("20261104172847", "20261030100000_revoke_client_maintenance_privileges",
     "20261030100000_revoke_client_maintenance_privileges.sql"),
    ("20261115200016", "stage_tenant_customer_payments",
     "20261115200016_stage_tenant_customer_payments.sql"),
    ("20261115200023", "stage_operator_business_invitations",
     "20261115200023_stage_operator_business_invitations.sql"),
    ("20261115200028", "stage_tenant_business_sales",
     "20261115200028_stage_tenant_business_sales.sql"),
    ("20261115200035", "validate_tenant_foreign_keys",
     "20261115200035_validate_tenant_foreign_keys.sql"),
    ("20261117095142", "allow_active_tenant_customer_registration",
     "20261117010000_allow_active_tenant_customer_registration.sql"),
    ("20261117095147", "stage_business_opening_activation",
     "20261117020000_stage_business_opening_activation.sql"),
    ("20261117095149", "stage_tenant_stock_receiving_ui",
     "20261117030000_stage_tenant_stock_receiving_ui.sql"),
    ("20261117095151", "grant_authenticated_tenant_owner_rpcs",
     "20261117040000_grant_authenticated_tenant_owner_rpcs.sql"),
    ("20261117100429", "enable_walnik_onboarding_gates",
     "docs/release-evidence/walnik-onboarding-gate-release-20261117.sql"),
]
STAGED_OPERATIONS: list[str] = []
# Explicitly named and hash-pinned. Only disposable CI can opt to rehearse
# this candidate. The default validator still blocks production planning.
REHEARSAL_ONLY_CHECKOUT = "20261203012324_tenant_sale_uncertain_recovery.sql"
REHEARSAL_ONLY_EXACT_LOOSE_OPENING = "20261205092000_exact_loose_opening_counts.sql"
REHEARSAL_ONLY_COUNT_BEFORE_PRICE = (
    "20261205085000_shared_crate_catalogue.sql",
    "20261205142500_count_before_price.sql",
)
REHEARSAL_ONLY_BULK_OPENING = (
    "20261205144500_bulk_opening_drink_counts.sql",
    "20261205153000_opening_count_pack_sizes.sql",
    "20261205154000_edit_opening_drink_counts.sql",
    "20261205162000_opening_brewery_empty_crates.sql",
    "20261205173500_detailed_opening_returns.sql",
    "20261205175500_shared_opening_drink_selection.sql",
    "20261205194500_add_nb_opening_return_crates.sql",
    "20261205195500_add_amstel_opening_return_crate.sql",
    "20261205201500_depot_opening_price_drafts.sql",
)
REHEARSAL_ONLY_PURCHASE = "20261210133000_stock_deliveries_with_cost.sql"
STAMP = re.compile(r"^(\d{14})_[a-z][a-z0-9_]*\.sql$")


def git_blob_sha1(path: Path) -> str:
    data = path.read_bytes()
    return hashlib.sha1(
        b"blob " + str(len(data)).encode("ascii") + b"\0" + data
    ).hexdigest()


def validate(*, rehearse_checkout: bool = False, rehearse_exact_loose_opening: bool = False, rehearse_count_before_price: bool = False, rehearse_bulk_opening: bool = False, acknowledge_isolated_purchase: bool = False) -> dict:
    snapshot = json.loads(SNAPSHOT.read_text(encoding="utf-8"))
    lock = json.loads(SOURCE_LOCK.read_text(encoding="utf-8"))

    if snapshot.get("purpose") != "READ-ONLY PRODUCTION MIGRATION LEDGER SNAPSHOT; NOT RELEASE APPROVAL":
        raise ValueError("Current ledger snapshot purpose is missing or unsafe")
    if snapshot.get("project_id") != "coyivbklakhilpcqqrzg":
        raise ValueError("Current ledger snapshot belongs to an unexpected project")
    if snapshot.get("release_authorized") is not False:
        raise ValueError("Read-only current ledger snapshot must not authorize production release")
    versions = snapshot.get("versions")
    names = snapshot.get("names")
    if not isinstance(versions, list) or not isinstance(names, dict):
        raise ValueError("Current ledger snapshot is missing versions or names")
    if snapshot.get("count") != LIVE_COUNT or len(versions) != LIVE_COUNT:
        raise ValueError(f"Expected exactly {LIVE_COUNT} production migration records")
    if snapshot.get("live_tip") != LIVE_TIP or versions[-1] != LIVE_TIP:
        raise ValueError("Current production migration tip differs from the reviewed 128-entry snapshot")
    if len(set(versions)) != LIVE_COUNT or versions != sorted(versions):
        raise ValueError("Production migration versions are duplicated or out of order")
    if set(names) != set(versions) or any(not isinstance(names[v], str) or not names[v] for v in versions):
        raise ValueError("Production migration names do not exactly cover the recorded versions")

    for version, expected_name, _source in APPLIED_AFTER_PHASE_A:
        if names.get(version) != expected_name:
            raise ValueError(f"Unexpected production migration name at {version}")

    exclusions = lock.get("reviewed_excluded_sources")
    if not isinstance(exclusions, list):
        raise ValueError("Reviewed excluded-source lock is missing")
    pinned = {}
    for item in exclusions:
        if not isinstance(item, dict):
            raise ValueError("Malformed excluded-source lock entry")
        filename = item.get("filename")
        blob = item.get("git_blob_sha1")
        reason = item.get("reason")
        if not isinstance(filename, str) or not isinstance(blob, str) or not isinstance(reason, str) or not reason.strip():
            raise ValueError("Incomplete excluded-source lock entry")
        if filename in pinned:
            raise ValueError("Duplicate excluded-source lock entry: " + filename)
        pinned[filename] = (blob, reason)

    replay_sources = [source for _version, _name, source in APPLIED_AFTER_PHASE_A]
    checkout_candidates = [REHEARSAL_ONLY_CHECKOUT] if rehearse_checkout else []
    count_candidates = [REHEARSAL_ONLY_EXACT_LOOSE_OPENING] if rehearse_exact_loose_opening else []
    guided_opening = list(REHEARSAL_ONLY_COUNT_BEFORE_PRICE) if rehearse_count_before_price else []
    bulk_opening = list(REHEARSAL_ONLY_BULK_OPENING) if rehearse_bulk_opening else []
    # This candidate is verified by the full disposable SQL suite, not by the
    # frozen historical replay. Default validation must still reject it.
    isolated_purchase = [REHEARSAL_ONLY_PURCHASE] if acknowledge_isolated_purchase else []
    rehearsal_only = checkout_candidates + count_candidates + guided_opening + bulk_opening + isolated_purchase
    for candidate in rehearsal_only:
        if (not STAMP.fullmatch(candidate) or candidate[:14] <= LIVE_TIP
                or candidate in STAGED_OPERATIONS):
            raise ValueError("Candidate must be new and rehearsal-only: " + candidate)
    expected_files = replay_sources + STAGED_OPERATIONS + rehearsal_only
    for filename in expected_files:
        is_documented_release = filename.startswith("docs/")
        path = ROOT / filename if is_documented_release else MIGRATIONS / filename
        if not path.is_file():
            raise ValueError("Missing current-schema or applied migration source: " + filename)
        pin_key = filename if is_documented_release else Path(filename).name
        if pin_key not in pinned:
            raise ValueError("Migration source is not explicitly pinned as reviewed/excluded: " + filename)
        actual_blob = git_blob_sha1(path)
        expected_blob, _reason = pinned[pin_key]
        if actual_blob != expected_blob:
            raise ValueError("Pinned migration source changed: " + filename)

    staged_versions = []
    for filename in STAGED_OPERATIONS:
        match = STAMP.fullmatch(filename)
        if not match:
            raise ValueError("Unsafe staged migration filename: " + filename)
        version = match.group(1)
        if version <= LIVE_TIP:
            raise ValueError("Staged migration does not follow the current live tip: " + filename)
        staged_versions.append(version)
    if staged_versions != sorted(set(staged_versions)):
        raise ValueError("Staged operations migrations are not in strict dependency/version order")

    unaccounted = []
    for path in MIGRATIONS.glob("*.sql"):
        match = STAMP.fullmatch(path.name)
        if match and match.group(1) > LIVE_TIP and path.name not in STAGED_OPERATIONS + rehearsal_only:
            unaccounted.append(path.name)
    if unaccounted:
        raise ValueError("Unreviewed migrations newer than the live production tip: " + repr(sorted(unaccounted)))

    return {
        "production_migration_count": LIVE_COUNT,
        "production_live_tip": LIVE_TIP,
        "post_phase_a_applied_sources": len(APPLIED_AFTER_PHASE_A),
        "staged_operations_sources": len(STAGED_OPERATIONS),
        "staged_operations": STAGED_OPERATIONS,
        "checkout_candidate_for_disposable_rehearsal_only": checkout_candidates,
        "exact_loose_opening_for_disposable_rehearsal_only": count_candidates,
        "count_before_price_disposable_only": guided_opening,
        "bulk_opening_disposable_only": bulk_opening,
        "isolated_purchase_disposable_only": isolated_purchase,
        "release_authorized": False,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--rehearse-unapplied-checkout", action="store_true",
                        help="Validate the pinned checkout candidate for disposable CI, not a release")
    parser.add_argument("--rehearse-unapplied-exact-loose-opening", action="store_true",
                        help="Validate the pinned exact loose bottle opening for disposable CI only")
    parser.add_argument("--rehearse-unapplied-count-before-price", action="store_true",
                        help="Verify the pinned shared catalogue and guided opening on disposable CI")
    parser.add_argument("--rehearse-unapplied-bulk-opening", action="store_true",
                        help="Verify the pinned bulk drink counts on disposable CI")
    parser.add_argument("--acknowledge-isolated-purchase", action="store_true",
                        help="Verify the hash of the purchase candidate tested separately on disposable PG17")
    args = parser.parse_args()
    try:
        result = validate(rehearse_checkout=args.rehearse_unapplied_checkout,
                          rehearse_exact_loose_opening=args.rehearse_unapplied_exact_loose_opening,
                          rehearse_count_before_price=args.rehearse_unapplied_count_before_price,
                          rehearse_bulk_opening=args.rehearse_unapplied_bulk_opening,
                          acknowledge_isolated_purchase=args.acknowledge_isolated_purchase)
    except (OSError, KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
        print("CURRENT OPERATIONS RELEASE BLOCKED: " + str(exc), file=sys.stderr)
        return 2
    print(json.dumps(result, indent=2))
    print("REHEARSAL ONLY: obtain explicit release approval before any production change.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
