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
import { CheckIcon, CloseIcon, SproutMark } from "@/components/Icons";

type ChatMessageCardProps = {
  message: ChatMessage;
  pendingApprovalActive: boolean;
  approvalDisabled: boolean;
  canRetry: boolean;
  onApprove: () => void;
  onDecline: () => void;
  onRetry: () => void;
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
      ? "bg-red-100 text-red-900"
      : status === "DELIVERED"
        ? "bg-leaf/15 text-leaf-dark"
        : "bg-ivory text-ink";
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
}: ChatMessageCardProps) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end">
        <div className="max-w-[88%] rounded-2xl rounded-br-md bg-leaf px-4 py-2.5 text-sm leading-relaxed text-ivory">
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

  return (
    <div className="flex items-start gap-2.5">
      <SproutMark className="mt-0.5 h-7 w-7 shrink-0" />
      <div className="min-w-0 flex-1 space-y-3">
        {message.tools.length > 0 ? (
          <div className="space-y-1" aria-label="Tool steps">
            {message.tools.map((trace, index) => (
              <details
                key={`${trace.tool}-${index}`}
                className="group rounded-lg border border-line bg-ivory/70 px-2.5 py-1.5 text-xs"
              >
                <summary className="flex cursor-pointer list-none items-center gap-1.5 text-muted marker:hidden">
                  {trace.status === "done" ? (
                    <CheckIcon className="h-3.5 w-3.5 text-leaf" />
                  ) : trace.status === "failed" ? (
                    <CloseIcon className="h-3.5 w-3.5 text-red-700" />
                  ) : (
                    <span
                      aria-hidden="true"
                      className="inline-block h-2 w-2 animate-pulse rounded-full bg-carrot"
                    />
                  )}
                  <span className="font-semibold text-ink">{toolLabel(trace.tool)}</span>
                  <span aria-hidden="true">·</span>
                  <span>{toolOutcome(trace)}</span>
                  <span className="sr-only">. Show details</span>
                </summary>
                <p className="mt-1.5 pl-5 leading-relaxed text-muted">
                  {toolOutcomeDetail(trace)}
                </p>
              </details>
            ))}
          </div>
        ) : null}

        {message.text.length > 0 ? (
          <p className="whitespace-pre-wrap break-words text-[15px] leading-relaxed text-ink">
            {message.text}
          </p>
        ) : null}

        {message.streaming && message.text.length === 0 ? (
          <p className="text-sm text-muted">Genie is thinking…</p>
        ) : null}

        {message.notice ? (
          <p
            role={message.streaming ? undefined : "alert"}
            className="rounded-xl border border-orange-200 bg-orange-50 px-3 py-2 text-sm leading-relaxed text-orange-950"
          >
            {message.notice.message}
          </p>
        ) : null}

        {message.cart ? (
          <div className="rounded-2xl border border-line bg-paper p-3.5 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-leaf">
                Cart updated
              </p>
              {message.cart.restaurant ? (
                <p className="min-w-0 truncate text-xs text-muted">
                  {message.cart.restaurant.name}
                </p>
              ) : null}
            </div>
            {message.cart.items.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.cart.items.map((item) => (
                  <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                    <span className="min-w-0">
                      {item.name} <span className="text-muted">× {item.quantity}</span>
                    </span>
                    <span className="shrink-0 font-medium">{formatInr(item.line_total_inr)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-muted">The cart is empty.</p>
            )}
            <div className="mt-2 flex items-baseline justify-between gap-2 border-t border-line pt-2">
              <span className="text-muted">
                {message.cart.total_units} {message.cart.total_units === 1 ? "item" : "items"}
              </span>
              <span className="font-bold">{formatInr(message.cart.total_inr)}</span>
            </div>
            {message.cart.warnings.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.cart.warnings.map((warning) => (
                  <li
                    key={warning.code}
                    className="rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs text-orange-950"
                  >
                    {warning.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {!message.cart.all_items_safe ? (
              <p className="mt-2 text-xs font-semibold text-red-800">
                Some items do not meet your diet or allergy profile. Review the cart.
              </p>
            ) : null}
          </div>
        ) : null}

        {message.preview ? (
          <div className="rounded-2xl border border-line bg-paper p-3.5 text-sm">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-leaf">
              Order preview
            </p>
            <h4 className="mt-1 text-base font-bold tracking-tight">
              {message.preview.data.restaurant.name}
            </h4>
            <ul className="mt-2 space-y-1 border-b border-line pb-2">
              {message.preview.data.items.map((item) => (
                <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    {item.name} <span className="text-muted">× {item.quantity}</span>
                  </span>
                  <span className="shrink-0 font-medium">{formatInr(item.line_total_inr)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-2 space-y-1">
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Subtotal</dt>
                <dd>{formatInr(message.preview.data.subtotal_inr)}</dd>
              </div>
              <div className="flex justify-between gap-3 font-bold">
                <dt>Total</dt>
                <dd>{formatInr(message.preview.data.total_inr)}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-muted">Approx. arrival</dt>
                <dd>{formatEta(message.preview.data.estimated_delivery.eta_minutes)}</dd>
              </div>
            </dl>
            {message.preview.data.warnings.length > 0 ? (
              <ul className="mt-2 space-y-1">
                {message.preview.data.warnings.map((warning) => (
                  <li
                    key={warning.code}
                    className="rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs text-orange-950"
                  >
                    {warning.message}
                  </li>
                ))}
              </ul>
            ) : null}
            {message.preview.data.approval.required ? (
              <p className="mt-2 rounded-lg border border-orange-200 bg-orange-50 px-2.5 py-1.5 text-xs text-orange-950">
                This total is above {formatInr(message.preview.data.approval.threshold_inr)} and
                needs a second confirmation.
              </p>
            ) : null}
            <p className="mt-2 text-xs leading-relaxed text-muted">
              {message.preview.status === "approved"
                ? "Approval was sent to the server."
                : "Arrival is an estimate. Delivery is simulated."}
            </p>
          </div>
        ) : null}

        {message.approval ? (
          <div className="rounded-2xl border-2 border-carrot/40 bg-orange-50/70 p-3.5 text-sm">
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-orange-900">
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
                  className="min-h-11 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark disabled:opacity-50"
                >
                  Yes, place the order
                </button>
                <button
                  type="button"
                  disabled={approvalDisabled}
                  onClick={onDecline}
                  className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory disabled:opacity-50"
                >
                  No, not yet
                </button>
              </div>
            ) : (
              <p className="mt-2 text-xs text-muted">
                {message.preview?.status === "approved"
                  ? "This approval was sent to the server."
                  : "This approval is no longer active."}
              </p>
            )}
          </div>
        ) : null}

        {message.orders.map((order) => (
          <div
            key={order.id}
            className="rounded-2xl border border-line bg-paper p-3.5 text-sm"
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-leaf">
                  Order
                </p>
                <h4 className="mt-0.5 text-base font-bold tracking-tight">
                  {order.restaurant.name}
                </h4>
              </div>
              <StatusPill status={order.status} />
            </div>
            <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
              <div>
                <dt className="text-xs text-muted">Total</dt>
                <dd className="font-bold">{formatInr(order.total_inr)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted">Estimated arrival</dt>
                <dd className="font-semibold">{formatEta(order.estimated_delivery.eta_minutes)}</dd>
              </div>
            </dl>
            <ul className="mt-2 space-y-1 border-b border-line pb-2">
              {order.items.map((item) => (
                <li key={item.dish_id} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0">
                    {item.name} <span className="text-muted">× {item.quantity}</span>
                  </span>
                  <span className="shrink-0">{formatInr(item.line_total_inr)}</span>
                </li>
              ))}
            </ul>
            <div className="mt-3">
              <OrderTimeline data={timelineFromEvent(order)} />
            </div>
            <p className="mt-2 text-xs leading-relaxed text-muted">
              Delivery is simulated.{" "}
              {order.timeline.next_transition_at
                ? `Next change is expected around ${formatTime(order.timeline.next_transition_at)} (estimate).`
                : ""}
            </p>
          </div>
        ))}

        {message.cancelled ? (
          <p className="text-xs text-muted">Reply stopped.</p>
        ) : null}

        {canRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="min-h-9 rounded-lg border border-line bg-white px-3 py-1.5 text-xs font-semibold text-ink hover:bg-ivory"
          >
            Try this message again
          </button>
        ) : null}

        {!hasContent && !message.streaming && !message.cancelled ? (
          <p className="text-sm text-muted">No reply content was returned.</p>
        ) : null}
      </div>
    </div>
  );
}
