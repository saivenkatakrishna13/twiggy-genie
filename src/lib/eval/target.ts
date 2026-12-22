// Target URL guard for live evaluation. Live mode never sends credentials to
// an arbitrary endpoint: only HTTPS (or loopback HTTP for local development),
// no URL credentials, no path/query/hash, and every request uses the same
// trusted origin.

export const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);

export type TrustedTarget = {
  origin: string;
  baseUrl: URL;
};

export type TargetResult =
  | { ok: true; target: TrustedTarget }
  | { ok: false; reason: string };

export function parseTrustedTarget(raw: string | undefined): TargetResult {
  const trimmed = (raw ?? "").trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      reason: "Live mode requires --target with a trusted HTTPS (or local loopback HTTP) origin.",
    };
  }
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: "Target URL is not valid." };
  }
  if (url.username.length > 0 || url.password.length > 0) {
    return { ok: false, reason: "Target URL must not contain credentials." };
  }
  if (url.search.length > 0 || url.hash.length > 0) {
    return { ok: false, reason: "Target URL must not contain a query string or hash." };
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    return { ok: false, reason: "Use only the scheme and host in the target URL." };
  }
  const host = url.hostname.toLowerCase();
  const loopback = LOOPBACK_HOSTS.has(host);
  if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) {
    return { ok: false, reason: "HTTPS is required unless the target is local loopback (127.0.0.1, localhost or [::1])." };
  }
  const origin = url.origin;
  return { ok: true, target: { origin, baseUrl: new URL(origin) } };
}
