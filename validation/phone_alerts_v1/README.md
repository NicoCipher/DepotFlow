# DepotFlow phone-alert rehearsal (private source, not an app feature yet)

The owner chose phone notifications while DepotFlow is closed. This draft
shows the Android/browser opt-in flow using fake device and owner records.
Nothing is mounted in Next.js, linked from DepotFlow, placed in `public`,
or registered by the application. Not even the rehearsal talks to an
actual PushManager or notification service. The separate in-app low-stock
draft is not part of this proof.

## Review the simulation

Serve only this folder on loopback in a disposable workspace to read
`index.html` (the JavaScript modules should not be opened as a `file:` URL).
The two buttons require actual click/keyboard activation in the preview.
Select the supported, denied or unsupported phone scenario. All handles
and enrollment acknowledgements stay in process memory; there are no
real keys, endpoints, accounts, app requests or browser permission prompts.

The controller is unavailable by default. It checks an explicitly
verified active owner and exact depot before touching the fake device,
checks capability and user activation at the permission/subscription
boundary, and never adopts an existing handle with unknown ownership.
An expired gesture or a not-yet-active worker requires a new tap. An
ambiguous new enrollment cleans up only after a separate proof that
the still-current subscription has no retained bindings. Wrapper identity
does not prove this: use a verified stable opaque subscription binding.
The fake ID is not an endpoint or key. Scoped opt-out leaves a shared
browser subscription alone when another depot is enrolled or the state
is unknown. Browser unsubscribe needs an exclusive teardown lease and
a last-binding proof; unknown results are never shown as fully off.
This in-memory model serializes one preview controller, not real tabs or
devices. A live adapter needs a server-verified stable binding and a
durable lease against new enrollment, without exposing raw endpoint/key
material in public UI, logs, or prototype state.

The worker fixture is versioned at the proposed same-origin
`/_depotflow/phone-alerts/worker-v1.js` path, with a single stable
`/_depotflow/phone-alerts/` registration scope. Version the script, not
the registration scope, so upgrades never create a second subscription lane.
The fixture has no fetch handler, offline behavior or caching. It ignores
payload content, shows a generic message and focuses or opens the fixed
same-origin `/businesses` depot picker. That real screen independently
requires a valid login and reads scoped memberships; a tap grants no access.
No depot IDs, customer names, money or quantities appear on a lock screen.
Do not add payload-supplied URLs, credentials or bearer links.

## What a real Android phone still needs

- Serve over HTTPS; use the existing DepotFlow manifest rather than a second
  install identity. Check real Chrome/Android capabilities and actual system
  and site permission; don't assume every installation can subscribe. Mount
  enablement only after independent signed-in active-owner/depot checks and
  a verified transport. Ask from an explicit gesture, not when Home loads.
  Wait for the **specific** scoped registration to activate; `ready` for a
  page outside that scope is not a safe proxy. Recheck user activation
  after asynchronous work.
- Approve and implement a durable owner/depot/device enrollment and
  revocation store. Treat endpoint and encryption material as credentials:
  private server storage, narrowly scoped access, no logs or lock-screen
  serialization. Recheck current owner/depot entitlement before sending,
  and revoke on opt-out, ownership loss and invalid endpoint responses.
  Handle shared browsers, reconciliation and browser-side unsubscribe.
- Approve a Web Push application server, VAPID key lifecycle and sender
  failure/expiration behavior; the browser uses only the public application
  server key. Keep private keys off client code. No provider, credential,
  job, timer, schema or live transport was added here.
- If low stock becomes the first trigger, send once on a **verified** change
  from above one crate to one crate or less, not because Home was opened.
  Do not treat unknown or uncounted stock as zero. Dedupe one notice per
  low-stock episode and re-arm only after verified recovery, accounting for
  every trusted stock-write path before wiring any trigger.
- Prove one end-to-end delivery with the authorized Android owner, DepotFlow
  closed, a harmless event, and opt-out followed by no additional delivery.
  Current tests exercise fake device and worker targets only.

References: [Google: subscribing a user to Web Push](https://web.dev/articles/push-notifications-subscribing-a-user)
and [W3C Push API specification](https://www.w3.org/TR/push-api/).
