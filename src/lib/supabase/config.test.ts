import { afterEach, expect, it, vi } from "vitest";
import { getPublicConfig } from "./config";

afterEach(() => { vi.unstubAllEnvs(); });

it("reads only the public project settings", () => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  expect(getPublicConfig()).toEqual({url: "https://example.supabase.co", key: "sb_publishable_test"});
});

it.each(["", "sb_secret_example"])("rejects missing or privileged keys without logging values", key => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", key);
  expect(getPublicConfig).toThrow(/^Check the Supabase project URL and publishable key in .env.local$/);
});
