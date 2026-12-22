import { describe, expect, it } from "vitest";
import { isExplicitApproval } from "./approval";
import { encodeChatEvent, readChatEventStream, type ChatEvent } from "./events";
import { chatRequestSchema } from "./schema";

describe("explicit approval detection", () => {
  it.each(["yes", "Yes.", " yes please! ", "place the order", "CONFIRM", "go ahead"])(
    "accepts the short approval %j",
    (message) => {
      expect(isExplicitApproval(message)).toBe(true);
    },
  );

  it.each([
    "",
    "no",
    "yes, also add a coke",
    "yes but remove the naan first",
    'he said "yes"',
    "yes?",
    "yep",
    "  ",
    "confirm order 12345678-1234-4123-8123-123456789012",
    "yes ".repeat(40),
  ])("rejects the non-approval %j", (message) => {
    expect(isExplicitApproval(message)).toBe(false);
  });
});

describe("chat request validation", () => {
  it("accepts a message with optional conversation and message ids", () => {
    const parsed = chatRequestSchema.safeParse({ message: "  Dal please  " });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.message).toBe("Dal please");
    expect(
      chatRequestSchema.safeParse({
        message: "Track it",
        conversation_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        message_id: "client:msg-1_a",
      }).success,
    ).toBe(true);
  });

  it("rejects empty, oversized, malformed and unknown fields", () => {
    expect(chatRequestSchema.safeParse({ message: " " }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "x".repeat(1001) }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "hi", conversation_id: "bad" }).success).toBe(false);
    expect(chatRequestSchema.safeParse({ message: "hi", message_id: "bad id" }).success).toBe(false);
    expect(
      chatRequestSchema.safeParse({ message: "hi", user_id: "forged" }).success,
    ).toBe(false);
    expect(
      chatRequestSchema.safeParse({ message: "hi", messages: [] }).success,
    ).toBe(false);
  });
});

describe("NDJSON event parser", () => {
  const events: ChatEvent[] = [
    { type: "conversation", conversation_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
    { type: "text_delta", text: "Hello" },
    {
      type: "approval_required",
      kind: "order",
      total_inr: 200,
      question: 'Your order total is ₹200. Reply "yes" to place this order.',
    },
    {
      type: "end",
      conversation_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      usage: { tool_calls: 1, model_calls: 1 },
      duration_ms: 5,
    },
  ];

  it("reads events split across chunks and ignores invalid lines", async () => {
    const payload =
      events.map(encodeChatEvent).join("") + "not-json\n" + JSON.stringify({ type: "nope" }) + "\n";
    const bytes = new TextEncoder().encode(payload);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Split inside multi-byte UTF-8 and JSON boundaries.
        for (let index = 0; index < bytes.length; index += 7) {
          controller.enqueue(bytes.slice(index, index + 7));
        }
        controller.close();
      },
    });
    const received: ChatEvent[] = [];
    for await (const event of readChatEventStream(stream)) {
      received.push(event);
    }
    expect(received).toEqual(events);
  });

  it("rejects events with unexpected fields or missing required data", async () => {
    const bytes = new TextEncoder().encode(
      JSON.stringify({ type: "text_delta", text: "Hi", confirmation_id: "secret" }) + "\n",
    );
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    const received: ChatEvent[] = [];
    for await (const event of readChatEventStream(stream)) {
      received.push(event);
    }
    expect(received).toEqual([]);
  });
});
