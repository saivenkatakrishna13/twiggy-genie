import { z } from "zod";

const publicConfig = z.object({
  url: z.url({ protocol: /^https?$/ }),
  key: z.string().startsWith("sb_publishable_").min(16),
});

export function getPublicConfig() {
  const result = publicConfig.safeParse({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  if (!result.success) {
    throw new Error("Check the Supabase project URL and publishable key in .env.local");
  }
  return result.data;
}
