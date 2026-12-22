"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Order, OrderStatus, OrderSummary } from "@/lib/orders/schema";
import {
  cancelOrder,
  loadOrders,
  trackOrder,
  type ApiError,
} from "@/lib/web/api";
import {
  formatDateTime,
  formatEta,
  formatInr,
  formatTime,
  isCancellableStatus,
  isTerminalStatus,
  orderStatusLabel,
} from "@/lib/web/format";
import {
  OrderTimeline,
  timelineFromOrder,
} from "@/components/OrderTimeline";

const POLL_MS = 10_000;

export type OrderStatusUpdate = {
  orderId: string;
  restaurantName: string;
  status: OrderStatus;
  totalInr: number;
};

type OrdersPanelProps = {
  active: boolean;
  refreshKey: number;
  onSessionExpired: () => void;
  onStatusChange: (update: OrderStatusUpdate) => void;
  onBrowse: () => void;
};

function statusClass(status: string): string {
  if (status === "CANCELLED") return "bg-red-100 text-red-900";
  if (status === "DELIVERED") return "bg-leaf/15 text-leaf-dark";
  if (status === "OUT_FOR_DELIVERY") return "bg-orange-100 text-orange-950";
  return "bg-ivory text-ink";
}

export function OrdersPanel({
  active,
  refreshKey,
  onSessionExpired,
  onStatusChange,
  onBrowse,
}: OrdersPanelProps) {
  const [orders, setOrders] = useState<OrderSummary[] | null>(null);
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState<ApiError | null>(null);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Order | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<ApiError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [cancelConfirm, setCancelConfirm] = useState(false);
  const [cancelling, setCancelling] = useState(false);

  const previousStatuses = useRef<Map<string, OrderStatus>>(new Map());
  const announcedStatuses = useRef<Map<string, OrderStatus>>(new Map());

  const announceStatus = useCallback(
    (orderId: string, restaurantName: string, status: OrderStatus, totalInr: number) => {
      if (announcedStatuses.current.get(orderId) === status) return;
      announcedStatuses.current.set(orderId, status);
      onStatusChange({ orderId, restaurantName, status, totalInr });
    },
    [onStatusChange],
  );

  const refreshList = useCallback(async () => {
    const result = await loadOrders();
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setListError(result);
      setListLoading(false);
      return;
    }
    setListError(null);
    setListLoading(false);
    const nextOrders = result.data.orders;
    setOrders(nextOrders);
    for (const order of nextOrders) {
      const previous = previousStatuses.current.get(order.id);
      if (previous !== undefined && previous !== order.status) {
        announceStatus(order.id, order.restaurant.name, order.status, order.totalInr);
      } else if (previous === undefined) {
        // First sighting of an order: remember it without announcing.
        announcedStatuses.current.set(order.id, order.status);
      }
      previousStatuses.current.set(order.id, order.status);
    }
  }, [announceStatus, onSessionExpired]);

  useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => {
      void refreshList();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [active, refreshKey, refreshList]);

  const hasActiveOrders = (orders ?? []).some((order) => !isTerminalStatus(order.status));

  // Poll the order list only while an order is active. Pause when the tab is
  // hidden, resume on return, and clean up on unmount. This is timed refresh,
  // not a push transport.
  useEffect(() => {
    if (!hasActiveOrders || !active) return;
    let stopped = false;
    let timer: number | null = null;
    let inFlight = false;

    const schedule = () => {
      if (stopped || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void poll();
      }, POLL_MS);
    };

    const poll = async () => {
      if (stopped || document.visibilityState !== "visible" || inFlight) return;
      inFlight = true;
      try {
        await refreshList();
      } finally {
        inFlight = false;
        schedule();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        void poll();
      } else if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, hasActiveOrders, refreshList]);

  const openOrder = useCallback(
    async (orderId: string) => {
      setSelectedId(orderId);
      setSelected(null);
      setCancelConfirm(false);
      setActionError(null);
      setDetailError(null);
      setDetailLoading(true);
      const result = await trackOrder(orderId);
      setDetailLoading(false);
      if (!result.ok) {
        if (result.status === 401) {
          onSessionExpired();
          return;
        }
        setDetailError(result);
        return;
      }
      announcedStatuses.current.set(orderId, result.data.order.status);
      previousStatuses.current.set(orderId, result.data.order.status);
      setSelected(result.data.order);
    },
    [onSessionExpired],
  );

  const refreshSelected = useCallback(
    async (orderId: string) => {
      const result = await trackOrder(orderId);
      if (!result.ok) {
        if (result.status === 401) {
          onSessionExpired();
          return;
        }
        setDetailError(result);
        return;
      }
      const order = result.data.order;
      setDetailError(null);
      setSelected((previous) => (previous && previous.id === order.id ? order : previous));
      setOrders((previous) =>
        previous
          ? previous.map((item) =>
              item.id === order.id
                ? {
                    ...item,
                    status: order.status,
                    totalUnits: order.totalUnits,
                    totalInr: order.totalInr,
                    nextTransitionAt: order.timeline.nextTransitionAt,
                  }
                : item,
            )
          : previous,
      );
      previousStatuses.current.set(order.id, order.status);
      if (announcedStatuses.current.get(order.id) !== order.status) {
        announceStatus(order.id, order.restaurant.name, order.status, order.totalInr);
      }
    },
    [announceStatus, onSessionExpired],
  );

  const selectedIsActive =
    selectedId !== null &&
    selected !== null &&
    selected.id === selectedId &&
    !isTerminalStatus(selected.status);

  // Poll the open order while it is active, with the same hidden-tab pause.
  useEffect(() => {
    if (!selectedIsActive || selectedId === null || !active) return;
    let stopped = false;
    let timer: number | null = null;
    let inFlight = false;

    const schedule = () => {
      if (stopped || timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        void poll();
      }, POLL_MS);
    };

    const poll = async () => {
      if (stopped || document.visibilityState !== "visible" || inFlight) return;
      inFlight = true;
      try {
        await refreshSelected(selectedId);
      } finally {
        inFlight = false;
        schedule();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "visible") {
        if (timer !== null) {
          window.clearTimeout(timer);
          timer = null;
        }
        void poll();
      } else if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };

    schedule();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [active, refreshSelected, selectedId, selectedIsActive]);

  async function handleCancel() {
    if (!selected || cancelling) return;
    setCancelling(true);
    setActionError(null);
    const orderId = selected.id;
    const result = await cancelOrder(orderId);
    setCancelling(false);
    if (!result.ok) {
      if (result.status === 401) {
        onSessionExpired();
        return;
      }
      setActionError(result.message);
      setCancelConfirm(false);
      void refreshSelected(orderId);
      return;
    }
    const order = result.data.order;
    setSelected(order);
    setCancelConfirm(false);
    setOrders((previous) =>
      previous
        ? previous.map((item) =>
            item.id === order.id ? { ...item, status: order.status } : item,
          )
        : previous,
    );
    previousStatuses.current.set(order.id, order.status);
    announceStatus(order.id, order.restaurant.name, order.status, order.totalInr);
  }

  const activeCount = (orders ?? []).filter((order) => !isTerminalStatus(order.status)).length;

  return (
    <section aria-labelledby="orders-heading" className="mx-auto w-full max-w-3xl space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="orders-heading" className="text-xl font-bold tracking-tight sm:text-2xl">
            Your orders
          </h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Delivery is simulated for this demo. Active orders refresh every 10 seconds while this
            tab is visible; this is timed polling, not a live push connection.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refreshList()}
          className="min-h-10 rounded-xl border border-line bg-paper px-4 py-2 text-sm font-semibold text-ink hover:bg-white"
        >
          Refresh now
        </button>
      </div>

      {listLoading && !orders ? (
        <p role="status" className="rounded-2xl border border-line bg-paper p-5 text-sm text-muted">
          Loading your orders…
        </p>
      ) : null}

      {listError ? (
        <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
          <p className="font-semibold">{listError.message}</p>
          <button
            type="button"
            onClick={() => void refreshList()}
            className="mt-2 min-h-9 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-900 hover:bg-red-100"
          >
            Try again
          </button>
        </div>
      ) : null}

      {orders && orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-paper p-6">
          <p className="font-semibold">No orders yet.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            When you place an order from the cart or through Genie chat, it will appear here.
          </p>
          <button
            type="button"
            onClick={onBrowse}
            className="mt-4 min-h-11 rounded-xl bg-carrot px-5 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark"
          >
            Browse restaurants
          </button>
        </div>
      ) : null}

      {orders && orders.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div>
            <p className="mb-2 px-1 text-xs text-muted">
              {orders.length} {orders.length === 1 ? "order" : "orders"} ·{" "}
              {activeCount > 0 ? `${activeCount} active` : "all finished"}
            </p>
            <ul className="space-y-2.5">
              {orders.map((order) => {
                const isSelected = order.id === selectedId;
                return (
                  <li key={order.id}>
                    <div
                      className={`rounded-2xl border p-4 ${
                        isSelected ? "border-leaf bg-paper shadow-sm" : "border-line bg-paper"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-bold tracking-tight">{order.restaurant.name}</p>
                          <p className="mt-0.5 text-xs text-muted">
                            {formatDateTime(order.placedAt)} · {order.totalUnits}{" "}
                            {order.totalUnits === 1 ? "item" : "items"}
                          </p>
                        </div>
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-bold ${statusClass(order.status)}`}
                        >
                          {orderStatusLabel(order.status)}
                        </span>
                      </div>
                      <div className="mt-3 flex items-center justify-between gap-3">
                        <p className="text-sm font-bold">{formatInr(order.totalInr)}</p>
                        <button
                          type="button"
                          onClick={() => void openOrder(order.id)}
                          aria-pressed={isSelected}
                          className="min-h-10 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-ivory hover:bg-leaf-dark"
                        >
                          {isSelected ? "Viewing" : "Track order"}
                        </button>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div aria-live="off">
            {selectedId === null ? (
              <div className="rounded-2xl border border-dashed border-line bg-paper p-5 text-sm text-muted">
                Select an order to see its status timeline.
              </div>
            ) : null}

            {selectedId !== null && detailLoading ? (
              <p role="status" className="rounded-2xl border border-line bg-paper p-5 text-sm text-muted">
                Loading order details…
              </p>
            ) : null}

            {detailError ? (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-900">
                <p className="font-semibold">{detailError.message}</p>
                <button
                  type="button"
                  onClick={() => {
                    if (selectedId) void openOrder(selectedId);
                  }}
                  className="mt-2 min-h-9 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-sm font-semibold text-red-900 hover:bg-red-100"
                >
                  Try again
                </button>
              </div>
            ) : null}

            {selected && selected.id === selectedId ? (
              <article className="rounded-2xl border border-line bg-paper p-5 shadow-sm">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-lg font-bold tracking-tight">{selected.restaurant.name}</h3>
                    <p className="mt-0.5 text-xs text-muted">
                      Order {selected.id.slice(0, 8)} · placed {formatDateTime(selected.timeline.placedAt)}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-3 py-1 text-xs font-bold ${statusClass(selected.status)}`}
                  >
                    {orderStatusLabel(selected.status)}
                  </span>
                </div>

                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
                  <div>
                    <dt className="text-xs text-muted">Total</dt>
                    <dd className="font-bold">{formatInr(selected.totalInr)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-muted">Estimated arrival</dt>
                    <dd className="font-semibold">{formatEta(selected.estimatedDelivery.etaMinutes)}</dd>
                  </div>
                </dl>

                <ul className="mt-4 space-y-1.5 border-y border-line py-3 text-sm">
                  {selected.items.map((item) => (
                    <li key={item.dishId} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        {item.name} <span className="text-muted">× {item.quantity}</span>
                      </span>
                      <span className="shrink-0">{formatInr(item.lineTotalInr)}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4">
                  <h4 className="text-sm font-bold">Status timeline</h4>
                  <p className="mb-3 mt-0.5 text-xs text-muted">
                    Simulated delivery. Times marked as estimates are projected.
                  </p>
                  <OrderTimeline data={timelineFromOrder(selected)} />
                </div>

                {selected.highValue ? (
                  <p className="mt-3 text-xs text-muted">
                    High-value order
                    {selected.secondApprovalUsed ? " with second approval confirmed." : "."}
                  </p>
                ) : null}

                <div className="mt-4 rounded-xl bg-ivory px-3 py-2 text-xs leading-relaxed text-muted">
                  Status refreshes every 10 seconds while this tab is visible.
                  {selected.timeline.nextTransitionAt
                    ? ` Next change is expected around ${formatTime(selected.timeline.nextTransitionAt)} (estimate).`
                    : ""}
                </div>

                {actionError ? (
                  <p role="alert" className="mt-3 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-900">
                    {actionError}
                  </p>
                ) : null}

                {isCancellableStatus(selected.status) ? (
                  <div className="mt-4">
                    {cancelConfirm ? (
                      <div className="rounded-xl border border-red-200 bg-red-50 p-4">
                        <p className="text-sm font-bold text-red-900">Cancel this order?</p>
                        <p className="mt-1 text-sm leading-relaxed text-red-900">
                          This cancels the order from {selected.restaurant.name}. You cannot undo it.
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => void handleCancel()}
                            className="min-h-11 rounded-xl bg-red-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-red-800 disabled:opacity-50"
                          >
                            {cancelling ? "Cancelling…" : "Yes, cancel order"}
                          </button>
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => setCancelConfirm(false)}
                            className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory disabled:opacity-50"
                          >
                            Keep order
                          </button>
                        </div>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActionError(null);
                          setCancelConfirm(true);
                        }}
                        className="min-h-11 rounded-xl border border-red-300 bg-white px-4 py-2.5 text-sm font-semibold text-red-800 hover:bg-red-50"
                      >
                        Cancel order
                      </button>
                    )}
                    <p className="mt-2 text-xs text-muted">
                      Orders can be cancelled only before preparation begins.
                    </p>
                  </div>
                ) : null}
              </article>
            ) : null}
          </div>
        </div>
      ) : null}
    </section>
  );
}
