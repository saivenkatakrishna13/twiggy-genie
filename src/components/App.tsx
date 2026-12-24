"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { createSequenceGate } from "@/lib/web/sequence";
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
import { dietLabel, formatInr, orderStatusLabel } from "@/lib/web/format";
import { AuthPanel } from "@/components/AuthPanel";
import { AppearanceMenu } from "@/components/AppearanceMenu";
import { BowlArt } from "@/components/BowlArt";
import { BrowsePanel } from "@/components/BrowsePanel";
import { CartPanel } from "@/components/CartPanel";
import { ChatPanel } from "@/components/ChatPanel";
import { OrdersPanel, type OrderStatusUpdate } from "@/components/OrdersPanel";
import { ProfilePanel } from "@/components/ProfilePanel";
import { Button, Sheet, Skeleton, StatusNotice } from "@/components/ui";
import {
  BowlMark,
  CartIcon,
  ChevronLeftIcon,
  ClockIcon,
  CloseIcon,
  MapPinIcon,
  SearchIcon,
  SparkleIcon,
} from "@/components/Icons";

type Tab = "browse" | "chat" | "orders" | "profile";
type SessionLoad = SessionState | { status: "loading" };

const TABS: { id: Tab; label: string }[] = [
  { id: "browse", label: "Browse" },
  { id: "chat", label: "Ask Genie" },
  { id: "orders", label: "Orders" },
  { id: "profile", label: "Profile" },
];

function tabIcon(id: Tab, className = "h-5 w-5") {
  if (id === "browse") return <SearchIcon className={className} />;
  if (id === "chat") return <SparkleIcon className={className} />;
  if (id === "orders") return <ClockIcon className={className} />;
  return <BowlMark className={className} />;
}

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
  const [cartOpen, setCartOpen] = useState(false);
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
  const [chatDraftRequest, setChatDraftRequest] = useState<{ text: string; nonce: number } | null>(
    null,
  );

  const cartBusyRef = useRef(false);
  const sessionVersionRef = useRef(0);
  const cartRefreshGate = useRef(createSequenceGate());
  const announceTimer = useRef<number | null>(null);
  const cartSectionRef = useRef<HTMLDivElement>(null);
  const swapDialogRef = useRef<HTMLDivElement>(null);
  const swapReturnFocusRef = useRef<HTMLElement | null>(null);

  const invalidateSessionWork = useCallback(() => {
    sessionVersionRef.current += 1;
    cartRefreshGate.current.invalidate();
  }, []);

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
    invalidateSessionWork();
    setSession({ status: "signed_out" });
    setCart(null);
    setCartError(null);
    setCartMessage(null);
    setCartLoading(false);
    setCartBusy(false);
    cartBusyRef.current = false;
    setBanner(null);
    setPendingSwap(null);
    setCartOpen(false);
    setChatDraftRequest(null);
    setOrderUpdates([]);
    setSessionNotice("Your session ended. Sign in again to continue.");
    announce("Your session ended. Sign in again.");
  }, [announce, invalidateSessionWork]);

  const refreshCart = useCallback(async () => {
    const sessionVersion = sessionVersionRef.current;
    const token = cartRefreshGate.current.next();
    const isCurrent = () =>
      sessionVersion === sessionVersionRef.current && cartRefreshGate.current.isCurrent(token);
    setCartLoading(true);
    setCartMessage(null);
    const result = await loadCart();
    if (!isCurrent()) return;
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
      invalidateSessionWork();
      cartBusyRef.current = false;
      setCartBusy(false);
      setCartLoading(false);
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
    [announce, invalidateSessionWork, refreshCart],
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
      const sessionVersion = sessionVersionRef.current;
      cartBusyRef.current = true;
      setCartBusy(true);
      setCartMessage(null);
      setBanner(null);
      const key = newClientId("cart");
      const result = await mutateCart(withCartMeta(input, cart?.version, key));
      if (sessionVersion !== sessionVersionRef.current) return null;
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
      cartRefreshGate.current.invalidate();
      setCartLoading(false);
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
        swapReturnFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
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
    invalidateSessionWork();
    setSession({ status: "signed_out" });
    setCart(null);
    setCartError(null);
    setCartMessage(null);
    setCartLoading(false);
    setCartBusy(false);
    cartBusyRef.current = false;
    setPendingSwap(null);
    setCartOpen(false);
    setChatDraftRequest(null);
    setOrderUpdates([]);
    setOrdersRefreshKey(0);
    setBanner(null);
    setSessionNotice(null);
    setTab("browse");
    announce("You are signed out.");
  }, [announce, invalidateSessionWork]);

  useEffect(() => {
    if (!pendingSwap) return;
    const dialog = swapDialogRef.current;
    const focusableSelector =
      'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPendingSwap(null);
        return;
      }
      if (event.key !== "Tab" || !dialog) return;
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(focusableSelector)).filter(
        (item) => item.offsetParent !== null || item === document.activeElement,
      );
      if (items.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      const previous = swapReturnFocusRef.current;
      swapReturnFocusRef.current = null;
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [pendingSwap]);

  function scrollToCart() {
    if (window.matchMedia("(min-width: 1024px)").matches) {
      const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      cartSectionRef.current?.scrollIntoView({
        behavior: reduceMotion ? "auto" : "smooth",
        block: "start",
      });
    } else {
      setCartMessage(null);
      setCartOpen(true);
    }
  }

  function openGenieWithDraft(text: string) {
    setChatDraftRequest({ text, nonce: Date.now() });
    setTab("chat");
  }

  const signedIn = session.status === "signed_in";
  const profile = session.status === "signed_in" ? session.profile : null;
  const browseKey = profile
    ? `${profile.updatedAt}-${profile.city ?? ""}-${profile.diet ?? ""}-${profile.defaultBudgetInr ?? ""}-${profile.allergens.join(",")}`
    : "none";
  const cartCount = cart?.totalUnits ?? 0;

  return (
    <div className="min-h-dvh bg-canvas text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[100] focus:rounded-xl focus:bg-action focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-on-action"
      >
        Skip to content
      </a>

      <header className="sticky top-0 z-40 border-b border-line bg-canvas/92 backdrop-blur-md">
        <div className="mx-auto flex h-[68px] max-w-[1320px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
          {profile && tab === "chat" ? (
            <button type="button" aria-label="Back to Browse" onClick={() => setTab("browse")}
              className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-ink md:hidden">
              <ChevronLeftIcon /> Browse
            </button>
          ) : null}
          <div className={`min-w-0 items-center gap-2.5 ${profile && tab === "chat" ? "hidden md:flex" : "flex"}`}>
            <BowlMark className="h-9 w-9 shrink-0" />
            <div className="min-w-0 leading-none">
              <p className="whitespace-nowrap font-display text-[17px] font-semibold tracking-tight text-ink sm:text-[19px]">
                Twiggy<span className={signedIn ? "max-[380px]:sr-only" : ""}> Genie</span>
              </p>
              <p className="mt-1 hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-secondary sm:block">
                Food that fits you
              </p>
            </div>
          </div>

          {signedIn && profile ? (
            <nav aria-label="Main" className="hidden items-center gap-0.5 rounded-full border border-line bg-surface p-1 md:flex">
              {TABS.map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => setTab(item.id)}
                    className={`pressable inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold transition-colors lg:px-4 ${
                      active
                        ? "bg-ink text-canvas shadow-card"
                        : "text-secondary hover:bg-canvas-deep hover:text-ink"
                    }`}
                  >
                    {item.label}
                  </button>
                );
              })}
            </nav>
          ) : null}

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            {signedIn && profile ? (
              <>
                <button
                  type="button"
                  onClick={() => setTab("profile")}
                  className="pressable hidden min-h-11 items-center gap-1.5 rounded-xl px-2.5 text-sm font-medium text-secondary hover:bg-canvas-deep hover:text-ink xl:inline-flex"
                  aria-label={`City: ${profile.city ?? "not set"}. Open profile`}
                >
                  <MapPinIcon className="h-4 w-4 text-success" />
                  <span className="max-w-24 truncate font-semibold text-ink">
                    {profile.city ?? "Set city"}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={scrollToCart}
                  aria-label={`Cart, ${cartCount} ${cartCount === 1 ? "item" : "items"}. Open cart`}
                  className="pressable relative inline-flex min-h-11 items-center gap-1.5 rounded-xl border border-line bg-surface px-3 text-sm font-semibold text-ink hover:border-line-strong hover:bg-raised lg:hidden"
                >
                  <CartIcon className="h-5 w-5" />
                  <span key={cartCount} className="tnum animate-pulse-once inline-block">
                    {cartCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  aria-label="Sign out"
                  className="pressable inline-flex min-h-11 items-center rounded-xl px-2 text-xs font-semibold text-secondary hover:bg-canvas-deep hover:text-ink sm:px-3 sm:text-sm"
                >
                  Sign out
                </button>
              </>
            ) : null}
            <AppearanceMenu compact={!signedIn} />
          </div>
        </div>
      </header>

      <div aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>

      {banner ? (
        <div className="mx-auto max-w-[1320px] px-4 pt-4 sm:px-6 lg:px-8">
          <StatusNotice tone={banner.tone === "error" ? "error" : "info"} className="flex items-start justify-between gap-3">
            <p className="font-semibold">{banner.text}</p>
            <button
              type="button"
              aria-label="Dismiss message"
              onClick={() => setBanner(null)}
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg hover:bg-surface/60"
            >
              <CloseIcon />
            </button>
          </StatusNotice>
        </div>
      ) : null}

      {session.status === "loading" ? (
        <main id="main-content" className="mx-auto flex min-h-[calc(100dvh-68px)] max-w-[1200px] flex-col items-center justify-center gap-5 px-4 py-10">
          <BowlMark className="h-12 w-12 animate-pulse" />
          <div className="w-full max-w-sm space-y-2 text-center">
            <p role="status" className="text-sm font-medium text-secondary">
              Checking your session…
            </p>
            <div className="mx-auto flex justify-center gap-1.5">
              <Skeleton className="h-2 w-16 rounded-full" />
              <Skeleton className="h-2 w-10 rounded-full" />
              <Skeleton className="h-2 w-20 rounded-full" />
            </div>
          </div>
        </main>
      ) : null}

      {session.status === "unavailable" ? (
        <main id="main-content" className="mx-auto grid min-h-[calc(100dvh-68px)] max-w-[1200px] place-items-center px-4 py-10">
          <div className="w-full max-w-md rounded-[24px] border border-line bg-surface p-6 shadow-float">
            <h1 className="font-display text-2xl font-semibold tracking-tight">
              We could not load your account
            </h1>
            <p role="alert" className="mt-2 text-sm leading-relaxed text-secondary">
              {session.error.message}
            </p>
            <Button
              className="mt-4"
              onClick={() => {
                setSession({ status: "loading" });
                void recoverSession();
              }}
            >
              Try again
            </Button>
          </div>
        </main>
      ) : null}

      {session.status === "signed_out" ? (
        <main
          id="main-content"
          className="mx-auto max-w-[1200px] px-4 pb-12 pt-4 sm:px-6 lg:px-8 lg:pb-16 lg:pt-6"
        >
          <div className="grid items-center gap-6 lg:grid-cols-[minmax(0,1.12fr)_minmax(360px,0.88fr)] lg:gap-12">
            <section aria-labelledby="signed-out-heading" className="min-w-0">
              <BowlArt
                className="mx-auto w-full max-w-[560px] lg:mx-0"
                label="Twiggy Genie serving bowl"
              />
              <div className="mt-1 sm:mt-2 lg:mt-3">
                <p className="text-xs font-bold uppercase tracking-[0.18em] text-success">
                  Twiggy Genie · Food, sorted
                </p>
                <h1
                  id="signed-out-heading"
                  className="mt-2 font-display text-[40px] font-semibold leading-[1.02] tracking-[-0.02em] text-ink sm:text-[52px] lg:text-[64px]"
                >
                  What are you
                  <br className="hidden sm:block" /> craving?
                </h1>
                <p className="mt-3 max-w-lg text-[15px] leading-relaxed text-secondary sm:text-base">
                  Tell Genie your diet, allergies and budget. It finds food that fits you from real menus, checks every total and asks before placing an order.
                </p>
                <ul className="mt-4 flex flex-wrap gap-x-5 gap-y-2 text-[13px] text-secondary">
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-success" />
                    Vegetarian, Jain, egg or non-veg
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-action" />
                    Peanut and tree nut kept separate
                  </li>
                  <li className="flex items-center gap-1.5">
                    <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-accent" />
                    Clear approval before every order
                  </li>
                </ul>
              </div>
            </section>

            <div className="min-w-0 lg:max-w-[420px] lg:justify-self-end">
              {sessionNotice ? (
                <div className="mb-4">
                  <StatusNotice tone="warning">{sessionNotice}</StatusNotice>
                </div>
              ) : null}
              <AuthPanel
                onAuthenticated={async () => {
                  await recoverSession("Signed in.");
                }}
              />
            </div>
          </div>
        </main>
      ) : null}

      {signedIn && !profile ? (
        <main id="main-content" className="mx-auto w-full max-w-[1320px] px-4 pb-12 py-6 sm:px-6 lg:px-8 lg:py-8">
          <h1 className="sr-only">Finish your Twiggy Genie profile</h1>
          {sessionNotice ? (
            <div className="mx-auto mb-4 max-w-3xl">
              <StatusNotice tone="warning">{sessionNotice}</StatusNotice>
            </div>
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
        <main
          id="main-content"
          className={`mx-auto w-full max-w-[1320px] px-4 pt-5 sm:px-6 lg:px-8 lg:pb-12 ${
            tab === "chat" ? "pb-10" : "pb-36 md:pb-12"
          }`}
        >
          <h1 className="sr-only">{`Twiggy Genie ${TABS.find((item) => item.id === tab)?.label ?? ""}`}</h1>
          {sessionNotice ? (
            <div className="mb-4">
              <StatusNotice tone="warning">{sessionNotice}</StatusNotice>
            </div>
          ) : null}
          <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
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
                  onAskGenie={openGenieWithDraft}
                />
              </div>
              <div className={tab === "chat" ? "" : "hidden"}>
                <ChatPanel
                  active={tab === "chat" && !cartOpen}
                  profile={profile}
                  orderUpdates={orderUpdates}
                  onCartChanged={refreshCart}
                  onOrderChanged={handleOrderChanged}
                  onSessionExpired={handleSessionExpired}
                  onAnnounce={announce}
                  draftRequest={chatDraftRequest}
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

            <div ref={cartSectionRef} className="hidden min-w-0 scroll-mt-24 lg:block">
              <aside
                aria-label="Cart"
                className="sticky top-[84px] max-h-[calc(100dvh-100px)] overflow-y-auto overscroll-contain rounded-[24px] border border-line bg-surface p-4 shadow-card"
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

      {/* Cart sheet for tablet and phone */}
      {profile ? (
        <Sheet
          open={cartOpen}
          onClose={() => setCartOpen(false)}
          title="Cart"
          side="right"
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
            onViewOrders={() => {
              setCartOpen(false);
              setTab("orders");
            }}
          />
        </Sheet>
      ) : null}

      {/* Compact cart bar above bottom navigation on phones */}
      {profile && tab === "browse" && cart && cart.totalUnits > 0 ? (
        <div className="safe-bottom fixed inset-x-0 bottom-[64px] z-30 px-3 pb-2 md:hidden">
          <button
            type="button"
            onClick={() => {
              setCartMessage(null);
              setCartOpen(true);
            }}
            className="pressable mx-auto flex min-h-12 w-full max-w-xl items-center justify-between gap-3 rounded-2xl bg-ink px-4 py-2.5 text-canvas shadow-float"
          >
            <span className="tnum text-sm font-semibold">
              {cart.totalUnits} {cart.totalUnits === 1 ? "item" : "items"} · {formatInr(cart.totalInr)}
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
              <CartIcon className="h-4 w-4" />
              View cart
            </span>
          </button>
        </div>
      ) : null}

      {/* Phone bottom navigation. Hidden on chat so the composer stays above the keyboard. */}
      {profile && tab !== "chat" ? (
        <nav
          aria-label="Main"
          className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/96 backdrop-blur-md md:hidden"
        >
          <div className="mx-auto grid h-16 max-w-lg grid-cols-4">
            {TABS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => setTab(item.id)}
                  className={`relative flex flex-col items-center justify-center gap-1 text-[11px] font-semibold ${
                    active ? "text-ink" : "text-secondary"
                  }`}
                >
                  <span
                    className={`flex h-7 w-12 items-center justify-center rounded-full transition-colors ${
                      active ? "bg-leaf-soft text-success" : ""
                    }`}
                  >
                    {tabIcon(item.id, "h-[18px] w-[18px]")}
                  </span>
                  {item.label}
                  {active ? (
                    <span aria-hidden="true" className="absolute top-0 h-0.5 w-8 rounded-full bg-success" />
                  ) : null}
                </button>
              );
            })}
          </div>
        </nav>
      ) : null}

      {pendingSwap ? (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4">
          <div
            aria-hidden="true"
            className="animate-fade absolute inset-0 bg-scrim backdrop-blur-[2px]"
            onClick={() => setPendingSwap(null)}
          />
          <div
            ref={swapDialogRef}
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="swap-title"
            aria-describedby="swap-description"
            tabIndex={-1}
            className="animate-sheet-up relative z-10 w-full max-w-md rounded-[24px] border border-line bg-surface p-5 shadow-sheet outline-none"
          >
            <h2 id="swap-title" className="font-display text-xl font-semibold tracking-tight">
              Replace your cart?
            </h2>
            <p id="swap-description" className="mt-2 text-sm leading-relaxed text-secondary">
              Your cart has items from {pendingSwap.currentName}. Adding this dish from{" "}
              {pendingSwap.newName} will replace them.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              <Button autoFocus onClick={() => void confirmSwap()}>
                Replace cart
              </Button>
              <Button variant="secondary" onClick={() => setPendingSwap(null)}>
                Keep current cart
              </Button>
            </div>
          </div>
        </div>
      ) : null}

      {/* Keep the current city/diet visible in the screen reader title context. */}
      <span className="sr-only" aria-live="polite">
        {profile ? `Signed in. City ${profile.city ?? "not set"}. Diet ${dietLabel(profile.diet)}.` : ""}
      </span>
    </div>
  );
}
