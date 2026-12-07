import { describe, expect, it } from "vitest";
import { randomToken, signToken, verifyToken, type Session } from "./session.js";

const SECRET = "a".repeat(48);
const now = 1_800_000_000_000;
const session = (over: Partial<Session> = {}): Session => ({ uid: "42", name: "Mei", exp: now / 1000 + 3600, ...over });

describe("signed tokens", () => {
  it("round-trips a valid payload", () => {
    const token = signToken(session(), SECRET);
    expect(verifyToken<Session>(token, SECRET, now)).toEqual(session());
  });

  it("rejects a token signed with another secret", () => {
    expect(verifyToken(signToken(session(), SECRET), "b".repeat(48), now)).toBeNull();
  });

  it("rejects a tampered payload even when the old signature is reused", () => {
    const token = signToken(session(), SECRET);
    const [, sig] = token.split(".");
    const forgedBody = Buffer.from(JSON.stringify(session({ uid: "1" }))).toString("base64url");
    expect(verifyToken(`${forgedBody}.${sig}`, SECRET, now)).toBeNull();
  });

  it("rejects expired tokens, including exactly at the expiry instant", () => {
    const token = signToken(session({ exp: now / 1000 }), SECRET);
    expect(verifyToken(token, SECRET, now)).toBeNull();
    expect(verifyToken(token, SECRET, now - 1)).not.toBeNull();
  });

  it("rejects malformed input without throwing", () => {
    for (const bad of [undefined, "", "nodot", "a.b.c", ".", "x.", ".y", "!!!.???", "a".repeat(5000)]) {
      expect(verifyToken(bad, SECRET, now), String(bad).slice(0, 20)).toBeNull();
    }
  });

  it("rejects a payload without a numeric exp", () => {
    const body = Buffer.from(JSON.stringify({ uid: "1" })).toString("base64url");
    // Sign it properly so only the missing exp can be the reason.
    const signed = signToken({ uid: "1" } as unknown as Session, SECRET);
    expect(body).toBeTruthy();
    expect(verifyToken(signed, SECRET, now)).toBeNull();
  });
});

describe("randomToken", () => {
  it("is url-safe and different every time", () => {
    const a = randomToken();
    expect(a).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(a.length).toBeGreaterThanOrEqual(43);
    expect(randomToken()).not.toBe(a);
  });
});
