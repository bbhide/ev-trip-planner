/** What to tell someone whose number is not accepted. */
export const PHONE_ERROR =
  "Enter a 10-digit mobile number, such as 98765 43210, or a number with its country code, such as +44 7911 123456.";

/**
 * Tidies a typed phone number. An Indian mobile, with or without 0 or 91 in
 * front, becomes +91XXXXXXXXXX. Anything else must start with + and have 8 to
 * 15 digits. Returns null when it is neither.
 */
export function normalisePhone(input: string): string | null {
  const bare = input.replace(/[\s\-()[\]]/g, "");
  const indian = /^(?:0|91)?([6-9]\d{9})$/.exec(bare);
  if (indian) return `+91${indian[1]}`;
  return /^\+\d{8,15}$/.test(bare) ? bare : null;
}
