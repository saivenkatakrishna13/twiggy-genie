import { z } from "zod";

// Some OpenAI-compatible providers (including Groq) validate tool-call
// arguments against the JSON schema sent with the request and reject calls
// that send `null` for an optional field. The model-facing schema therefore
// accepts `null` for every optional field, including nested objects, while the
// strict MCP schema stays unchanged. Nulls are stripped before strict server
// validation and tool execution.

function nullableShape(shape: Record<string, z.ZodType>): Record<string, z.ZodType> {
  const next: Record<string, z.ZodType> = {};
  for (const [key, field] of Object.entries(shape)) {
    const optional = field.safeParse(undefined).success;
    if (!optional) {
      next[key] = field;
      continue;
    }
    const inner = field instanceof z.ZodOptional ? field.unwrap() : field;
    if (inner instanceof z.ZodObject) {
      next[key] = toNullableObjectSchema(inner).nullable().optional();
    } else {
      next[key] = field.nullable();
    }
  }
  return next;
}

export function toNullableObjectSchema(schema: z.ZodObject): z.ZodType {
  return z.strictObject(nullableShape(schema.shape as Record<string, z.ZodType>));
}

export function toModelToolInputSchema(schema: z.ZodType): z.ZodType {
  return schema instanceof z.ZodObject ? toNullableObjectSchema(schema) : schema;
}

export function stripNullValues(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stripNullValues);
  if (typeof value !== "object" || value === null) return value;
  const next: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (item === null || item === undefined) continue;
    const cleaned = stripNullValues(item);
    if (typeof cleaned === "object" && cleaned !== null && !Array.isArray(cleaned) && Object.keys(cleaned).length === 0) {
      continue;
    }
    next[key] = cleaned;
  }
  return next;
}
