# Owner invitation and password setup

## Application flow

1. The owner opens the Supabase invitation email.
2. Supabase sends the one-time token hash to `/auth/confirm`.
3. The route verifies the token with `verifyOtp`, which establishes the SSR cookie session.
4. The owner creates a password at `/set-password`; the server verifies the session and calls `auth.updateUser({ password })`.
5. The owner lands on `/businesses`. Business setup and operational gates remain independently controlled.

The callback also accepts a PKCE `code` for projects configured to use PKCE confirmation links. It redirects on the same origin that received the one-time link so the browser keeps the session cookies established by the callback.

## Supabase Auth email templates

Check delivery and templates separately. Use the token-hash template below for operator invitations. The callback accepts a token hash or PKCE code in the query. URL fragments never reach the server route.

For password recovery, the default `{{ .ConfirmationURL }}` template can work with the same-browser PKCE flow requested by DepotFlow; the disposable test exercises that path. Use the token-hash recovery template below if deliberately configuring server-side recovery by that route.

Verify the existing sender can deliver to the intended owner. A local mail test only proves the application flow. Keep provider settings unchanged during verification.

Token-hash links for the existing server callback:

Invite template link:

```html
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=invite&next=%2Fset-password">Accept invitation</a>
```

Reset-password template link:

```html
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&next=%2Fset-password">Reset password</a>
```

Do not expose service-role keys or manually edit `auth.users`.

## URL configuration

Set the Supabase **Site URL** to:

`https://depotflow-bice.vercel.app`

Allow the exact production callback:

`https://depotflow-bice.vercel.app/auth/confirm`

For local-only tests, add the local callback separately. Do not use localhost as the production Site URL. The app's recovery action uses `NEXT_PUBLIC_SITE_URL` when configured and otherwise falls back to the production URL (or loopback during local development).

## Recovery for an already-confirmed owner

Do not delete/reinvite the user. Open `/forgot-password`, request a recovery email for the same account, follow its link, and set a password. This is the intended path when the original invitation has already been consumed or expired.

- **No mail:** The public form intentionally gives the same response even if sending fails. Use the time of a fresh request to check hosted Auth logs for delivery errors before requesting more links.
- **Sent back to Sign in:** `auth_error=link` means the callback did not establish a session from the link. `auth_error=expired` means the password page could not read a valid session. Record the displayed error and landing host, never the full reset URL or token.
- For a fresh test, use only the newest message, open it promptly, and keep the same browser for a PKCE flow. If a new link is already invalid before the owner uses it, check for email-scanner prefetching as one possibility, not a confirmed cause.

## Release checklist

- Confirm the configured Invite template reaches the server callback with the invite token hash, and verify the configured recovery template separately. Before broadening access, test the actual delivered hosted invitation from a different browser with a pre-authorized recipient, and verify their first password and clean sign-in. Never send an unapproved test invite.
- Confirm production Site URL and allowed callback URL.
- Run the local disposable GoTrue invitation and recovery browser tests, including submitting the public recovery form and reading the resulting message from the disposable mail service.
- Verify an invalid/expired token cannot open the password form with a session.
- Verify a password update requires a valid authenticated session.
- Review CI and deploy only after all checks pass.
- Keep existing permissions, signup settings and operational switches unchanged. Check owner membership and depot status separately from explicit checkout enrollment. A password reset does not authorize activation or a test sale.
