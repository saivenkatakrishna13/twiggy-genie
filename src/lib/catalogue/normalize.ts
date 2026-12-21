// Shared text normalization for catalogue search and city matching.

export function normalizeText(value: string): string {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function normalizeCity(value: string): string {
  return normalizeText(value);
}
