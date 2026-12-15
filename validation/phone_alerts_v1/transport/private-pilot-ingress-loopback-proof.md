# Signed phone pilot ingress proof (loopback only)

This validation composes a narrow synthetic login on port 3167 with the
actual local DepotFlow Home, restricted database store and exact phone
worker/device/enroll/off endpoints. Only the fixture operator's synthetic
email, signed GoTrue owner, and active test depot are accepted. Ordinary
Next login or action routes, all other depots, and arbitrary app paths
are denied. Auth is host-only; the fixture maps only its two known cookie
names into the local app without forwarding incoming GitHub or general
application cookies. The only upstream Set-Cookie forwarded is the
validated one-shot device cookie on exact binding. Credential bodies
and cookies are not logged. App assets are restricted to exact safe
paths emitted by that signed Home, not arbitrary dev endpoints.

This code is unreferenced in production and is deliberately pinned to
the existing synthetic Actions runner checks, loopback gateway 3167 and production-built app 3101, real
private fixture PG and local Auth, explicit user gestures in a stubbed
browser, and a short deadline. The existing #446 isolation workload
feasibility check runs on the same stack; the actual app under this
gateway is the reviewed production-built loopback test instance without HMR. No simulated port
metadata is presented as real platform admission. No actual Android,
provider, workspace, permission, production code activation or public
forward occurred. A real launcher must compose this with same-host
privileged-supervisor isolation, creator-private HTTPS forward attestation,
narrow built assets instead of Next dev assets, and one-way cleanup.
