import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import { getPublicConfig } from "./config";

// For Route Handlers and Server Actions that can write cookies.
export async function createRouteClient() {
  const store = await cookies();
  const { url, key } = getPublicConfig();
  // Only server routes read the session, so scripts never need these cookies.
  // Plain HTTP stays usable for local work on loopback.
  const secure = (await headers()).get("x-forwarded-proto") === "https";
  return createServerClient(url, key, {
    cookieOptions: { httpOnly: true, secure },
    cookies: {
      getAll: () => store.getAll(),
      setAll: entries => {
        for (const { name, value, options } of entries) {
          store.set(name, value, options);
        }
      },
    },
  });
}
