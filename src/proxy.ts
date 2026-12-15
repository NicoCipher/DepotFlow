import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import type { Database } from "@/types/database";
import { supabaseConfig } from "@/lib/supabase/config";

export async function proxy(request: NextRequest) {
  // A private credential-ingress response must not refresh/write cookies.
  // This exact handler independently verifies signed Auth and active scope.
  if (request.nextUrl.pathname === "/_depotflow/phone-alerts/enrollment" ||
    request.nextUrl.pathname === "/_depotflow/phone-alerts/device") {
    const response = NextResponse.next({ request });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  let response = NextResponse.next({ request });
  const { url, key } = supabaseConfig();
  const supabase = createServerClient<Database>(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        const previousHeaders = response.headers;
        response = NextResponse.next({ request });
        previousHeaders.forEach((value, name) =>
          response.headers.set(name, value),
        );
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        Object.entries(headers).forEach(([name, value]) =>
          response.headers.set(name, value),
        );
      },
    },
  });
  await supabase.auth.getClaims();
  // Authenticated pages and redirects must never be shared by an intermediary.
  response.headers.set("Cache-Control", "private, no-store");
  return response;
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|manifest[.]webmanifest$|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
