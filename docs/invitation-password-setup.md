# Owner invitation and password setup

## Application flow

1. The owner opens the Supabase invitation email.
2. Supabase sends the one-time token hash to `/auth/confirm`.
3. The route verifies the token with `verifyOtp`, which establishes the SSR cookie session.
4. The owner creates a password at `/set-password`; the server verifies the session and calls `auth.updateUser({ password })`.
5. The owner lands on `/businesses`. Business setup and operational gates remain independently controlled.

The callback also accepts a PKCE `code` for projects configured to use PKCE confirmation links. It redirects on the same origin that received the one-time link so the browser keeps the session cookies established by the callback.

## Supabase Auth email templates

The email templates and the delivery provider are separate settings. You can keep the default **Invite user** and **Reset password** templates (`{{ .ConfirmationURL }}`) when using custom SMTP. DepotFlow requests recovery with `/auth/confirm` as the callback. When using the operator invitation flow, verify that the invitation returns to the same production callback. The callback supports Supabase's PKCE authorization-code links.

Supabase's built-in sender is for testing with organization team addresses; it is not the delivery path to rely on for independent depot owners. It currently allows two emails per project per hour. Before inviting a new independent owner, verify the hosted project has working custom SMTP or an approved Send Email Auth Hook. See [Supabase's email delivery guidance](https://supabase.com/docs/guides/auth/auth-smtp). A successful local Mailpit run verifies the app flow, not hosted delivery.

If you deliberately customize the templates, the callback supports these token-hash links:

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

- Confirm the default Supabase action links remain enabled, or verify customized templates use the correct `TokenHash` and type.
- Confirm production Site URL and allowed callback URL.
- Run the local disposable GoTrue invitation and recovery browser tests, including submitting the public recovery form and reading the resulting message from local Inbucket.
- Verify an invalid/expired token cannot open the password form with a session.
- Verify a password update requires a valid authenticated session.
- Review CI and deploy only after all checks pass.
- Keep public signup and daily operations off until separately authorized. Existing owner-only Setup gates can be on. Before authorizing sales, receiving, or customer debt payments, list the eligible active nonlegacy depots: each operations switch is global for the depots that pass its owner and status checks.
