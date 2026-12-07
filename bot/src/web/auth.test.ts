import { Writable } from "node:stream";
import { pino } from "pino";
import { describe, expect, it } from "vitest";
import { GUILD, makeServer, POST_HEADERS, PUBLIC_URL, SECRET, sessionCookie, USER } from "./testkit.js";
import { signToken, verifyToken, type Session } from "./session.js";

type Cookie = { name: string; value: string; httpOnly?: boolean; secure?: boolean; sameSite?: string; maxAge?: number };
const cookieOf = (res: { cookies: Cookie[] }, name: string) => res.cookies.find((c) => c.name === name);

async function startLogin(app: Awaited<ReturnType<typeof makeServer>>["app"], returnTo?: string) {
  const res = await app.inject({ method: "GET", url: returnTo ? `/auth/login?returnTo=${encodeURIComponent(returnTo)}` : "/auth/login" });
  const state = new URL(res.headers.location as string).searchParams.get("state")!;
  return { res, state, oauthCookie: cookieOf(res, "dcdj_oauth")! };
}

describe("login", () => {
  it("redirects to Discord with a fresh state and a short-lived httpOnly, SameSite=Lax cookie", async () => {
    const { app } = await makeServer();
    const { res, state, oauthCookie } = await startLogin(app);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain("https://discord.test/authorize");
    expect(state.length).toBeGreaterThan(20);
    expect(oauthCookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax", maxAge: 600 });
  });

  it("completes the round trip: sets a session for the Discord user and revokes the access token", async () => {
    const { app, oauth } = await makeServer();
    const { state, oauthCookie } = await startLogin(app, `/g/${GUILD}`);
    const res = await app.inject({ method: "GET", url: `/auth/callback?code=good&state=${state}`, cookies: { dcdj_oauth: oauthCookie.value } });

    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/g/${GUILD}`);
    const session = cookieOf(res, "dcdj_session")!;
    expect(session).toMatchObject({ httpOnly: true, secure: true, sameSite: "Lax" });
    expect(verifyToken<Session>(session.value, SECRET)).toMatchObject({ uid: USER, name: "Mei", avatar: "abc123" });
    expect(session.value).not.toContain("access-token-secret"); // Discord's token is never stored
    expect(oauth.revoke).toHaveBeenCalledWith("access-token-secret");
    expect(cookieOf(res, "dcdj_oauth")?.value).toBe(""); // one-time cookie is cleared
  });

  it.each(["//evil.example", "https://evil.example/", "/g/notanumber", "/api/me", "javascript:alert(1)"])(
    "falls back to / for an unsafe returnTo (%s)",
    async (bad) => {
      const { app } = await makeServer();
      const { state, oauthCookie } = await startLogin(app, bad);
      const res = await app.inject({ method: "GET", url: `/auth/callback?code=good&state=${state}`, cookies: { dcdj_oauth: oauthCookie.value } });
      expect(res.headers.location).toBe("/");
    },
  );

  it("rejects a callback whose state does not match (login CSRF)", async () => {
    const { app } = await makeServer();
    const { oauthCookie } = await startLogin(app);
    const res = await app.inject({ method: "GET", url: "/auth/callback?code=good&state=attacker-chosen", cookies: { dcdj_oauth: oauthCookie.value } });
    expect(res.headers.location).toBe("/?login=failed");
    expect(cookieOf(res, "dcdj_session")).toBeUndefined();
  });

  it("rejects a callback without the pre-login cookie, or with a forged one", async () => {
    const { app } = await makeServer();
    const none = await app.inject({ method: "GET", url: "/auth/callback?code=good&state=x" });
    expect(none.headers.location).toBe("/?login=failed");

    const forged = signToken({ state: "x", verifier: "v", returnTo: "/", exp: Math.floor(Date.now() / 1000) + 60 }, "another-secret-another-secret-another");
    const res = await app.inject({ method: "GET", url: "/auth/callback?code=good&state=x", cookies: { dcdj_oauth: forged } });
    expect(res.headers.location).toBe("/?login=failed");
    expect(cookieOf(res, "dcdj_session")).toBeUndefined();
  });

  it("fails closed when the Discord token exchange fails", async () => {
    const { app } = await makeServer();
    const { state, oauthCookie } = await startLogin(app);
    const res = await app.inject({ method: "GET", url: `/auth/callback?code=bad&state=${state}`, cookies: { dcdj_oauth: oauthCookie.value } });
    expect(res.headers.location).toBe("/?login=failed");
    expect(cookieOf(res, "dcdj_session")).toBeUndefined();
  });

  it("treats a denied authorization as a normal outcome", async () => {
    const { app } = await makeServer();
    const res = await app.inject({ method: "GET", url: "/auth/callback?error=access_denied" });
    expect(res.headers.location).toBe("/?login=denied");
  });

  it("never logs the authorization code, cookies or query strings", async () => {
    const lines: string[] = [];
    const sink = new Writable({ write(chunk, _enc, cb) { lines.push(String(chunk)); cb(); } });
    const { app } = await makeServer({ log: pino({ level: "info" }, sink) });
    const { state, oauthCookie } = await startLogin(app);
    await app.inject({ method: "GET", url: `/auth/callback?code=SUPERSECRETCODE&state=${state}`, cookies: { dcdj_oauth: oauthCookie.value } });
    await app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessionCookie() } });
    const logged = lines.join("");
    expect(logged).toContain('"route":"/auth/callback"');
    expect(logged).not.toContain("SUPERSECRETCODE");
    expect(logged).not.toContain(state);
    expect(logged).not.toContain("dcdj_session");
    expect(logged).not.toContain("access-token-secret");
  });
});

describe("session handling", () => {
  it("/api/me needs a valid, unexpired session", async () => {
    const { app } = await makeServer();
    expect((await app.inject({ method: "GET", url: "/api/me" })).statusCode).toBe(401);

    const ok = await app.inject({ method: "GET", url: "/api/me", headers: { cookie: sessionCookie({ avatar: "abc123" }) } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ id: USER, name: "Mei", avatarUrl: `https://cdn.discordapp.com/avatars/${USER}/abc123.png?size=64` });

    // Flip a character in the middle of the signature: the last base64url char carries padding bits, so flipping it can decode to the same bytes.
    const tampered = sessionCookie().replace(/(\.[A-Za-z0-9_-]{10})(.)/, (_, head: string, c: string) => head + (c === "A" ? "B" : "A"));
    expect((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: tampered } })).statusCode).toBe(401);
    const expired = sessionCookie({ exp: Math.floor(Date.now() / 1000) - 1 });
    expect((await app.inject({ method: "GET", url: "/api/me", headers: { cookie: expired } })).statusCode).toBe(401);
  });

  it("does not accept the pre-login OAuth cookie as a session", async () => {
    // Both cookies are signed with the same secret, and anyone can get a valid OAuth cookie from /auth/login.
    const { app } = await makeServer();
    const { oauthCookie } = await startLogin(app);
    for (const url of ["/api/me", "/api/playlists", `/api/cover?u=${encodeURIComponent("https://i.ytimg.com/vi/x/default.jpg")}`]) {
      const res = await app.inject({ method: "GET", url, cookies: { dcdj_session: oauthCookie.value } });
      expect(res.statusCode, url).toBe(401);
    }
  });

  it("logout clears the cookie, and only for same-origin requests", async () => {
    const { app } = await makeServer();
    const foreign = await app.inject({ method: "POST", url: "/auth/logout", headers: { cookie: sessionCookie(), origin: "https://evil.example" } });
    expect(foreign.statusCode).toBe(403);

    const res = await app.inject({ method: "POST", url: "/auth/logout", headers: POST_HEADERS() });
    expect(res.statusCode).toBe(204);
    expect(cookieOf(res, "dcdj_session")?.value).toBe("");
  });

  it("rate limits by the address the nearest proxy saw, not one the client wrote into X-Forwarded-For", async () => {
    const { app } = await makeServer();
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) {
      // The client sends its own (changing) X-Forwarded-For; the proxy appends the real address.
      const res = await app.inject({ method: "GET", url: "/auth/login", headers: { "x-forwarded-for": `10.0.0.${i}, 203.0.113.7` } });
      statuses.push(res.statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it("uses non-Secure cookies only on a plain-http (local development) public URL", async () => {
    const { app } = await makeServer({ publicUrl: "http://localhost:5173" });
    const { oauthCookie } = await startLogin(app);
    expect(oauthCookie.secure).toBeFalsy();
    expect(PUBLIC_URL.startsWith("https")).toBe(true);
  });
});
