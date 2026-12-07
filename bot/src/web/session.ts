import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Stateless signed tokens for cookies: `base64url(json).base64url(hmac-sha256)`.
 * The payload carries its own expiry (`exp`, unix seconds). Anything malformed, tampered with,
 * signed with a different secret or expired verifies to `null`; callers never see why.
 */

export interface Expiring {
  exp: number;
}

const b64 = (buf: Buffer) => buf.toString("base64url");

function mac(body: string, secret: string): Buffer {
  return createHmac("sha256", secret).update(body).digest();
}

export function signToken<T extends Expiring>(payload: T, secret: string): string {
  const body = b64(Buffer.from(JSON.stringify(payload), "utf8"));
  return `${body}.${b64(mac(body, secret))}`;
}

export function verifyToken<T extends Expiring>(token: string | undefined, secret: string, nowMs = Date.now()): T | null {
  if (!token || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [body, sig] = parts as [string, string];

  const expected = mac(body, secret);
  let given: Buffer;
  try {
    given = Buffer.from(sig, "base64url");
  } catch {
    return null;
  }
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;

  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
    if (typeof payload?.exp !== "number" || payload.exp * 1000 <= nowMs) return null;
    return payload;
  } catch {
    return null;
  }
}

/** URL-safe random string (OAuth state, PKCE verifier). */
export function randomToken(bytes = 32): string {
  return b64(randomBytes(bytes));
}

export interface Session extends Expiring {
  /** Discord user id. */
  uid: string;
  name: string;
  /** Avatar hash (not a URL), if the user has one. */
  avatar?: string;
}

export const SESSION_TTL_SECONDS = 7 * 24 * 3600;
