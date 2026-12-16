#!/usr/bin/env python3
"""Compare DepotFlow effective relation ACL metadata captured on each database."""
import argparse
import hashlib
import json
import re
from pathlib import Path

FORMAT = "depotflow-effective-relation-acl-v2"
ROLES = {"anon", "authenticated", "service_role"}
SCHEMAS = {"public", "private"}
ACL = {"SELECT", "INSERT", "UPDATE", "DELETE", "REFERENCES", "TRIGGER", "TRUNCATE", "MAINTAIN"}

def ledger_fingerprint(report):
    ledger = report["migration_ledger"]
    if not isinstance(ledger, list) or not ledger:
        raise ValueError("Missing migration ledger evidence")
    versions = set()
    canonical = []
    for entry in ledger:
        version, digest = entry["version"], entry["statement_sha256"]
        if (not isinstance(version, str) or not re.fullmatch(r"[0-9]{14}", version)
                or not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest)
                or version in versions):
            raise ValueError("Invalid, duplicate, or unrecorded migration ledger entry")
        versions.add(version)
        canonical.append(f"{version}:{digest}\n")
    return hashlib.sha256("".join(sorted(canonical)).encode("ascii")).hexdigest()


def index(report):
    if report.get("format") != FORMAT or report.get("postgres_major") != 17:
        raise ValueError("Expected matching PostgreSQL 17 effective ACL metadata")
    records = report["relations"]
    if not isinstance(records, list) or not records:
        raise ValueError("Expected at least one relation")
    result, seen_roles = {}, {}
    for row in records:
        schema, name, kind, role = (row[k] for k in ("schema_name", "relname", "relkind", "role_name"))
        grants = row["acl"]
        key = (schema, name, kind, role)
        if (schema not in SCHEMAS or not isinstance(name, str) or not name
                or kind not in {"r", "p", "v", "m", "f"} or role not in ROLES or key in result
                or not isinstance(grants, dict) or set(grants) != ACL
                or any(type(value) is not bool for value in grants.values())):
            raise ValueError("Invalid or duplicate ACL row")
        result[key] = grants
        seen_roles.setdefault(key[:3], set()).add(role)
    if any(roles != ROLES for roles in seen_roles.values()):
        raise ValueError("A relation is missing an expected role")
    return result

def differences(hosted, replay):
    a, b = index(hosted), index(replay)
    changes = []
    for key in sorted(a.keys() | b.keys()):
        if key not in a or key not in b:
            changes.append({"object": key, "missing": "hosted" if key not in a else "replay"})
        else:
            for privilege in sorted(ACL):
                if a[key][privilege] != b[key][privilege]:
                    changes.append({"object": key, "privilege": privilege,
                        "hosted": a[key][privilege], "replay": b[key][privilege]})
    return changes

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("hosted", type=Path)
    parser.add_argument("disposable", type=Path, nargs="?")
    parser.add_argument("--expected-ledger-sha256")
    parser.add_argument("--fingerprint-only", action="store_true",
        help="Print a single captured ledger hash; this is not a parity check.")
    args = parser.parse_args()
    try:
        hosted = json.loads(args.hosted.read_text())
        hosted_fingerprint = ledger_fingerprint(hosted)
        if args.fingerprint_only:
            if args.disposable or args.expected_ledger_sha256:
                raise ValueError("Fingerprint-only mode takes one snapshot")
            index(hosted)
            print(hosted_fingerprint)
            return 0
        expected = args.expected_ledger_sha256 or ""
        if not args.disposable or not re.fullmatch(r"[0-9a-f]{64}", expected):
            raise ValueError("Comparison requires a separately reviewed current ledger SHA-256")
        disposable = json.loads(args.disposable.read_text())
        if hosted_fingerprint != expected or ledger_fingerprint(disposable) != expected:
            raise ValueError("Ledger evidence does not match the reviewed current ledger")
        result = differences(hosted, disposable)
    except (OSError, ValueError, KeyError, AttributeError, TypeError) as exc:
        print("Invalid or incomplete evidence:", exc)
        return 2
    print(json.dumps({"ledger_sha256": expected, "relation_acl_match": not result, "differences": result}, indent=2))
    return int(bool(result))

if __name__ == "__main__":
    raise SystemExit(main())
