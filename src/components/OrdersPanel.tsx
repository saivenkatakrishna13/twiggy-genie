"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createOrderDetailGate, createSequenceGate } from "@/lib/web/sequence";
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
import { DishArt } from "@/components/DishArt";
import { Button, StatusNotice } from "@/components/ui";
import { RefreshIcon } from "@/components/Icons";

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
  if (status === "CANCELLED") return "bg-danger-soft text-danger";
  if (status === "DELIVERED") return "bg-success-soft text-success";
  if (status === "OUT_FOR_DELIVERY") return "bg-warning-soft text-warning";
  return "bg-canvas-deep text-ink";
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
  const listGate = useRef(createSequenceGate());
  const detailGate = useRef(createOrderDetailGate());

  const announceStatus = useCallback(
    (orderId: string, restaurantName: string, status: OrderStatus, totalInr: number) => {
      if (announcedStatuses.current.get(orderId) === status) return;
      announcedStatuses.current.set(orderId, status);
      onStatusChange({ orderId, restaurantName, status, totalInr });
    },
    [onStatusChange],
  );

  const refreshList = useCallback(async () => {
    const token = listGate.current.next();
    const result = await loadOrders();
    if (!listGate.current.isCurrent(token)) return;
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

  const selectedIsActive =
    selectedId !== null &&
    selected !== null &&
    selected.id === selectedId &&
    !isTerminalStatus(selected.status);

  // Detail polling refreshes only the selected row. Keep other active rows fresh.
  const needsListPoll = (orders ?? []).some(
    (order) => !isTerminalStatus(order.status) && !(selectedIsActive && order.id === selectedId),
  );
  useEffect(() => {
    if (!needsListPoll || !active) return;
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
  }, [active, needsListPoll, refreshList]);

  const openOrder = useCallback(
    async (orderId: string) => {
      const token = detailGate.current.select();
      setSelectedId(orderId);
      setSelected(null);
      setCancelConfirm(false);
      setActionError(null);
      setDetailError(null);
      setDetailLoading(true);
      setCancelling(false);
      const result = await trackOrder(orderId);
      if (!detailGate.current.isCurrent(token)) return;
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
      const token = detailGate.current.poll();
      if (token === undefined) return;
      const result = await trackOrder(orderId);
      if (!detailGate.current.isCurrent(token)) return;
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

  // Poll the open order while it is active, with the same hidden-tab pause.
  useEffect(() => {
    if (!selectedIsActive || selectedId === null || !active || cancelling) return;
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
  }, [active, cancelling, refreshSelected, selectedId, selectedIsActive]);

  async function handleCancel() {
    if (!selected || cancelling) return;
    const orderId = selected.id;
    const token = detailGate.current.cancel();
    setCancelling(true);
    setActionError(null);
    const result = await cancelOrder(orderId);
    if (!detailGate.current.finishCancel(token)) return;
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
        ? previous.map((item) => (item.id === order.id ? { ...item, status: order.status } : item))
        : previous,
    );
    previousStatuses.current.set(order.id, order.status);
    announceStatus(order.id, order.restaurant.name, order.status, order.totalInr);
  }

  const activeCount = (orders ?? []).filter((order) => !isTerminalStatus(order.status)).length;

  return (
    <section aria-labelledby="orders-heading" className="animate-rise mx-auto w-full max-w-4xl space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="orders-heading" className="font-display text-[28px] font-semibold leading-tight tracking-tight sm:text-[32px]">
            Your orders
          </h2>
          <p className="mt-1 max-w-2xl text-sm leading-relaxed text-secondary">
            Delivery is simulated for this demo. Active orders refresh every 10 seconds while this tab is visible; this is timed polling, not a live push connection.
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void refreshList()}>
          <RefreshIcon className="h-4 w-4" />
          Refresh now
        </Button>
      </div>

      {listLoading && !orders ? (
        <p role="status" className="rounded-[20px] border border-line bg-surface p-5 text-sm text-secondary">
          Loading your orders…
        </p>
      ) : null}

      {listError ? (
        <StatusNotice tone="error">
          <p className="font-semibold">{listError.message}</p>
          <Button variant="secondary" size="sm" onClick={() => void refreshList()} className="mt-2">
            Try again
          </Button>
        </StatusNotice>
      ) : null}

      {orders && orders.length === 0 ? (
        <div className="flex flex-col items-center rounded-[20px] border border-dashed border-line-strong bg-surface px-6 py-10 text-center">
          <DishArt name="" className="h-24 w-24" />
          <p className="mt-4 font-display text-xl font-semibold tracking-tight">No orders yet.</p>
          <p className="mt-1 max-w-md text-sm leading-relaxed text-secondary">
            When you place an order from the cart or through Genie chat, it will appear here.
          </p>
          <Button onClick={onBrowse} className="mt-4">
            Browse restaurants
          </Button>
        </div>
      ) : null}

      {orders && orders.length > 0 ? (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
          <div>
            <p className="mb-2 px-1 text-xs text-secondary">
              {orders.length} {orders.length === 1 ? "order" : "orders"} ·{" "}
              {activeCount > 0 ? `${activeCount} active` : "all finished"}
            </p>
            <ul className="space-y-2.5">
              {orders.map((order) => {
                const isSelected = order.id === selectedId;
                return (
                  <li key={order.id}>
                    <div
                      className={`rounded-[20px] border p-4 transition-colors ${
                        isSelected
                          ? "border-leaf bg-surface shadow-card"
                          : "border-line bg-surface hover:border-line-strong"
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-bold tracking-tight">{order.restaurant.name}</p>
                          <p className="tnum mt-0.5 text-xs text-secondary">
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
                        <p className="tnum text-sm font-bold">{formatInr(order.totalInr)}</p>
                        <button
                          type="button"
                          onClick={() => void openOrder(order.id)}
                          aria-pressed={isSelected}
                          className="pressable min-h-10 rounded-xl bg-ink px-4 py-2 text-sm font-semibold text-canvas hover:opacity-90"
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
              <div className="rounded-[20px] border border-dashed border-line-strong bg-surface p-5 text-sm text-secondary">
                Select an order to see its status timeline.
              </div>
            ) : null}

            {selectedId !== null && detailLoading ? (
              <p role="status" className="rounded-[20px] border border-line bg-surface p-5 text-sm text-secondary">
                Loading order details…
              </p>
            ) : null}

            {detailError ? (
              <StatusNotice tone="error">
                <p className="font-semibold">{detailError.message}</p>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    if (selectedId) void openOrder(selectedId);
                  }}
                  className="mt-2"
                >
                  Try again
                </Button>
              </StatusNotice>
            ) : null}

            {selected && selected.id === selectedId ? (
              <article className="animate-fade rounded-[20px] border border-line bg-surface p-5 shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="font-display text-xl font-semibold tracking-tight">
                      {selected.restaurant.name}
                    </h3>
                    <p className="tnum mt-0.5 text-xs text-secondary">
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
                    <dt className="text-xs text-secondary">Total</dt>
                    <dd className="tnum font-bold">{formatInr(selected.totalInr)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-secondary">Estimated arrival</dt>
                    <dd className="tnum font-semibold">{formatEta(selected.estimatedDelivery.etaMinutes)}</dd>
                  </div>
                </dl>

                <ul className="mt-4 space-y-1.5 border-y border-line py-3 text-sm">
                  {selected.items.map((item) => (
                    <li key={item.dishId} className="flex items-baseline justify-between gap-3">
                      <span className="min-w-0">
                        {item.name} <span className="text-secondary">× {item.quantity}</span>
                      </span>
                      <span className="tnum shrink-0">{formatInr(item.lineTotalInr)}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-4">
                  <h4 className="text-sm font-bold">Status timeline</h4>
                  <p className="mb-3 mt-0.5 text-xs text-secondary">
                    Simulated delivery. Times marked as estimates are projected.
                  </p>
                  <OrderTimeline data={timelineFromOrder(selected)} />
                </div>

                {selected.highValue ? (
                  <p className="mt-3 text-xs text-secondary">
                    High-value order
                    {selected.secondApprovalUsed ? " with second approval confirmed." : "."}
                  </p>
                ) : null}

                <div className="mt-4 rounded-xl bg-canvas-deep px-3 py-2 text-xs leading-relaxed text-secondary">
                  Status refreshes every 10 seconds while this tab is visible.
                  {selected.timeline.nextTransitionAt
                    ? ` Next change is expected around ${formatTime(selected.timeline.nextTransitionAt)} (estimate).`
                    : ""}
                </div>

                {actionError ? (
                  <StatusNotice tone="error" className="mt-3">
                    {actionError}
                  </StatusNotice>
                ) : null}

                {isCancellableStatus(selected.status) ? (
                  <div className="mt-4">
                    {cancelConfirm ? (
                      <div className="rounded-xl border border-danger-border bg-danger-soft p-4">
                        <p className="text-sm font-bold text-danger">Cancel this order?</p>
                        <p className="mt-1 text-sm leading-relaxed text-danger">
                          This cancels the order from {selected.restaurant.name}. You cannot undo it.
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => void handleCancel()}
                            className="pressable min-h-11 rounded-xl bg-danger px-4 py-2.5 text-sm font-semibold text-canvas hover:opacity-90 disabled:opacity-50"
                          >
                            {cancelling ? "Cancelling…" : "Yes, cancel order"}
                          </button>
                          <button
                            type="button"
                            disabled={cancelling}
                            onClick={() => setCancelConfirm(false)}
                            className="pressable min-h-11 rounded-xl border border-line bg-surface px-4 py-2.5 text-sm font-semibold text-ink hover:bg-raised disabled:opacity-50"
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
                        className="pressable min-h-11 rounded-xl border border-danger-border bg-surface px-4 py-2.5 text-sm font-semibold text-danger hover:bg-danger-soft"
                      >
                        Cancel order
                      </button>
                    )}
                    <p className="mt-2 text-xs text-secondary">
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
