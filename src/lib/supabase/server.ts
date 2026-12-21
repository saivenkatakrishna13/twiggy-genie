import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getPublicConfig } from "./config";

// For Route Handlers and Server Actions that can write cookies.
export async function createRouteClient() {
  const store = await cookies();
  const { url, key } = getPublicConfig();
  return createServerClient(url, key, {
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
