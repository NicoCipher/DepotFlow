# Private phone App channel

The disposable 3167 gateway no longer dials the App directly. It hands
only framed, size-limited local requests to one exact spawned child
identified by its observed process ID and fresh one-time challenge.
No extra forwarding channel or listening socket is opened. The relay
accepts only the exact signed scope's Home and limited static reads,
worker GET, device POST, enrollment POST and bodyless enrollment DELETE.
The gateway's signed asset allowlist remains mandatory; the relay is a
second check, not a replacement. Cookies are restricted to the app's
known synthetic session and scoped device. Only a verified device
cookie from its own successful response can return. No raw child log,
unrelated response body or general application action is forwarded.
Lease expiry, child loss, explicit stop or bad framing voids the session
and makes pending requests fail closed.

This proves the channel against the real production-built disposable
App used by the existing signed 3167 browser test. The counterpart
currently dials that native runner's localhost App. It does not put the
production-built App inside the #446 Docker sandbox yet. The eventual
wrapper must start that exact build and required native runtime within
the no-port, read-only unprivileged child, provide fixed loopback
connections only to its own Auth and database peers, and anchor the
private pipe to the exact supervised container/process (not a PID
claim supplied by the application). There is no actual Codespaces
host/forward, physical Android, provider, or rollout in this proof.
