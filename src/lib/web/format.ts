import type { OrderStatus } from "@/lib/orders/schema";
import type { Diet } from "@/lib/profile/schema";

// Display helpers for money, dietary labels and order states. Values come
// from backend contracts; nothing here invents ratings or delivery data.

const INR = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
const TIME = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit" });
const DATE_TIME = new Intl.DateTimeFormat("en-IN", {
  day: "numeric",
  month: "short",
  hour: "numeric",
  minute: "2-digit",
});

export const SUPPORTED_CITIES = [
  "Bengaluru",
  "Mumbai",
  "Delhi",
  "Hyderabad",
  "Pune",
  "Chennai",
] as const;

export function formatInr(value: number): string {
  return `₹${INR.format(value)}`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return TIME.format(date);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return DATE_TIME.format(date);
}

export function formatEta(minutes: number): string {
  return `${minutes} min`;
}

export function formatDistance(km: number): string {
  return `${km.toFixed(1)} km`;
}

export function priceBandLabel(band: number): string {
  return "₹".repeat(Math.max(1, Math.min(4, band)));
}

// Diet

export const DIET_OPTIONS: { value: Diet; label: string; hint: string }[] = [
  { value: "veg", label: "Vegetarian", hint: "No meat, fish or egg." },
  { value: "jain", label: "Jain", hint: "Vegetarian without root vegetables." },
  { value: "eggetarian", label: "Eggetarian", hint: "Vegetarian plus egg." },
  { value: "nonveg", label: "Non-vegetarian", hint: "Includes meat, fish or egg." },
];

export function dietLabel(diet: Diet | string | null | undefined): string {
  if (!diet) return "Not set";
  if (diet === "veg") return "Vegetarian";
  if (diet === "jain") return "Jain";
  if (diet === "eggetarian") return "Eggetarian";
  if (diet === "nonveg") return "Non-vegetarian";
  return diet;
}

// Dish attributes

export function vegLabel(vegType: string): string {
  if (vegType === "veg") return "Vegetarian";
  if (vegType === "egg") return "Contains egg";
  if (vegType === "nonveg") return "Non-vegetarian";
  return vegType;
}

const KNOWN_ALLERGENS: Record<string, string> = {
  dairy: "Dairy",
  egg: "Egg",
  gluten: "Gluten",
  peanut: "Peanut",
  shellfish: "Shellfish",
  soy: "Soy",
  tree_nut: "Tree nut",
};

export function allergenLabel(allergen: string): string {
  const known = KNOWN_ALLERGENS[allergen];
  if (known) return known;
  const text = allergen.replace(/_/g, " ").trim();
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : allergen;
}

export function spiceLabel(level: number): string {
  if (level <= 0) return "Not spicy";
  if (level === 1) return "Mild";
  if (level === 2) return "Medium";
  if (level === 3) return "Spicy";
  if (level === 4) return "Very spicy";
  return "Fiery";
}

export function jainLabel(jainFriendly: boolean): string {
  return jainFriendly ? "Jain friendly" : "Not Jain friendly";
}

// Orders

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PLACED: "Order placed",
  ACCEPTED: "Accepted by restaurant",
  PREPARING: "Preparing",
  OUT_FOR_DELIVERY: "Out for delivery",
  DELIVERED: "Delivered",
  CANCELLED: "Cancelled",
};

export function orderStatusLabel(status: OrderStatus | string): string {
  return ORDER_STATUS_LABELS[status as OrderStatus] ?? status;
}

const TERMINAL_STATUSES: ReadonlySet<string> = new Set(["DELIVERED", "CANCELLED"]);
const CANCELLABLE_STATUSES: ReadonlySet<string> = new Set(["PLACED", "ACCEPTED"]);

export function isTerminalStatus(status: string): boolean {
  return TERMINAL_STATUSES.has(status);
}

export function isCancellableStatus(status: string): boolean {
  return CANCELLABLE_STATUSES.has(status);
}

export function statusRank(status: OrderStatus): number {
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

// Tool traces

const TOOL_LABELS: Record<string, string> = {
  search_restaurants: "Searching restaurants",
  get_restaurant_menu: "Reading the menu",
  view_cart: "Checking your cart",
  add_to_cart: "Adding to cart",
  set_cart_quantity: "Changing a quantity",
  remove_cart_item: "Removing an item",
  clear_cart: "Clearing the cart",
  swap_cart_item: "Swapping the cart item",
  set_cart_budget: "Setting a budget cap",
  preview_order: "Preparing your order preview",
  place_order: "Placing your order",
  track_order: "Tracking your order",
  cancel_order: "Cancelling your order",
  list_orders: "Reading your orders",
  get_profile: "Reading your profile",
  update_profile: "Updating your profile",
};

export function toolLabel(tool: string): string {
  const known = TOOL_LABELS[tool];
  if (known) return known;
  const text = tool.replace(/_/g, " ").trim();
  return text.length > 0 ? text.charAt(0).toUpperCase() + text.slice(1) : tool;
}
