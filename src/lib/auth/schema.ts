import { z } from "zod";

const MAX_PASSWORD_BYTES = 72;

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Email must have at most 254 characters.")
  .pipe(z.email("Enter a valid email address."));

function hasPasswordByteLimit(value: string): boolean {
  return new TextEncoder().encode(value).byteLength <= MAX_PASSWORD_BYTES;
}

export const signupSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string()
    .min(8, "Password must have at least 8 characters.")
    .refine(hasPasswordByteLimit, "Password must have at most 72 bytes."),
});

export const loginSchema = z.strictObject({
  email: emailSchema,
  password: z
    .string()
    .min(1, "Password is required.")
    .refine(hasPasswordByteLimit, "Password must have at most 72 bytes."),
});

export type SignupInput = z.output<typeof signupSchema>;
export type LoginInput = z.output<typeof loginSchema>;
