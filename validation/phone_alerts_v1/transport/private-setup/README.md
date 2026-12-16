# Private Android setup rehearsal

Test-only. Validates a short-lived view using the checked-in Supabase SSR SDK, real disposable Auth and membership DB in existing browser CI, and a real socket on a loopback-only synthetic HTTPS origin. No deployment, enrollment, service worker, push, or real Codespace authority is included. Runtime and the separate Vercel preview gate are unchanged. Actual setup still requires an independently verified clean private Codespace and launcher pin, synthetic test owner/depot, and signed device verification.
