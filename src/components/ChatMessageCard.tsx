"use client";

import type { ChatMessage, ChatToolTrace } from "@/lib/web/chat-state";
import {
  formatEta,
  formatInr,
  formatTime,
  orderStatusLabel,
  toolLabel,
} from "@/lib/web/format";
import {
  OrderTimeline,
  timelineFromEvent,
} from "@/components/OrderTimeline";
import {
  BowlMark,
  CheckIcon,
  CloseIcon,
  VolumeIcon,
  VolumeOffIcon,
} from "@/components/Icons";

type ChatMessageCardProps = {
  message: ChatMessage;
  pendingApprovalActive: boolean;
  approvalDisabled: boolean;
  canRetry: boolean;
  onApprove: () => void;
  onDecline: () => void;
  onRetry: () => void;
  onReadAloud?: () => void;
  readAloudActive?: boolean;
  canReadAloud?: boolean;
};

function toolOutcome(trace: ChatToolTrace): string {
  if (trace.status === "running") return "Running";
  if (trace.status === "done") return "Done";
  return "Failed";
}

function toolOutcomeDetail(trace: ChatToolTrace): string {
  if (trace.status === "running") return "This step is still running.";
  if (trace.status === "done") return "This step completed.";
  return "This step did not complete. Genie will explain what went wrong.";
}

function StatusPill({ status }: { status: string }) {
  const tone =
    status === "CANCELLED"
      ? "bg-danger-soft text-danger"
      : status === "DELIVERED"
        ? "bg-success-soft text-success"
        : status === "OUT_FOR_DELIVERY"
          ? "bg-warning-soft text-warning"
          : "bg-canvas-deep text-ink";
  return (
    <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${tone}`}>
      {orderStatusLabel(status)}
    </span>
  );
}

export function ChatMessageCard({
  message,
  pendingApprovalActive,
  approvalDisabled,
  canRetry,
  onApprove,
  onDecline,
  onRetry,
  onReadAloud,
  readAloudActive = false,
  canReadAloud = false,
}: ChatMessageCardProps) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md border border-line bg-leaf-soft px-4 py-2.5 text-[15px] leading-relaxed text-ink">
          <span className="sr-only">You said: </span>
          <p className="whitespace-pre-wrap break-words">{message.text}</p>
        </div>
      </div>
    );
  }

  const hasContent =
    message.text.length > 0 ||
    message.tools.length > 0 ||
    message.cart !== null ||
    message.preview !== null ||
    message.approval !== null ||
    message.orders.length > 0 ||
    message.notice !== null;

  const canSpeak =
    Boolean(onReadAloud) &&
    canReadAloud &&
    !message.streaming &&
    !message.cancelled &&
    message.text.trim().length > 0;

  return (
    <div className="flex items-start gap-2.5">
      <BowlMark className="mt-0.5 h-8 w-8 shrink-0" />
      <div className="min-w-0 flex-1 space-y-3">
        {message.tools.length > 0 ? (
          <div className="space-y-1" aria-label="Tool steps">
            <details className="group rounded-xl border border-line bg-canvas/70 px-3 py-2 text-xs">
              <summary className="flex cursor-pointer list-none items-center gap-2 text-secondary marker:hidden">
                <span className="font-semibold text-ink">
                  {message.tools.filter((trace) => trace.status === "running").length > 0
                    ? "Working on your request"
                    : "Activity"}
                </span>
                <span aria-hidden="true">·</span>
                <span>{message.tools.length} {message.tools.length === 1 ? "step" : "steps"}</span>
                <span className="ml-auto text-[11px] underline underline-offset-2 group-open:hidden">
                  Show
                </span>
                <span className="ml-auto hidden text-[11px] underline underline-offset-2 group-open:inline">
                  Hide
                </span>
              </summary>
              <ul className="mt-2 space-y-1.5 border-t border-line pt-2">
                {message.tools.map((trace, index) => (
                  <li key={`${trace.tool}-${index}`} className="flex items-start gap-2">
                    {trace.status === "done" ? (
                      <CheckIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                    ) : trace.status === "failed" ? (
                      <CloseIcon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                    ) : (
                      <span
                        aria-hidden="true"
                        className="mt-1 inline-block h-2 w-2 shrink-0 animate-pulse rounded-full bg-action"
                      />
                    )}
                    <span className="min-w-0 leading-relaxed">
                      <span className="font-semibold text-ink">{toolLabel(trace.tool)}</span>
                      <span className="text-secondary"> · {toolOutcome(trace)}. {toolOutcomeDetail(trace)}</span>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          </div>
        ) : null}

        {message.text.length > 0 ? (
          <p className="whitespace-pre-wrap break-words text-[15px] leading-[1.65] text-ink">
            {message.text}
          </p>
        ) : null}

        {message.streaming && message.text.length === 0 ? (
          <p className="inline-flex items-center gap-2 text-sm text-secondary">
            <span aria-hidden="true" className="inline-flex gap-1">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action [animation-delay:120ms]" />
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-action [animation-delay:240ms]" />
            </span>
            Genie is thinking…
          </p>
        ) : null}

        {message.notice ? (
          <p
            role={message.streaming ? undefined : "alert"}
            className="rounded-xl border border-warning-border bg-warning-soft px-3 py-2 text-sm leading-relaxed text-warning"
          >
            {message.notice.message}
          </p>
        ) : null}

        {message.cart ? (
          <div className="rounded-2xl border border-line bg-surface p-3.5 text-sm shadow-card">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-success">
                {message.tools.some((trace) => trace.tool === "add_to_cart" && trace.status === "done")
                  ? "Cart updated"
                  : "Your cart"}
              </p>
              {message.cart.restaurant ? (
                <p className="min-w-0 truncate text-xs text-secondary">
                  {message.cart.restaurant.name}
                </p>
              ) : null}
            </div>
            {message.cart.items.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.cart.items.map((item) => (
                  <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      {item.name} <span className="text-secondary">× {item.quantity}</span>
                    </span>
                    <span className="tnum shrink-0 font-medium">{formatInr(item.line_total_inr)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-secondary">The cart is empty.</p>
            )}
            <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-line pt-2">
              <span className="text-secondary">
                {message.cart.total_units} {message.cart.total_units === 1 ? "item" : "items"}
              </span>
              <span className="tnum font-bold">{formatInr(message.cart.total_inr)}</span>
            </div>
            {message.cart.warnings.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.cart.warnings.map((warning) => (
                  <li
                    key={warning.code}
                    className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs text-warning"
                  >
                    {warning.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {!message.cart.all_items_safe ? (
              <p className="mt-2 text-xs font-semibold text-danger">
                Some items do not meet your diet or allergy profile. Review the cart.
              </p>
            ) : null}
          </div>
        ) : null}

        {message.preview ? (
          <div className="rounded-2xl border border-line bg-surface p-3.5 text-sm shadow-card">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-success">
              Order preview
            </p>
            <h4 className="mt-1 font-display text-lg font-semibold tracking-tight">
              {message.preview.data.restaurant.name}
            </h4>
            <ul className="mt-2 space-y-1 border-b border-line pb-2">
              {message.preview.data.items.map((item) => (
                <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    {item.name} <span className="text-secondary">× {item.quantity}</span>
                  </span>
                  <span className="tnum shrink-0 font-medium">{formatInr(item.line_total_inr)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-2 space-y-1">
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Subtotal</dt>
                <dd className="tnum">{formatInr(message.preview.data.subtotal_inr)}</dd>
              </div>
              <div className="flex justify-between gap-3 text-base font-bold">
                <dt>Total</dt>
                <dd className="tnum">{formatInr(message.preview.data.total_inr)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-secondary">Approx. arrival</dt>
                <dd className="tnum">{formatEta(message.preview.data.estimated_delivery.eta_minutes)}</dd>
              </div>
            </dl>
            {message.preview.data.warnings.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.preview.data.warnings.map((warning) => (
                  <li
                    key={warning.code}
                    className="rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs text-warning"
                  >
                    {warning.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {message.preview.data.approval.required ? (
              <p className="mt-2 rounded-lg border border-warning-border bg-warning-soft px-2.5 py-1.5 text-xs text-warning">
                This total is above <span className="tnum">{formatInr(message.preview.data.approval.threshold_inr)}</span> and needs a second confirmation.
              </p>
            ) : null}
            <p className="mt-2 text-xs leading-relaxed text-secondary">
              {message.preview.status === "approved"
                ? "Approval was sent to the server."
                : "Arrival is an estimate. Delivery is simulated."}
            </p>
          </div>
        ) : null}

        {message.approval ? (
          <div
            className={`rounded-2xl border-2 p-3.5 text-sm ${
              message.approval.kind === "high_value"
                ? "border-action/60 bg-warning-soft/70"
                : "border-line-strong bg-canvas-deep/60"
            }`}
          >
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-warning">
              {message.approval.kind === "high_value"
                ? "Second confirmation"
                : "Confirm before ordering"}
            </p>
            <p className="mt-1 leading-relaxed text-ink">{message.approval.question}</p>
            {pendingApprovalActive ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={approvalDisabled}
                  onClick={onApprove}
                  className="pressable min-h-11 rounded-xl bg-action px-4 py-2.5 text-sm font-semibold text-on-action hover:bg-action-hover disabled:opacity-50"
                >
                  Yes, place the order
                </button>
                <button
                  type="button"
                  disabled={approvalDisabled}
                  onClick={onDecline}
                  className="pressable min-h-11 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:bg-raised disabled:opacity-50"
                >
                  No, not yet
                </button>
              </div>
            ) : (
              <p className="mt-2 text-xs text-secondary">
                {message.preview?.status === "approved"
                  ? "This approval was sent to the server."
                  : "This approval is no longer active."}
              </p>
            )}
          </div>
        ) : null}

        {message.orders.map((order) => (
          <div key={order.id} className="rounded-2xl border border-line bg-surface p-3.5 text-sm shadow-card">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-success">Order</p>
                <h4 className="mt-0.5 font-display text-lg font-semibold tracking-tight">
                  {order.restaurant.name}
                </h4>
              </div>
              <StatusPill status={order.status} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-secondary">Total</dt>
                <dd className="tnum font-bold">{formatInr(order.total_inr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-secondary">Estimated arrival</dt>
                <dd className="tnum font-semibold">{formatEta(order.estimated_delivery.eta_minutes)}</dd>
              </div>
            </dl>
            <ul className="mt-2 space-y-1 border-b border-line pb-2">
              {order.items.map((item) => (
                <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    {item.name} <span className="text-secondary">× {item.quantity}</span>
                  </span>
                  <span className="tnum shrink-0">{formatInr(item.line_total_inr)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <OrderTimeline data={timelineFromEvent(order)} />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-secondary">
              Delivery is simulated.{" "}
              {order.timeline.next_transition_at
                ? `Next change is expected around ${formatTime(order.timeline.next_transition_at)} (estimate).`
                : ""}
            </p>
          </div>
        ))}

        {message.cancelled ? <p className="text-xs text-secondary">Reply stopped.</p> : null}

        <div className="flex flex-wrap items-center gap-2">
          {canRetry ? (
            <button
              type="button"
              onClick={onRetry}
              className="pressable min-h-9 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-raised"
            >
              Try this message again
            </button>
          ) : null}
          {canSpeak ? (
            <button
              type="button"
              onClick={onReadAloud}
              aria-pressed={readAloudActive}
              className={`pressable inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
                readAloudActive
                  ? "border-leaf bg-leaf-soft text-ink"
                  : "border-line bg-surface text-secondary hover:text-ink"
              }`}
            >
              {readAloudActive ? <VolumeOffIcon className="h-3.5 w-3.5" /> : <VolumeIcon className="h-3.5 w-3.5" />}
              {readAloudActive ? "Stop reading" : "Read aloud"}
            </button>
          ) : null}
        </div>

        {!hasContent && !message.streaming && !message.cancelled ? (
          <p className="text-sm text-secondary">No reply content was returned.</p>
        ) : null}
      </div>
    </div>
  );
}
