import { z } from "zod";

// POST /api/chat accepts only a bounded new user message, an optional owned
// conversation id and an optional idempotency message id. Roles, history,
// tool results, owner ids and approval flags are rejected as unknown fields.
export const chatRequestSchema = z.strictObject({
  message: z
    .string()
    .trim()
    .min(1, "Message must not be empty.")
    .max(1000, "Message must have at most 1000 characters."),
  conversation_id: z.uuid("Use a valid conversation id.").optional(),
  message_id: z
    .string()
    .trim()
    .min(1)
    .max(100, "Message id is too long.")
    .regex(/^[A-Za-z0-9_.:-]+$/, "Use letters, digits, dot, colon, underscore or hyphen.")
    .optional(),
});
export type ChatRequest = z.output<typeof chatRequestSchema>;

export const chatMessageIdSchema = z.uuid();
export const chatConversationIdSchema = z.uuid();
