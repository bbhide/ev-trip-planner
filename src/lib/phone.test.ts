import { describe, expect, it } from "vitest";
import { normalisePhone } from "./phone";

describe("normalisePhone", () => {
  it.each(["9876543210", "98765 43210", "098765-43210", "919876543210", "+91 (98765) 43210"])("accepts %s", (input) =>
    expect(normalisePhone(input)).toBe("+919876543210"),
  );

  it("keeps a ten-digit number that itself starts with 91", () =>
    expect(normalisePhone("9123456789")).toBe("+919123456789"));

  it("accepts other countries with their code", () =>
    expect(normalisePhone("+44 7911 123456")).toBe("+447911123456"));

  it.each(["", "12345", "5876543210", "98765432101", "+1234567", "+1234567890123456", "98765abcde", "++919876543210"])(
    "refuses %j",
    (input) => expect(normalisePhone(input)).toBeNull(),
  );
});
