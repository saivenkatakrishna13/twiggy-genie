"use client";

import { useState } from "react";
import type { CartItemView, CartView, MutateCartInput } from "@/lib/cart/schema";
import type { Order, PreviewResponse } from "@/lib/orders/schema";
import {
  placeOrder,
  previewOrder,
  type ApiError,
} from "@/lib/web/api";
import {
  allergenLabel,
  formatEta,
  formatInr,
  jainLabel,
  spiceLabel,
  vegLabel,
} from "@/lib/web/format";
import {
  CartIcon,
  LeafBadge,
  MinusIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/Icons";

type CartPanelProps = {
  cart: CartView | null;
  loading: boolean;
  error: string | null;
  busy: boolean;
  message: string | null;
  onRetry: () => void;
  onMutate: (input: MutateCartInput) => Promise<ApiError | null>;
  onOrderPlaced: (order: Order) => void;
  onSessionExpired: () => void;
  onViewOrders: () => void;
};

type ApprovalStage = {
  confirmationId: string;
  expiresAt: string;
  totalInr: number;
  message: string;
};

const REFRESH_PREVIEW_CODES = new Set([
  "confirmation_expired",
  "confirmation_used",
  "confirmation_stale",
  "confirmation_invalid",
  "cart_changed",
  "profile_changed",
  "price_changed",
  "cart_empty",
  "cart_unsafe",
  "budget_exceeded",
  "restaurant_closed",
]);

function safetyReasonText(reason: string | null): string {
  switch (reason) {
    case "DIET_MISMATCH":
      return "This dish does not match your diet.";
    case "ALLERGEN_CONFLICT":
      return "This dish contains an allergen you avoid.";
    case "PROFILE_INCOMPLETE":
      return "Complete your profile so Twiggy can check this dish.";
    case "SAFETY_DATA_MISSING":
      return "Safety data is missing for this dish.";
    default:
      return "This dish is not safe for your profile.";
  }
}

export function CartPanel({
  cart,
  loading,
  error,
  busy,
  message,
  onRetry,
  onMutate,
  onOrderPlaced,
  onSessionExpired,
  onViewOrders,
}: CartPanelProps) {
  const [actionError, setActionError] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [approval, setApproval] = useState<ApprovalStage | null>(null);
  const [checkoutStep, setCheckoutStep] = useState<"idle" | "previewing" | "placing">("idle");
  const [placed, setPlaced] = useState<Order | null>(null);

  const cartVersion = cart?.version ?? null;
  const previewVersion = preview?.cartVersion ?? null;
  if (previewVersion !== null && cartVersion !== null && previewVersion !== cartVersion) {
    setPreview(null);
    setApproval(null);
    setCheckoutStep("idle");
    setActionError("Your cart changed. Review the order again before placing it.");
  }

  async function runMutation(input: MutateCartInput) {
    if (busy) return;
    setActionError(null);
    const result = await onMutate(input);
    if (result) setActionError(result.message);
  }

  async function handlePreview() {
    if (checkoutStep !== "idle") return;
    setActionError(null);
    setConfirmClear(false);
    setCheckoutStep("previewing");
    const result = await previewOrder();
    setCheckoutStep("idle");
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setActionError(result.message);
      return;
    }
    setPlaced(null);
    setApproval(null);
    setPreview(result.data);
  }

  async function handlePlace(confirmationId: string) {
    if (checkoutStep !== "idle") return;
    setActionError(null);
    setCheckoutStep("placing");
    const result = await placeOrder(confirmationId);
    setCheckoutStep("idle");
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setActionError(result.message);
      if (REFRESH_PREVIEW_CODES.has(result.code)) {
        setPreview(null);
        setApproval(null);
      }
      return;
    }
    if (result.data.status === "confirmation_required") {
      setApproval({
        confirmationId: result.data.confirmationId,
        expiresAt: result.data.expiresAt,
        totalInr: result.data.totalInr,
        message: result.data.message,
      });
      return;
    }
    setPlaced(result.data.order);
    setPreview(null);
    setApproval(null);
    onOrderPlaced(result.data.order);
  }

  function cancelApproval() {
    setApproval(null);
    setPreview(null);
    setActionError("Order not placed. Your cart is unchanged.");
  }

  const items = cart?.items ?? [];
  const canReview =
    Boolean(cart) && items.length > 0 && cart!.allItemsSafe && !busy && checkoutStep === "idle";

  return (
    <section aria-labelledby="cart-heading" className="flex flex-col gap-4">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="cart-heading" className="text-lg font-bold tracking-tight">
          Your cart
        </h2>
        {cart?.restaurant ? (
          <p className="min-w-0 truncate text-xs text-muted">from {cart.restaurant.name}</p>
        ) : null}
      </div>

      {message ? (
        <p role="status" className="rounded-xl border border-leaf/30 bg-leaf/10 px-3 py-2 text-sm text-leaf-dark">
          {message}
        </p>
      ) : null}

      {placed ? (
        <div role="status" className="rounded-2xl border border-leaf/40 bg-leaf/10 p-4">
          <p className="text-sm font-bold text-leaf-dark">Order placed (simulated)</p>
          <p className="mt-1 text-sm text-ink">
            {placed.restaurant.name} · {formatInr(placed.totalInr)} · {placed.totalUnits}{" "}
            {placed.totalUnits === 1 ? "item" : "items"}
          </p>
          <p className="mt-1 text-xs text-muted">
            Delivery is simulated. Track the status in Orders.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onViewOrders}
              className="min-h-10 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-ivory hover:bg-leaf-dark"
            >
              Track this order
            </button>
            <button
              type="button"
              onClick={() => setPlaced(null)}
              className="min-h-10 rounded-xl border border-line bg-white px-4 py-2 text-sm font-semibold text-ink hover:bg-ivory"
            >
              Dismiss
            </button>
          </div>
        </div>
      ) : null}

      {loading && !cart ? (
        <p role="status" className="rounded-xl border border-line bg-paper px-4 py-3 text-sm text-muted">
          Loading your cart…
        </p>
      ) : null}

      {error ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-semibold">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-2 min-h-9 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-900 hover:bg-red-100"
          >
            Reload cart
          </button>
        </div>
      ) : null}

      {cart && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-paper p-5 text-sm text-muted">
          <p className="font-semibold text-ink">Your cart is empty.</p>
          <p className="mt-1 leading-relaxed">
            Add a dish from Browse, or ask Twiggy Genie to suggest something from your city.
          </p>
        </div>
      ) : null}

      {cart && items.length > 0 ? (
        <ul className="space-y-2.5">
          {items.map((item) => (
            <CartItemRow
              key={item.dishId}
              item={item}
              busy={busy || checkoutStep !== "idle"}
              onIncrease={() =>
                void runMutation({ action: "set_quantity", dishId: item.dishId, quantity: item.quantity + 1 })
              }
              onDecrease={() =>
                void runMutation({ action: "set_quantity", dishId: item.dishId, quantity: item.quantity - 1 })
              }
              onRemove={() => void runMutation({ action: "remove", dishId: item.dishId })}
            />
          ))}
        </ul>
      ) : null}

      {cart && cart.warnings.length > 0 ? (
        <ul className="space-y-1.5" aria-label="Cart warnings">
          {cart.warnings.map((warning) => (
            <li
              key={warning.code}
              className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs leading-relaxed text-orange-950"
            >
              {warning.message}
            </li>
          ))}
        </ul>
      ) : null}

      {cart && items.length > 0 && !cart.allItemsSafe ? (
        <p className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-900">
          Remove unsafe items before reviewing your order.
        </p>
      ) : null}

      {actionError ? (
        <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          {actionError}
        </p>
      ) : null}

      {cart && items.length > 0 && !preview ? (
        <div className="rounded-2xl border border-line bg-paper p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm text-muted">
              {cart.totalUnits} {cart.totalUnits === 1 ? "item" : "items"}
            </p>
            <p className="text-lg font-bold">{formatInr(cart.totalInr)}</p>
          </div>
          {cart.budget.storedDefaultBudgetInr != null ? (
            <p className="mt-1 text-xs text-muted">
              Default budget: {formatInr(cart.budget.storedDefaultBudgetInr)}
            </p>
          ) : null}
          <button
            type="button"
            onClick={() => void handlePreview()}
            disabled={!canReview}
            className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-carrot-dark disabled:opacity-50"
          >
            {checkoutStep === "previewing" ? "Checking your order…" : "Review order"}
          </button>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {confirmClear ? (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-semibold text-ink">Clear the whole cart?</span>
                <button
                  type="button"
                  disabled={busy || checkoutStep !== "idle"}
                  onClick={() => {
                    setConfirmClear(false);
                    void runMutation({ action: "clear" });
                  }}
                  className="min-h-9 rounded-lg bg-red-700 px-3 py-1.5 font-semibold text-white disabled:opacity-50"
                >
                  Yes, clear cart
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-9 rounded-lg border border-line bg-white px-3 py-1.5 font-semibold text-ink"
                >
                  Keep items
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || checkoutStep !== "idle"}
                onClick={() => setConfirmClear(true)}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-muted hover:bg-ivory hover:text-ink disabled:opacity-50"
              >
                <TrashIcon />
                Clear cart
              </button>
            )}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="rounded-2xl border border-line bg-paper p-4">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-leaf">Order preview</p>
          <h3 className="mt-1 text-base font-bold tracking-tight">{preview.restaurant.name}</h3>
          <ul className="mt-3 space-y-1.5 border-b border-line pb-3 text-sm">
            {preview.items.map((item) => (
              <li key={item.dishId} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  {item.name} <span className="text-muted">× {item.quantity}</span>
                </span>
                <span className="shrink-0 font-medium">{formatInr(item.lineTotalInr)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Subtotal</dt>
              <dd>{formatInr(preview.subtotalInr)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-base font-bold">
              <dt>Total</dt>
              <dd>{formatInr(preview.totalInr)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-muted">Approx. arrival</dt>
              <dd>{formatEta(preview.estimatedDelivery.etaMinutes)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-relaxed text-muted">
            Arrival is an estimate from your city centre. Delivery is simulated.
          </p>

          {preview.warnings.length > 0 ? (
            <ul className="mt-3 space-y-1.5" aria-label="Order warnings">
              {preview.warnings.map((warning) => (
                <li
                  key={warning.code}
                  className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs text-orange-950"
                >
                  {warning.message}
                </li>
              ))}
            </ul>
          ) : null}

          {preview.approval.required ? (
            <p className="mt-3 rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-xs leading-relaxed text-orange-950">
              This order is above {formatInr(preview.approval.thresholdInr)}. For your safety you
              will confirm it twice.
            </p>
          ) : null}

          {approval ? (
            <div className="mt-4 rounded-xl border-2 border-carrot/50 bg-orange-50 p-4">
              <p className="text-sm font-bold text-orange-950">Second confirmation needed</p>
              <p className="mt-1 text-sm leading-relaxed text-orange-950">{approval.message}</p>
              <p className="mt-1 text-xs text-orange-900">
                Total {formatInr(approval.totalInr)}. This approval expires at{" "}
                {approval.expiresAt ? new Date(approval.expiresAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" }) : "soon"}.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={checkoutStep !== "idle"}
                  onClick={() => void handlePlace(approval.confirmationId)}
                  className="min-h-11 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark disabled:opacity-50"
                >
                  {checkoutStep === "placing" ? "Placing order…" : "Approve and place order"}
                </button>
                <button
                  type="button"
                  disabled={checkoutStep !== "idle"}
                  onClick={cancelApproval}
                  className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory disabled:opacity-50"
                >
                  Do not place
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={checkoutStep !== "idle"}
                onClick={() => void handlePlace(preview.confirmationId)}
                className="min-h-11 flex-1 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark disabled:opacity-50"
              >
                {checkoutStep === "placing" ? "Placing order…" : "Place order"}
              </button>
              <button
                type="button"
                disabled={checkoutStep !== "idle"}
                onClick={() => {
                  setPreview(null);
                  setApproval(null);
                  setActionError(null);
                }}
                className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory disabled:opacity-50"
              >
                Edit cart
              </button>
            </div>
          )}

          <p className="mt-2 text-xs leading-relaxed text-muted">
            The server checks totals, availability and your profile again when you place the order.
          </p>
        </div>
      ) : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-muted">
        <CartIcon className="mt-0.5 h-4 w-4 shrink-0" />
        Cart changes from Browse, this panel and Genie chat stay in sync.
      </p>
    </section>
  );
}

function CartItemRow({
  item,
  busy,
  onIncrease,
  onDecrease,
  onRemove,
}: {
  item: CartItemView;
  busy: boolean;
  onIncrease: () => void;
  onDecrease: () => void;
  onRemove: () => void;
}) {
  const allergens =
    item.allergens.length > 0 ? item.allergens.map(allergenLabel).join(", ") : "None declared";

  return (
    <li className="rounded-xl border border-line bg-paper p-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-start gap-2">
            <LeafBadge vegType={item.vegType} className="mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-semibold leading-snug">{item.name}</p>
              <p className="mt-0.5 text-xs text-muted">
                {vegLabel(item.vegType)} · {jainLabel(item.jainFriendly)} · {spiceLabel(item.spiceLevel)}
              </p>
            </div>
          </div>
          <p className="mt-1 text-xs text-muted">Allergens: {allergens}</p>
        </div>
        <p className="shrink-0 text-sm font-bold">{formatInr(item.lineTotalInr)}</p>
      </div>

      {!item.safe ? (
        <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-2.5 py-1.5 text-xs text-red-900">
          {safetyReasonText(item.safetyReason)}
        </p>
      ) : null}

      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1" role="group" aria-label={`Quantity for ${item.name}`}>
          <button
            type="button"
            aria-label={`Decrease quantity of ${item.name}`}
            disabled={busy || item.quantity <= 1}
            onClick={onDecrease}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-white text-ink hover:bg-ivory disabled:opacity-40"
          >
            <MinusIcon />
          </button>
          <span className="min-w-7 text-center text-sm font-bold" aria-label={`Quantity ${item.quantity}`}>
            {item.quantity}
          </span>
          <button
            type="button"
            aria-label={`Increase quantity of ${item.name}`}
            disabled={busy || item.quantity >= 99}
            onClick={onIncrease}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-white text-ink hover:bg-ivory disabled:opacity-40"
          >
            <PlusIcon />
          </button>
        </div>
        <button
          type="button"
          aria-label={`Remove ${item.name} from cart`}
          disabled={busy}
          onClick={onRemove}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-red-800 hover:bg-red-50 disabled:opacity-40"
        >
          <TrashIcon />
          Remove
        </button>
      </div>
    </li>
  );
}
