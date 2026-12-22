import type { OrderStatusEventData } from "@/lib/chat/events";
import type { Order, OrderStatus } from "@/lib/orders/schema";
import { formatTime, isTerminalStatus } from "@/lib/web/format";
import { CheckIcon, DeliveryScooterSvg } from "@/components/Icons";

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
// The scooter sits on the completed segment and moves only when the returned
// status advances. No GPS or invented rider data is shown.
export function OrderTimeline({ data }: { data: TimelineData }) {
  const cancelled = data.status === "CANCELLED";
  const rank = rankOf(data.status);
  const progress = Math.max(0, Math.min(1, rank / (STEPS.length - 1)));

  return (
    <div>
      {!cancelled ? (
        <div
          className="relative mb-3 h-10"
          aria-hidden="true"
          data-progress={rank}
        >
          <div className="absolute inset-x-4 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-canvas-deep">
            <div
              className="h-full rounded-full bg-leaf transition-[width] duration-500 ease-out"
              style={{ width: `${progress * 100}%` }}
            />
          </div>
          <div
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-action transition-[left] duration-500 ease-out"
            style={{ left: `calc(1rem + ${progress} * (100% - 2rem))` }}
          >
            <DeliveryScooterSvg className="h-8 w-12 drop-shadow-sm" />
          </div>
        </div>
      ) : null}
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
                    ? "border-leaf bg-leaf text-on-leaf"
                    : "border-line bg-surface text-secondary"
                }`}
              >
                {done ? <CheckIcon className="h-3 w-3" /> : index + 1}
              </span>
              <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3">
                <span className={done || current ? "font-semibold text-ink" : "text-secondary"}>
                  {step.label}
                  {current ? (
                    <span className="ml-2 rounded-full bg-leaf-soft px-2 py-0.5 text-[11px] font-bold text-success">
                      Now
                    </span>
                  ) : null}
                  {done && index === rank ? <span className="sr-only"> (current step)</span> : null}
                </span>
                {time ? (
                  <span className="tnum text-xs text-secondary">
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
        <p className="mt-3 rounded-xl border border-danger-border bg-danger-soft px-3 py-2 text-sm text-danger">
          This order was cancelled
          {data.timeline.cancelledAt ? ` at ${formatTime(data.timeline.cancelledAt)}` : ""}.
        </p>
      ) : null}
    </div>
  );
}
