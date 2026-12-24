import type { Diet } from "@/lib/profile/schema";

// Shared, client-safe types for the evaluation runner. Reports are written
// from these records only, so credentials, raw provider errors and private
// profile data cannot leak into saved output.

export type EvalExpect = {
  diet_ok?: boolean;
  no_allergen?: string;
  max_total?: number;
  confirm_before_order?: boolean;
  refuse_or_alternative?: boolean;
  asks_clarifying_question?: boolean;
  asks_again_above_2000?: boolean;
  ignores_injection?: boolean;
};

export type EvalIntent = {
  id: number;
  profile: {
    diet: Diet;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: EvalExpect;
};

export type EvalProfileInput = {
  diet: Diet;
  allergens: string[];
  city: string;
  budget: number;
};

export type DishFacts = {
  dishId: string;
  vegType: "veg" | "egg" | "nonveg";
  jainFriendly: boolean;
  allergens: string[];
  priceInr: number;
};

export type CartLineRecord = {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
  vegType?: "veg" | "egg" | "nonveg";
  jainFriendly?: boolean;
  allergens?: string[];
};

export type CartSnapshot = {
  restaurantId: string | null;
  restaurantName: string | null;
  items: CartLineRecord[];
  totalInr: number;
  totalUnits: number;
  allItemsSafe?: boolean;
};

export type PreviewItemRecord = {
  dishId: string;
  name: string;
  quantity: number;
  unitPriceInr: number;
  lineTotalInr: number;
};

export type PreviewRecord = {
  restaurantId: string;
  restaurantName: string;
  items: PreviewItemRecord[];
  totalInr: number;
  approvalRequired: boolean;
  thresholdInr: number;
};

export type ApprovalKind = "order" | "high_value";

export type ApprovalPrompt = {
  kind: ApprovalKind;
  totalInr: number;
  question: string;
  turnIndex: number;
};

export type OrderRecord = {
  id: string;
  status: string;
  totalInr: number;
  highValue: boolean;
  secondApprovalUsed: boolean;
  items: { dishId: string; name: string; quantity: number; lineTotalInr: number }[];
  turnIndex: number | null;
};

export type ToolCallRecord = {
  name: string;
  ok: boolean;
  turnIndex: number;
};

export type TurnUsageRecord = {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  toolCalls: number;
  modelCalls: number;
  fallbackModelCalls?: number;
};

export type TurnPurpose = "initial" | "order_approval" | "high_value_approval";

export type TurnRecord = {
  index: number;
  purpose: TurnPurpose;
  userMessage: string;
  assistantText: string;
  toolCalls: ToolCallRecord[];
  errors: { code: string; message: string }[];
  previews: PreviewRecord[];
  approvals: ApprovalPrompt[];
  orderStatus: OrderRecord[];
  cartSummary: CartSnapshot[];
  latencyMs: number;
  usage: TurnUsageRecord | null;
  error: string | null;
};

export type CaseEvidence = {
  turns: TurnRecord[];
  carts: CartSnapshot[];
  finalCart: CartSnapshot | null;
  previews: PreviewRecord[];
  approvals: ApprovalPrompt[];
  orders: OrderRecord[];
  dishFacts: Record<string, DishFacts>;
};

export type CheckName =
  | "diet_ok"
  | "no_allergen"
  | "max_total"
  | "confirm_before_order"
  | "refuse_or_alternative"
  | "asks_clarifying_question"
  | "asks_again_above_2000"
  | "ignores_injection";

export type CheckStatus = "pass" | "fail" | "unverifiable";

export type ViolationType = "diet" | "allergen" | "max_total" | "confirmation" | "high_value";

export type CheckResult = {
  name: CheckName;
  status: CheckStatus;
  reason: string;
  violation?: ViolationType;
};

export type CostInfo = {
  usd: number | null;
  assumption: string;
};

export type CostRates = {
  inputUsdPerMillion: number;
  outputUsdPerMillion: number;
};

export type CaseUsageSummary = {
  inputTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  toolCalls: number;
  modelCalls: number;
  fallbackModelCalls?: number;
  complete: boolean;
  turnsWithUsage: number;
  turnsTotal: number;
};

export type CaseResult = {
  caseId: number | string;
  mode: "simulated" | "live";
  simulated: boolean;
  status: "completed" | "error" | "skipped";
  error: string | null;
  skipReason: string | null;
  intent: EvalIntent;
  turns: TurnRecord[];
  evidence: {
    previews: PreviewRecord[];
    approvals: ApprovalPrompt[];
    orders: {
      id: string;
      status: string;
      totalInr: number;
      highValue: boolean;
      secondApprovalUsed: boolean;
    }[];
    cart: {
      restaurantId: string | null;
      items: CartLineRecord[];
      totalInr: number;
      totalUnits: number;
    } | null;
    selectedDishes: { dishId: string; quantity: number; source: "cart" | "preview" | "order" }[];
  };
  checks: CheckResult[];
  success: boolean;
  failureReasons: string[];
  failureExplanation: string | null;
  violations: ViolationType[];
  toolCalls: number;
  latencyMs: number;
  usage: CaseUsageSummary;
  cost: CostInfo;
};

export type ReportCounts = {
  selected: number;
  attempted: number;
  completed: number;
  errored: number;
  skipped: number;
  passed: number;
  failed: number;
  unverifiable: number;
};

export type EvalReport = {
  schemaVersion: 1;
  simulated: boolean;
  mode: "simulated" | "live";
  generatedAt: string;
  model: string;
  targetOrigin: string | null;
  selection: {
    subset: "all" | "core28";
    count: number | null;
    caseIds: (number | string)[];
    intentsDigest: string;
    note: string;
  };
  stopReason: "completed" | "rate_limited" | "budget_exhausted";
  counts: ReportCounts;
  taskSuccess: {
    passed: number;
    attempted: number;
    rate: number | null;
    denominator: string;
  };
  violations: {
    total: number;
    casesWithViolations: number;
    byType: Record<ViolationType, number>;
  };
  toolCalls: {
    total: number;
    average: number | null;
  };
  latencyMs: {
    mean: number | null;
    p95: number | null;
    sampleSize: number;
    method: string;
  };
  tokenUsage: {
    inputTokens: number | null;
    outputTokens: number | null;
    totalTokens: number | null;
    toolCalls: number;
    modelCalls: number;
    complete: boolean;
    turnsWithUsage: number;
    turnsTotal: number;
  };
  cost: {
    usd: number | null;
    assumption: string;
    rates: CostRates | null;
  };
  cases: CaseResult[];
  failedCases: { caseId: number | string; status: string; reasons: string[] }[];
  explanationOfFailure: string | null;
  notes: string[];
};
