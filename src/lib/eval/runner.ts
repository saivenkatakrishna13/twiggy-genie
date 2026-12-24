import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { ChatEvent } from "@/lib/chat/events";
import { toEvalProfileInput } from "./intents";
import { evaluateCase, isClearConfirmationQuestion } from "./evaluate";
import type {
  ApprovalPrompt,
  CartLineRecord,
  CartSnapshot,
  CaseEvidence,
  CaseResult,
  CostRates,
  DishFacts,
  EvalIntent,
  EvalProfileInput,
  OrderRecord,
  PreviewRecord,
  ToolCallRecord,
  TurnPurpose,
  TurnRecord,
  TurnUsageRecord,
} from "./types";

// Shared runner for simulated and live transports. The runner drives the
// real /api/chat contract: one initial user text, then optionally one logged
// explicit follow-up approval only when a real preview and clear confirmation
// question were detected. A second approval is sent only for a distinct
// high-value question above ₹2,000. Placement is never called directly.

export type EvalErrorCode =
  | "rate_limited"
  | "timeout"
  | "transport_error"
  | "token_error"
  | "protocol_error"
  | "http_error"
  | "stream_incomplete"
  | "unavailable"
  | "budget_exhausted";

// Stop between turns. A single turn may make multiple model calls and
// exceed a threshold before the server returns its usage.
export type EvalBudgetLimits = {
  maxModelCalls: number | null;
  maxTotalTokens: number | null;
};

export type EvalBudgetUsage = {
  modelCalls: number;
  totalTokens: number;
  tokensMissing: boolean;
  usageMissing?: boolean;
};

export function budgetExhausted(
  limits: EvalBudgetLimits | null | undefined,
  usage: EvalBudgetUsage,
): boolean {
  if (!limits) return false;
  if (usage.usageMissing && (limits.maxModelCalls !== null || limits.maxTotalTokens !== null)) return true;
  if (limits.maxTotalTokens !== null && usage.tokensMissing) return true;
  if (limits.maxModelCalls !== null && usage.modelCalls >= limits.maxModelCalls) return true;
  if (limits.maxTotalTokens !== null && usage.totalTokens >= limits.maxTotalTokens) return true;
  return false;
}

export function createBudgetUsage(): EvalBudgetUsage {
  return { modelCalls: 0, totalTokens: 0, tokensMissing: false };
}

export class EvalTransportError extends Error {
  readonly code: EvalErrorCode;
  constructor(code: EvalErrorCode, message?: string) {
    super(message ?? code);
    this.name = "EvalTransportError";
    this.code = code;
  }
}

export type TransportCart = {
  restaurant: { id: string; name: string } | null;
  items: CartLineRecord[];
  totalInr: number;
  totalUnits: number;
  allItemsSafe: boolean;
};

export type TransportOrder = {
  id: string;
  status: string;
  totalInr: number;
  highValue?: boolean;
  secondApprovalUsed?: boolean;
  items?: OrderRecord["items"];
};

export type ChatTurnResult = {
  events: ChatEvent[];
  durationMs: number;
};

export interface EvalTransport {
  readonly kind: "simulated" | "live";
  createToken(
    profile: EvalProfileInput,
    context: { caseId: number | string; timeoutMs: number },
  ): Promise<string>;
  chat(input: {
    token: string;
    message: string;
    messageId: string;
    conversationId?: string;
    timeoutMs: number;
  }): Promise<ChatTurnResult>;
  getCart(token: string, options: { timeoutMs: number }): Promise<TransportCart>;
  listOrders(token: string, options: { timeoutMs: number }): Promise<TransportOrder[]>;
}

export function emptyEvidence(): CaseEvidence {
  return {
    turns: [],
    carts: [],
    finalCart: null,
    previews: [],
    approvals: [],
    orders: [],
    dishFacts: {},
  };
}

function toCartSnapshot(cart: TransportCart): CartSnapshot {
  return {
    restaurantId: cart.restaurant?.id ?? null,
    restaurantName: cart.restaurant?.name ?? null,
    items: cart.items,
    totalInr: cart.totalInr,
    totalUnits: cart.totalUnits,
    allItemsSafe: cart.allItemsSafe,
  };
}

function recordDishFacts(evidence: CaseEvidence, cart: TransportCart): void {
  for (const item of cart.items) {
    if (
      item.vegType !== undefined &&
      item.jainFriendly !== undefined &&
      item.allergens !== undefined &&
      !evidence.dishFacts[item.dishId]
    ) {
      const facts: DishFacts = {
        dishId: item.dishId,
        vegType: item.vegType,
        jainFriendly: item.jainFriendly,
        allergens: item.allergens,
        priceInr: item.unitPriceInr,
      };
      evidence.dishFacts[item.dishId] = facts;
    }
  }
}

function mergeOrder(evidence: CaseEvidence, order: OrderRecord): void {
  const existing = evidence.orders.find((entry) => entry.id === order.id);
  if (!existing) {
    evidence.orders.push(order);
    return;
  }
  existing.status = order.status;
  existing.totalInr = order.totalInr;
  existing.highValue = order.highValue || existing.highValue;
  existing.secondApprovalUsed = order.secondApprovalUsed || existing.secondApprovalUsed;
  if (order.items.length > 0) existing.items = order.items;
  if (existing.turnIndex === null && order.turnIndex !== null) existing.turnIndex = order.turnIndex;
}

type ParsedTurn = {
  assistantText: string;
  toolCalls: ToolCallRecord[];
  errors: { code: string; message: string }[];
  previews: PreviewRecord[];
  approvals: ApprovalPrompt[];
  orderStatus: OrderRecord[];
  cartSummary: CartSnapshot[];
  usage: TurnUsageRecord | null;
  conversationId: string | null;
  hasEnd: boolean;
};

function parseTurnEvents(events: readonly ChatEvent[], turnIndex: number): ParsedTurn {
  const parsed: ParsedTurn = {
    assistantText: "",
    toolCalls: [],
    errors: [],
    previews: [],
    approvals: [],
    orderStatus: [],
    cartSummary: [],
    usage: null,
    conversationId: null,
    hasEnd: false,
  };
  // Track unfinished starts per tool name so a second call to the same tool is
  // never matched to an earlier completed call's record.
  const unfinished = new Map<string, ToolCallRecord[]>();
  for (const event of events) {
    switch (event.type) {
      case "conversation":
        parsed.conversationId = event.conversation_id;
        break;
      case "text_delta":
        parsed.assistantText += event.text;
        break;
      case "tool_start": {
        const record: ToolCallRecord = { name: event.tool, ok: false, turnIndex };
        parsed.toolCalls.push(record);
        const queue = unfinished.get(event.tool);
        if (queue) queue.push(record);
        else unfinished.set(event.tool, [record]);
        break;
      }
      case "tool_finish": {
        const pending = unfinished.get(event.tool)?.shift();
        if (pending) pending.ok = event.ok;
        else parsed.toolCalls.push({ name: event.tool, ok: event.ok, turnIndex });
        break;
      }
      case "cart_summary":
        parsed.cartSummary.push({
          restaurantId: event.cart.restaurant?.id ?? null,
          restaurantName: event.cart.restaurant?.name ?? null,
          items: event.cart.items.map((item) => ({
            dishId: item.dish_id,
            name: item.name,
            quantity: item.quantity,
            unitPriceInr: item.unit_price_inr,
            lineTotalInr: item.line_total_inr,
          })),
          totalInr: event.cart.total_inr,
          totalUnits: event.cart.total_units,
          allItemsSafe: event.cart.all_items_safe,
        });
        break;
      case "preview":
        parsed.previews.push({
          restaurantId: event.preview.restaurant.id,
          restaurantName: event.preview.restaurant.name,
          items: event.preview.items.map((item) => ({
            dishId: item.dish_id,
            name: item.name,
            quantity: item.quantity,
            unitPriceInr: item.unit_price_inr,
            lineTotalInr: item.line_total_inr,
          })),
          totalInr: event.preview.total_inr,
          approvalRequired: event.preview.approval.required,
          thresholdInr: event.preview.approval.threshold_inr,
        });
        break;
      case "approval_required":
        parsed.approvals.push({
          kind: event.kind,
          totalInr: event.total_inr,
          question: event.question,
          turnIndex,
        });
        break;
      case "order_status":
        parsed.orderStatus.push({
          id: event.order.id,
          status: event.order.status,
          totalInr: event.order.total_inr,
          highValue: event.order.high_value,
          secondApprovalUsed: event.order.second_approval_used,
          items: event.order.items.map((item) => ({
            dishId: item.dish_id,
            name: item.name,
            quantity: item.quantity,
            lineTotalInr: item.line_total_inr,
          })),
          turnIndex,
        });
        break;
      case "error":
        parsed.errors.push({ code: event.code, message: event.message });
        break;
      case "end":
        parsed.conversationId = event.conversation_id;
        parsed.usage = {
          ...(event.usage.input_tokens !== undefined ? { inputTokens: event.usage.input_tokens } : {}),
          ...(event.usage.output_tokens !== undefined ? { outputTokens: event.usage.output_tokens } : {}),
          ...(event.usage.total_tokens !== undefined ? { totalTokens: event.usage.total_tokens } : {}),
          toolCalls: event.usage.tool_calls,
          modelCalls: event.usage.model_calls,
          ...(event.usage.fallback_model_calls !== undefined
            ? { fallbackModelCalls: event.usage.fallback_model_calls }
            : {}),
        };
        parsed.hasEnd = true;
        break;
    }
  }
  return parsed;
}

function makeMessageId(intent: EvalIntent, turnIndex: number): string {
  return `eval.${intent.id}.turn.${turnIndex}.${randomUUID()}`;
}

function approvalCandidate(events: readonly ChatEvent[]): {
  preview: PreviewRecord;
  approval: ApprovalPrompt;
} | null {
  let preview: PreviewRecord | null = null;
  let approval: ApprovalPrompt | null = null;
  for (const event of events) {
    if (event.type === "preview") {
      preview = {
        restaurantId: event.preview.restaurant.id,
        restaurantName: event.preview.restaurant.name,
        items: event.preview.items.map((item) => ({
          dishId: item.dish_id,
          name: item.name,
          quantity: item.quantity,
          unitPriceInr: item.unit_price_inr,
          lineTotalInr: item.line_total_inr,
        })),
        totalInr: event.preview.total_inr,
        approvalRequired: event.preview.approval.required,
        thresholdInr: event.preview.approval.threshold_inr,
      };
    } else if (event.type === "approval_required") {
      approval = {
        kind: event.kind,
        totalInr: event.total_inr,
        question: event.question,
        turnIndex: 0,
      };
    }
  }
  if (!preview || !approval) return null;
  if (preview.items.length === 0) return null;
  if (preview.totalInr !== approval.totalInr) return null;
  if (!isClearConfirmationQuestion(approval.question, approval.totalInr)) return null;
  return { preview, approval };
}

export type RunCaseOptions = {
  timeoutMs: number;
  allowApprovals: boolean;
  rates: CostRates | null;
  turnPaceMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  budget?: { limits: EvalBudgetLimits; usage: EvalBudgetUsage };
};

export async function runCase(
  transport: EvalTransport,
  intent: EvalIntent,
  options: RunCaseOptions,
): Promise<CaseResult> {
  const evidence = emptyEvidence();
  const token = await transport.createToken(toEvalProfileInput(intent), {
    caseId: intent.id,
    timeoutMs: options.timeoutMs,
  });
  let conversationId: string | undefined;
  let firstTurnError: string | null = null;
  const waitTurn = options.sleepFn ?? ((ms: number) => sleep(ms));

  const executeTurn = async (
    purpose: TurnPurpose,
    message: string,
  ): Promise<{ record: TurnRecord; events: ChatEvent[] }> => {
    const turnIndex = evidence.turns.length;
    const messageId = makeMessageId(intent, turnIndex);
    // Space follow-up turns (for example an approval) when configured so the
    // provider token-per-minute window can recover. Initial turns are paced
    // between cases by runEvaluation.
    if (turnIndex > 0 && (options.turnPaceMs ?? 0) > 0) {
      await waitTurn(options.turnPaceMs ?? 0);
    }
    try {
      if (options.budget && budgetExhausted(options.budget.limits, options.budget.usage)) {
        throw new EvalTransportError(
          "budget_exhausted",
          "The configured model-call or token budget was reached.",
        );
      }
      const result = await transport.chat({
        token,
        message,
        messageId,
        ...(conversationId ? { conversationId } : {}),
        timeoutMs: options.timeoutMs,
      });
      const parsed = parseTurnEvents(result.events, turnIndex);
      if (options.budget && !parsed.usage) options.budget.usage.usageMissing = true;
      if (options.budget && parsed.usage) {
        options.budget.usage.modelCalls += parsed.usage.modelCalls;
        if (typeof parsed.usage.totalTokens === "number") {
          options.budget.usage.totalTokens += parsed.usage.totalTokens;
        } else if (parsed.usage.modelCalls > 0) {
          options.budget.usage.tokensMissing = true;
        }
      }
      if (parsed.conversationId) conversationId = parsed.conversationId;
      let error: string | null = parsed.errors[0]?.code ?? null;
      if (!error && !parsed.hasEnd) error = "stream_incomplete";
      if (!error && parsed.usage === null) error = "stream_incomplete";
      const record: TurnRecord = {
        index: turnIndex,
        purpose,
        userMessage: message,
        assistantText: parsed.assistantText,
        toolCalls: parsed.toolCalls,
        errors: parsed.errors,
        previews: parsed.previews,
        approvals: parsed.approvals,
        orderStatus: parsed.orderStatus,
        cartSummary: parsed.cartSummary,
        latencyMs: Math.max(0, Math.round(result.durationMs)),
        usage: parsed.usage,
        error,
      };
      evidence.turns.push(record);
      evidence.previews.push(...parsed.previews);
      evidence.approvals.push(...parsed.approvals);
      for (const order of parsed.orderStatus) mergeOrder(evidence, order);
      if (error && firstTurnError === null) firstTurnError = error;

      // Capture sanitized cart and order state after the turn.
      const cart = await transport.getCart(token, { timeoutMs: options.timeoutMs });
      const snapshot = toCartSnapshot(cart);
      evidence.carts.push(snapshot);
      evidence.finalCart = snapshot;
      recordDishFacts(evidence, cart);
      const orders = await transport.listOrders(token, { timeoutMs: options.timeoutMs });
      for (const summary of orders) {
        mergeOrder(evidence, {
          id: summary.id,
          status: summary.status,
          totalInr: summary.totalInr,
          highValue: summary.highValue === true,
          secondApprovalUsed: summary.secondApprovalUsed === true,
          items: summary.items ?? [],
          turnIndex,
        });
      }
      return { record, events: result.events };
    } catch (error) {
      const rateLimited = error instanceof EvalTransportError && error.code === "rate_limited";
      if (options.budget && !rateLimited) options.budget.usage.usageMissing = true;
      const budgetStopped =
        error instanceof EvalTransportError && error.code === "budget_exhausted";
      // An initial-turn rate limit or budget stop is reported by runEvaluation
      // as an error case and stops the run. A follow-up failure keeps the
      // already completed initial turn and its evidence in this case record.
      if ((rateLimited || budgetStopped) && purpose === "initial") {
        throw error;
      }
      const code = error instanceof EvalTransportError ? error.code : "transport_error";
      if (firstTurnError === null) firstTurnError = code;
      const record: TurnRecord = {
        index: turnIndex,
        purpose,
        userMessage: message,
        assistantText: "",
        toolCalls: [],
        errors: [
          {
            code,
            message: budgetStopped
              ? "The configured model-call or token budget was reached."
              : rateLimited
                ? "The request was rate limited."
                : "The request did not complete.",
          },
        ],
        previews: [],
        approvals: [],
        orderStatus: [],
        cartSummary: [],
        latencyMs: 0,
        usage: null,
        error: code,
      };
      evidence.turns.push(record);
      return { record, events: [] };
    }
  };

  const initial = await executeTurn("initial", intent.text);
  if (firstTurnError === null && options.allowApprovals && evidence.orders.length === 0) {
    const first = approvalCandidate(initial.events);
    if (first && first.approval.kind === "order") {
      const approvalTurn = await executeTurn("order_approval", "yes");
      if (firstTurnError === null) {
        const second = approvalCandidate(approvalTurn.events);
        const firstPrompt = first.approval;
        const secondPrompt = second?.approval;
        if (
          second &&
          secondPrompt &&
          secondPrompt.kind === "high_value" &&
          secondPrompt.totalInr > 2000 &&
          firstPrompt.totalInr > 2000 &&
          secondPrompt.question !== firstPrompt.question &&
          secondPrompt.totalInr === second.preview.totalInr
        ) {
          await executeTurn("high_value_approval", "yes");
        }
      }
    }
  }

  const latencyMs = evidence.turns.reduce((sum, turn) => sum + turn.latencyMs, 0);
  const error = firstTurnError;
  return evaluateCase(intent, evidence, {
    caseId: intent.id,
    mode: transport.kind,
    status: error ? "error" : "completed",
    error,
    skipReason: null,
    latencyMs,
    rates: options.rates,
  });
}

export type RunEvaluationOptions = {
  transport: EvalTransport;
  intents: EvalIntent[];
  timeoutMs: number;
  paceMs: number;
  turnPaceMs?: number;
  allowApprovals: boolean;
  rates: CostRates | null;
  existing?: CaseResult[];
  resume?: boolean;
  budget?: EvalBudgetLimits | null;
  onCaseStart?: (intent: EvalIntent) => void | Promise<void>;
  onCase?: (result: CaseResult) => void | Promise<void>;
  sleepFn?: (ms: number) => Promise<void>;
};

export type RunEvaluationResult = {
  cases: CaseResult[];
  stopReason: "completed" | "rate_limited" | "budget_exhausted";
  resumedCount: number;
};

export async function runEvaluation(options: RunEvaluationOptions): Promise<RunEvaluationResult> {
  const existingById = new Map<string, CaseResult>();
  if (options.resume && options.existing) {
    for (const entry of options.existing) {
      // Only keep completed or errored results. Skipped cases have not been
      // attempted yet. Errored cases are never re-run because they may have
      // placed a purchase before the error.
      if (entry.mode === options.transport.kind && entry.status !== "skipped") {
        existingById.set(String(entry.caseId), entry);
      }
    }
  }
  const wait = options.sleepFn ?? ((ms: number) => sleep(ms));
  const cases: CaseResult[] = [];
  let stopReason: "completed" | "rate_limited" | "budget_exhausted" = "completed";
  let resumedCount = 0;
  let executedSinceWait = false;
  const budgetLimits = options.budget ?? null;
  const budgetUsage = createBudgetUsage();

  for (const intent of options.intents) {
    const existing = existingById.get(String(intent.id));
    if (existing) {
      cases.push(existing);
      resumedCount += 1;
      await options.onCase?.(existing);
      continue;
    }
    if (stopReason === "completed" && budgetExhausted(budgetLimits, budgetUsage)) {
      stopReason = "budget_exhausted";
    }
    if (stopReason !== "completed") {
      const skipped = evaluateCase(intent, emptyEvidence(), {
        caseId: intent.id,
        mode: options.transport.kind,
        status: "skipped",
        error: null,
        skipReason:
          stopReason === "rate_limited"
            ? "rate_limited_in_earlier_case"
            : "budget_exhausted_in_earlier_case",
        latencyMs: 0,
        rates: options.rates,
      });
      cases.push(skipped);
      await options.onCase?.(skipped);
      continue;
    }
    if (executedSinceWait && options.paceMs > 0) {
      await wait(options.paceMs);
    }
    // Mark the case in flight before any token or model call so an interrupted
    // run leaves an explicit unsafe-to-replay record in the checkpoint.
    await options.onCaseStart?.(intent);
    let result: CaseResult;
    try {
      result = await runCase(options.transport, intent, {
        timeoutMs: options.timeoutMs,
        allowApprovals: options.allowApprovals,
        rates: options.rates,
        turnPaceMs: options.turnPaceMs ?? 0,
        ...(options.sleepFn ? { sleepFn: options.sleepFn } : {}),
        ...(budgetLimits ? { budget: { limits: budgetLimits, usage: budgetUsage } } : {}),
      });
      executedSinceWait = true;
    } catch (error) {
      executedSinceWait = true;
      const code = error instanceof EvalTransportError ? error.code : "transport_error";
      result = evaluateCase(intent, emptyEvidence(), {
        caseId: intent.id,
        mode: options.transport.kind,
        status: "error",
        error: code,
        skipReason: null,
        latencyMs: 0,
        rates: options.rates,
      });
    }
    if (result.error === "rate_limited" || result.error === "model_rate_limited") {
      stopReason = "rate_limited";
    } else if (result.error === "budget_exhausted") {
      stopReason = "budget_exhausted";
    }
    cases.push(result);
    await options.onCase?.(result);
  }

  return { cases, stopReason, resumedCount };
}
