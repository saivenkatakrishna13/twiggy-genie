import { describe, expect, it } from "vitest";
import { loginSchema, signupSchema } from "./schema";

describe("signupSchema", () => {
  it("normalizes email and accepts a valid password", () => {
    expect(
      signupSchema.parse({ email: "  User@Example.TEST ", password: "fake-password-123" }),
    ).toEqual({ email: "user@example.test", password: "fake-password-123" });
  });

  it.each(["", "not-an-email", "a@", "@example.test"])("rejects invalid email %p", (email) => {
    expect(signupSchema.safeParse({ email, password: "fake-password-123" }).success).toBe(false);
  });

  it("rejects short passwords", () => {
    expect(signupSchema.safeParse({ email: "user@example.test", password: "short" }).success).toBe(
      false,
    );
  });

  it("rejects passwords over 72 bytes", () => {
    expect(
      signupSchema.safeParse({ email: "user@example.test", password: "a".repeat(73) }).success,
    ).toBe(false);
    expect(
      signupSchema.safeParse({ email: "user@example.test", password: "é".repeat(37) }).success,
    ).toBe(false);
    expect(
      signupSchema.safeParse({ email: "user@example.test", password: "é".repeat(36) }).success,
    ).toBe(true);
  });

  it("rejects unknown fields", () => {
    expect(
      signupSchema.safeParse({
        email: "user@example.test",
        password: "fake-password-123",
        role: "admin",
      }).success,
    ).toBe(false);
  });
});

describe("loginSchema", () => {
  it("accepts an existing short password for login", () => {
    expect(loginSchema.parse({ email: "user@example.test", password: "oldpass" })).toEqual({
      email: "user@example.test",
      password: "oldpass",
    });
  });

  it("rejects empty passwords and unknown fields", () => {
    expect(loginSchema.safeParse({ email: "user@example.test", password: "" }).success).toBe(false);
    expect(
      loginSchema.safeParse({
        email: "user@example.test",
        password: "fake-password-123",
        extra: true,
      }).success,
    ).toBe(false);
  });
});
