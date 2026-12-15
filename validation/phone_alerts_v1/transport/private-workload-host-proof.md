# Disposable phone pilot workload prerequisite

This proof uses the already-running synthetic Supabase stack in the
signed checkout workflow. It attaches exactly that stack's PostgreSQL
and Kong containers to a temporary internal Docker network with isolated gateway mode (no host bridge address) and runs one
unprivileged read-only child, using the PostgreSQL image already present
on the runner. No app runs inside the child and no port is published.
The parent supplies a private one-use pipe challenge, the existing
restricted fixture DB login and the synthetic owner's short-lived Auth
session, never an admin key or project credentials. The child proves the
same owner from GoTrue, the exact DB login and scope, denied direct table
access, no default IPv4 route or reachable host gateway, no capabilities, no privilege gain, and
no Docker socket or workspace mount. The two temporary attachments, child and temporary
network are removed on every exit. A failing check prints only a fixed
phase. The original actual signed-app/enrollment flow still runs once
against the same stack.

This verifies a runner prerequisite, not a Codespaces deployment or
actual phone. It does not prove a private forwarding endpoint, wire an
app onto an approved HTTPS port or establish which restrictions the
existing Codespaces Docker daemon offers. The target's confinement must
be checked in the already-approved enrollment preflight before handing
the app any link or credentials, not by an extra diagnostic launch. No
public forwarding, real credentials, notification, or independently
writable app lease is introduced.
