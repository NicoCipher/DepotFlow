#!/usr/bin/env python3
"""Compare DepotFlow effective relation ACL metadata captured on each database."""
import argparse
import json
from pathlib import Path

FORMAT = "depotflow-effective-relation-acl-v1"
ROLES = {"anon", "authenticated", "service_role"}
SCHEMAS = {"public", "private"}
ACL = {"SELECT", "INSERT", "UPDATE", "DELETE", "REFERENCES", "TRIGGER", "TRUNCATE", "MAINTAIN"}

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
    parser.add_argument("disposable", type=Path)
    args = parser.parse_args()
    try:
        result = differences(json.loads(args.hosted.read_text()), json.loads(args.disposable.read_text()))
    except (OSError, ValueError, KeyError, AttributeError, TypeError) as exc:
        print("Invalid or incomplete evidence:", exc)
        return 2
    print(json.dumps({"relation_acl_match": not result, "differences": result}, indent=2))
    return int(bool(result))

if __name__ == "__main__":
    raise SystemExit(main())
