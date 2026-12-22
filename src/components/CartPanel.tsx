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
  CheckIcon,
  LeafBadge,
  MinusIcon,
  PlusIcon,
  TrashIcon,
} from "@/components/Icons";
import { DishArt } from "@/components/DishArt";
import { Button, Skeleton, StatusNotice } from "@/components/ui";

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
        <h2 id="cart-heading" className="font-display text-xl font-semibold tracking-tight">
          Your cart
        </h2>
        {cart?.restaurant ? (
          <p className="min-w-0 truncate text-xs text-secondary">from {cart.restaurant.name}</p>
        ) : null}
      </div>

      {message ? (
        <StatusNotice tone="success">{message}</StatusNotice>
      ) : null}

      {placed ? (
        <div role="status" className="animate-rise rounded-2xl border border-success/40 bg-success-soft p-4">
          <div className="flex items-start gap-3">
            <span className="animate-check inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-success text-on-leaf">
              <CheckIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-success">Order placed (simulated)</p>
              <p className="tnum mt-0.5 break-all text-sm text-ink">
                {placed.restaurant.name} · {formatInr(placed.totalInr)} · {placed.totalUnits}{" "}
                {placed.totalUnits === 1 ? "item" : "items"}
              </p>
              <p className="mt-0.5 text-xs text-secondary">
                Order #{placed.id.slice(0, 8).toUpperCase()}
              </p>
              <p className="mt-1 text-xs text-secondary">
                Delivery is simulated. Track the status in Orders.
              </p>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={onViewOrders}>
              Track this order
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setPlaced(null)}>
              Dismiss
            </Button>
          </div>
        </div>
      ) : null}

      {loading && !cart ? (
        <div role="status" className="space-y-2 rounded-2xl border border-line bg-surface p-4">
          <span className="sr-only">Loading your cart…</span>
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className="h-14 w-full rounded-xl" />
          <Skeleton className="h-14 w-full rounded-xl" />
        </div>
      ) : null}

      {error ? (
        <StatusNotice tone="error">
          <p className="font-semibold">{error}</p>
          <Button variant="secondary" size="sm" onClick={onRetry} className="mt-2">
            Reload cart
          </Button>
        </StatusNotice>
      ) : null}

      {cart && items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface p-4 text-sm">
          <div className="flex items-start gap-3">
            <DishArt name="" className="h-14 w-14" />
            <div className="min-w-0">
              <p className="font-semibold text-ink">Your cart is empty.</p>
              <p className="mt-1 leading-relaxed text-secondary">
                Add a dish from Browse, or ask Twiggy Genie to suggest something from your city.
              </p>
            </div>
          </div>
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
              className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-xs leading-relaxed text-warning"
            >
              {warning.message}
            </li>
          ))}
        </ul>
      ) : null}

      {cart && items.length > 0 && !cart.allItemsSafe ? (
        <p className="rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-xs text-danger">
          Remove unsafe items before reviewing your order.
        </p>
      ) : null}

      {actionError ? (
        <StatusNotice tone="error">{actionError}</StatusNotice>
      ) : null}

      {cart && items.length > 0 && !preview ? (
        <div className="rounded-2xl border border-line bg-canvas p-4">
          <div className="flex items-baseline justify-between gap-2">
            <p className="text-sm text-secondary">
              {cart.totalUnits} {cart.totalUnits === 1 ? "item" : "items"}
            </p>
            <p className="tnum font-display text-2xl font-semibold">{formatInr(cart.totalInr)}</p>
          </div>
          {cart.budget.storedDefaultBudgetInr != null ? (
            <p className="tnum mt-1 text-xs text-secondary">
              Default budget: {formatInr(cart.budget.storedDefaultBudgetInr)}
            </p>
          ) : null}
          <Button
            fullWidth
            onClick={() => void handlePreview()}
            disabled={!canReview}
            className="mt-3 min-h-12"
          >
            {checkoutStep === "previewing" ? "Checking your order…" : "Review order"}
          </Button>
          <p className="mt-2 text-xs leading-relaxed text-secondary">
            Review first. Nothing is placed until you approve the total.
          </p>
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
                  className="pressable min-h-9 rounded-lg bg-danger px-3 py-1.5 font-semibold text-canvas disabled:opacity-50"
                >
                  Yes, clear cart
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="pressable min-h-9 rounded-lg border border-line bg-surface px-3 py-1.5 font-semibold text-ink"
                >
                  Keep items
                </button>
              </div>
            ) : (
              <button
                type="button"
                disabled={busy || checkoutStep !== "idle"}
                onClick={() => setConfirmClear(true)}
                className="pressable inline-flex min-h-9 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-secondary hover:bg-surface hover:text-ink disabled:opacity-50"
              >
                <TrashIcon />
                Clear cart
              </button>
            )}
          </div>
        </div>
      ) : null}

      {preview ? (
        <div className="animate-rise rounded-2xl border border-line bg-canvas p-4">
          <p className="text-xs font-bold uppercase tracking-[0.12em] text-success">Order preview</p>
          <h3 className="mt-1 font-display text-lg font-semibold tracking-tight">{preview.restaurant.name}</h3>
          <ul className="mt-3 space-y-1.5 border-b border-line pb-3 text-sm">
            {preview.items.map((item) => (
              <li key={item.dishId} className="flex items-baseline justify-between gap-3">
                <span className="min-w-0">
                  {item.name} <span className="text-secondary">× {item.quantity}</span>
                </span>
                <span className="tnum shrink-0 font-medium">{formatInr(item.lineTotalInr)}</span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 space-y-1 text-sm">
            <div className="flex justify-between gap-3">
              <dt className="text-secondary">Subtotal</dt>
              <dd className="tnum">{formatInr(preview.subtotalInr)}</dd>
            </div>
            <div className="flex justify-between gap-3 text-base font-bold">
              <dt>Total</dt>
              <dd className="tnum">{formatInr(preview.totalInr)}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-secondary">Approx. arrival</dt>
              <dd className="tnum">{formatEta(preview.estimatedDelivery.etaMinutes)}</dd>
            </div>
          </dl>
          <p className="mt-2 text-xs leading-relaxed text-secondary">
            Arrival is an estimate from your city centre. Delivery is simulated.
          </p>

          {preview.warnings.length > 0 ? (
            <ul className="mt-3 space-y-1.5" aria-label="Order warnings">
              {preview.warnings.map((warning) => (
                <li
                  key={warning.code}
                  className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning"
                >
                  {warning.message}
                </li>
              ))}
            </ul>
          ) : null}

          {preview.approval.required ? (
            <p className="mt-3 rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-xs leading-relaxed text-warning">
              This order is above <span className="tnum">{formatInr(preview.approval.thresholdInr)}</span>. For your safety you will confirm it twice.
            </p>
          ) : null}

          {approval ? (
            <div className="mt-4 rounded-xl border-2 border-action bg-warning-soft p-4">
              <p className="text-sm font-bold text-warning">Second confirmation needed</p>
              <p className="mt-1 text-sm leading-relaxed text-ink">{approval.message}</p>
              <p className="tnum mt-1 text-xs text-secondary">
                Total {formatInr(approval.totalInr)}. This approval expires at{" "}
                {approval.expiresAt
                  ? new Date(approval.expiresAt).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" })
                  : "soon"}.
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button
                  disabled={checkoutStep !== "idle"}
                  onClick={() => void handlePlace(approval.confirmationId)}
                  className="min-h-11"
                >
                  {checkoutStep === "placing" ? "Placing order…" : "Approve and place order"}
                </Button>
                <Button
                  variant="secondary"
                  disabled={checkoutStep !== "idle"}
                  onClick={cancelApproval}
                >
                  Do not place
                </Button>
              </div>
            </div>
          ) : (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button
                disabled={checkoutStep !== "idle"}
                onClick={() => void handlePlace(preview.confirmationId)}
                className="min-h-11 flex-1"
              >
                {checkoutStep === "placing" ? "Placing order…" : "Place order"}
              </Button>
              <Button
                variant="secondary"
                disabled={checkoutStep !== "idle"}
                onClick={() => {
                  setPreview(null);
                  setApproval(null);
                  setActionError(null);
                }}
              >
                Edit cart
              </Button>
            </div>
          )}

          <p className="mt-2 text-xs leading-relaxed text-secondary">
            This is a review, not a placed order. The server checks totals, availability and your profile again when you place the order.
          </p>
        </div>
      ) : null}

      <p className="flex items-start gap-2 text-xs leading-relaxed text-secondary">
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
    <li
      className={`rounded-2xl border p-3 ${
        item.safe ? "border-line bg-surface" : "border-danger-border bg-danger-soft/40"
      }`}
    >
      <div className="flex items-start gap-3">
        <DishArt name={item.name} className="h-12 w-12" rounded="rounded-xl" />
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-start gap-2">
                <LeafBadge vegType={item.vegType} className="mt-0.5" />
                <p className="text-sm font-semibold leading-snug">{item.name}</p>
              </div>
              <p className="mt-0.5 pl-6 text-xs text-secondary">
                {vegLabel(item.vegType)} · {jainLabel(item.jainFriendly)} · {spiceLabel(item.spiceLevel)}
              </p>
            </div>
            <p className="tnum shrink-0 text-sm font-bold">{formatInr(item.lineTotalInr)}</p>
          </div>
          <p className="mt-1 pl-6 text-xs text-secondary">Allergens: {allergens}</p>
        </div>
      </div>

      {!item.safe ? (
        <p className="mt-2 rounded-lg border border-danger-border bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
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
            className="pressable inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-raised disabled:opacity-40"
          >
            <MinusIcon />
          </button>
          <span className="tnum min-w-7 text-center text-sm font-bold" aria-label={`Quantity ${item.quantity}`}>
            {item.quantity}
          </span>
          <button
            type="button"
            aria-label={`Increase quantity of ${item.name}`}
            disabled={busy || item.quantity >= 99}
            onClick={onIncrease}
            className="pressable inline-flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface text-ink hover:bg-raised disabled:opacity-40"
          >
            <PlusIcon />
          </button>
        </div>
        <button
          type="button"
          aria-label={`Remove ${item.name} from cart`}
          disabled={busy}
          onClick={onRemove}
          className="pressable inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-semibold text-danger hover:bg-danger-soft disabled:opacity-40"
        >
          <TrashIcon />
          Remove
        </button>
      </div>
    </li>
  );
}
