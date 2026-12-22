import type { OrderStatusEventData } from "@/lib/chat/events";
import type { Order, OrderStatus } from "@/lib/orders/schema";
import { formatTime, isTerminalStatus } from "@/lib/web/format";

export type TimelineData = {
  status: OrderStatus;
  timeline: {
    placedAt: string;
    acceptedAt: string;
    preparingAt: string;
    outForDeliveryAt: string;
    deliveredAt: string;
    cancelledAt: string | null;
    nextTransitionAt: string | null;
  };
};

export function timelineFromOrder(order: Order): TimelineData {
  return { status: order.status, timeline: order.timeline };
}

export function timelineFromEvent(order: OrderStatusEventData): TimelineData {
  return {
    status: order.status,
    timeline: {
      placedAt: order.timeline.placed_at,
      acceptedAt: order.timeline.accepted_at,
      preparingAt: order.timeline.preparing_at,
      outForDeliveryAt: order.timeline.out_for_delivery_at,
      deliveredAt: order.timeline.delivered_at,
      cancelledAt: order.timeline.cancelled_at,
      nextTransitionAt: order.timeline.next_transition_at,
    },
  };
}

const STEPS: { key: keyof TimelineData["timeline"]; label: string }[] = [
  { key: "placedAt", label: "Order placed" },
  { key: "acceptedAt", label: "Accepted" },
  { key: "preparingAt", label: "Preparing" },
  { key: "outForDeliveryAt", label: "Out for delivery" },
  { key: "deliveredAt", label: "Delivered" },
];

function rankOf(status: OrderStatus): number {
  switch (status) {
    case "PLACED":
      return 0;
    case "ACCEPTED":
      return 1;
    case "PREPARING":
      return 2;
    case "OUT_FOR_DELIVERY":
      return 3;
    case "DELIVERED":
      return 4;
    case "CANCELLED":
      return 0;
  }
}

// Simulated delivery timeline. Future step times are shown as estimates.
export function OrderTimeline({ data }: { data: TimelineData }) {
  const cancelled = data.status === "CANCELLED";
  const rank = rankOf(data.status);

  return (
    <div>
      <ol className="space-y-2.5">
        {STEPS.map((step, index) => {
          const done = !cancelled && index <= rank;
          const current = !cancelled && index === rank && !isTerminalStatus(data.status);
          const time = data.timeline[step.key];
          return (
            <li key={step.key} className="flex items-start gap-3 text-sm">
              <span
                aria-hidden="true"
                className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[10px] font-bold ${
                  done
                    ? "border-leaf bg-leaf text-white"
                    : "border-line bg-white text-muted"
                }`}
              >
                {done ? "✓" : index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
                <span className={done || current ? "font-semibold text-ink" : "text-muted"}>
                  {step.label}
                  {current ? <span className="ml-2 text-xs font-bold text-leaf">Now</span> : null}
                  {done && index === rank ? <span className="sr-only"> (current step)</span> : null}
                </span>
                {time ? (
                  <span className="text-xs text-muted">
                    {formatTime(time)}
                    {!done ? <span> (estimate)</span> : null}
                  </span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {cancelled ? (
        <p className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
          This order was cancelled
          {data.timeline.cancelledAt ? ` at ${formatTime(data.timeline.cancelledAt)}` : ""}.
        </p>
      ) : null}
    </div>
  );
}
