// Deterministic approval phrase detection. Only an unambiguous short approval
// for the most recent server-side pending preview can authorize placement.
// Negations, quoted text, mixed edits and extra conditions are never approvals.

const APPROVAL_PHRASES = new Set([
  "yes",
  "yes please",
  "yes place the order",
  "yes place it",
  "yes confirm",
  "yes approve",
  "yes go ahead",
  "place the order",
  "place it",
  "confirm",
  "confirm the order",
  "approve",
  "approve the order",
  "go ahead",
]);

export function isExplicitApproval(message: string): boolean {
  const raw = message.trim();
  if (raw.length === 0 || raw.length > 60) {
    return false;
  }
  // Reject quoted text, questions and assistant/transcript quotes.
  if (/["'`“”‘’?]/.test(raw)) {
    return false;
  }
  const normalized = raw
    .toLowerCase()
    .replace(/[.,!?;:]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return APPROVAL_PHRASES.has(normalized);
}

export function orderApprovalQuestion(totalInr: number): string {
  return `Your order total is ₹${totalInr}. Reply "yes" to place this order.`;
}

export function highValueApprovalQuestion(totalInr: number): string {
  return `This order total is ₹${totalInr}, above the ₹2,000 limit. Reply "yes" to approve this charge.`;
}
