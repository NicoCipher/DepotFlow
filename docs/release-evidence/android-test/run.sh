#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
[[ ${CODESPACES:-} == true && ${CODESPACE_NAME:-} =~ ^[a-z0-9-]+$ && ${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-} == app.github.dev ]] || { echo "Run this from the private GitHub Codespace."; exit 1; }
[[ $(git rev-parse HEAD) == 11d0fedcbd2171246b0e7e74272a016f21ad1095 ]] || { echo "Open the exact DepotFlow checkout-test branch first."; exit 1; }
root=$(mktemp -d)
dir=$(dirname "$(realpath "$0")")
trap 'jobs -pr | xargs -r kill 2>/dev/null || true; if [[ -x "$root/package/native/bin/pg_ctl" ]]; then "$root/package/native/bin/pg_ctl" -D "$root/data" -m fast -w stop >/dev/null 2>&1 || true; fi; rm -rf "$root"' EXIT
git archive HEAD | tar -x -C "$root"
cp "$dir"/{seed.mjs,api.cjs} "$root/"
cd "$root"
[[ ! -f .env && ! -f .env.local && ! -f .env.production ]] || exit 1
echo "Installing isolated test dependencies…"
npm ci --no-audit --no-fund --silent
npm install --no-save --package-lock=false --no-audit --no-fund --silent pg@8.16.3
npm pack @embedded-postgres/linux-x64@17.12.0-beta.19 --silent >bundle-name
tar -xzf "$(cat bundle-name)"
node package/scripts/hydrate-symlinks.js
pg=package/native/bin
"$pg/initdb" -D "$root/data" -U postgres -A trust --no-locale --encoding=UTF8 >/dev/null
"$pg/pg_ctl" -D "$root/data" -l "$root/pg.log" -o "-c listen_addresses=127.0.0.1 -c unix_socket_directories= -p 54429" -w start >/dev/null
echo "Loading synthetic checkout records…"
node seed.mjs >seed.log 2>&1 || { tail -20 seed.log; exit 1; }
mkdir -p src/app/android-test
cat >src/app/android-test/route.ts <<'TS'
import { NextResponse } from "next/server";
export function GET() {
  const site = process.env.NEXT_PUBLIC_SITE_URL;
  if (!process.env.DEPOT_ANDROID_FIXTURE || !site || !/^https:\/\/[a-z0-9-]+-3157\.app\.github\.dev$/.test(site)) return new Response(null, { status:404 });
  const id = "a7300000-0000-4000-8000-000000000002";
  const exp = Math.floor(Date.now()/1000)+3600;
  const enc = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const token = enc({alg:"HS256",typ:"JWT"})+"."+enc({sub:id,exp,aud:"authenticated",role:"authenticated"})+".bG9jYWwtZml4dHVyZQ";
  const response = NextResponse.redirect(new URL("/businesses/a7300000-0000-4000-9000-000000000001/sales",site),303);
  response.cookies.set("sb-127-auth-token","base64-"+enc({access_token:token,refresh_token:"local-only-fixture",expires_at:exp,expires_in:3600,token_type:"bearer",user:{id}}),{path:"/",httpOnly:true,secure:true,sameSite:"lax",maxAge:3600});
  return response;
}
TS
node --check api.cjs
DB_FIXTURE_DIR="$root" node api.cjs >api.log 2>&1 &
site="https://${CODESPACE_NAME}-3157.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}"
export NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55343 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=sb_publishable_local_fixture NEXT_PUBLIC_SITE_URL="$site" DEPOT_ANDROID_FIXTURE=1
echo "Building DepotFlow…"
env -i PATH="$PATH" HOME="$HOME" NEXT_PUBLIC_SUPABASE_URL="$NEXT_PUBLIC_SUPABASE_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" NEXT_PUBLIC_SITE_URL="$site" DEPOT_ANDROID_FIXTURE=1 ./node_modules/.bin/next build >build.log 2>&1 || { tail -28 build.log; exit 1; }
printf '\nOpen this private test link: %s/android-test\nKeep port 3157 Private. Stop the Codespace after testing.\n\n' "$site"
env -i PATH="$PATH" HOME="$HOME" NEXT_PUBLIC_SUPABASE_URL="$NEXT_PUBLIC_SUPABASE_URL" NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" NEXT_PUBLIC_SITE_URL="$site" DEPOT_ANDROID_FIXTURE=1 ./node_modules/.bin/next start --hostname 0.0.0.0 --port 3157
