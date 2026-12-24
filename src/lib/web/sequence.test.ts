import { describe, expect, it } from "vitest";
import { createOrderDetailGate, createSequenceGate } from "@/lib/web/sequence";

describe("createSequenceGate", () => {
  it("accepts only the latest request token", () => {
    const gate = createSequenceGate();
    const first = gate.next();
    const second = gate.next();
    expect(gate.isCurrent(first)).toBe(false);
    expect(gate.isCurrent(second)).toBe(true);
  });

  it("rejects tokens after invalidation, like logout or session expiry", () => {
    const gate = createSequenceGate();
    const token = gate.next();
    expect(gate.isCurrent(token)).toBe(true);
    gate.invalidate();
    expect(gate.isCurrent(token)).toBe(false);
  });
});

describe("order detail requests", () => {
  it("blocks polling during cancellation and ignores earlier reads", () => {
    const gate = createOrderDetailGate();
    const read = gate.select();
    const cancel = gate.cancel();
    expect(gate.isCurrent(read)).toBe(false);
    expect(gate.poll()).toBeUndefined();
    expect(gate.finishCancel(cancel)).toBe(true);
    expect(gate.poll()).toBeDefined();
  });

  it("ignores an old cancellation after a different order is selected", () => {
    const gate = createOrderDetailGate();
    const old = gate.cancel();
    gate.select();
    const current = gate.cancel();
    expect(gate.finishCancel(old)).toBe(false);
    expect(gate.poll()).toBeUndefined();
    expect(gate.finishCancel(current)).toBe(true);
  });
});
