import { describe, expect, it } from "vitest";
import {
  allergenLabel,
  dietLabel,
  formatEta,
  formatInr,
  formatTime,
  isCancellableStatus,
  isTerminalStatus,
  jainLabel,
  orderStatusLabel,
  priceBandLabel,
  spiceLabel,
  toolLabel,
  vegLabel,
} from "./format";

describe("display formatting", () => {
  it("formats rupees as whole INR values", () => {
    expect(formatInr(300)).toBe("₹300");
    expect(formatInr(2000)).toBe("₹2,000");
    expect(formatInr(2500)).toBe("₹2,500");
  });

  it("labels diets without guessing unknown values", () => {
    expect(dietLabel("veg")).toBe("Vegetarian");
    expect(dietLabel("jain")).toBe("Jain");
    expect(dietLabel("eggetarian")).toBe("Eggetarian");
    expect(dietLabel("nonveg")).toBe("Non-vegetarian");
    expect(dietLabel(null)).toBe("Not set");
    expect(dietLabel("vegan")).toBe("vegan");
  });

  it("keeps peanut and tree nut separate", () => {
    expect(allergenLabel("peanut")).toBe("Peanut");
    expect(allergenLabel("tree_nut")).toBe("Tree nut");
    expect(allergenLabel("mustard")).toBe("Mustard");
  });

  it("labels dish attributes and order statuses", () => {
    expect(vegLabel("veg")).toBe("Vegetarian");
    expect(vegLabel("egg")).toBe("Contains egg");
    expect(jainLabel(false)).toBe("Not Jain friendly");
    expect(spiceLabel(0)).toBe("Not spicy");
    expect(spiceLabel(5)).toBe("Fiery");
    expect(orderStatusLabel("OUT_FOR_DELIVERY")).toBe("Out for delivery");
    expect(orderStatusLabel("CANCELLED")).toBe("Cancelled");
    expect(priceBandLabel(2)).toBe("₹₹");
    expect(formatEta(28)).toBe("28 min");
  });

  it("knows terminal and cancellable order states", () => {
    expect(isTerminalStatus("DELIVERED")).toBe(true);
    expect(isTerminalStatus("CANCELLED")).toBe(true);
    expect(isTerminalStatus("PREPARING")).toBe(false);
    expect(isCancellableStatus("PLACED")).toBe(true);
    expect(isCancellableStatus("ACCEPTED")).toBe(true);
    expect(isCancellableStatus("PREPARING")).toBe(false);
  });

  it("uses readable tool labels and falls back safely", () => {
    expect(toolLabel("view_cart")).toBe("Checking your cart");
    expect(toolLabel("get_menu")).toBe("Reading the menu");
    expect(toolLabel("preview_order")).toBe("Preparing your order preview");
    expect(toolLabel("new_tool")).toBe("New tool");
  });

  it("formats ISO times and tolerates invalid values", () => {
    expect(formatTime("not-a-date")).toBe("not-a-date");
    const formatted = formatTime("2026-12-21T10:05:00.000Z");
    expect(formatted.length).toBeGreaterThan(0);
    expect(formatted).not.toBe("not-a-date");
  });
});
