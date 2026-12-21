import "server-only";
import { z } from "zod";
import { getPublicConfig } from "@/lib/supabase/config";

const secretKeySchema = z.string().trim().min(16);

export type ProvisioningConfig = {
  url: string;
  publishableKey: string;
  secretKey: string;
};

// Read the privileged key only on the server and only when a request needs it.
// Missing settings return null so the app, build and tests work without secrets.
export function getProvisioningConfig(): ProvisioningConfig | null {
  let publicConfig: { url: string; key: string };
  try {
    publicConfig = getPublicConfig();
  } catch {
    return null;
  }
  const secret = secretKeySchema.safeParse(process.env.SUPABASE_SECRET_KEY);
  if (!secret.success) {
    return null;
  }
  return {
    url: publicConfig.url,
    publishableKey: publicConfig.key,
    secretKey: secret.data,
  };
}
