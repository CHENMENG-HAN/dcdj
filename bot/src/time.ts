/**
 * Parse a user-typed position: plain seconds ("90"), "mm:ss" or "hh:mm:ss".
 * Returns milliseconds, or null if invalid.
 */
export function parseTimestamp(input: string): number | null {
  const parts = input.trim().split(":");
  if (parts.length < 1 || parts.length > 3) return null;
  if (!parts.every((p) => /^\d{1,6}$/.test(p))) return null;
  // Every part after the first must be a valid sexagesimal digit pair when multiple parts are given.
  const nums = parts.map(Number);
  if (nums.length > 1 && nums.slice(1).some((n) => n >= 60)) return null;
  const seconds = nums.reduce((acc, n) => acc * 60 + n, 0);
  return seconds * 1000;
}
