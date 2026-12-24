import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { CartView } from "@/lib/cart/schema";
import type { OrderStatusEventData } from "@/lib/chat/events";
import type { Profile } from "@/lib/profile/schema";
import type { ChatMessage } from "@/lib/web/chat-state";
import { AuthPanel } from "./AuthPanel";
import { BrowsePanel } from "./BrowsePanel";
import { CartPanel } from "./CartPanel";
import { ChatMessageCard } from "./ChatMessageCard";
import { ChatPanel } from "./ChatPanel";
import { HeroStage } from "./HeroStage";
import { OrderTimeline, timelineFromEvent } from "./OrderTimeline";
import { OrdersPanel } from "./OrdersPanel";
import { ProfilePanel } from "./ProfilePanel";

const noop = () => {};
const asyncNoop = async () => {};

const profile: Profile = {
  id: "11111111-1111-4111-8111-111111111111",
  city: "Bengaluru",
  address: "12 MG Road",
  diet: "veg",
  allergens: ["peanut"],
  defaultBudgetInr: 300,
  updatedAt: "2026-12-21T10:00:00.000Z",
};

const cart: CartView = {
  version: 3,
  restaurant: {
    id: "R001",
    name: "Dosa Corner",
    city: "Bengaluru",
    cuisine: "South Indian",
    rating: 4.4,
    priceBand: 2,
    isOpen: true,
    openHours: "08:00-22:00",
  },
  items: [
    {
      dishId: "D0001",
      restaurantId: "R001",
      name: "Masala Dosa",
      vegType: "veg",
      jainFriendly: false,
      spiceLevel: 2,
      allergens: ["dairy"],
      unitPriceInr: 180,
      quantity: 2,
      lineTotalInr: 360,
      prepMinutes: 12,
      rating: 4.4,
      safe: true,
      safetyReason: null,
    },
  ],
  totalUnits: 2,
  subtotalInr: 360,
  totalInr: 360,
  currency: "INR",
  allItemsSafe: true,
  warnings: [],
  budget: {
    explicitHardCapInr: null,
    storedDefaultBudgetInr: 1000,
    defaultBudgetExceeded: false,
    explicitCapExceeded: false,
  },
  restrictions: { diet: "veg", allergens: ["peanut"], vegetarianOnly: false },
};

const orderStatus: OrderStatusEventData = {
  id: "22222222-2222-4222-8222-222222222222",
  restaurant: { id: "R001", name: "Dosa Corner" },
  status: "OUT_FOR_DELIVERY",
  total_units: 2,
  total_inr: 2500,
  currency: "INR",
  high_value: true,
  second_approval_used: true,
  estimated_delivery: { eta_minutes: 28 },
  timeline: {
    placed_at: "2026-12-21T10:00:00.000Z",
    accepted_at: "2026-12-21T10:02:00.000Z",
    preparing_at: "2026-12-21T10:05:00.000Z",
    out_for_delivery_at: "2026-12-21T10:15:00.000Z",
    delivered_at: "2026-12-21T10:30:00.000Z",
    cancelled_at: null,
    next_transition_at: "2026-12-21T10:30:00.000Z",
  },
  items: [{ dish_id: "D0001", name: "Masala Dosa", quantity: 2, line_total_inr: 2500 }],
};

const assistantMessage: ChatMessage = {
  id: "assistant:1",
  role: "assistant",
  text: "Your order is ready to review.",
  tools: [
    { tool: "preview_order", status: "done" },
    { tool: "view_cart", status: "running" },
  ],
  cart: null,
  preview: {
    data: {
      restaurant: { id: "R001", name: "Dosa Corner" },
      items: [
        { dish_id: "D0001", name: "Masala Dosa", quantity: 2, unit_price_inr: 1250, line_total_inr: 2500 },
      ],
      subtotal_inr: 2500,
      total_inr: 2500,
      currency: "INR",
      estimated_delivery: {
        eta_minutes: 28,
        prep_minutes: 12,
        travel_minutes: 16,
        distance_km: 4.2,
        approximate: true,
      },
      warnings: [],
      approval: { required: true, threshold_inr: 2000 },
    },
    status: "pending",
  },
  approval: {
    kind: "high_value",
    totalInr: 2500,
    question: 'This order total is ₹2500, above the ₹2,000 limit. Reply "yes" to approve this charge.',
  },
  orders: [orderStatus],
  notice: null,
  streaming: false,
  cancelled: false,
  retryable: false,
  usage: null,
};

describe("HeroStage", () => {
  it("offers both account actions, a pause control and only one announced headline", () => {
    const html = renderToStaticMarkup(<HeroStage onSignIn={noop} onCreateAccount={noop} />);
    expect(html).toContain("What are you craving?");
    expect(html.match(/<h1/g)).toHaveLength(1);
    expect(html).toContain("Create account</button>");
    expect(html).toContain("Sign in</button>");
    expect(html).toContain('aria-label="Pause slides"');
    expect(html).toContain("Orders are simulated. No real payment is taken.");
    expect(html).toMatch(/<p aria-hidden="true"[^>]*data-word="1"/);
  });

  it("shows diet and declared allergens for the featured dish and self-hosts every bowl", () => {
    const html = renderToStaticMarkup(<HeroStage onSignIn={noop} onCreateAccount={noop} />);
    expect(html).toContain("Paneer Biryani");
    expect(html).toContain("Contains dairy, tree nut");
    const sources = [...html.matchAll(/<img[^>]*src="([^"]+)"/g)].map((match) => match[1]);
    expect(sources).toHaveLength(6);
    for (const source of sources) expect(existsSync(`public${source}`)).toBe(true);
  });
});

describe("AuthPanel", () => {
  it("renders password-manager-friendly login fields and a demo notice", () => {
    const markup = renderToStaticMarkup(<AuthPanel onAuthenticated={noop} />);
    expect(markup).toContain('name="email"');
    expect(markup).toContain('type="email"');
    expect(markup).toContain('autoComplete="email"');
    expect(markup).toContain('autoComplete="current-password"');
    expect(markup).toContain('method="post"');
    expect(markup).toContain("Welcome back");
    expect(markup).toContain("There is no demo login");
  });

  it("renders signup fields with a new-password hint", () => {
    const markup = renderToStaticMarkup(<AuthPanel onAuthenticated={noop} initialMode="signup" />);
    expect(markup).toContain("Create your account");
    expect(markup).toContain('autoComplete="new-password"');
    expect(markup).toContain('minLength="8"');
    expect(markup).toContain("At least 8 characters");
  });
});

describe("ProfilePanel", () => {
  it("renders onboarding fields without a default diet and with separate nut allergens", () => {
    const markup = renderToStaticMarkup(
      <ProfilePanel profile={null} onboarding onSaved={asyncNoop} onSessionExpired={noop} />,
    );
    expect(markup).toContain("Set up your food profile");
    expect(markup).toContain("Twiggy will not pick one for you.");
    expect(markup).toContain("Peanut and tree nut are separate allergens");
    expect(markup).toContain('name="diet"');
    expect(markup).toContain('type="radio"');
    const notSetRadio = markup.match(/<input[^>]*type="radio"[^>]*value=""[^>]*>/)?.[0] ?? "";
    const vegRadio = markup.match(/<input[^>]*type="radio"[^>]*value="veg"[^>]*>/)?.[0] ?? "";
    expect(notSetRadio).toContain("checked");
    expect(vegRadio).not.toContain("checked");
    expect(markup).not.toContain('<option value=""');
    expect(markup).toContain('value="peanut"');
    expect(markup).toContain('value="tree_nut"');
    expect(markup).toContain('list="twiggy-cities"');
    expect(markup).toContain('<option value="Bengaluru"></option>');
    expect(markup).toContain("Finish setup");
    expect(markup).toContain("Review your cart after saving.");
  });

  it("preserves stored profile values and keeps tree nut separate from peanut", () => {
    const markup = renderToStaticMarkup(
      <ProfilePanel profile={profile} onboarding={false} onSaved={asyncNoop} onSessionExpired={noop} />,
    );
    expect(markup).toContain('value="Bengaluru"');
    expect(markup).toContain(">12 MG Road</textarea>");
    expect(markup).toContain('value="300"');
    const storedVegRadio = markup.match(/<input[^>]*type="radio"[^>]*value="veg"[^>]*>/)?.[0] ?? "";
    const storedNotSetRadio = markup.match(/<input[^>]*type="radio"[^>]*value=""[^>]*>/)?.[0] ?? "";
    expect(storedVegRadio).toContain("checked");
    expect(storedNotSetRadio).not.toContain("checked");
    const peanutInput = markup.match(/<input[^>]*value="peanut"[^>]*>/)?.[0] ?? "";
    const treeNutInput = markup.match(/<input[^>]*value="tree_nut"[^>]*>/)?.[0] ?? "";
    expect(peanutInput).toContain("checked");
    expect(treeNutInput).not.toContain("checked");
    expect(markup).toContain("Save profile");
    expect(markup).toContain("Peanut");
    expect(markup).toContain("Tree nut");
  });
});

describe("BrowsePanel loading state", () => {
  it("keeps search and quick filters usable while a search is in flight", () => {
    const markup = renderToStaticMarkup(
      <BrowsePanel
        profile={profile}
        cart={null}
        cartBusy={false}
        onAddDish={asyncNoop}
        onEditProfile={noop}
        onSessionExpired={noop}
        onAskGenie={noop}
      />,
    );
    expect(markup).toContain("Finding restaurants in");
    expect(markup).toContain("aria-busy=\"true\"");
    const submit = markup.match(/<button[^>]*type="submit"[^>]*>/)?.[0] ?? "";
    expect(submit).not.toBe("");
    expect(submit).not.toMatch(/ disabled(=|\s|>)/);
    const chip = markup.match(/<button[^>]*aria-pressed="false"[^>]*>/)?.[0] ?? "";
    expect(chip).not.toBe("");
    expect(chip).not.toMatch(/ disabled(=|\s|>)/);
    expect(markup).toContain("Veg");
  });
});

describe("ChatPanel", () => {
  it("shows sample prompts, Hinglish example, composer and order updates", () => {
    const markup = renderToStaticMarkup(
      <ChatPanel
        profile={profile}
        orderUpdates={[
          {
            orderId: orderStatus.id,
            restaurantName: "Dosa Corner",
            status: "PREPARING",
            totalInr: 360,
          },
        ]}
        onCartChanged={asyncNoop}
        onOrderChanged={noop}
        onSessionExpired={noop}
        onAnnounce={noop}
      />,
    );
    expect(markup).toContain("Twiggy Genie");
    expect(markup).toContain("Try a prompt");
    expect(markup).toContain("Suggest a vegetarian dinner under ₹300 in Bengaluru");
    expect(markup).toContain("Budget ₹300 mein accha dinner suggest karo");
    expect(markup).toContain('for="chat-composer"');
    expect(markup).toContain('id="chat-composer"');
    expect(markup).toContain("Enter sends. Shift+Enter adds a new line.");
    expect(markup).toContain("Delivery is simulated and no payment is taken.");
    expect(markup).toContain("Order updates");
    expect(markup).toContain("Dosa Corner");
    expect(markup).toContain("Preparing");
    expect(markup).toContain("simulated delivery");
  });

  it("shows the empty state with editable starters and three prompts", () => {
    const markup = renderToStaticMarkup(
      <ChatPanel
        profile={profile}
        orderUpdates={[]}
        onCartChanged={asyncNoop}
        onOrderChanged={noop}
        onSessionExpired={noop}
        onAnnounce={noop}
      />,
    );
    expect(markup).toContain("What should we find?");
    expect(markup).toContain("Starters only fill the message box. Nothing is sent until you press Send.");
    expect(markup).toContain("Something quick without peanut");
    const starterMatches = markup.match(/Edit in box/g) ?? [];
    expect(starterMatches).toHaveLength(3);
    // The composer must stay enabled for editing.
    const composer = markup.match(/<textarea[^>]*id="chat-composer"[^>]*>/)?.[0] ?? "";
    expect(composer).not.toContain("disabled");
    expect(markup).toContain('for="chat-composer"');
    expect(markup).toContain(">Message Twiggy Genie</label>");
  });
});

describe("ChatMessageCard", () => {
  it("renders tool traces, preview, approval buttons and tracking without raw payloads", () => {
    const markup = renderToStaticMarkup(
      <ChatMessageCard
        message={assistantMessage}
        pendingApprovalActive
        approvalDisabled={false}
        canRetry={false}
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
      />,
    );
    expect(markup).toContain("Preparing your order preview");
    expect(markup).toContain("Checking your cart");
    expect(markup).toContain("Done");
    expect(markup).toContain("Running");
    expect(markup).toContain("Order preview");
    expect(markup).toContain("₹2,500");
    expect(markup).toContain("Second confirmation");
    expect(markup).toContain("Yes, place the order");
    expect(markup).toContain("No, not yet");
    expect(markup).toContain("Arrival is an estimate. Delivery is simulated.");
    expect(markup).toContain("Out for delivery");
    expect(markup).toContain("Now");
    expect(markup).toContain("Delivery is simulated.");
    expect(markup).toContain("(estimate)");
    expect(markup).not.toContain('{"');
    expect(markup).not.toContain("confirmationId");
  });

  it("calls the cart updated only after a cart change succeeded", () => {
    const render = (tool: string, status: "done" | "failed") =>
      renderToStaticMarkup(
        <ChatMessageCard
          message={{
            ...assistantMessage,
            tools: [{ tool, status }],
            cart: {
              version: 1,
              restaurant: { id: "R001", name: "Dosa Corner" },
              items: [{ dish_id: "D0001", name: "Masala Dosa", quantity: 1, unit_price_inr: 180, line_total_inr: 180 }],
              total_units: 1,
              total_inr: 180,
              currency: "INR",
              all_items_safe: true,
              warnings: [],
            },
          }}
          pendingApprovalActive={false}
          approvalDisabled
          canRetry={false}
          onApprove={noop}
          onDecline={noop}
          onRetry={noop}
        />,
      );
    expect(render("add_to_cart", "done")).toContain("Cart updated");
    for (const markup of [render("view_cart", "done"), render("add_to_cart", "failed")]) {
      expect(markup).not.toContain("Cart updated");
      expect(markup).toContain("Your cart");
    }
  });

  it("offers read aloud only for completed replies and shows the active state", () => {
    const base = { ...assistantMessage, preview: null, approval: null, orders: [], tools: [] };
    const withControl = renderToStaticMarkup(
      <ChatMessageCard
        message={base}
        pendingApprovalActive={false}
        approvalDisabled={false}
        canRetry={false}
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
        canReadAloud
        onReadAloud={noop}
      />,
    );
    expect(withControl).toContain("Read aloud");
    const withoutControl = renderToStaticMarkup(
      <ChatMessageCard
        message={base}
        pendingApprovalActive={false}
        approvalDisabled={false}
        canRetry={false}
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
        canReadAloud={false}
        onReadAloud={noop}
      />,
    );
    expect(withoutControl).not.toContain("Read aloud");
    const active = renderToStaticMarkup(
      <ChatMessageCard
        message={base}
        pendingApprovalActive={false}
        approvalDisabled={false}
        canRetry={false}
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
        canReadAloud
        onReadAloud={noop}
        readAloudActive
      />,
    );
    expect(active).toContain('aria-pressed="true"');
    expect(active).toContain("Stop reading");
  });

  it("hides approval buttons when the approval is no longer active", () => {
    const markup = renderToStaticMarkup(
      <ChatMessageCard
        message={assistantMessage}
        pendingApprovalActive={false}
        approvalDisabled={false}
        canRetry={false}
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
      />,
    );
    expect(markup).not.toContain("Yes, place the order");
    expect(markup).toContain("This approval is no longer active.");
  });

  it("shows a retry control for a stopped reply", () => {
    const stopped: ChatMessage = {
      ...assistantMessage,
      text: "",
      tools: [],
      preview: null,
      approval: null,
      orders: [],
      cancelled: true,
      retryable: true,
    };
    const markup = renderToStaticMarkup(
      <ChatMessageCard
        message={stopped}
        pendingApprovalActive={false}
        approvalDisabled={false}
        canRetry
        onApprove={noop}
        onDecline={noop}
        onRetry={noop}
      />,
    );
    expect(markup).toContain("Reply stopped.");
    expect(markup).toContain("Try this message again");
    expect(markup).not.toContain("No reply content was returned.");
  });
});

function renderCart(nextCart: CartView, busy = false) {
  return renderToStaticMarkup(
    <CartPanel
      cart={nextCart}
      loading={false}
      error={null}
      busy={busy}
      message={null}
      onRetry={noop}
      onMutate={async () => null}
      onOrderPlaced={noop}
      onSessionExpired={noop}
      onViewOrders={noop}
    />,
  );
}

describe("CartPanel", () => {
  it("renders cart items, totals and edit controls", () => {
    const markup = renderCart(cart);
    expect(markup).toContain("Your cart");
    expect(markup).toContain("from Dosa Corner");
    expect(markup).toContain("Masala Dosa");
    expect(markup).toContain("₹360");
    expect(markup).toContain('aria-label="Increase quantity of Masala Dosa"');
    expect(markup).toContain('aria-label="Decrease quantity of Masala Dosa"');
    expect(markup).toContain('aria-label="Remove Masala Dosa from cart"');
    expect(markup).toContain("Review order");
    expect(markup).toContain("Clear cart");
    expect(markup).toContain("Default budget: ₹1,000");
    expect(markup).not.toContain("Remove unsafe items before reviewing your order.");
  });

  it("blocks reviewing an unsafe cart and shows warnings", () => {
    const unsafeCart: CartView = {
      ...cart,
      items: [{ ...cart.items[0], safe: false, safetyReason: "ALLERGEN_CONFLICT" }],
      allItemsSafe: false,
      warnings: [
        {
          code: "default_budget_exceeded",
          message: "Cart total is above your default budget.",
        },
      ],
    };
    const markup = renderCart(unsafeCart);
    expect(markup).toContain("This dish contains an allergen you avoid.");
    expect(markup).toContain("Remove unsafe items before reviewing your order.");
    expect(markup).toContain("Cart total is above your default budget.");
    expect(markup).toMatch(/<button[^>]*disabled=""[^>]*>\s*Review order\s*<\/button>/);
  });

  it("renders an empty cart state and a loading/error state", () => {
    const emptyCart: CartView = {
      ...cart,
      restaurant: null,
      items: [],
      totalUnits: 0,
      subtotalInr: 0,
      totalInr: 0,
      allItemsSafe: true,
      warnings: [],
      budget: {
        explicitHardCapInr: null,
        storedDefaultBudgetInr: null,
        defaultBudgetExceeded: false,
        explicitCapExceeded: false,
      },
    };
    expect(renderCart(emptyCart)).toContain("Your cart is empty.");
    const loading = renderToStaticMarkup(
      <CartPanel
        cart={null}
        loading
        error={null}
        busy={false}
        message={null}
        onRetry={noop}
        onMutate={async () => null}
        onOrderPlaced={noop}
        onSessionExpired={noop}
        onViewOrders={noop}
      />,
    );
    expect(loading).toContain("Loading your cart…");
  });
});

describe("orders components", () => {
  it("renders the timeline with completed, current and estimated steps", () => {
    const markup = renderToStaticMarkup(
      <OrderTimeline data={timelineFromEvent(orderStatus)} />,
    );
    expect(markup).toContain("Order placed");
    expect(markup).toContain("Out for delivery");
    expect(markup).toContain("Now");
    expect(markup).toContain("(estimate)");
    expect(markup).not.toContain("This order was cancelled");
    expect(markup).toContain('data-progress="3"');
    expect(markup).toContain('style="left:calc(1rem + 0.75 * (100% - 2rem))"');
  });

  it("renders the cancelled state on the timeline", () => {
    const markup = renderToStaticMarkup(
      <OrderTimeline
        data={timelineFromEvent({
          ...orderStatus,
          status: "CANCELLED",
          timeline: { ...orderStatus.timeline, cancelled_at: "2026-12-21T10:03:00.000Z" },
        })}
      />,
    );
    expect(markup).toContain("This order was cancelled");
    expect(markup).not.toContain("Now");
    expect(markup).not.toContain("data-progress");
  });

  it("renders orders with simulated delivery and polling disclosure", () => {
    const markup = renderToStaticMarkup(
      <OrdersPanel
        active
        refreshKey={0}
        onSessionExpired={noop}
        onStatusChange={noop}
        onBrowse={noop}
      />,
    );
    expect(markup).toContain("Your orders");
    expect(markup).toContain("Delivery is simulated for this demo.");
    expect(markup).toContain("timed polling, not a live push connection");
    expect(markup).toContain("Loading your orders…");
  });
});
