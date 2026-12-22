"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { CartView, MutateCartInput } from "@/lib/cart/schema";
import type { Order } from "@/lib/orders/schema";
import type { Profile } from "@/lib/profile/schema";
import {
  loadCart,
  loadSession,
  logOut,
  mutateCart,
  type ApiError,
  type SessionState,
} from "@/lib/web/api";
import { newClientId } from "@/lib/web/chat-state";
import { formatInr, orderStatusLabel } from "@/lib/web/format";
import { AuthPanel } from "@/components/AuthPanel";
import { BrowsePanel } from "@/components/BrowsePanel";
import { CartPanel } from "@/components/CartPanel";
import { ChatPanel } from "@/components/ChatPanel";
import { OrdersPanel, type OrderStatusUpdate } from "@/components/OrdersPanel";
import { ProfilePanel } from "@/components/ProfilePanel";
import { CartIcon, CloseIcon, SproutMark } from "@/components/Icons";

type Tab = "browse" | "chat" | "orders" | "profile";
type SessionLoad = SessionState | { status: "loading" };

const TABS: { id: Tab; label: string }[] = [
  { id: "browse", label: "Browse" },
  { id: "chat", label: "Genie" },
  { id: "orders", label: "Orders" },
  { id: "profile", label: "Profile" },
];

function withCartMeta(
  input: MutateCartInput,
  version: number | undefined,
  key: string,
): MutateCartInput {
  const meta = {
    ...(version !== undefined ? { expectedVersion: version } : {}),
    idempotencyKey: key,
  };
  switch (input.action) {
    case "add":
    case "swap":
    case "set_quantity":
      return { ...input, ...meta };
    case "remove":
    case "clear":
    case "set_budget":
      return { ...input, ...meta };
  }
}

export function App() {
  const [session, setSession] = useState<SessionLoad>({ status: "loading" });
  const [tab, setTab] = useState<Tab>("browse");
  const [cart, setCart] = useState<CartView | null>(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cartBusy, setCartBusy] = useState(false);
  const [cartMessage, setCartMessage] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const [pendingSwap, setPendingSwap] = useState<{
    dishId: string;
    currentName: string;
    newName: string;
  } | null>(null);
  const [orderUpdates, setOrderUpdates] = useState<OrderStatusUpdate[]>([]);
  const [ordersRefreshKey, setOrdersRefreshKey] = useState(0);
  const [sessionNotice, setSessionNotice] = useState<string | null>(null);

  const cartBusyRef = useRef(false);
  const announceTimer = useRef<number | null>(null);
  const cartSectionRef = useRef<HTMLDivElement>(null);

  const announce = useCallback((message: string) => {
    if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    setAnnouncement("");
    announceTimer.current = window.setTimeout(() => {
      announceTimer.current = null;
      setAnnouncement(message);
    }, 40);
  }, []);

  useEffect(
    () => () => {
      if (announceTimer.current !== null) window.clearTimeout(announceTimer.current);
    },
    [],
  );

  const handleSessionExpired = useCallback(() => {
    setSession({ status: "signed_out" });
    setCart(null);
    setCartError(null);
    setCartMessage(null);
    setCartBusy(false);
    cartBusyRef.current = false;
    setBanner(null);
    setPendingSwap(null);
    setOrderUpdates([]);
    setSessionNotice("Your session ended. Sign in again to continue.");
    announce("Your session ended. Sign in again.");
  }, [announce]);

  const refreshCart = useCallback(async () => {
    setCartLoading(true);
    setCartMessage(null);
    const result = await loadCart();
    setCartLoading(false);
    if (!result.ok) {
      if (result.status === 401) {
        handleSessionExpired();
        return;
      }
      if (result.code === "profile_not_found") {
        setCart(null);
        setCartError(null);
        return;
      }
      setCartError(result.message);
      return;
    }
    setCartError(null);
    setCart(result.data.cart);
  }, [handleSessionExpired]);

  const recoverSession = useCallback(
    async (announceMessage?: string) => {
      const next = await loadSession();
      if (next.status === "signed_in") {
        setSession(next);
        setSessionNotice(null);
        setBanner(null);
        if (next.profile) {
          void refreshCart();
        } else {
          setCart(null);
          setCartError(null);
        }
        if (announceMessage) announce(announceMessage);
        return;
      }
      if (next.status === "unavailable") {
        setSession(next);
        return;
      }
      setSession({ status: "signed_out" });
      setCart(null);
    },
    [announce, refreshCart],
  );

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void recoverSession();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [recoverSession]);

  const runCartMutation = useCallback(
    async (input: MutateCartInput): Promise<ApiError | null> => {
      if (cartBusyRef.current) {
        return {
          ok: false,
          status: 0,
          code: "busy",
          message: "Please wait for the current cart update.",
          details: [],
        };
      }
      cartBusyRef.current = true;
      setCartBusy(true);
      setCartMessage(null);
      setBanner(null);
      const key = newClientId("cart");
      const result = await mutateCart(withCartMeta(input, cart?.version, key));
      cartBusyRef.current = false;
      setCartBusy(false);
      if (!result.ok) {
        if (result.status === 401) {
          handleSessionExpired();
          return null;
        }
        if (result.code === "version_conflict") {
          const message = "Your cart changed. We reloaded it. Try your change again.";
          void refreshCart();
          return { ...result, message };
        }
        if (result.code === "item_not_found") {
          void refreshCart();
        }
        return result;
      }
      setCart(result.data.cart);
      setCartError(null);
      const message =
        input.action === "clear"
          ? "Cart cleared."
          : input.action === "swap"
            ? "Cart replaced with the new dish."
            : "Cart updated.";
      setCartMessage(message);
      announce(message);
      return null;
    },
    [announce, cart?.version, handleSessionExpired, refreshCart],
  );

  const addDish = useCallback(
    async (dishId: string, restaurantId: string, restaurantName: string) => {
      const existing = cart?.restaurant ?? null;
      if (existing && existing.id !== restaurantId) {
        setPendingSwap({ dishId, currentName: existing.name, newName: restaurantName });
        return;
      }
      const error = await runCartMutation({ action: "add", dishId, quantity: 1 });
      if (error) setBanner({ tone: "error", text: error.message });
    },
    [cart?.restaurant, runCartMutation],
  );

  async function confirmSwap() {
    if (!pendingSwap) return;
    const { dishId } = pendingSwap;
    setPendingSwap(null);
    const error = await runCartMutation({ action: "swap", dishId, quantity: 1 });
    if (error) setBanner({ tone: "error", text: error.message });
  }

  const handleProfileSaved = useCallback(
    async (profile: Profile) => {
      setSession((previous) =>
        previous.status === "signed_in" ? { ...previous, profile } : previous,
      );
      setSessionNotice(null);
      setBanner(null);
      announce("Profile saved.");
      void refreshCart();
    },
    [announce, refreshCart],
  );

  const handleOrderPlaced = useCallback(
    (order: Order) => {
      setOrdersRefreshKey((key) => key + 1);
      setOrderUpdates((previous) =>
        [
          ...previous,
          {
            orderId: order.id,
            restaurantName: order.restaurant.name,
            status: order.status,
            totalInr: order.totalInr,
          },
        ].slice(-10),
      );
      announce(`Order placed at ${order.restaurant.name}. Total ${formatInr(order.totalInr)}.`);
      void refreshCart();
    },
    [announce, refreshCart],
  );

  const handleOrderChanged = useCallback(() => {
    setOrdersRefreshKey((key) => key + 1);
  }, []);

  const handleStatusChange = useCallback(
    (update: OrderStatusUpdate) => {
      setOrderUpdates((previous) => [...previous, update].slice(-10));
      announce(`${update.restaurantName} is now ${orderStatusLabel(update.status)}.`);
    },
    [announce],
  );

  const handleSignOut = useCallback(async () => {
    const result = await logOut();
    if (!result.ok && result.status !== 401) {
      setBanner({ tone: "error", text: result.message });
      return;
    }
    setSession({ status: "signed_out" });
    setCart(null);
    setCartError(null);
    setCartMessage(null);
    setCartBusy(false);
    cartBusyRef.current = false;
    setPendingSwap(null);
    setOrderUpdates([]);
    setOrdersRefreshKey(0);
    setBanner(null);
    setSessionNotice(null);
    setTab("browse");
    announce("You are signed out.");
  }, [announce]);

  useEffect(() => {
    if (!pendingSwap) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setPendingSwap(null);
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [pendingSwap]);

  function scrollToCart() {
    const reduceMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    cartSectionRef.current?.scrollIntoView({
      behavior: reduceMotion ? "auto" : "smooth",
      block: "start",
    });
  }

  const signedIn = session.status === "signed_in";
  const profile = session.status === "signed_in" ? session.profile : null;
  const showStickyCart = profile !== null && (tab === "browse" || tab === "chat");
  const browseKey = profile
    ? `${profile.updatedAt}-${profile.city ?? ""}-${profile.diet ?? ""}-${profile.defaultBudgetInr ?? ""}-${profile.allergens.join(",")}`
    : "none";

  return (
    <div className="min-h-dvh bg-ivory text-ink">
      <header className="border-b border-line bg-ivory">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <SproutMark className="h-9 w-9" />
            <div>
              <p className="text-base font-black leading-none tracking-tight">Twiggy Genie</p>
              <p className="mt-1 text-[11px] font-medium uppercase tracking-[0.12em] text-muted">
                Food, sorted
              </p>
            </div>
          </div>

          {signedIn ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {profile ? (
                <p className="hidden text-xs text-muted sm:block">
                  Location:{" "}
                  <span className="font-semibold text-ink">
                    {profile.city ?? "Not set"}
                  </span>
                </p>
              ) : null}
              {profile ? (
                <button
                  type="button"
                  onClick={scrollToCart}
                  aria-label={`Cart, ${cart?.totalUnits ?? 0} ${cart?.totalUnits === 1 ? "item" : "items"}`}
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-xl border border-line bg-paper px-3 py-2 text-sm font-semibold text-ink hover:bg-white lg:hidden"
                >
                  <CartIcon className="h-4 w-4" />
                  {cart?.totalUnits ?? 0}
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => void handleSignOut()}
                className="min-h-10 rounded-xl border border-line bg-paper px-3.5 py-2 text-sm font-semibold text-ink hover:bg-white"
              >
                Sign out
              </button>
            </div>
          ) : null}
        </div>

        {profile ? (
          <nav aria-label="Main" className="mx-auto max-w-6xl px-4 pb-3 sm:px-6">
            <div className="grid grid-cols-4 gap-1 rounded-xl border border-line bg-paper p-1 sm:inline-flex">
              {TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(item.id)}
                    className={`min-h-10 rounded-lg px-3 py-2 text-sm font-semibold transition-colors sm:px-5 ${
                      active
                        ? "bg-ink text-ivory"
                        : "text-muted hover:bg-ivory hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </div>
          </nav>
        ) : null}
      </header>

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {banner ? (
        <div className="mx-auto max-w-6xl px-4 pt-4 sm:px-6">
          <div
            role={banner.tone === "error" ? "alert" : "status"}
            className={`flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm ${
              banner.tone === "error"
                ? "border-red-200 bg-red-50 text-red-900"
                : "border-leaf/30 bg-leaf/10 text-leaf-dark"
            }`}
          >
            <p className="font-semibold">{banner.text}</p>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setBanner(null)}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-white/70"
            >
              <CloseIcon />
            </button>
          </div>
        </div>
      ) : null}

      {session.status === "loading" ? (
        <main className="mx-auto grid min-h-[60dvh] max-w-6xl place-items-center px-4 py-10">
          <p role="status" className="text-sm text-muted">
            Checking your session…
          </p>
        </main>
      ) : null}

      {session.status === "unavailable" ? (
        <main className="mx-auto grid min-h-[60dvh] max-w-6xl place-items-center px-4 py-10">
          <div className="w-full max-w-md rounded-2xl border border-line bg-paper p-6 shadow-sm">
            <h1 className="text-xl font-bold tracking-tight">We could not load your account</h1>
            <p role="alert" className="mt-2 text-sm leading-relaxed text-muted">
              {session.error.message}
            </p>
            <button
              type="button"
              onClick={() => {
                setSession({ status: "loading" });
                void recoverSession();
              }}
              className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-carrot px-5 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark"
            >
              Try again
            </button>
          </div>
        </main>
      ) : null}

      {session.status === "signed_out" ? (
        <main className="mx-auto grid max-w-6xl gap-8 px-4 py-8 sm:px-6 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)] lg:items-center lg:gap-12 lg:py-16">
          <div>
            <SproutMark className="h-12 w-12" />
            <p className="mt-5 text-xs font-bold uppercase tracking-[0.14em] text-leaf">
              Twiggy Genie
            </p>
            <h1 className="mt-2 text-4xl font-black tracking-tight sm:text-5xl">
              Food that fits you.
            </h1>
            <p className="mt-4 max-w-lg text-base leading-relaxed text-muted">
              Tell Twiggy your diet, allergies and budget once. Browse real menus or ask Genie
              for ideas in English or Hinglish. Check every total before you approve.
            </p>
            <ul className="mt-6 space-y-3 text-sm">
              <li className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 text-leaf">
                  ●
                </span>
                <span>Safety checks use your diet and declared allergens, including peanut and tree nut.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 text-leaf">
                  ●
                </span>
                <span>Cart edits from Browse, the cart panel and chat stay in sync.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span aria-hidden="true" className="mt-0.5 text-leaf">
                  ●
                </span>
                <span>No order is placed without your clear approval. High-value orders confirm twice.</span>
              </li>
            </ul>
            <p className="mt-6 rounded-xl border border-line bg-paper px-4 py-3 text-xs leading-relaxed text-muted">
              Demo notice: deliveries are simulated and no real payment is taken. There is no demo
              login; create an account with your email.
            </p>
          </div>
          <div>
            {sessionNotice ? (
              <p
                role="alert"
                className="mb-4 rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950"
              >
                {sessionNotice}
              </p>
            ) : null}
            <AuthPanel
              onAuthenticated={async () => {
                await recoverSession("Signed in.");
              }}
            />
          </div>
        </main>
      ) : null}

      {signedIn && !profile ? (
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          <h1 className="sr-only">Finish your Twiggy Genie profile</h1>
          {sessionNotice ? (
            <p
              role="alert"
              className="mx-auto mb-4 max-w-2xl rounded-xl border border-orange-200 bg-orange-50 px-4 py-3 text-sm text-orange-950"
            >
              {sessionNotice}
            </p>
          ) : null}
          <ProfilePanel
            profile={null}
            onboarding
            onSaved={handleProfileSaved}
            onSessionExpired={handleSessionExpired}
          />
        </main>
      ) : null}

      {profile ? (
        <main className="mx-auto w-full max-w-6xl px-4 pb-24 pt-5 sm:px-6 lg:pb-10">
          <h1 className="sr-only">Twiggy Genie food ordering</h1>
          <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="min-w-0">
              <div className={tab === "browse" ? "" : "hidden"}>
                <BrowsePanel
                  key={browseKey}
                  profile={profile}
                  cart={cart}
                  cartBusy={cartBusy}
                  onAddDish={addDish}
                  onEditProfile={() => setTab("profile")}
                  onSessionExpired={handleSessionExpired}
                />
              </div>
              <div className={tab === "chat" ? "" : "hidden"}>
                <ChatPanel
                  profile={profile}
                  orderUpdates={orderUpdates}
                  onCartChanged={refreshCart}
                  onOrderChanged={handleOrderChanged}
                  onSessionExpired={handleSessionExpired}
                  onAnnounce={announce}
                />
              </div>
              <div className={tab === "orders" ? "" : "hidden"}>
                <OrdersPanel
                  active={tab === "orders"}
                  refreshKey={ordersRefreshKey}
                  onSessionExpired={handleSessionExpired}
                  onStatusChange={handleStatusChange}
                  onBrowse={() => setTab("browse")}
                />
              </div>
              <div className={tab === "profile" ? "" : "hidden"}>
                <ProfilePanel
                  profile={profile}
                  onboarding={false}
                  onSaved={handleProfileSaved}
                  onSessionExpired={handleSessionExpired}
                />
              </div>
            </div>

            <div ref={cartSectionRef} className="min-w-0 scroll-mt-4">
              <aside
                aria-label="Cart"
                className="rounded-2xl border border-line bg-paper p-4 shadow-sm lg:sticky lg:top-4 lg:max-h-[calc(100dvh-2rem)] lg:overflow-y-auto"
              >
                <CartPanel
                  cart={cart}
                  loading={cartLoading}
                  error={cartError}
                  busy={cartBusy}
                  message={cartMessage}
                  onRetry={() => void refreshCart()}
                  onMutate={runCartMutation}
                  onOrderPlaced={handleOrderPlaced}
                  onSessionExpired={handleSessionExpired}
                  onViewOrders={() => setTab("orders")}
                />
              </aside>
            </div>
          </div>
        </main>
      ) : null}

      {showStickyCart ? (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-paper px-4 py-2.5 shadow-[0_-4px_16px_rgba(32,57,43,0.1)] lg:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3">
            <p className="min-w-0 text-sm text-ink">
              <span className="font-bold">
                {cart?.totalUnits ?? 0} {cart?.totalUnits === 1 ? "item" : "items"}
              </span>
              {cart && cart.totalUnits > 0 ? (
                <span> · {formatInr(cart.totalInr)}</span>
              ) : (
                <span className="text-muted"> · Cart is empty</span>
              )}
            </p>
            <button
              type="button"
              onClick={scrollToCart}
              className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark"
            >
              <CartIcon className="h-4 w-4" />
              View cart
            </button>
          </div>
        </div>
      ) : null}

      {pendingSwap ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4">
          <div
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="swap-title"
            aria-describedby="swap-description"
            className="w-full max-w-md rounded-2xl border border-line bg-paper p-5 shadow-xl"
          >
            <h2 id="swap-title" className="text-lg font-bold tracking-tight">
              Replace your cart?
            </h2>
            <p id="swap-description" className="mt-2 text-sm leading-relaxed text-muted">
              Your cart has items from {pendingSwap.currentName}. Adding this dish from{" "}
              {pendingSwap.newName} will replace them.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => void confirmSwap()}
                className="min-h-11 rounded-xl bg-carrot px-4 py-2.5 text-sm font-semibold text-white hover:bg-carrot-dark"
              >
                Replace cart
              </button>
              <button
                type="button"
                onClick={() => setPendingSwap(null)}
                className="min-h-11 rounded-xl border border-line bg-white px-4 py-2.5 text-sm font-semibold text-ink hover:bg-ivory"
              >
                Keep current cart
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
